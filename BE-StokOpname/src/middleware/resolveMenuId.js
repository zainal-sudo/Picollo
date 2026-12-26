// middleware/resolveMenuId.js
const jwt = require("jsonwebtoken");
const db = require("../config/database");

/**
 * Middleware untuk resolve menuId otomatis dari route path.
 *
 * Cara kerja:
 * 1. Ambil baseUrl dari request (contoh: "/api/transaksi/po")
 * 2. Buang prefix "/api" (menjadi: "/transaksi/po")
 * 3. Cari di tabel tmenu pada DATABASE CABANG user (dari JWT) berdasarkan men_route
 * 4. Simpan MEN_ID ke req.menuId
 *
 * Penting: MEN_ID berbeda antar database (mis. Faktur Outstanding = 64 di bsm,
 * 31 di bsmcabang), jadi query harus berjalan di DB cabang user — sama dengan
 * DB yang dipakai checkPermission saat membaca thakuser.
 *
 * Kalau route tidak terdaftar di tmenu (misal: /auth/login, /dashboard),
 * maka req.menuId = null → checkPermission akan skip.
 */
const dbFromToken = (req) => {
  const token = (req.headers["authorization"] || "").split(" ")[1];
  if (!token) return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET).database || null;
  } catch {
    return null;
  }
};

// Hasil deteksi kolom men_route di-cache per database. tmenu Entri tidak
// punya kolom ini (menu dikenali lewat nama form), jadi resolusinya dilewati
// agar tidak menimbulkan error/peringatan di setiap request.
const cacheKolomRoute = new Map();

const punyaKolomRoute = async (database) => {
  if (cacheKolomRoute.has(database)) return cacheKolomRoute.get(database);
  const [[row]] = await db.run(database, () =>
    db.query(
      `SELECT COUNT(*) AS n FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'tmenu'
          AND column_name = 'men_route'`,
    ),
  );
  const ada = Number(row?.n) > 0;
  cacheKolomRoute.set(database, ada);
  return ada;
};

const resolveMenuId = async (req, res, next) => {
  try {
    // Ambil path dari URL
    // Contoh: req.baseUrl = "/api/transaksi/po" atau "/api/master/account"
    const apiPath = req.baseUrl || req.originalUrl.split("?")[0];

    // Buang prefix "/api" dan trailing slash
    const routePath = apiPath.replace(/^\/api/, "").replace(/\/$/, "");

    // Kalau path kosong (misal: /api), skip
    if (!routePath) {
      req.menuId = null;
      return next();
    }

    // Database cabang diambil dari token. Tanpa token, verifyToken yang
    // akan menolak request — di sini cukup skip resolusi.
    const database = dbFromToken(req);
    if (!database) {
      req.menuId = null;
      return next();
    }

    // tmenu Entri tidak punya men_route. Di sana route tidak dipetakan ke
    // menu, jadi permission dilewati (sama seperti route yang tak terdaftar).
    if (!(await punyaKolomRoute(database))) {
      req.menuId = null;
      return next();
    }

    const [rows] = await db.run(database, () =>
      db.query(`SELECT MEN_ID FROM tmenu WHERE men_route = ? LIMIT 1`, [
        routePath,
      ]),
    );

    if (rows.length === 0) {
      // Route tidak terdaftar di menu → tidak perlu permission
      req.menuId = null;
      console.warn(
        `⚠️ Route belum terdaftar di tmenu ${database}: ${routePath}`,
      );
    } else {
      req.menuId = rows[0].MEN_ID;
    }

    next();
  } catch (error) {
    // Kalau gagal resolve, set null agar tidak block akses
    console.error("⚠️ Gagal resolve menuId:", error.message);
    req.menuId = null;
    next();
  }
};

module.exports = { resolveMenuId };
