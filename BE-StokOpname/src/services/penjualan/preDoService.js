// services/penjualan/preDoService.js
//
// Pre-DO = persiapan barang dari SO sebelum DO dibuat.
// Data disimpan di tdo_hdr_tampung / tdo_dtl_tampung. Pre-DO tidak mengubah
// stok fisik; yang dijaga hanya qty yang sudah disiapkan per baris SO
// (tso_dtl.sod_qty_disiapkan) dan stok yang tersedia setelah dikurangi
// reservasi Pre-DO lain yang masih terbuka.
const db = require("../../config/database");
const { expiredOrZero } = require("../../utils/date");
const { isOnlineCabang } = require("../../config/cabang");
const { nomorNonPajakOnline } = require("../../utils/nomorNonPajak");

const EMPTY_EXPIRED = "1899-12-30";

// ── Guard ketersediaan skema ─────────────────────────────────────────
// Cabang 08/88/99 sengaja belum dimigrasi. Daripada error 1146/1054 mentah,
// endpoint mengembalikan 503 dengan pesan yang bisa dibaca operator.
// Hasil dicek per database dan di-cache sebentar supaya tidak query
// information_schema di setiap request.
const readyCache = new Map(); // database -> { ok, until }
const READY_TTL_MS = 10 * 60 * 1000;
const NOT_READY_TTL_MS = 60 * 1000;

// Lock pemilihan SO. Lock dianggap aktif selama heartbeat belum lebih tua dari
// TTL; FE mengirim heartbeat tiap 30 detik. Angka ini juga dipakai di query
// searchSO dan endpoint /locks.
const LOCK_TTL_SECONDS = 120;
const LOCK_HEARTBEAT_SECONDS = 30;

function preDoError(message, status = 400, code = "", extra = {}) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  Object.assign(e, extra);
  return e;
}

function notReadyError() {
  const e = new Error("Pre-DO belum tersedia di database ini.");
  e.code = "PRE_DO_NOT_READY";
  e.status = 503;
  return e;
}

async function assertReady() {
  const database = db.getCurrentDatabase();
  const now = Date.now();
  const hit = readyCache.get(database);
  if (hit && hit.until > now) {
    if (!hit.ok) throw notReadyError();
    return;
  }

  const [[row]] = await db.query(
    `SELECT
       (SELECT COUNT(*) FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tso_dtl'
           AND COLUMN_NAME = 'sod_qty_disiapkan') AS col_dtl,
       (SELECT COUNT(*) FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tso_hdr'
           AND COLUMN_NAME = 'so_isdisiapkan') AS col_hdr,
       (SELECT COUNT(*) FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tdo_hdr_tampung') AS tbl_hdr,
       (SELECT COUNT(*) FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tdo_hdr_tampung'
           AND COLUMN_NAME = 'dot_gdg_konsinyasi') AS col_gdg_konsinyasi,
       (SELECT COUNT(*) FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tdo_dtl_tampung') AS tbl_dtl,
       (SELECT COUNT(*) FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tdo_pre_do_lock') AS tbl_lock,
       (SELECT COUNT(*) FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tdo_dtl_tampung'
           AND INDEX_NAME = 'PRIMARY'
           AND COLUMN_NAME = 'dodt_idbatch') AS pk_dtl_batch`,
  );

  // Auto alter table if column dot_gdg_konsinyasi is missing
  if (row && Number(row.col_gdg_konsinyasi) === 0 && Number(row.tbl_hdr) > 0) {
    try {
      await db.query(`ALTER TABLE tdo_hdr_tampung ADD COLUMN dot_gdg_konsinyasi VARCHAR(10) DEFAULT NULL`);
    } catch (e) {
      // ignore if already exists or concurrent
    }
  }

  const ok =
    Number(row?.col_dtl) > 0 &&
    Number(row?.col_hdr) > 0 &&
    Number(row?.tbl_hdr) > 0 &&
    Number(row?.tbl_dtl) > 0 &&
    Number(row?.tbl_lock) > 0 &&
    Number(row?.pk_dtl_batch) > 0;

  readyCache.set(database, {
    ok,
    until: now + (ok ? READY_TTL_MS : NOT_READY_TTL_MS),
  });
  if (!ok) throw notReadyError();
}

// ── Util kecil ───────────────────────────────────────────────────────
const ymd = (value) => {
  if (value instanceof Date && !isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value ?? "").slice(0, 10);
};

/** Prefix bulan dari tanggal, tanpa bergantung timezone proses. */
const prefixBulan = (tanggal) => {
  const raw = String(tanggal ?? "").slice(0, 10);
  const [y, m] = raw.split("-");
  if (!y || !m) throw new Error("Tanggal tidak valid.");
  return `${y.slice(2)}${m.padStart(2, "0")}`;
};

const kunciExpired = (expired) =>
  String(expired || "").slice(0, 10) === EMPTY_EXPIRED ||
  !String(expired || "").slice(0, 10)
    ? "0"
    : String(expired).slice(0, 10);

// Key baris Pre-DO mengikuti PK tdo_dtl_tampung:
// sku + gudang + expired + batch. Batch ikut supaya satu barang bisa punya
// beberapa baris dengan ED sama tetapi batch berbeda.
const kunciBaris = (sku, gudang, expired, idBatch = "") =>
  `${sku}|${gudang}|${kunciExpired(expired)}|${String(idBatch || "")
    .trim()
    .slice(0, 20)
    .toUpperCase()}`;

// ── Nomor otomatis ───────────────────────────────────────────────────
// Format 01-PDO.yymm.####. Seri mengikuti DO: pajak 0001+, non-pajak 5001+,
// cabang online 5001-5999 lalu 51000+.
const getMaxNomor = async (tanggal, isTax, cabang = "01", nomorSO = "") => {
  await assertReady();
  const prefix = `${String(cabang || "01").padStart(2, "0")}-PDO.${prefixBulan(tanggal)}.`;

  let tax = Number(isTax);
  if (!Number.isFinite(tax) || (tax !== 0 && tax !== 1)) {
    if (!nomorSO) throw new Error("SO wajib untuk menentukan jenis pajak.");
    const [[so]] = await db.query(
      `SELECT so_istax FROM tso_hdr WHERE so_nomor = ? LIMIT 1`,
      [nomorSO],
    );
    tax = so ? Number(so.so_istax) || 0 : 1;
  }

  if (tax === 1) {
    const [[row]] = await db.query(
      `SELECT IFNULL(MAX(CAST(RIGHT(h.dot_nomor, 4) AS UNSIGNED)), 0) AS max_val
       FROM tdo_hdr_tampung h
       INNER JOIN tso_hdr so ON so.so_nomor = h.dot_so_nomor
       WHERE h.dot_nomor LIKE ? AND so.so_istax = 1`,
      [`${prefix}%`],
    );
    const nextNum = 10000 + Number(row.max_val) + 1;
    return `${prefix}${String(nextNum).slice(-4).padStart(4, "0")}`;
  }

  if (isOnlineCabang(cabang)) {
    return nomorNonPajakOnline(
      `SELECT h.dot_nomor FROM tdo_hdr_tampung h
       INNER JOIN tso_hdr so ON so.so_nomor = h.dot_so_nomor
       WHERE h.dot_nomor LIKE ? AND so.so_istax = 0`,
      prefix,
    );
  }

  const [[row]] = await db.query(
    `SELECT IFNULL(MAX(CAST(RIGHT(h.dot_nomor, 3) AS UNSIGNED)), 0) AS max_val
     FROM tdo_hdr_tampung h
     INNER JOIN tso_hdr so ON so.so_nomor = h.dot_so_nomor
     WHERE h.dot_nomor LIKE ? AND so.so_istax = 0`,
    [`${prefix}%`],
  );
  const nextNum = 15000 + Number(row.max_val) + 1;
  return `${prefix}${String(nextNum).slice(-4).padStart(4, "0")}`;
};

// ── Lookup gudang ────────────────────────────────────────────────────
const getGudang = async (search = "", konsinyasi = false) => {
  await assertReady();
  const q = `%${String(search).trim()}%`;
  const filterKonsi = konsinyasi
    ? "AND IFNULL(gdg_iskonsinyasi, 0) = 1"
    : "";
  const [rows] = await db.query(
    `SELECT gdg_kode AS kode, gdg_nama AS nama
     FROM tgudang
     WHERE (gdg_nama LIKE ? OR gdg_kode LIKE ?) ${filterKonsi}
     ORDER BY gdg_nama LIMIT 100`,
    [q, q],
  );
  return rows;
};

// ── Lock pemilihan SO ────────────────────────────────────────────────
// Satu SO hanya boleh dibuka satu user dalam satu waktu. Lock disimpan di
// database cabang supaya lintas perangkat/proses; heartbeat diperbarui FE.
const cleanupLocks = async (executor = db) => {
  await executor.query(
    `DELETE FROM tdo_pre_do_lock
     WHERE pdl_heartbeat < DATE_SUB(NOW(), INTERVAL ${LOCK_TTL_SECONDS} SECOND)`,
  );
};

const getLockOwner = async (nomorSO) => {
  const [[row]] = await db.query(
    `SELECT l.pdl_user_kode AS userKode,
            IFNULL(u.USER_NAMA, l.pdl_user_kode) AS userName,
            l.pdl_heartbeat AS heartbeat
     FROM tdo_pre_do_lock l
     LEFT JOIN tuser u ON u.USER_KODE = l.pdl_user_kode
     WHERE l.pdl_so_nomor = ? LIMIT 1`,
    [nomorSO],
  );
  return row || null;
};

const acquireLock = async (nomorSO, user, isEdit = false) => {
  await assertReady();
  const nomor = String(nomorSO || "").trim();
  const kode = String(user?.kode || "").trim();
  if (!nomor) throw preDoError("SO wajib dipilih.");
  if (!kode) throw preDoError("User tidak dikenal.", 401);

  // Saat mengubah dokumen, SO boleh sudah selesai disiapkan karena qty
  // dokumen itu sendiri ikut dihitung di sod_qty_disiapkan.
  const [[so]] = await db.query(
    `SELECT so.so_nomor,
            IFNULL(so.so_isclosed, 0) AS isClosed,
            IFNULL(so.so_isproforma, 0) AS isProforma,
            EXISTS (SELECT 1 FROM tso_dtl d
                    WHERE d.sod_so_nomor = so.so_nomor
                      AND IFNULL(d.sod_qty, 0) - GREATEST(
                            IFNULL(d.sod_qty_kirim, 0),
                            IFNULL(d.sod_qty_disiapkan, 0)) > 0) AS adaSisa
     FROM tso_hdr so
     WHERE so.so_nomor = ? LIMIT 1`,
    [nomor],
  );
  if (!so) throw preDoError("SO tidak ditemukan.", 404);
  if (Number(so.isClosed) === 1) throw preDoError("SO sudah ditutup.");
  if (Number(so.isProforma) === 1) {
    throw preDoError("SO proforma tidak dapat disiapkan.");
  }
  if (!isEdit && !Number(so.adaSisa)) {
    throw preDoError(
      "SO sudah selesai disiapkan.",
      409,
      "PRE_DO_SO_DONE",
    );
  }

  await cleanupLocks();

  // INSERT IGNORE + SELECT membuat pengambilan lock atomik: hanya satu user
  // yang berhasil memasukkan baris, user lain melihat pemiliknya.
  for (let attempt = 0; attempt < 2; attempt++) {
    const [res] = await db.query(
      `INSERT IGNORE INTO tdo_pre_do_lock
         (pdl_so_nomor, pdl_user_kode, pdl_heartbeat, pdl_created)
       VALUES (?, ?, NOW(), NOW())`,
      [nomor, kode],
    );
    if (Number(res.affectedRows) > 0) {
      return {
        nomorSO: nomor,
        userKode: kode,
        userName: user?.nama || kode,
        expiresIn: LOCK_TTL_SECONDS,
      };
    }

    const owner = await getLockOwner(nomor);
    // Lock dilepas di antara INSERT dan SELECT: coba sekali lagi.
    if (!owner) continue;
    if (String(owner.userKode) !== kode) {
      throw preDoError(
        `SO ${nomor} sedang diproses oleh ${owner.userName}.`,
        409,
        "PRE_DO_LOCKED",
        { lockedBy: String(owner.userKode), lockedByName: owner.userName },
      );
    }

    await db.query(
      `UPDATE tdo_pre_do_lock SET pdl_heartbeat = NOW()
       WHERE pdl_so_nomor = ? AND pdl_user_kode = ?`,
      [nomor, kode],
    );
    return {
      nomorSO: nomor,
      userKode: kode,
      userName: user?.nama || kode,
      expiresIn: LOCK_TTL_SECONDS,
    };
  }

  throw preDoError("Gagal mengunci SO. Coba lagi.", 409, "PRE_DO_LOCK_RETRY");
};

const heartbeatLock = async (nomorSO, user) => {
  await assertReady();
  const nomor = String(nomorSO || "").trim();
  const kode = String(user?.kode || "").trim();
  if (!nomor) throw preDoError("SO wajib dipilih.");
  if (!kode) throw preDoError("User tidak dikenal.", 401);

  await cleanupLocks();
  const owner = await getLockOwner(nomor);

  // Lock hilang karena kedaluwarsa dan belum diambil siapa pun: ambil ulang.
  if (!owner) return acquireLock(nomor, user, true);
  if (String(owner.userKode) !== kode) {
    throw preDoError(
      `SO ${nomor} sudah diambil oleh ${owner.userName}.`,
      409,
      "PRE_DO_LOCK_LOST",
      { lockedBy: String(owner.userKode), lockedByName: owner.userName },
    );
  }

  await db.query(
    `UPDATE tdo_pre_do_lock SET pdl_heartbeat = NOW()
     WHERE pdl_so_nomor = ? AND pdl_user_kode = ?`,
    [nomor, kode],
  );
  return { nomorSO: nomor, userKode: kode, expiresIn: LOCK_TTL_SECONDS };
};

const releaseLock = async (nomorSO, user) => {
  await assertReady();
  const nomor = String(nomorSO || "").trim();
  const kode = String(user?.kode || "").trim();
  if (!nomor || !kode) return { nomorSO: nomor, released: false };

  const [res] = await db.query(
    `DELETE FROM tdo_pre_do_lock
     WHERE pdl_so_nomor = ? AND pdl_user_kode = ?`,
    [nomor, kode],
  );
  return { nomorSO: nomor, released: Number(res.affectedRows) > 0 };
};

const listLocks = async () => {
  await assertReady();
  await cleanupLocks();
  const [rows] = await db.query(
    `SELECT l.pdl_so_nomor AS soNomor,
            l.pdl_user_kode AS userKode,
            IFNULL(u.USER_NAMA, l.pdl_user_kode) AS userName,
            DATE_FORMAT(l.pdl_heartbeat, '%Y-%m-%d %H:%i:%s') AS heartbeat,
            TIMESTAMPDIFF(SECOND, l.pdl_heartbeat, NOW()) AS ageSeconds
     FROM tdo_pre_do_lock l
     LEFT JOIN tuser u ON u.USER_KODE = l.pdl_user_kode
     ORDER BY l.pdl_heartbeat ASC`,
  );
  return rows.map((r) => ({
    soNomor: String(r.soNomor || ""),
    userKode: String(r.userKode || ""),
    userName: r.userName || String(r.userKode || ""),
    heartbeat: r.heartbeat || "",
    ageSeconds: Number(r.ageSeconds) || 0,
  }));
};

// ── Daftar SO yang masih perlu disiapkan ────────────────────────────
const SO_PER_PAGE_DEFAULT = 25;
const SO_PER_PAGE_MAX = 100;

const searchSO = async ({
  search = "",
  page = 1,
  perPage = SO_PER_PAGE_DEFAULT,
  startDate = "",
  endDate = "",
  userKode = "",
} = {}) => {
  await assertReady();
  await cleanupLocks();
  const q = String(search).trim();
  const size = Math.min(
    Math.max(Number(perPage) || SO_PER_PAGE_DEFAULT, 1),
    SO_PER_PAGE_MAX,
  );
  const current = Math.max(Number(page) || 1, 1);
  const offset = (current - 1) * size;

  const where = [
    "IFNULL(so.so_isclosed, 0) = 0",
    "IFNULL(so.so_isproforma, 0) = 0",
    `EXISTS (SELECT 1 FROM tso_dtl d
              WHERE d.sod_so_nomor = so.so_nomor
                AND IFNULL(d.sod_qty, 0) - GREATEST(IFNULL(d.sod_qty_kirim, 0),
                                         IFNULL(d.sod_qty_disiapkan, 0)) > 0)`,
  ];
  const params = [];
  if (q) {
    where.push("(so.so_nomor LIKE ? OR c.cus_nama LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }
  if (startDate) {
    where.push("so.so_tanggal >= ?");
    params.push(startDate);
  }
  if (endDate) {
    where.push("so.so_tanggal <= ?");
    params.push(endDate);
  }
  // Tanpa filter tanggal, jangan memindai seluruh riwayat SO. Mobile selalu
  // mengirim tanggal; fallback ini menjaga pemanggil lain tetap ringan.
  if (!startDate && !endDate) {
    where.push("so.so_tanggal >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)");
  }
  // SO yang sedang dibuka user lain disembunyikan. Lock kedaluwarsa tidak
  // ikut menyembunyikan karena syarat heartbeat di bawah.
  if (userKode) {
    where.push(
      `NOT EXISTS (
         SELECT 1 FROM tdo_pre_do_lock l
         WHERE l.pdl_so_nomor = so.so_nomor
           AND l.pdl_user_kode <> ?
           AND l.pdl_heartbeat >= DATE_SUB(NOW(), INTERVAL ${LOCK_TTL_SECONDS} SECOND)
       )`,
    );
    params.push(String(userKode));
  }
  const whereSql = where.join(" AND ");

  let total = null;
  if (current === 1) {
    const [[row]] = await db.query(
      `SELECT COUNT(*) AS total
       FROM tso_hdr so
       LEFT JOIN tcustomer c ON c.cus_kode = so.so_cus_kode
       WHERE ${whereSql}`,
      params,
    );
    total = Number(row?.total) || 0;
  }

  const [rows] = await db.query(
    `SELECT so.so_nomor AS nomor,
            DATE_FORMAT(so.so_tanggal, '%Y-%m-%d') AS tanggal,
            so.so_cus_kode AS cusKode,
            c.cus_nama AS customer,
            IFNULL(so.so_istax, 0) AS isTax,
            IFNULL(so.so_isecer, 0) AS isEcer,
            IFNULL(so.so_isdisiapkan, 0) AS isDisiapkan,
            (SELECT COUNT(*) FROM tso_dtl d
              WHERE d.sod_so_nomor = so.so_nomor
                AND IFNULL(d.sod_qty, 0) - GREATEST(IFNULL(d.sod_qty_kirim, 0),
                                         IFNULL(d.sod_qty_disiapkan, 0)) > 0) AS sisaBaris,
            IFNULL((SELECT SUM(IFNULL(d.sod_qty, 0) - GREATEST(IFNULL(d.sod_qty_kirim, 0),
                                                    IFNULL(d.sod_qty_disiapkan, 0)))
                    FROM tso_dtl d
                    WHERE d.sod_so_nomor = so.so_nomor), 0) AS sisaQty
     FROM tso_hdr so
     LEFT JOIN tcustomer c ON c.cus_kode = so.so_cus_kode
     WHERE ${whereSql}
     ORDER BY so.so_tanggal DESC, so.so_nomor DESC
     LIMIT ? OFFSET ?`,
    [...params, size + 1, offset],
  );

  return {
    items: rows.slice(0, size),
    total,
    page: current,
    perPage: size,
    hasNext: rows.length > size,
  };
};

// ── Header + baris SO ────────────────────────────────────────────────
const getSO = async (nomorSO, nomorPDO = "") => {
  await assertReady();
  const [[h]] = await db.query(
    `SELECT so.so_nomor AS nomor,
            DATE_FORMAT(so.so_tanggal, '%Y-%m-%d') AS tanggal,
            so.so_cus_kode AS cusKode,
            so.so_shipaddress AS shipAddress,
            so.so_memo AS memo,
            IFNULL(so.so_istax, 0) AS isTax,
            IFNULL(so.so_isecer, 0) AS isEcer,
            IFNULL(so.so_isclosed, 0) AS isClosed,
            IFNULL(so.so_isdisiapkan, 0) AS isDisiapkan,
            c.cus_nama AS customer,
            c.cus_alamat AS alamat,
            c.cus_shipaddress AS cusShipAddress
     FROM tso_hdr so
     LEFT JOIN tcustomer c ON c.cus_kode = so.so_cus_kode
     WHERE so.so_nomor = ? LIMIT 1`,
    [nomorSO],
  );
  if (!h) throw new Error("SO tidak ditemukan.");

  const [detailRows] = await db.query(
    `SELECT d.sod_brg_kode AS sku,
            b.brg_nama AS namaBarang,
            d.sod_brg_satuan AS satuan,
            IFNULL(d.sod_qty, 0) AS qty,
            IFNULL(d.sod_qty_kirim, 0) AS qtyKirim,
            IFNULL(d.sod_qty_disiapkan, 0) AS qtyDisiapkan,
            GREATEST(0, IFNULL(d.sod_qty, 0) - GREATEST(IFNULL(d.sod_qty_kirim, 0),
                                             IFNULL(d.sod_qty_disiapkan, 0))) AS sisa,
            IFNULL(b.brg_isexpired, 0) AS isExpired,
            IFNULL(b.brg_iskonsinyasi, 0) AS isKonsinyasi
     FROM tso_dtl d
     LEFT JOIN tbarang b ON b.brg_kode = d.sod_brg_kode
     WHERE d.sod_so_nomor = ?
     ORDER BY d.sod_nourut ASC, b.brg_nama ASC`,
    [nomorSO],
  );

  const [docs] = await db.query(
    `SELECT h.dot_nomor AS nomor,
            DATE_FORMAT(h.dot_tanggal, '%Y-%m-%d') AS tanggal,
            h.dot_gdg_kode AS gudang,
            IF(h.dot_isclosed = 1 OR IFNULL(h.dot_do_nomor, '') <> '', 1, 0) AS isClosed,
            h.dot_do_nomor AS nomorDO
     FROM tdo_hdr_tampung h
     WHERE h.dot_so_nomor = ?
     ORDER BY h.dot_tanggal ASC, h.dot_nomor ASC`,
    [nomorSO],
  );

  // Saat mengubah satu Pre-DO, qty dokumen itu sendiri sudah masuk ke
  // sod_qty_disiapkan. Sisa yang ditampilkan harus di luar dokumen tersebut
  // supaya operator bisa mempertahankan qty yang sudah ada.
  const petaSisa = await sisaPerSKU(nomorSO, nomorPDO);
  const hasKonsinyasi = detailRows.some(
    (r) => Number(r.isKonsinyasi) === 1,
  );

  return {
    nomor: h.nomor,
    tanggal: ymd(h.tanggal),
    cusKode: h.cusKode,
    customer: h.customer || "",
    alamat: h.alamat || "",
    shipAddress: h.shipAddress || h.cusShipAddress || "",
    memo: h.memo || "",
    isTax: Number(h.isTax) || 0,
    isEcer: Number(h.isEcer) || 0,
    isClosed: Number(h.isClosed) || 0,
    isDisiapkan: Number(h.isDisiapkan) || 0,
    hasKonsinyasi,
    detail: detailRows.map((r) => ({
      sku: String(r.sku),
      namaBarang: r.namaBarang || "",
      satuan: r.satuan || "",
      qty: Number(r.qty) || 0,
      qtyKirim: Number(r.qtyKirim) || 0,
      qtyDisiapkan: Number(r.qtyDisiapkan) || 0,
      sisa: petaSisa.get(String(r.sku))?.sisa ?? (Number(r.sisa) || 0),
      isExpired: Number(r.isExpired) || 0,
      isKonsinyasi: Number(r.isKonsinyasi) || 0,
    })),
    dokumen: docs.map((d) => ({
      nomor: d.nomor,
      tanggal: ymd(d.tanggal),
      gudang: d.gudang || "",
      isClosed: Number(d.isClosed) || 0,
      nomorDO: d.nomorDO || "",
    })),
  };
};

// ── Sisa SO per SKU ──────────────────────────────────────────────────
// Saat mengubah satu Pre-DO, qty dokumen itu sendiri sudah ikut terhitung di
// sod_qty_disiapkan. Nilainya dikembalikan dulu supaya batas yang dipakai
// adalah sisa di luar dokumen yang sedang dibuka.
const sisaPerSKU = async (nomorSO, nomorPDO = "", executor = db) => {
  if (!nomorSO) return new Map();

  const [soRows] = await executor.query(
    `SELECT sod_brg_kode AS sku,
            IFNULL(sod_qty, 0) AS qty,
            IFNULL(sod_qty_kirim, 0) AS kirim,
            IFNULL(sod_qty_disiapkan, 0) AS disiapkan
     FROM tso_dtl
     WHERE sod_so_nomor = ?`,
    [nomorSO],
  );

  const dokumenIni = new Map();
  if (nomorPDO) {
    const [curRows] = await executor.query(
      `SELECT dodt_brg_kode AS sku, IFNULL(SUM(dodt_qty), 0) AS qty
       FROM tdo_dtl_tampung
       WHERE dodt_tampung_nomor = ?
       GROUP BY dodt_brg_kode`,
      [nomorPDO],
    );
    for (const r of curRows) {
      dokumenIni.set(String(r.sku), Number(r.qty) || 0);
    }
  }

  const peta = new Map();
  for (const r of soRows) {
    const sku = String(r.sku);
    const qty = Number(r.qty) || 0;
    const kirim = Number(r.kirim) || 0;
    const disiapkan = Number(r.disiapkan) || 0;
    const ini = dokumenIni.get(sku) || 0;
    const basis = Math.max(kirim, disiapkan - ini);
    peta.set(sku, {
      qty,
      kirim,
      disiapkan,
      dokumenIni: ini,
      sisa: Math.max(0, qty - basis),
    });
  }
  return peta;
};

// ── Reservasi stok oleh Pre-DO lain yang masih terbuka ───────────────
// Hanya dipakai sebagai info di layar; Pre-DO tidak memblokir qty berdasarkan
// stok. Key reservation ikut memakai batch supaya info per batch akurat.
const reservedPerKey = async (gdgKode, excludeNomor = "", executor = db) => {
  const [rows] = await executor.query(
    `SELECT t.dodt_brg_kode AS sku,
            t.dodt_gdg_kode AS gudang,
            DATE_FORMAT(t.dodt_tgl_expired, '%Y-%m-%d') AS expired,
            IFNULL(YEAR(t.dodt_tgl_expired), 0) < 1900 AS noExpired,
            IFNULL(t.dodt_idbatch, '') AS idBatch,
            IFNULL(SUM(t.dodt_qty), 0) AS qty
     FROM tdo_hdr_tampung h
     INNER JOIN tdo_dtl_tampung t ON t.dodt_tampung_nomor = h.dot_nomor
     WHERE h.dot_isclosed = 0
       AND IFNULL(h.dot_do_nomor, '') = ''
       AND t.dodt_gdg_kode = ?
       AND (? = '' OR t.dodt_tampung_nomor <> ?)
     GROUP BY t.dodt_brg_kode, t.dodt_gdg_kode, t.dodt_tgl_expired,
              IFNULL(t.dodt_idbatch, '')`,
    [gdgKode, excludeNomor || "", excludeNomor || ""],
  );

  const peta = new Map();
  for (const r of rows) {
    const expired = Number(r.noExpired) ? "0" : String(r.expired).slice(0, 10);
    const batch = String(r.idBatch || "").trim().slice(0, 20).toUpperCase();
    const key = `${String(r.sku)}|${r.gudang}|${expired}|${batch}`;
    peta.set(key, (peta.get(key) || 0) + (Number(r.qty) || 0));
  }
  return peta;
};

// ── Batch stok per SKU di satu gudang ────────────────────────────────
// Satu baris = satu kombinasi ED + batch. Stok hanya info; Pre-DO tidak
// memblokir qty berdasarkan stok.
const getBatch = async (sku, gdgKode, nomorPDO = "") => {
  await assertReady();
  const [[barang]] = await db.query(
    `SELECT brg_kode, brg_nama AS namaBarang, brg_satuan AS satuan,
            IFNULL(brg_isexpired, 0) AS isExpired
     FROM tbarang WHERE brg_kode = ? LIMIT 1`,
    [sku],
  );

  const [rows] = await db.query(
    `SELECT DATE_FORMAT(m.mst_expired_date, '%Y-%m-%d') AS expired,
            IFNULL(YEAR(m.mst_expired_date), 0) < 1900 AS noExpired,
            IFNULL(m.mst_idbatch, '') AS idBatch,
            IFNULL(SUM(m.mst_stok_in - m.mst_stok_out), 0) AS stokFisik
     FROM tmasterstok m
     WHERE m.mst_brg_kode = ? AND m.mst_gdg_kode = ?
     GROUP BY m.mst_expired_date, IFNULL(m.mst_idbatch, '')
     HAVING IFNULL(SUM(m.mst_stok_in - m.mst_stok_out), 0) <> 0
     ORDER BY m.mst_expired_date ASC, idBatch ASC`,
    [sku, gdgKode],
  );

  const reservasi = await reservedPerKey(gdgKode, nomorPDO);

  // Tanggal nol bisa tersimpan lebih dari satu nilai (mis. NULL dan
  // 1899-12-30). Semua nilai itu berarti "tanpa ED", tetapi batch tetap
  // dipisah supaya operator bisa memilih batch yang benar.
  const perKunci = new Map();
  for (const r of rows) {
    const expired = Number(r.noExpired) ? EMPTY_EXPIRED : ymd(r.expired);
    const idBatch = String(r.idBatch || "").trim().slice(0, 20);
    const key = `${kunciExpired(expired)}|${idBatch}`;
    const stokFisik = Number(r.stokFisik) || 0;
    const ada = perKunci.get(key);
    if (ada) {
      ada.stokFisik += stokFisik;
    } else {
      perKunci.set(key, {
        expired: kunciExpired(expired) === "0" ? EMPTY_EXPIRED : expired,
        idBatch,
        stokFisik,
      });
    }
  }

  const batch = [...perKunci.values()]
    .filter((row) => row.stokFisik !== 0)
    .map((row) => {
      const key = `${String(sku)}|${gdgKode}|${kunciExpired(row.expired)}|${String(
        row.idBatch || "",
      )
        .trim()
        .slice(0, 20)
        .toUpperCase()}`;
      const dipesan = reservasi.get(key) || 0;
      return {
        expired: row.expired,
        idBatch: row.idBatch,
        stokFisik: row.stokFisik,
        dipesan,
        stok: row.stokFisik - dipesan,
      };
    });

  // Barang tanpa stok tetap ditampilkan satu baris supaya operator bisa
  // melihat bahwa stoknya kosong; qty tetap bisa diisi manual.
  if (!batch.length) {
    const key = `${String(sku)}|${gdgKode}|0|`;
    const dipesan = reservasi.get(key) || 0;
    batch.push({
      expired: EMPTY_EXPIRED,
      idBatch: "",
      stokFisik: 0,
      dipesan,
      stok: -dipesan,
    });
  }

  // ── Riwayat input Pre-DO untuk saran ED / batch ──
  // Hanya dari dokumen Pre-DO lain; dokumen yang sedang diubah dikecualikan
  // supaya barisnya tidak menyarankan dirinya sendiri.
  const [edRows] = await db.query(
    `SELECT DATE_FORMAT(t.dodt_tgl_expired, '%Y-%m-%d') AS expired,
            IFNULL(YEAR(t.dodt_tgl_expired), 0) < 1900 AS noExpired,
            COUNT(*) AS jumlah
     FROM tdo_hdr_tampung h
     INNER JOIN tdo_dtl_tampung t ON t.dodt_tampung_nomor = h.dot_nomor
     WHERE t.dodt_brg_kode = ? AND t.dodt_gdg_kode = ?
       AND (? = '' OR h.dot_nomor <> ?)
     GROUP BY t.dodt_tgl_expired
     ORDER BY jumlah DESC, MAX(h.dot_tanggal) DESC
     LIMIT 8`,
    [sku, gdgKode, nomorPDO || "", nomorPDO || ""],
  );

  const [batchRows] = await db.query(
    `SELECT IFNULL(t.dodt_idbatch, '') AS idBatch,
            COUNT(*) AS jumlah
     FROM tdo_hdr_tampung h
     INNER JOIN tdo_dtl_tampung t ON t.dodt_tampung_nomor = h.dot_nomor
     WHERE t.dodt_brg_kode = ? AND t.dodt_gdg_kode = ?
       AND (? = '' OR h.dot_nomor <> ?)
       AND IFNULL(t.dodt_idbatch, '') <> ''
     GROUP BY IFNULL(t.dodt_idbatch, '')
     ORDER BY jumlah DESC, MAX(h.dot_tanggal) DESC
     LIMIT 8`,
    [sku, gdgKode, nomorPDO || "", nomorPDO || ""],
  );

  return {
    sku: String(sku),
    namaBarang: barang?.namaBarang || "",
    satuan: barang?.satuan || "",
    isExpired: Number(barang?.isExpired) || 0,
    gudang: gdgKode,
    batch,
    riwayatEd: edRows.map((r) => ({
      expired: Number(r.noExpired)
        ? EMPTY_EXPIRED
        : ymd(r.expired),
      jumlah: Number(r.jumlah) || 0,
    })),
    riwayatBatch: batchRows.map((r) => ({
      idBatch: String(r.idBatch || "").trim().slice(0, 20),
      jumlah: Number(r.jumlah) || 0,
    })),
  };
};

// Stok tersedia satu kombinasi SKU + gudang + expired.
const getStok = async (sku, expired, gdgKode, nomorPDO = "") => {
  await assertReady();
  const [rows] = await db.query(
    `SELECT IFNULL(SUM(mst_stok_in - mst_stok_out), 0) AS stok
     FROM tmasterstok
     WHERE mst_brg_kode = ?
       AND mst_gdg_kode = ?
       AND ${String(expired || "").slice(0, 10) === EMPTY_EXPIRED || !expired
      ? "IFNULL(YEAR(mst_expired_date), 0) < 1900"
      : "mst_expired_date = ?"}`,
    String(expired || "").slice(0, 10) === EMPTY_EXPIRED || !expired
      ? [sku, gdgKode]
      : [sku, gdgKode, expired],
  );

  const reservasi = await reservedPerKey(gdgKode, nomorPDO);
  // Reservation sekarang ber-key per batch; endpoint ini per ED, jadi
  // jumlahkan semua batch pada ED tersebut.
  const prefix = `${String(sku)}|${gdgKode}|${kunciExpired(expired)}|`;
  let dipesan = 0;
  for (const [key, qty] of reservasi) {
    if (key.startsWith(prefix)) dipesan += Number(qty) || 0;
  }
  const stokFisik = Number(rows[0]?.stok) || 0;
  return { stokFisik, dipesan, stok: stokFisik - dipesan };
};

// ── Daftar dokumen Pre-DO ────────────────────────────────────────────
const listPreDO = async ({
  startDate = "",
  endDate = "",
  search = "",
  status = "all",
} = {}) => {
  await assertReady();
  const where = [];
  const params = [];

  if (startDate) {
    where.push("h.dot_tanggal >= ?");
    params.push(startDate);
  }
  if (endDate) {
    where.push("h.dot_tanggal <= ?");
    params.push(endDate);
  }
  const q = String(search).trim();
  if (q) {
    where.push("(h.dot_nomor LIKE ? OR h.dot_so_nomor LIKE ? OR c.cus_nama LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const st = String(status || "all").toLowerCase();
  if (st === "open") {
    where.push(
      "h.dot_isclosed = 0 AND IFNULL(h.dot_do_nomor, '') = ''",
    );
  } else if (st === "closed") {
    where.push(
      "(h.dot_isclosed = 1 OR IFNULL(h.dot_do_nomor, '') <> '')",
    );
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const [rows] = await db.query(
    `SELECT h.dot_nomor AS nomor,
            DATE_FORMAT(h.dot_tanggal, '%Y-%m-%d') AS tanggal,
            h.dot_so_nomor AS nomorSO,
            h.dot_cus_kode AS cusKode,
            c.cus_nama AS customer,
            h.dot_gdg_kode AS gudang,
            g.gdg_nama AS gudangNama,
            IF(h.dot_isclosed = 1 OR IFNULL(h.dot_do_nomor, '') <> '', 1, 0) AS isClosed,
            h.dot_do_nomor AS nomorDO,
            (SELECT COUNT(*) FROM tdo_dtl_tampung t
              WHERE t.dodt_tampung_nomor = h.dot_nomor) AS jumlahBaris,
            IFNULL((SELECT SUM(t.dodt_qty) FROM tdo_dtl_tampung t
                    WHERE t.dodt_tampung_nomor = h.dot_nomor), 0) AS totalQty
     FROM tdo_hdr_tampung h
     LEFT JOIN tcustomer c ON c.cus_kode = h.dot_cus_kode
     LEFT JOIN tgudang g ON g.gdg_kode = h.dot_gdg_kode
     ${whereSql}
     ORDER BY h.dot_tanggal DESC, h.dot_nomor DESC
     LIMIT 500`,
    params,
  );

  return rows.map((r) => ({
    nomor: r.nomor,
    tanggal: ymd(r.tanggal),
    nomorSO: r.nomorSO || "",
    cusKode: r.cusKode || "",
    customer: r.customer || "",
    gudang: r.gudang || "",
    gudangNama: r.gudangNama || "",
    isClosed: Number(r.isClosed) || 0,
    nomorDO: r.nomorDO || "",
    jumlahBaris: Number(r.jumlahBaris) || 0,
    totalQty: Number(r.totalQty) || 0,
  }));
};

// ── Detail dokumen Pre-DO untuk layar ubah ───────────────────────────
const getDetailForm = async (nomor) => {
  await assertReady();
  const [[h]] = await db.query(
    `SELECT h.dot_nomor AS nomor,
            DATE_FORMAT(h.dot_tanggal, '%Y-%m-%d') AS tanggal,
            h.dot_so_nomor AS nomorSO,
            h.dot_cus_kode AS cusKode,
            h.dot_shipaddress AS shipAddress,
            h.dot_memo AS memo,
            h.dot_gdg_kode AS gudang,
            h.dot_gdg_konsinyasi AS gudangKonsinyasi,
            IFNULL(h.dot_isecer, 0) AS isEcer,
            IFNULL(h.dot_isclosed, 0) AS isClosed,
            h.dot_do_nomor AS nomorDO,
            c.cus_nama AS customer,
            g.gdg_nama AS gudangNama,
            gk.gdg_nama AS gudangKonsinyasiNama
     FROM tdo_hdr_tampung h
     LEFT JOIN tcustomer c ON c.cus_kode = h.dot_cus_kode
     LEFT JOIN tgudang g ON g.gdg_kode = h.dot_gdg_kode
     LEFT JOIN tgudang gk ON gk.gdg_kode = h.dot_gdg_konsinyasi
     WHERE h.dot_nomor = ? LIMIT 1`,
    [nomor],
  );
  if (!h) throw new Error("Pre-DO tidak ditemukan.");

  const [detailRows] = await db.query(
    `SELECT t.dodt_brg_kode AS sku,
            b.brg_nama AS namaBarang,
            t.dodt_brg_satuan AS satuan,
            IFNULL(t.dodt_qty, 0) AS qty,
            DATE_FORMAT(t.dodt_tgl_expired, '%Y-%m-%d') AS expired,
            t.dodt_gdg_kode AS gudang,
            t.dodt_idbatch AS idBatch,
            IFNULL(t.dodt_status, 0) AS status,
            IFNULL(b.brg_isexpired, 0) AS isExpired,
            IFNULL(b.brg_iskonsinyasi, 0) AS isKonsinyasi
     FROM tdo_dtl_tampung t
     LEFT JOIN tbarang b ON b.brg_kode = t.dodt_brg_kode
     WHERE t.dodt_tampung_nomor = ?
     ORDER BY t.dodt_nourut ASC`,
    [nomor],
  );

  const sisa = await sisaPerSKU(h.nomorSO, nomor);
  const reservasi = await reservedPerKey(h.gudang, nomor);

  const detail = [];
  for (const r of detailRows) {
    const info = sisa.get(String(r.sku));
    const [stok] = await getBatchStokRow(
      r.sku,
      h.gudang,
      r.expired,
      reservasi,
      r.idBatch,
    );
    detail.push({
      sku: String(r.sku),
      namaBarang: r.namaBarang || "",
      satuan: r.satuan || "",
      qty: Number(r.qty) || 0,
      expired: ymd(r.expired),
      gudang: r.gudang || h.gudang,
      idBatch: r.idBatch || "",
      status: Number(r.status) || 0,
      isExpired: Number(r.isExpired) || 0,
      isKonsinyasi: Number(r.isKonsinyasi) || 0,
      stok: stok,
      sisaSKU: info ? info.sisa : 0,
    });
  }

  const locked = Number(h.isClosed) === 1 || !!h.nomorDO;
  return {
    nomor: h.nomor,
    tanggal: ymd(h.tanggal),
    nomorSO: h.nomorSO || "",
    cusKode: h.cusKode || "",
    customer: h.customer || "",
    shipAddress: h.shipAddress || "",
    memo: h.memo || "",
    gudang: h.gudang || "",
    gudangNama: h.gudangNama || "",
    gudangKonsinyasi: h.gudangKonsinyasi || "",
    gudangKonsinyasiNama: h.gudangKonsinyasiNama || "",
    isEcer: Number(h.isEcer) || 0,
    isClosed: Number(h.isClosed) || 0,
    nomorDO: h.nomorDO || "",
    locked,
    detail,
  };
};

// Stok fisik satu batch (tanpa query reservasi; peta reservasi sudah dimuat).
const getBatchStokRow = async (
  sku,
  gdgKode,
  expired,
  reservasi,
  idBatch = "",
) => {
  const tanpaED =
    String(expired || "").slice(0, 10) === EMPTY_EXPIRED || !expired;
  const params = [sku, gdgKode];
  let sqlBatch = "";
  if (!tanpaED) {
    sqlBatch += " AND mst_expired_date = ?";
    params.push(expired);
  }
  sqlBatch += " AND IFNULL(mst_idbatch, '') = ?";
  params.push(String(idBatch || "").trim().slice(0, 20));

  const [rows] = await db.query(
    `SELECT IFNULL(SUM(mst_stok_in - mst_stok_out), 0) AS stok
     FROM tmasterstok
     WHERE mst_brg_kode = ? AND mst_gdg_kode = ?
       ${tanpaED ? "AND IFNULL(YEAR(mst_expired_date), 0) < 1900" : ""}
       ${sqlBatch}`,
    params,
  );
  const key = kunciBaris(sku, gdgKode, expired, idBatch);
  const stokFisik = Number(rows[0]?.stok) || 0;
  const dipesan = reservasi.get(key) || 0;
  return [stokFisik - dipesan, stokFisik, dipesan];
};

// ── Cek periode tutup (jika tabelnya ada) ────────────────────────────
const cekTutupPeriode = async (tanggal) => {
  const d = new Date(`${String(tanggal).slice(0, 10)}T00:00:00`);
  if (isNaN(d.getTime())) return false;
  try {
    const [[row]] = await db.query(
      `SELECT 1 FROM ttutupperiode
       WHERE TUTUP_BULAN = ? AND TUTUP_TAHUN = ? LIMIT 1`,
      [d.getMonth() + 1, d.getFullYear()],
    );
    return !!row;
  } catch (e) {
    // Database lama mungkin belum punya ttutupperiode; jangan blok simpan.
    if (e.code === "ER_NO_SUCH_TABLE") return false;
    throw e;
  }
};

// ── Hitung ulang qty disiapkan per baris SO ──────────────────────────
// Dihitung dari seluruh detail Pre-DO untuk SO tersebut, bukan ditambah/
// dikurangi manual, supaya angka tidak melenceng saat dokumen diubah/dihapus.
const recomputeDisiapkan = async (conn, nomorSO) => {
  if (!nomorSO) return;

  await conn.query(
    `UPDATE tso_dtl d
     SET d.sod_qty_disiapkan = (
       SELECT IFNULL(SUM(t.dodt_qty), 0)
       FROM tdo_hdr_tampung h
       INNER JOIN tdo_dtl_tampung t ON t.dodt_tampung_nomor = h.dot_nomor
       WHERE h.dot_so_nomor = d.sod_so_nomor
         AND t.dodt_brg_kode = d.sod_brg_kode
     )
     WHERE d.sod_so_nomor = ?`,
    [nomorSO],
  );

  await conn.query(
    `UPDATE tso_hdr so
     SET so.so_isdisiapkan = CASE
       WHEN EXISTS (SELECT 1 FROM tso_dtl d WHERE d.sod_so_nomor = so.so_nomor)
        AND NOT EXISTS (
          SELECT 1 FROM tso_dtl d
          WHERE d.sod_so_nomor = so.so_nomor
            AND IFNULL(d.sod_qty, 0) > IFNULL(d.sod_qty_disiapkan, 0)
        )
       THEN 1 ELSE 0 END
     WHERE so.so_nomor = ?`,
    [nomorSO],
  );
};

// ── Simpan dokumen ───────────────────────────────────────────────────
const saveData = async (payload, user) => {
  await assertReady();
  const {
    isEdit = false,
    nomor = "",
    tanggal,
    nomorSO,
    cusKode = "",
    shipAddress = "",
    memo = "",
    gdgKode,
    gdgKonsinyasi = "",
    isEcer,
    detail,
  } = payload || {};

  if (!tanggal) throw new Error("Tanggal wajib diisi.");
  if (!nomorSO) throw new Error("SO wajib dipilih.");
  if (!gdgKode) throw new Error("Gudang wajib dipilih.");
  if (!Array.isArray(detail) || !detail.length) {
    throw new Error("Belum ada barang yang disiapkan.");
  }
  if (await cekTutupPeriode(tanggal)) {
    throw new Error("Periode ini sudah di tutup.");
  }

  // Kunci SO sebelum menulis. Kalau lock sudah dipegang user lain, simpan
  // ditolak supaya dua orang tidak mengubah SO yang sama bersamaan.
  await acquireLock(nomorSO, user, !!isEdit);

  const conn = await db.getConnection();
  await conn.beginTransaction();

  try {
    // ── Header SO sebagai sumber customer & jenis pajak ──
    const [[so]] = await conn.query(
      `SELECT so_nomor, so_istax, so_isecer, so_cus_kode, so_shipaddress,
              IFNULL(so_isclosed, 0) AS so_isclosed
       FROM tso_hdr WHERE so_nomor = ? FOR UPDATE`,
      [nomorSO],
    );
    if (!so) throw new Error("SO tidak ditemukan.");
    if (Number(so.so_isclosed) === 1) throw new Error("SO sudah ditutup.");

    const cusFinal = cusKode || so.so_cus_kode || "";
    const ecerFinal = isEcer === undefined || isEcer === null
      ? Number(so.so_isecer) || 0
      : Number(isEcer) || 0;
    // Kolom tujuan hanya VARCHAR(100); alamat SO bisa lebih panjang.
    const shipFinal = String(shipAddress || "").slice(0, 100);

    // ── Header Pre-DO ──
    let actualNomor = String(nomor || "");
    let soLama = "";

    if (isEdit) {
      const [[lama]] = await conn.query(
        `SELECT dot_so_nomor, dot_isclosed, dot_do_nomor
         FROM tdo_hdr_tampung WHERE dot_nomor = ? FOR UPDATE`,
        [actualNomor],
      );
      if (!lama) throw new Error("Pre-DO tidak ditemukan.");
      if (Number(lama.dot_isclosed) === 1 || lama.dot_do_nomor) {
        throw new Error(
          "Pre-DO ini sudah dibuatkan DO, tidak dapat diubah.",
        );
      }
      soLama = lama.dot_so_nomor || "";
      if (soLama && soLama !== nomorSO) {
        throw new Error("SO tidak dapat diubah saat mengubah Pre-DO.");
      }

      // Prefix bulan pada nomor tidak boleh berubah saat tanggal diedit.
      const secondDot = actualNomor.indexOf(
        ".",
        actualNomor.indexOf(".") + 1,
      );
      const prefixPart = actualNomor
        .slice(0, secondDot + 1)
        .replace(/\d{4}\.$/, "");
      const newPrefix = `${prefixPart}${prefixBulan(tanggal)}.`;
      if (actualNomor.slice(0, secondDot + 1) !== newPrefix) {
        throw new Error("Perubahan tanggal tidak bisa beda bulan dan tahun.");
      }
    } else {
      actualNomor = await getMaxNomor(
        tanggal,
        Number(so.so_istax) || 0,
        user?.cabang || "01",
        nomorSO,
      );
    }

    // ── Batas qty per SKU = sisa SO di luar dokumen ini ──
    const sisa = await sisaPerSKU(nomorSO, isEdit ? actualNomor : "", conn);
    const totalPerSKU = new Map();

    const baris = new Map();
    for (const d of detail) {
      const sku = String(d?.brgKode ?? d?.sku ?? "").trim();
      const qty = Number(d?.qty) || 0;
      if (!sku || sku === "0" || qty <= 0) continue;
      // Satu Pre-DO memakai satu gudang (mengikuti header), sama seperti DO.
      const gudang = String(gdgKode).trim();
      const expired = expiredOrZero(d?.expired);
      const idBatch = String(d?.idBatch || "").trim().slice(0, 20);
      const key = kunciBaris(sku, gudang, expired, idBatch);
      const ada = baris.get(key);
      if (ada) {
        ada.qty += qty;
      } else {
        baris.set(key, {
          sku,
          satuan: String(d?.satuan || "").slice(0, 10),
          qty,
          expired,
          gudang,
          idBatch,
          status: Number(d?.status) || 0,
        });
      }
      totalPerSKU.set(sku, (totalPerSKU.get(sku) || 0) + qty);
    }

    if (!baris.size) throw new Error("Belum ada barang yang disiapkan.");

    const gdgKonsiFinal =
      String(gdgKonsinyasi || "").trim().slice(0, 10) || null;
    const [konsiRows] = await conn.query(
      `SELECT brg_kode FROM tbarang
       WHERE brg_kode IN (?) AND IFNULL(brg_iskonsinyasi, 0) = 1
       LIMIT 1`,
      [[...totalPerSKU.keys()]],
    );
    if (konsiRows.length && !gdgKonsiFinal) {
      throw new Error("Gudang konsinyasi wajib dipilih.");
    }
    if (gdgKonsiFinal) {
      const [[gdgKonsi]] = await conn.query(
        `SELECT gdg_kode FROM tgudang
         WHERE gdg_kode = ? AND IFNULL(gdg_iskonsinyasi, 0) = 1
         LIMIT 1`,
        [gdgKonsiFinal],
      );
      if (!gdgKonsi) throw new Error("Gudang konsinyasi tidak valid.");
    }

    for (const [sku, total] of totalPerSKU) {
      const info = sisa.get(sku);
      if (!info) {
        throw new Error(`SKU ${sku} tidak ada di SO ini.`);
      }
      if (total > info.sisa) {
        throw new Error(`Qty SKU ${sku} melebihi sisa SO (${info.sisa}).`);
      }
    }

    // Stok fisik sengaja TIDAK divalidasi di sini. Pre-DO hanya mencatat
    // rencana penyiapan; pemeriksaan stok dilakukan saat DO dibuat (fase 2).

    // ── Tulis header ──
    if (isEdit) {
      await conn.query(
        `UPDATE tdo_hdr_tampung SET
           dot_tanggal = ?, dot_cus_kode = ?, dot_shipaddress = ?,
           dot_memo = ?, dot_gdg_kode = ?, dot_gdg_konsinyasi = ?, dot_isecer = ?,
           date_modified = NOW(), user_modified = ?
         WHERE dot_nomor = ?`,
        [
          tanggal,
          cusFinal,
          shipFinal,
          String(memo || "").slice(0, 100),
          gdgKode,
          gdgKonsiFinal,
          ecerFinal,
          user?.kode || "",
          actualNomor,
        ],
      );
    } else {
      await conn.query(
        `INSERT INTO tdo_hdr_tampung
           (dot_nomor, dot_tanggal, dot_so_nomor, dot_cus_kode, dot_shipaddress,
            dot_memo, dot_gdg_kode, dot_gdg_konsinyasi, dot_isecer, dot_isclosed, dot_do_nomor,
            date_create, user_create)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NOW(), ?)`,
        [
          actualNomor,
          tanggal,
          nomorSO,
          cusFinal,
          shipFinal,
          String(memo || "").slice(0, 100),
          gdgKode,
          gdgKonsiFinal,
          ecerFinal,
          user?.kode || "",
        ],
      );
    }

    // ── Tulis detail (hapus lalu insert, sama seperti DO) ──
    await conn.query(
      `DELETE FROM tdo_dtl_tampung WHERE dodt_tampung_nomor = ?`,
      [actualNomor],
    );

    let nourut = 1;
    for (const r of baris.values()) {
      await conn.query(
        `INSERT INTO tdo_dtl_tampung
           (dodt_tampung_nomor, dodt_brg_kode, dodt_brg_satuan, dodt_qty,
            dodt_tgl_expired, dodt_nourut, dodt_status, dodt_gdg_kode, dodt_idbatch)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          actualNomor,
          r.sku,
          r.satuan,
          r.qty,
          r.expired,
          nourut,
          r.status,
          r.gudang,
          r.idBatch,
        ],
      );
      nourut++;
    }

    // ── Hitung ulang SO yang terdampak ──
    await recomputeDisiapkan(conn, nomorSO);
    if (soLama && soLama !== nomorSO) {
      await recomputeDisiapkan(conn, soLama);
    }

    await conn.commit();

    // Dokumen sudah tersimpan: lepas lock supaya SO (jika masih ada sisa qty)
    // bisa dipilih user lain. Kegagalan release tidak membatalkan simpan.
    try {
      await releaseLock(nomorSO, user);
    } catch {
      // Lock akan hilang sendiri setelah TTL.
    }

    return { nomor: actualNomor, nomorSO };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
};

// ── Hapus dokumen ────────────────────────────────────────────────────
const deleteData = async (nomor, user) => {
  await assertReady();
  if (!nomor) throw new Error("Nomor Pre-DO wajib diisi.");

  // Ambil SO lebih dulu untuk lock. Lock mencegah user lain mengedit SO yang
  // sama saat dokumen sedang dihapus.
  const [[awal]] = await db.query(
    `SELECT dot_so_nomor, dot_isclosed, dot_do_nomor
     FROM tdo_hdr_tampung WHERE dot_nomor = ? LIMIT 1`,
    [nomor],
  );
  if (!awal) throw new Error("Pre-DO tidak ditemukan.");
  if (Number(awal.dot_isclosed) === 1 || awal.dot_do_nomor) {
    throw new Error(
      "Pre-DO ini sudah dibuatkan DO, tidak dapat dihapus.",
    );
  }
  const nomorSO = awal.dot_so_nomor || "";
  await acquireLock(nomorSO, user, true);

  const conn = await db.getConnection();
  await conn.beginTransaction();

  try {
    const [[h]] = await conn.query(
      `SELECT dot_tanggal, dot_so_nomor, dot_isclosed, dot_do_nomor
       FROM tdo_hdr_tampung WHERE dot_nomor = ? FOR UPDATE`,
      [nomor],
    );
    if (!h) throw new Error("Pre-DO tidak ditemukan.");
    if (Number(h.dot_isclosed) === 1 || h.dot_do_nomor) {
      throw new Error(
        "Pre-DO ini sudah dibuatkan DO, tidak dapat dihapus.",
      );
    }
    if (h.dot_tanggal && (await cekTutupPeriode(h.dot_tanggal))) {
      throw new Error("Periode ini sudah di tutup.");
    }

    await conn.query(
      `DELETE FROM tdo_dtl_tampung WHERE dodt_tampung_nomor = ?`,
      [nomor],
    );
    await conn.query(`DELETE FROM tdo_hdr_tampung WHERE dot_nomor = ?`, [
      nomor,
    ]);

    await recomputeDisiapkan(conn, h.dot_so_nomor);

    await conn.commit();
    return { nomor, nomorSO: h.dot_so_nomor || "", user: user?.kode || "" };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
    try {
      await releaseLock(nomorSO, user);
    } catch {
      // Lock akan hilang sendiri setelah TTL.
    }
  }
};

module.exports = {
  assertReady,
  getMaxNomor,
  getGudang,
  acquireLock,
  heartbeatLock,
  releaseLock,
  listLocks,
  searchSO,
  getSO,
  getBatch,
  getStok,
  listPreDO,
  getDetailForm,
  saveData,
  deleteData,
  sisaPerSKU,
  recomputeDisiapkan,
};
