const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const db = require("../config/database");
const jwt = require("jsonwebtoken");

const BCRYPT_RE = /^\$2[aby]\$\d{2}\$/;

const isBcryptHash = (val) => typeof val === "string" && BCRYPT_RE.test(val);

const safePlainEqual = (a, b) => {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

const verifyUserPassword = async (plain, stored) => {
  if (isBcryptHash(stored)) {
    return { ok: await bcrypt.compare(String(plain || ""), stored), needsUpgrade: false };
  }
  return { ok: safePlainEqual(plain, stored), needsUpgrade: true };
};

const unitKode = () => String(process.env.UNIT_KODE || "01").trim();
const databaseAktif = () => String(process.env.DB_NAME || "").trim();

/**
 * Scope cabang dari Client Certificate (mTLS).
 * CN dibaca dari header nginx `SSL_CLIENT_S_DN` (Contoh: /CN=mesin-pbr-01).
 * Tabel tclientcert di DB sistem:
 *   allowed_cabang = "*"  → semua cabang (default pusat "00")
 *   allowed_cabang = CSV kode cabang (P01,P02) → list kode
 * Return:
 *   null              → header tidak ada (= dev tanpa mTLS) → bebas
 *   { allowed:null }  → "*" semua
 *   { allowed:[] }    → CN tidak terdaftar / tidak aktif → ditolak
 *   { allowed:[...] } → daftar kode cabang yang diizinkan
 */
const parseCnFromDN = (dn = "") => {
  const m = String(dn).match(/(?:^|\/)CN=([^/]+)/);
  return m ? m[1].trim() : "";
};

const getScopeByCn = async (cn = "") => {
  if (!cn) return null;
  const [[row]] = await db.systemPool.query(
    `SELECT allowed_cabang, default_cabang
     FROM tclientcert
     WHERE cn = ? AND aktif = 1
     LIMIT 1`,
    [cn]
  );
  if (!row) return { allowed: [], defaultCabang: "" };
  const raw = String(row.allowed_cabang || "").trim();
  if (raw === "*") {
    return {
      allowed: null,
      defaultCabang: String(row.default_cabang || "").trim() || "00",
    };
  }
  return {
    allowed: raw.split(",").map((s) => s.trim()).filter(Boolean),
    defaultCabang: String(row.default_cabang || "").trim() || "",
  };
};

/** Aplikasi single-unit: tidak ada pemilihan cabang. */
const getCabang = async () => ({
  cabangs: [],
  defaultDbase: databaseAktif(),
  isLocked: true,
});

/** Single-unit tidak membatasi database berdasarkan cabang. */
const assertCabangInScope = async () => {};

/** User Finance. Hanya peran ini yang boleh melihat stok sistem dan rincian
 * batch di layar hitung stok; user lain tetap melihat daftar tanpa stok.
 */
const isUserFinance = (user) =>
  String(user?.kode || "").trim().toUpperCase() === "FINANCE" ||
  String(user?.nama || "").trim().toUpperCase() === "FINANCE";

/** Login user terhadap database aktif dari env DB_NAME. */
const login = async (username, password) => {
  const database = databaseAktif();
  if (!database) throw new Error("Database aplikasi belum dikonfigurasi.");

  return db.run(database, async () => {
    const [rows] = await db.query(
      `SELECT USER_KODE, USER_NAMA, USER_PASSWORD
       FROM tuser
       WHERE UPPER(USER_KODE) = UPPER(?) LIMIT 1`,
      [username]
    );

    if (rows.length === 0) throw new Error("Username atau password salah.");

    const user = rows[0];

    const pwCheck = await verifyUserPassword(password, user.USER_PASSWORD);
    if (!pwCheck.ok) throw new Error("Username atau password salah.");

    if (pwCheck.needsUpgrade) {
      const hashed = await bcrypt.hash(String(password), 10);
      await db.query(`UPDATE tuser SET user_password = ? WHERE USER_KODE = ?`, [
        hashed,
        user.USER_KODE,
      ]);
    }

    const payload = {
      kode: user.USER_KODE,
      nama: user.USER_NAMA,
      level: "USER",
      cabang: unitKode(),
      cabangNama: "",
      database,
    };

    const token = jwt.sign(payload, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN || "8h",
    });

    let menus = [];
    try {
      const [menuRows] = await db.query(
        `SELECT h.HAK_MEN_ID AS menu_id,
                'Y' AS hak_view,
                IFNULL(h.hak_men_insert, 'N') AS hak_insert,
                IFNULL(h.hak_men_edit,   'N') AS hak_edit,
                IFNULL(h.hak_men_delete, 'N') AS hak_delete,
                'N' AS hak_print,
                m.men_route AS men_route
         FROM thakuser h
         LEFT JOIN tmenu m ON m.MEN_ID = h.HAK_MEN_ID
         WHERE h.HAK_USER_KODE = ?`,
        [user.USER_KODE],
      );
      menus = menuRows;
    } catch {
      menus = [];
    }

    return { token, user: { ...payload, menus } };
  });
};

const changePassword = async (userKode, oldPassword, newPassword) => {
  // Cek password lama
  const [[user]] = await db.query(
    `SELECT user_kode, user_password
     FROM tuser
     WHERE UPPER(user_kode) = UPPER(?)`,
    [userKode],
  );

  if (!user) throw new Error("User tidak ditemukan.");
  if (!newPassword || String(newPassword).length < 6)
    throw new Error("Password baru minimal 6 karakter.");

  const pwCheck = await verifyUserPassword(oldPassword, user.user_password);
  if (!pwCheck.ok) throw new Error("Password lama salah.");

  // Update password baru
  const hashedNew = await bcrypt.hash(String(newPassword), 10);
  await db.query(
    `UPDATE tuser SET user_password = ?, date_modify = NOW()
     WHERE user_kode = ?`,
    [hashedNew, user.user_kode],
  );

  return { success: true };
};

/** Daftar seluruh user dari database aplikasi aktif. */
const getUsers = async () => {
  const database = databaseAktif();
  if (!database) throw new Error("Database aplikasi belum dikonfigurasi.");

  return db.run(database, async () => {
    const [rows] = await db.query(
      `SELECT TRIM(USER_KODE) AS kode, TRIM(USER_NAMA) AS nama
       FROM tuser
       WHERE TRIM(IFNULL(USER_KODE, '')) <> ''
       ORDER BY USER_KODE`
    );
    return rows;
  });
};

module.exports = {
  login,
  changePassword,
  getCabang,
  getUsers,
  isUserFinance,
  parseCnFromDN,
  getScopeByCn,
  assertCabangInScope,
};
