// services/pembelian/preReceiptService.js
//
// Pre-Penerimaan = input checker gudang di mobile StokOpname sebelum admin
// membuat BPB di BSMPusat. Data disimpan di tbpb_hdr_tampung /
// tbpb_dtl_tampung dan TIDAK menyentuh stok, tpo_dtl.pod_qty_terima, maupun
// tabel tbpb_* milik BSMPusat.
//
// Qty yang bisa diterima:
//   sisa PO          = pod_qty - pod_qty_terima
//   pre-receipt lain = dokumen Pre-Penerimaan lain yang belum jadi BPB
//   sisa tersedia    = sisa PO - pre-receipt lain
//
// Saat mengubah satu dokumen, qty dokumen itu sendiri tidak dihitung sebagai
// pre-receipt lain supaya qty lama bisa dipertahankan.
const db = require("../../config/database");
const { ymd, expiredOrZero } = require("../../utils/date");

const EMPTY_EXPIRED = "1899-12-30";
const databasePusat = () =>
  String(process.env.DB_NAME || "bsm").trim().toLowerCase();

// Lock pemilihan PO. Lock dianggap aktif selama heartbeat belum lebih tua dari
// TTL; FE mengirim heartbeat tiap 30 detik.
const LOCK_TTL_SECONDS = 120;
const LOCK_HEARTBEAT_SECONDS = 30;

// Guard ketersediaan skema. Hanya database Pusat (`bsm`) yang boleh memakai
// menu ini; cabang lain mendapat 503 yang bisa dibaca operator.
const readyCache = new Map(); // database -> { ok, until }
const READY_TTL_MS = 10 * 60 * 1000;
const NOT_READY_TTL_MS = 60 * 1000;

function preReceiptError(message, status = 400, code = "", extra = {}) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  Object.assign(e, extra);
  return e;
}

function notReadyError() {
  const e = new Error("Pre-Penerimaan belum tersedia di database ini.");
  e.code = "PRE_RECEIPT_NOT_READY";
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
    `SELECT DATABASE() AS db,
       (SELECT COUNT(*) FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tbpb_hdr_tampung') AS tbl_hdr,
       (SELECT COUNT(*) FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tbpb_dtl_tampung') AS tbl_dtl,
       (SELECT COUNT(*) FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'tbpb_pre_lock') AS tbl_lock`,
  );

  const ok =
    String(row?.db || "").toLowerCase() === databasePusat() &&
    Number(row?.tbl_hdr) > 0 &&
    Number(row?.tbl_dtl) > 0 &&
    Number(row?.tbl_lock) > 0;

  readyCache.set(database, {
    ok,
    until: now + (ok ? READY_TTL_MS : NOT_READY_TTL_MS),
  });
  if (!ok) throw notReadyError();
}

// ── Util kecil ───────────────────────────────────────────────────────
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

const normalBatch = (value) =>
  String(value || "").trim().slice(0, 20).toUpperCase();

// Key baris Pre-Penerimaan mengikuti PK tbpb_dtl_tampung:
// SKU + ED + batch + kondisi + status. Kondisi/status ikut supaya satu batch
// boleh dipecah menjadi Baik-Terima dan Rusak-Retur.
const kunciBaris = (sku, expired, idBatch, kondisi, status2) =>
  `${sku}|${kunciExpired(expired)}|${normalBatch(idBatch)}|${kondisi}|${status2}`;

const normalKondisi = (value) => {
  const v = String(value || "").trim();
  return v === "Rusak" ? "Rusak" : "Baik";
};

const normalStatus2 = (value) => {
  const v = String(value || "").trim();
  return v === "Retur" ? "Retur" : "Terima";
};

// ── Nomor otomatis PRI ───────────────────────────────────────────────
// Format PRI.yymm.####, seri mengikuti BPB RI:
//   pajak      : 0001, 0002, ... (mulai 10000 + n + 1)
//   non-pajak  : 5001, 5002, ... (mulai 15000 + n + 1)
const generateNomor = async (conn, tanggal, isTax) => {
  const prefix = `PRI.${prefixBulan(tanggal)}.`;
  const useNonTax = !isTax;
  // Delphi memakai 4 digit terakhir untuk pajak dan 3 digit terakhir untuk
  // non-pajak. Angka 5 di depan adalah hasil 15000 + n + 1, bukan urutan.
  const digits = useNonTax ? 3 : 4;
  const [[row]] = await conn.query(
    `SELECT MAX(CAST(RIGHT(h.pbh_nomor, ${digits}) AS UNSIGNED)) AS max_urut
     FROM tbpb_hdr_tampung h
     INNER JOIN tpo_hdr p ON p.po_nomor = h.pbh_po_nomor
     WHERE h.pbh_nomor LIKE ? AND p.po_istax = ?`,
    [`${prefix}%`, useNonTax ? 0 : 1],
  );
  const start = useNonTax ? 15000 : 10000;
  const urut = start + (Number(row?.max_urut) || 0) + 1;
  return `${prefix}${String(urut).padStart(4, "0").slice(-4)}`;
};

const getMaxNomor = async (tanggal, isTax, poNomor = "") => {
  await assertReady();
  if (!tanggal) throw new Error("Tanggal wajib diisi.");

  let tax = Number(isTax);
  if (!Number.isFinite(tax) || (tax !== 0 && tax !== 1)) {
    if (!poNomor) throw new Error("PO wajib untuk menentukan jenis pajak.");
    const [[po]] = await db.query(
      `SELECT po_istax FROM tpo_hdr WHERE po_nomor = ? LIMIT 1`,
      [poNomor],
    );
    tax = po ? Number(po.po_istax) || 0 : 1;
  }

  return generateNomor(db, tanggal, tax === 1);
};

// ── Lookup gudang ────────────────────────────────────────────────────
const getGudang = async (search = "") => {
  await assertReady();
  const q = `%${String(search).trim()}%`;
  const [rows] = await db.query(
    `SELECT gdg_kode AS kode, gdg_nama AS nama
     FROM tgudang
     WHERE gdg_nama LIKE ? OR gdg_kode LIKE ?
     ORDER BY gdg_nama LIMIT 100`,
    [q, q],
  );
  return rows;
};

// ── Sisa PO per SKU ──────────────────────────────────────────────────
// Mengembalikan Map SKU -> { qty, terima, pending, sisa }.
// pending = total pre-receipt lain yang belum jadi BPB (dokumen yang sedang
// diedit dikecualikan lewat excludeNomor).
const sisaPerSKU = async (poNomor, excludeNomor = "", executor = db) => {
  const peta = new Map();
  if (!poNomor) return peta;

  const [poRows] = await executor.query(
    `SELECT d.pod_brg_kode AS sku,
            IFNULL(SUM(IFNULL(d.pod_qty, 0)), 0) AS qty,
            IFNULL(SUM(IFNULL(d.pod_qty_terima, 0)), 0) AS terima
     FROM tpo_dtl d
     WHERE d.pod_po_nomor = ? AND IFNULL(d.pod_isclosed, 0) = 0
     GROUP BY d.pod_brg_kode`,
    [poNomor],
  );

  const [pendingRows] = await executor.query(
    `SELECT t.pbd_brg_kode AS sku,
            IFNULL(SUM(t.pbd_qty), 0) AS qty
     FROM tbpb_hdr_tampung h
     INNER JOIN tbpb_dtl_tampung t ON t.pbd_nomor = h.pbh_nomor
     WHERE h.pbh_po_nomor = ?
       AND IFNULL(h.pbh_isclosed, 0) = 0
       AND IFNULL(h.pbh_bpb_nomor, '') = ''
       AND (? = '' OR h.pbh_nomor <> ?)
     GROUP BY t.pbd_brg_kode`,
    [poNomor, excludeNomor || "", excludeNomor || ""],
  );

  const pending = new Map();
  for (const r of pendingRows) {
    pending.set(String(r.sku), Number(r.qty) || 0);
  }

  for (const r of poRows) {
    const sku = String(r.sku);
    const qty = Number(r.qty) || 0;
    const terima = Number(r.terima) || 0;
    const lain = pending.get(sku) || 0;
    peta.set(sku, {
      qty,
      terima,
      pending: lain,
      sisa: Math.max(0, qty - terima - lain),
    });
  }
  return peta;
};

// ── Lock pemilihan PO ────────────────────────────────────────────────
const cleanupLocks = async (executor = db) => {
  await executor.query(
    `DELETE FROM tbpb_pre_lock
     WHERE ppl_heartbeat < DATE_SUB(NOW(), INTERVAL ${LOCK_TTL_SECONDS} SECOND)`,
  );
};

const getLockOwner = async (poNomor) => {
  const [[row]] = await db.query(
    `SELECT l.ppl_user_kode AS userKode,
            IFNULL(u.USER_NAMA, l.ppl_user_kode) AS userName,
            l.ppl_heartbeat AS heartbeat
     FROM tbpb_pre_lock l
     LEFT JOIN tuser u ON u.USER_KODE = l.ppl_user_kode
     WHERE l.ppl_po_nomor = ? LIMIT 1`,
    [poNomor],
  );
  return row || null;
};

const acquireLock = async (poNomor, user, isEdit = false) => {
  await assertReady();
  const nomor = String(poNomor || "").trim();
  const kode = String(user?.kode || "").trim();
  if (!nomor) throw preReceiptError("PO wajib dipilih.");
  if (!kode) throw preReceiptError("User tidak dikenal.", 401);

  // Saat mengubah dokumen, PO boleh sudah tidak punya sisa di luar dokumen
  // ini; qty dokumen sendiri tetap boleh dipertahankan.
  const [[po]] = await db.query(
    `SELECT po_nomor, IFNULL(po_isclosed, 0) AS isClosed
     FROM tpo_hdr WHERE po_nomor = ? LIMIT 1`,
    [nomor],
  );
  if (!po) throw preReceiptError("PO tidak ditemukan.", 404);
  if (!isEdit && Number(po.isClosed) === 1) {
    throw preReceiptError("PO sudah ditutup.", 409, "PRE_RECEIPT_PO_DONE");
  }

  if (!isEdit) {
    const sisa = await sisaPerSKU(nomor);
    const total = [...sisa.values()].reduce((sum, r) => sum + r.sisa, 0);
    if (total <= 0) {
      throw preReceiptError(
        "PO ini sudah tidak punya sisa yang bisa diterima.",
        409,
        "PRE_RECEIPT_PO_DONE",
      );
    }
  }

  await cleanupLocks();

  // INSERT IGNORE + SELECT membuat pengambilan lock atomik: hanya satu user
  // yang berhasil memasukkan baris, user lain melihat pemiliknya.
  for (let attempt = 0; attempt < 2; attempt++) {
    const [res] = await db.query(
      `INSERT IGNORE INTO tbpb_pre_lock
         (ppl_po_nomor, ppl_user_kode, ppl_heartbeat, ppl_created)
       VALUES (?, ?, NOW(), NOW())`,
      [nomor, kode],
    );
    if (Number(res.affectedRows) > 0) {
      return {
        poNomor: nomor,
        userKode: kode,
        userName: user?.nama || kode,
        expiresIn: LOCK_TTL_SECONDS,
        heartbeatSeconds: LOCK_HEARTBEAT_SECONDS,
      };
    }

    const owner = await getLockOwner(nomor);
    // Lock dilepas di antara INSERT dan SELECT: coba sekali lagi.
    if (!owner) continue;
    if (String(owner.userKode) !== kode) {
      throw preReceiptError(
        `PO ${nomor} sedang diproses oleh ${owner.userName}.`,
        409,
        "PRE_RECEIPT_LOCKED",
        { lockedBy: String(owner.userKode), lockedByName: owner.userName },
      );
    }

    await db.query(
      `UPDATE tbpb_pre_lock SET ppl_heartbeat = NOW()
       WHERE ppl_po_nomor = ? AND ppl_user_kode = ?`,
      [nomor, kode],
    );
    return {
      poNomor: nomor,
      userKode: kode,
      userName: user?.nama || kode,
      expiresIn: LOCK_TTL_SECONDS,
      heartbeatSeconds: LOCK_HEARTBEAT_SECONDS,
    };
  }

  throw preReceiptError(
    "Gagal mengunci PO. Coba lagi.",
    409,
    "PRE_RECEIPT_LOCK_RETRY",
  );
};

const heartbeatLock = async (poNomor, user) => {
  await assertReady();
  const nomor = String(poNomor || "").trim();
  const kode = String(user?.kode || "").trim();
  if (!nomor) throw preReceiptError("PO wajib dipilih.");
  if (!kode) throw preReceiptError("User tidak dikenal.", 401);

  await cleanupLocks();
  const owner = await getLockOwner(nomor);

  // Lock hilang karena kedaluwarsa dan belum diambil siapa pun: ambil ulang.
  if (!owner) return acquireLock(nomor, user, true);
  if (String(owner.userKode) !== kode) {
    throw preReceiptError(
      `PO ${nomor} sudah diambil oleh ${owner.userName}.`,
      409,
      "PRE_RECEIPT_LOCK_LOST",
      { lockedBy: String(owner.userKode), lockedByName: owner.userName },
    );
  }

  await db.query(
    `UPDATE tbpb_pre_lock SET ppl_heartbeat = NOW()
     WHERE ppl_po_nomor = ? AND ppl_user_kode = ?`,
    [nomor, kode],
  );
  return {
    poNomor: nomor,
    userKode: kode,
    expiresIn: LOCK_TTL_SECONDS,
    heartbeatSeconds: LOCK_HEARTBEAT_SECONDS,
  };
};

const releaseLock = async (poNomor, user) => {
  await assertReady();
  const nomor = String(poNomor || "").trim();
  const kode = String(user?.kode || "").trim();
  if (!nomor || !kode) return { poNomor: nomor, released: false };

  const [res] = await db.query(
    `DELETE FROM tbpb_pre_lock
     WHERE ppl_po_nomor = ? AND ppl_user_kode = ?`,
    [nomor, kode],
  );
  return { poNomor: nomor, released: Number(res.affectedRows) > 0 };
};

const listLocks = async () => {
  await assertReady();
  await cleanupLocks();
  const [rows] = await db.query(
    `SELECT l.ppl_po_nomor AS poNomor,
            l.ppl_user_kode AS userKode,
            IFNULL(u.USER_NAMA, l.ppl_user_kode) AS userName,
            DATE_FORMAT(l.ppl_heartbeat, '%Y-%m-%d %H:%i:%s') AS heartbeat,
            TIMESTAMPDIFF(SECOND, l.ppl_heartbeat, NOW()) AS ageSeconds
     FROM tbpb_pre_lock l
     LEFT JOIN tuser u ON u.USER_KODE = l.ppl_user_kode
     ORDER BY l.ppl_heartbeat ASC`,
  );
  return rows.map((r) => ({
    poNomor: String(r.poNomor || ""),
    userKode: String(r.userKode || ""),
    userName: r.userName || String(r.userKode || ""),
    heartbeat: r.heartbeat || "",
    ageSeconds: Number(r.ageSeconds) || 0,
  }));
};

// ── Daftar PO terbuka ────────────────────────────────────────────────
const PO_PER_PAGE_DEFAULT = 25;
const PO_PER_PAGE_MAX = 100;

const searchPO = async ({
  search = "",
  page = 1,
  perPage = PO_PER_PAGE_DEFAULT,
  userKode = "",
} = {}) => {
  await assertReady();
  await cleanupLocks();
  const q = String(search).trim();
  const size = Math.min(
    Math.max(Number(perPage) || PO_PER_PAGE_DEFAULT, 1),
    PO_PER_PAGE_MAX,
  );
  const current = Math.max(Number(page) || 1, 1);
  const offset = (current - 1) * size;

  const where = [
    "IFNULL(h.po_isclosed, 0) = 0",
    "(x.sisaQty - IFNULL(p.pendingQty, 0)) > 0",
  ];
  const params = [];
  if (q) {
    where.push("(h.po_nomor LIKE ? OR s.sup_nama LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }
  if (userKode) {
    // PO yang sedang dibuka user lain disembunyikan. Lock kedaluwarsa tidak
    // ikut menyembunyikan karena syarat heartbeat di bawah.
    where.push(
      `NOT EXISTS (
         SELECT 1 FROM tbpb_pre_lock l
         WHERE l.ppl_po_nomor = h.po_nomor
           AND l.ppl_user_kode <> ?
           AND l.ppl_heartbeat >= DATE_SUB(NOW(), INTERVAL ${LOCK_TTL_SECONDS} SECOND)
       )`,
    );
    params.push(String(userKode));
  }

  const fromSql = `
    FROM tpo_hdr h
    LEFT JOIN tsupplier s ON s.sup_kode = h.po_sup_kode
    INNER JOIN (
      SELECT pod_po_nomor AS po,
             COUNT(*) AS jumlahBaris,
             SUM(IFNULL(pod_qty, 0) - IFNULL(pod_qty_terima, 0)) AS sisaQty
      FROM tpo_dtl
      WHERE IFNULL(pod_isclosed, 0) = 0
        AND IFNULL(pod_qty, 0) - IFNULL(pod_qty_terima, 0) > 0
      GROUP BY pod_po_nomor
    ) x ON x.po = h.po_nomor
    LEFT JOIN (
      SELECT hh.pbh_po_nomor AS po, SUM(tt.pbd_qty) AS pendingQty
      FROM tbpb_hdr_tampung hh
      INNER JOIN tbpb_dtl_tampung tt ON tt.pbd_nomor = hh.pbh_nomor
      WHERE IFNULL(hh.pbh_isclosed, 0) = 0
        AND IFNULL(hh.pbh_bpb_nomor, '') = ''
      GROUP BY hh.pbh_po_nomor
    ) p ON p.po = h.po_nomor`;
  const whereSql = where.join(" AND ");

  let total = null;
  if (current === 1) {
    const [[row]] = await db.query(
      `SELECT COUNT(*) AS total ${fromSql} WHERE ${whereSql}`,
      params,
    );
    total = Number(row?.total) || 0;
  }

  const [rows] = await db.query(
    `SELECT h.po_nomor AS nomor,
            DATE_FORMAT(h.po_tanggal, '%Y-%m-%d') AS tanggal,
            h.po_sup_kode AS supKode,
            s.sup_nama AS supplier,
            IFNULL(h.po_istax, 0) AS isTax,
            x.jumlahBaris AS jumlahBaris,
            x.sisaQty - IFNULL(p.pendingQty, 0) AS sisaQty
     ${fromSql}
     WHERE ${whereSql}
     ORDER BY h.po_tanggal DESC, h.po_nomor DESC
     LIMIT ? OFFSET ?`,
    [...params, size + 1, offset],
  );

  return {
    items: rows.slice(0, size).map((r) => ({
      nomor: r.nomor,
      tanggal: ymd(r.tanggal),
      supKode: r.supKode || "",
      supplier: r.supplier || "",
      isTax: Number(r.isTax) || 0,
      jumlahBaris: Number(r.jumlahBaris) || 0,
      sisaQty: Number(r.sisaQty) || 0,
    })),
    total,
    page: current,
    perPage: size,
    hasNext: rows.length > size,
  };
};

// ── Header + baris PO ────────────────────────────────────────────────
const getPO = async (poNomor, nomorPPB = "") => {
  await assertReady();
  const [[h]] = await db.query(
    `SELECT po.po_nomor AS nomor,
            DATE_FORMAT(po.po_tanggal, '%Y-%m-%d') AS tanggal,
            po.po_sup_kode AS supKode,
            po.po_memo AS memo,
            IFNULL(po.po_istax, 0) AS isTax,
            IFNULL(po.po_isclosed, 0) AS isClosed,
            s.sup_nama AS supplier,
            s.sup_alamat AS alamat
     FROM tpo_hdr po
     LEFT JOIN tsupplier s ON s.sup_kode = po.po_sup_kode
     WHERE po.po_nomor = ? LIMIT 1`,
    [poNomor],
  );
  if (!h) throw preReceiptError("PO tidak ditemukan.", 404);

  const [detailRows] = await db.query(
    `SELECT d.pod_brg_kode AS sku,
            b.brg_nama AS namaBarang,
            MAX(d.pod_brg_satuan) AS satuan,
            IFNULL(SUM(IFNULL(d.pod_qty, 0)), 0) AS qty,
            IFNULL(SUM(IFNULL(d.pod_qty_terima, 0)), 0) AS qtyTerima,
            IFNULL(b.brg_isexpired, 0) AS isExpired
     FROM tpo_dtl d
     LEFT JOIN tbarang b ON b.brg_kode = d.pod_brg_kode
     WHERE d.pod_po_nomor = ? AND IFNULL(d.pod_isclosed, 0) = 0
     GROUP BY d.pod_brg_kode, b.brg_nama, b.brg_isexpired
     ORDER BY MIN(d.pod_nourut) ASC, b.brg_nama ASC`,
    [poNomor],
  );

  const [docs] = await db.query(
    `SELECT h.pbh_nomor AS nomor,
            DATE_FORMAT(h.pbh_tanggal, '%Y-%m-%d') AS tanggal,
            h.pbh_gdg_kode AS gudang,
            IF(h.pbh_isclosed = 1 OR IFNULL(h.pbh_bpb_nomor, '') <> '', 1, 0) AS isClosed,
            h.pbh_bpb_nomor AS nomorBPB,
            IFNULL((SELECT SUM(t.pbd_qty) FROM tbpb_dtl_tampung t
                    WHERE t.pbd_nomor = h.pbh_nomor), 0) AS totalQty
     FROM tbpb_hdr_tampung h
     WHERE h.pbh_po_nomor = ?
     ORDER BY h.pbh_tanggal ASC, h.pbh_nomor ASC`,
    [poNomor],
  );

  // Saat mengubah satu dokumen, qty dokumen itu sendiri tidak dihitung sebagai
  // pre-receipt lain supaya qty lama bisa dipertahankan.
  const sisa = await sisaPerSKU(poNomor, nomorPPB);

  return {
    nomor: h.nomor,
    tanggal: ymd(h.tanggal),
    supKode: h.supKode || "",
    supplier: h.supplier || "",
    alamat: h.alamat || "",
    memo: h.memo || "",
    isTax: Number(h.isTax) || 0,
    isClosed: Number(h.isClosed) || 0,
    detail: detailRows.map((r) => {
      const info = sisa.get(String(r.sku));
      return {
        sku: String(r.sku),
        namaBarang: r.namaBarang || "",
        satuan: r.satuan || "",
        qty: Number(r.qty) || 0,
        qtyTerima: Number(r.qtyTerima) || 0,
        pending: info ? info.pending : 0,
        sisa: info ? info.sisa : 0,
        isExpired: Number(r.isExpired) || 0,
      };
    }),
    dokumen: docs.map((d) => ({
      nomor: d.nomor,
      tanggal: ymd(d.tanggal),
      gudang: d.gudang || "",
      isClosed: Number(d.isClosed) || 0,
      nomorBPB: d.nomorBPB || "",
      totalQty: Number(d.totalQty) || 0,
    })),
  };
};

// ── Batch stok + riwayat ED/batch ────────────────────────────────────
// Stok hanya info; Pre-Penerimaan tidak memblokir qty berdasarkan stok.
const getBatch = async (sku, gdgKode, nomorPPB = "") => {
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

  // Pre-receipt lain yang masih menunggu BPB (dokumen yang sedang diubah
  // dikecualikan).
  const [pendingRows] = await db.query(
    `SELECT DATE_FORMAT(t.pbd_tgl_expired, '%Y-%m-%d') AS expired,
            IFNULL(YEAR(t.pbd_tgl_expired), 0) < 1900 AS noExpired,
            IFNULL(t.pbd_idbatch, '') AS idBatch,
            IFNULL(SUM(t.pbd_qty), 0) AS qty
     FROM tbpb_hdr_tampung h
     INNER JOIN tbpb_dtl_tampung t ON t.pbd_nomor = h.pbh_nomor
     WHERE t.pbd_brg_kode = ? AND h.pbh_gdg_kode = ?
       AND IFNULL(h.pbh_isclosed, 0) = 0
       AND IFNULL(h.pbh_bpb_nomor, '') = ''
       AND (? = '' OR h.pbh_nomor <> ?)
     GROUP BY t.pbd_tgl_expired, IFNULL(t.pbd_idbatch, '')`,
    [sku, gdgKode, nomorPPB || "", nomorPPB || ""],
  );

  const reservasi = new Map();
  for (const r of pendingRows) {
    const expired = Number(r.noExpired) ? "0" : ymd(r.expired);
    const key = `${kunciExpired(expired)}|${normalBatch(r.idBatch)}`;
    reservasi.set(key, (reservasi.get(key) || 0) + (Number(r.qty) || 0));
  }

  // Tanggal nol bisa tersimpan lebih dari satu nilai (mis. NULL dan
  // 1899-12-30). Semua nilai itu berarti "tanpa ED", tetapi batch tetap
  // dipisah supaya operator bisa memilih batch yang benar.
  const perKunci = new Map();
  for (const r of rows) {
    const expired = Number(r.noExpired) ? EMPTY_EXPIRED : ymd(r.expired);
    const idBatch = String(r.idBatch || "").trim().slice(0, 20);
    const key = `${kunciExpired(expired)}|${normalBatch(idBatch)}`;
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
      const dipesan =
        reservasi.get(
          `${kunciExpired(row.expired)}|${normalBatch(row.idBatch)}`,
        ) || 0;
      return {
        expired: row.expired,
        idBatch: row.idBatch,
        stokFisik: row.stokFisik,
        dipesan,
        stok: row.stokFisik - dipesan,
      };
    });

  if (!batch.length) {
    batch.push({
      expired: EMPTY_EXPIRED,
      idBatch: "",
      stokFisik: 0,
      dipesan: reservasi.get("0|") || 0,
      stok: -(reservasi.get("0|") || 0),
    });
  }

  // ── Riwayat ED ──
  // Gabungan BPB (penerimaan yang sudah terjadi) dan Pre-Penerimaan lain.
  const [edBpb] = await db.query(
    `SELECT DATE_FORMAT(d.bpbd_tgl_expired, '%Y-%m-%d') AS expired,
            IFNULL(YEAR(d.bpbd_tgl_expired), 0) < 1900 AS noExpired,
            COUNT(*) AS jumlah
     FROM tbpb_hdr h
     INNER JOIN tbpb_dtl d ON d.bpbd_bpb_nomor = h.bpb_nomor
     WHERE d.bpbd_brg_kode = ? AND h.bpb_gdg_kode = ?
     GROUP BY d.bpbd_tgl_expired
     ORDER BY jumlah DESC, MAX(h.bpb_tanggal) DESC
     LIMIT 8`,
    [sku, gdgKode],
  );

  const [edTampung] = await db.query(
    `SELECT DATE_FORMAT(t.pbd_tgl_expired, '%Y-%m-%d') AS expired,
            IFNULL(YEAR(t.pbd_tgl_expired), 0) < 1900 AS noExpired,
            COUNT(*) AS jumlah
     FROM tbpb_hdr_tampung h
     INNER JOIN tbpb_dtl_tampung t ON t.pbd_nomor = h.pbh_nomor
     WHERE t.pbd_brg_kode = ? AND h.pbh_gdg_kode = ?
       AND (? = '' OR h.pbh_nomor <> ?)
     GROUP BY t.pbd_tgl_expired
     ORDER BY jumlah DESC, MAX(h.pbh_tanggal) DESC
     LIMIT 8`,
    [sku, gdgKode, nomorPPB || "", nomorPPB || ""],
  );

  const petaEd = new Map();
  for (const r of [...edBpb, ...edTampung]) {
    const raw = Number(r.noExpired) ? EMPTY_EXPIRED : ymd(r.expired);
    const key = kunciExpired(raw);
    const ada = petaEd.get(key);
    if (ada) ada.jumlah += Number(r.jumlah) || 0;
    else {
      petaEd.set(key, {
        expired: key === "0" ? EMPTY_EXPIRED : raw,
        jumlah: Number(r.jumlah) || 0,
      });
    }
  }
  const riwayatEd = [...petaEd.values()]
    .sort((a, b) => b.jumlah - a.jumlah)
    .slice(0, 8);

  // ── Riwayat batch ──
  const [batchBpb] = await db.query(
    `SELECT IFNULL(d.bpbd_idbatch, '') AS idBatch, COUNT(*) AS jumlah
     FROM tbpb_hdr h
     INNER JOIN tbpb_dtl d ON d.bpbd_bpb_nomor = h.bpb_nomor
     WHERE d.bpbd_brg_kode = ? AND h.bpb_gdg_kode = ?
       AND IFNULL(d.bpbd_idbatch, '') <> ''
     GROUP BY IFNULL(d.bpbd_idbatch, '')
     ORDER BY jumlah DESC, MAX(h.bpb_tanggal) DESC
     LIMIT 8`,
    [sku, gdgKode],
  );

  const [batchTampung] = await db.query(
    `SELECT IFNULL(t.pbd_idbatch, '') AS idBatch, COUNT(*) AS jumlah
     FROM tbpb_hdr_tampung h
     INNER JOIN tbpb_dtl_tampung t ON t.pbd_nomor = h.pbh_nomor
     WHERE t.pbd_brg_kode = ? AND h.pbh_gdg_kode = ?
       AND (? = '' OR h.pbh_nomor <> ?)
       AND IFNULL(t.pbd_idbatch, '') <> ''
     GROUP BY IFNULL(t.pbd_idbatch, '')
     ORDER BY jumlah DESC, MAX(h.pbh_tanggal) DESC
     LIMIT 8`,
    [sku, gdgKode, nomorPPB || "", nomorPPB || ""],
  );

  const petaBatch = new Map();
  for (const r of [...batchBpb, ...batchTampung]) {
    const key = normalBatch(r.idBatch);
    if (!key) continue;
    const ada = petaBatch.get(key);
    if (ada) ada.jumlah += Number(r.jumlah) || 0;
    else {
      petaBatch.set(key, {
        idBatch: String(r.idBatch || "").trim().slice(0, 20),
        jumlah: Number(r.jumlah) || 0,
      });
    }
  }
  const riwayatBatch = [...petaBatch.values()]
    .sort((a, b) => b.jumlah - a.jumlah)
    .slice(0, 8);

  return {
    sku: String(sku),
    namaBarang: barang?.namaBarang || "",
    satuan: barang?.satuan || "",
    isExpired: Number(barang?.isExpired) || 0,
    gudang: gdgKode,
    batch,
    riwayatEd,
    riwayatBatch,
  };
};

// ── Daftar dokumen Pre-Penerimaan ────────────────────────────────────
const listPreReceipt = async ({
  startDate = "",
  endDate = "",
  search = "",
  status = "all",
} = {}) => {
  await assertReady();
  const where = [];
  const params = [];

  if (startDate) {
    where.push("h.pbh_tanggal >= ?");
    params.push(startDate);
  }
  if (endDate) {
    where.push("h.pbh_tanggal <= ?");
    params.push(endDate);
  }
  const q = String(search).trim();
  if (q) {
    where.push(
      "(h.pbh_nomor LIKE ? OR h.pbh_po_nomor LIKE ? OR s.sup_nama LIKE ?)",
    );
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const st = String(status || "all").toLowerCase();
  if (st === "open") {
    where.push(
      "h.pbh_isclosed = 0 AND IFNULL(h.pbh_bpb_nomor, '') = ''",
    );
  } else if (st === "closed") {
    where.push(
      "(h.pbh_isclosed = 1 OR IFNULL(h.pbh_bpb_nomor, '') <> '')",
    );
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const [rows] = await db.query(
    `SELECT h.pbh_nomor AS nomor,
            DATE_FORMAT(h.pbh_tanggal, '%Y-%m-%d') AS tanggal,
            h.pbh_po_nomor AS poNomor,
            p.po_sup_kode AS supKode,
            s.sup_nama AS supplier,
            h.pbh_gdg_kode AS gudang,
            g.gdg_nama AS gudangNama,
            IF(h.pbh_isclosed = 1 OR IFNULL(h.pbh_bpb_nomor, '') <> '', 1, 0) AS isClosed,
            h.pbh_bpb_nomor AS nomorBPB,
            (SELECT COUNT(*) FROM tbpb_dtl_tampung t
              WHERE t.pbd_nomor = h.pbh_nomor) AS jumlahBaris,
            IFNULL((SELECT SUM(t.pbd_qty) FROM tbpb_dtl_tampung t
                    WHERE t.pbd_nomor = h.pbh_nomor), 0) AS totalQty
     FROM tbpb_hdr_tampung h
     LEFT JOIN tpo_hdr p ON p.po_nomor = h.pbh_po_nomor
     LEFT JOIN tsupplier s ON s.sup_kode = p.po_sup_kode
     LEFT JOIN tgudang g ON g.gdg_kode = h.pbh_gdg_kode
     ${whereSql}
     ORDER BY h.pbh_tanggal DESC, h.pbh_nomor DESC
     LIMIT 500`,
    params,
  );

  return rows.map((r) => ({
    nomor: r.nomor,
    tanggal: ymd(r.tanggal),
    poNomor: r.poNomor || "",
    supKode: r.supKode || "",
    supplier: r.supplier || "",
    gudang: r.gudang || "",
    gudangNama: r.gudangNama || "",
    isClosed: Number(r.isClosed) || 0,
    nomorBPB: r.nomorBPB || "",
    jumlahBaris: Number(r.jumlahBaris) || 0,
    totalQty: Number(r.totalQty) || 0,
  }));
};

// ── Detail dokumen untuk layar ubah ──────────────────────────────────
const getDetailForm = async (nomor) => {
  await assertReady();
  const [[h]] = await db.query(
    `SELECT h.pbh_nomor AS nomor,
            DATE_FORMAT(h.pbh_tanggal, '%Y-%m-%d') AS tanggal,
            h.pbh_po_nomor AS poNomor,
            h.pbh_memo AS memo,
            h.pbh_gdg_kode AS gudang,
            IFNULL(h.pbh_isclosed, 0) AS isClosed,
            h.pbh_bpb_nomor AS nomorBPB,
            p.po_sup_kode AS supKode,
            IFNULL(p.po_istax, 0) AS isTax,
            s.sup_nama AS supplier,
            g.gdg_nama AS gudangNama
     FROM tbpb_hdr_tampung h
     LEFT JOIN tpo_hdr p ON p.po_nomor = h.pbh_po_nomor
     LEFT JOIN tsupplier s ON s.sup_kode = p.po_sup_kode
     LEFT JOIN tgudang g ON g.gdg_kode = h.pbh_gdg_kode
     WHERE h.pbh_nomor = ? LIMIT 1`,
    [nomor],
  );
  if (!h) throw preReceiptError("Pre-Penerimaan tidak ditemukan.", 404);

  const [detailRows] = await db.query(
    `SELECT t.pbd_brg_kode AS sku,
            b.brg_nama AS namaBarang,
            t.pbd_brg_satuan AS satuan,
            IFNULL(t.pbd_qty, 0) AS qty,
            DATE_FORMAT(t.pbd_tgl_expired, '%Y-%m-%d') AS expired,
            IFNULL(t.pbd_idbatch, '') AS idBatch,
            IFNULL(t.pbd_kondisi, 'Baik') AS kondisi,
            IFNULL(t.pbd_status2, 'Terima') AS status2,
            IFNULL(t.pbd_status, 0) AS status,
            IFNULL(b.brg_isexpired, 0) AS isExpired
     FROM tbpb_dtl_tampung t
     LEFT JOIN tbarang b ON b.brg_kode = t.pbd_brg_kode
     WHERE t.pbd_nomor = ?
     ORDER BY t.pbd_nourut ASC`,
    [nomor],
  );

  const locked =
    Number(h.isClosed) === 1 || String(h.nomorBPB || "").trim() !== "";
  return {
    nomor: h.nomor,
    tanggal: ymd(h.tanggal),
    poNomor: h.poNomor || "",
    supKode: h.supKode || "",
    supplier: h.supplier || "",
    memo: h.memo || "",
    gudang: h.gudang || "",
    gudangNama: h.gudangNama || "",
    isTax: Number(h.isTax) || 0,
    isClosed: Number(h.isClosed) || 0,
    nomorBPB: h.nomorBPB || "",
    locked,
    detail: detailRows.map((r) => ({
      sku: String(r.sku),
      namaBarang: r.namaBarang || "",
      satuan: r.satuan || "",
      qty: Number(r.qty) || 0,
      expired: ymd(r.expired),
      idBatch: r.idBatch || "",
      kondisi: r.kondisi || "Baik",
      status2: r.status2 || "Terima",
      status: Number(r.status) || 0,
      isExpired: Number(r.isExpired) || 0,
    })),
  };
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

// ── Simpan dokumen ───────────────────────────────────────────────────
const saveData = async (payload, user) => {
  await assertReady();
  const {
    isEdit = false,
    nomor = "",
    tanggal,
    poNomor,
    memo = "",
    gdgKode,
    detail,
  } = payload || {};

  if (!tanggal) throw new Error("Tanggal wajib diisi.");
  if (!poNomor) throw new Error("PO wajib dipilih.");
  if (!gdgKode) throw new Error("Gudang wajib dipilih.");
  if (!Array.isArray(detail) || !detail.length) {
    throw new Error("Belum ada barang yang diterima.");
  }
  if (await cekTutupPeriode(tanggal)) {
    throw new Error("Periode ini sudah di tutup.");
  }

  // Kunci PO sebelum menulis. Kalau lock sudah dipegang user lain, simpan
  // ditolak supaya dua checker tidak mengubah PO yang sama bersamaan.
  await acquireLock(poNomor, user, !!isEdit);

  const conn = await db.getConnection();
  await conn.beginTransaction();

  try {
    // ── Header PO sebagai sumber supplier & jenis pajak ──
    const [[po]] = await conn.query(
      `SELECT po_nomor, IFNULL(po_istax, 0) AS isTax,
              IFNULL(po_isclosed, 0) AS isClosed
       FROM tpo_hdr WHERE po_nomor = ? FOR UPDATE`,
      [poNomor],
    );
    if (!po) throw new Error("PO tidak ditemukan.");
    if (!isEdit && Number(po.isClosed) === 1) {
      throw new Error("PO sudah ditutup.");
    }

    // ── Header Pre-Penerimaan ──
    let actualNomor = String(nomor || "");
    if (isEdit) {
      const [[lama]] = await conn.query(
        `SELECT pbh_po_nomor, pbh_isclosed, pbh_bpb_nomor
         FROM tbpb_hdr_tampung WHERE pbh_nomor = ? FOR UPDATE`,
        [actualNomor],
      );
      if (!lama) throw new Error("Pre-Penerimaan tidak ditemukan.");
      if (
        Number(lama.pbh_isclosed) === 1 ||
        String(lama.pbh_bpb_nomor || "").trim() !== ""
      ) {
        throw new Error(
          "Pre-Penerimaan ini sudah dipakai BPB, tidak dapat diubah.",
        );
      }
      if (String(lama.pbh_po_nomor || "") !== String(poNomor)) {
        throw new Error("PO tidak dapat diubah saat mengubah dokumen.");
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
      actualNomor = await generateNomor(
        conn,
        tanggal,
        Number(po.isTax) === 1,
      );
    }

    // ── Batas qty per SKU = sisa PO di luar dokumen ini ──
    const sisa = await sisaPerSKU(
      poNomor,
      isEdit ? actualNomor : "",
      conn,
    );
    const totalPerSKU = new Map();

    const baris = new Map();
    for (const d of detail) {
      const sku = String(d?.brgKode ?? d?.sku ?? "").trim();
      const qty = Number(d?.qty) || 0;
      if (!sku || sku === "0" || qty <= 0) continue;
      const expired = expiredOrZero(d?.expired);
      const idBatch = String(d?.idBatch || "").trim().slice(0, 20);
      const kondisi = normalKondisi(d?.kondisi);
      const status2 = normalStatus2(d?.status2);
      const key = kunciBaris(sku, expired, idBatch, kondisi, status2);
      const ada = baris.get(key);
      if (ada) {
        ada.qty += qty;
      } else {
        baris.set(key, {
          sku,
          satuan: String(d?.satuan || "").slice(0, 10),
          qty,
          expired,
          idBatch,
          kondisi,
          status2,
        });
      }
      totalPerSKU.set(sku, (totalPerSKU.get(sku) || 0) + qty);
    }

    if (!baris.size) throw new Error("Belum ada barang yang diterima.");

    for (const [sku, total] of totalPerSKU) {
      const info = sisa.get(sku);
      if (!info) {
        throw new Error(`SKU ${sku} tidak ada di PO ini.`);
      }
      if (total > info.sisa) {
        throw new Error(
          `Qty SKU ${sku} melebihi sisa PO yang tersedia (${info.sisa}).`,
        );
      }
    }

    // Stok fisik sengaja TIDAK divalidasi di sini. Pre-Penerimaan hanya
    // mencatat qty yang datang; penerimaan resmi dilakukan saat BPB dibuat.

    // ── Tulis header ──
    if (isEdit) {
      await conn.query(
        `UPDATE tbpb_hdr_tampung SET
           pbh_tanggal = ?, pbh_po_nomor = ?, pbh_memo = ?,
           pbh_gdg_kode = ?, date_modified = NOW(), user_modified = ?
         WHERE pbh_nomor = ?`,
        [
          tanggal,
          poNomor,
          String(memo || "").slice(0, 100),
          gdgKode,
          user?.kode || "",
          actualNomor,
        ],
      );
    } else {
      await conn.query(
        `INSERT INTO tbpb_hdr_tampung
           (pbh_nomor, pbh_tanggal, pbh_po_nomor, pbh_memo, pbh_gdg_kode,
            pbh_isclosed, pbh_bpb_nomor, date_create, user_create)
         VALUES (?, ?, ?, ?, ?, 0, NULL, NOW(), ?)`,
        [
          actualNomor,
          tanggal,
          poNomor,
          String(memo || "").slice(0, 100),
          gdgKode,
          user?.kode || "",
        ],
      );
    }

    // ── Tulis detail (hapus lalu insert) ──
    await conn.query(
      `DELETE FROM tbpb_dtl_tampung WHERE pbd_nomor = ?`,
      [actualNomor],
    );

    let nourut = 1;
    for (const r of baris.values()) {
      await conn.query(
        `INSERT INTO tbpb_dtl_tampung
           (pbd_nomor, pbd_brg_kode, pbd_brg_satuan, pbd_qty,
            pbd_tgl_expired, pbd_nourut, pbd_status, pbd_register,
            pbd_kondisi, pbd_status2, pbd_idbatch)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'Ada', ?, ?, ?)`,
        [
          actualNomor,
          r.sku,
          r.satuan,
          r.qty,
          r.expired,
          nourut,
          r.kondisi,
          r.status2,
          r.idBatch,
        ],
      );
      nourut++;
    }

    await conn.commit();

    // Dokumen sudah tersimpan: lepas lock supaya PO (jika masih ada sisa qty)
    // bisa dipilih user lain. Kegagalan release tidak membatalkan simpan.
    try {
      await releaseLock(poNomor, user);
    } catch {
      // Lock akan hilang sendiri setelah TTL.
    }

    return { nomor: actualNomor, poNomor };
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
  if (!nomor) throw new Error("Nomor Pre-Penerimaan wajib diisi.");

  // Ambil PO lebih dulu untuk lock. Lock mencegah user lain mengedit PO yang
  // sama saat dokumen sedang dihapus.
  const [[awal]] = await db.query(
    `SELECT pbh_po_nomor, pbh_isclosed, pbh_bpb_nomor
     FROM tbpb_hdr_tampung WHERE pbh_nomor = ? LIMIT 1`,
    [nomor],
  );
  if (!awal) throw new Error("Pre-Penerimaan tidak ditemukan.");
  if (
    Number(awal.pbh_isclosed) === 1 ||
    String(awal.pbh_bpb_nomor || "").trim() !== ""
  ) {
    throw new Error(
      "Pre-Penerimaan ini sudah dipakai BPB, tidak dapat dihapus.",
    );
  }
  const poNomor = awal.pbh_po_nomor || "";
  await acquireLock(poNomor, user, true);

  const conn = await db.getConnection();
  await conn.beginTransaction();

  try {
    const [[h]] = await conn.query(
      `SELECT pbh_tanggal, pbh_po_nomor, pbh_isclosed, pbh_bpb_nomor
       FROM tbpb_hdr_tampung WHERE pbh_nomor = ? FOR UPDATE`,
      [nomor],
    );
    if (!h) throw new Error("Pre-Penerimaan tidak ditemukan.");
    if (
      Number(h.pbh_isclosed) === 1 ||
      String(h.pbh_bpb_nomor || "").trim() !== ""
    ) {
      throw new Error(
        "Pre-Penerimaan ini sudah dipakai BPB, tidak dapat dihapus.",
      );
    }
    if (h.pbh_tanggal && (await cekTutupPeriode(h.pbh_tanggal))) {
      throw new Error("Periode ini sudah di tutup.");
    }

    await conn.query(
      `DELETE FROM tbpb_dtl_tampung WHERE pbd_nomor = ?`,
      [nomor],
    );
    await conn.query(`DELETE FROM tbpb_hdr_tampung WHERE pbh_nomor = ?`, [
      nomor,
    ]);

    await conn.commit();
    return {
      nomor,
      poNomor: h.pbh_po_nomor || "",
      user: user?.kode || "",
    };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
    try {
      await releaseLock(poNomor, user);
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
  searchPO,
  getPO,
  getBatch,
  listPreReceipt,
  getDetailForm,
  saveData,
  deleteData,
  sisaPerSKU,
};
