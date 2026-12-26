// services/persediaan/barangPusat.js
// Master barang pusat dipakai sebagai pelengkap master cabang. Barang yang ada
// di pusat tetapi belum ada di cabang tetap bisa dipilih saat hitung stok, lalu
// disalin ke tbarang cabang ketika dokumen disimpan.
//
// Kedua database ada di server MySQL yang sama, jadi bsm.tbarang dibaca sebagai
// schema lain pada koneksi cabang: satu round trip, tanpa pool kedua.
const db = require("../../config/database");

/**
 * Master barang pusat yang dipakai sebagai pelengkap.
 *
 * BSM punya master pusat di database `bsm`. Entri tidak punya tbarang di
 * `entripusat`; master barang ada di database cabang masing-masing. Karena itu
 * untuk cabang Entri default-nya memakai database cabang itu sendiri supaya
 * pencarian tetap jalan tanpa tabel yang tidak ada. Bisa dioverride lewat
 * DB_ITEM_PUSAT_ENTRI bila ingin memakai master cabang lain (mis. `entri`).
 */
const dbPusat = () => {
  const pilihan =
    process.env.DB_ITEM_PUSAT_BSM ||
    process.env.DB_NAME ||
    db.getCurrentDatabase() ||
    "";
  return String(pilihan).replace(/`/g, "");
};

// Baris pusat tanpa nama atau nonaktif bukan barang yang bisa dihitung.
const LAYAK = "p.brg_isaktif = 1 AND TRIM(IFNULL(p.brg_nama, '')) <> ''";

// Kolom yang ada di semua database cabang. Kolom pusat yang tidak dimiliki
// cabang (brg_kodelama, brg_ijinedar, brg_produsen, brg_berlaku, brg_tgl_beli)
// sengaja tidak ikut, dan brg_tanggal_in milik cabang dibiarkan default.
const SALIN = [
  "brg_kode",
  "brg_nama",
  "brg_satuan",
  "brg_ktg_kode",
  "brg_gr_kode",
  "brg_gdg_default",
  "brg_isstok",
  "brg_isexpired",
  "brg_hrgbeli",
  "brg_hrgjual",
  "brg_lastcost",
  "brg_MIN_STOK",
  "brg_MAX_STOK",
  "brg_sup_kode",
  "brg_isaktif",
  "brg_disc_sales",
  "brg_merk",
  "brg_isproductfocus",
  "brg_div_kode",
  "brg_isboom",
  "brg_insentif",
  "brg_harga_min",
];

/**
 * Kode barang yang cocok dengan potongan nama atau kode, dari cabang lalu
 * pusat. Kode yang sudah ada di cabang tidak diambil lagi dari pusat supaya
 * barang lokal tidak muncul dua kali dengan nama berbeda.
 */
const cariKodeLike = async (pola, batas = 100) => {
  const n = Math.max(1, Number(batas) || 100);
  const [rows] = await db.query(
    `(SELECT brg_kode AS sku FROM tbarang
        WHERE brg_nama LIKE ? OR brg_kode LIKE ?
        LIMIT ${n})
     UNION
     (SELECT p.brg_kode AS sku FROM \`${dbPusat()}\`.tbarang p
        WHERE (p.brg_nama LIKE ? OR p.brg_kode LIKE ?)
          AND ${LAYAK}
          AND NOT EXISTS (SELECT 1 FROM tbarang l WHERE l.brg_kode = p.brg_kode)
        LIMIT ${n})`,
    [pola, pola, pola, pola]
  );
  return rows.map((row) => row.sku);
};

/**
 * Seluruh nama barang untuk pencocokan bunyi dan ejaan. Cabang lebih dulu,
 * lalu barang pusat yang belum ada di cabang.
 */
const daftarBarang = async () => {
  const [rows] = await db.query(
    `SELECT brg_kode AS sku, brg_nama AS nama FROM tbarang
      UNION ALL
     SELECT p.brg_kode, p.brg_nama FROM \`${dbPusat()}\`.tbarang p
      WHERE ${LAYAK}
        AND NOT EXISTS (SELECT 1 FROM tbarang l WHERE l.brg_kode = p.brg_kode)`
  );
  return rows;
};

/**
 * Detail barang pusat untuk kode yang belum ditemukan di cabang.
 */
const ambilBarang = async (kodeList, batas = 100) => {
  const kode = [...new Set((kodeList || []).map((k) => String(k)))].filter(Boolean);
  if (!kode.length) return [];
  const n = Math.max(1, Number(batas) || 100);
  const [rows] = await db.query(
    `SELECT p.brg_kode AS sku, p.brg_nama AS namaBarang, p.brg_satuan AS satuan
       FROM \`${dbPusat()}\`.tbarang p
      WHERE p.brg_kode IN (?) AND ${LAYAK}
      GROUP BY p.brg_kode, p.brg_nama, p.brg_satuan
      ORDER BY p.brg_nama
      LIMIT ${n}`,
    [kode]
  );
  return rows;
};

const gudangLokal = async (conn) => {
  const [rows] = await conn.query(`SELECT gdg_kode FROM tgudang`);
  return new Set(rows.map((row) => row.gdg_kode));
};

/**
 * Pastikan setiap SKU sudah ada di tbarang cabang. Barang yang hanya ada di
 * pusat disalin dengan stok 0 dan harga mengikuti pusat.
 *
 * Semua kode diperiksa dulu sebelum ada yang disalin, karena tbarang di hampir
 * semua cabang memakai MyISAM sehingga rollback tidak menghapus baris yang
 * sudah masuk. Dengan begitu SKU yang tidak layak tidak meninggalkan salinan
 * sebagian.
 */
const pastikanBarangLokal = async (kodeList, conn, opsi = {}) => {
  const daftar = [
    ...new Set(
      (kodeList || [])
        .map((k) => String(k ?? "").trim())
        .filter((k) => k && k !== "0")
    ),
  ];
  if (!daftar.length) return [];

  const [lokal] = await conn.query(
    `SELECT brg_kode FROM tbarang WHERE brg_kode IN (?)`,
    [daftar]
  );
  const ada = new Set(lokal.map((row) => String(row.brg_kode)));
  const sisa = daftar.filter((kode) => !ada.has(kode));
  if (!sisa.length) return [];

  const [pusatRows] = await conn.query(
    `SELECT ${SALIN.map((kolom) => `p.${kolom}`).join(", ")}
       FROM \`${dbPusat()}\`.tbarang p
      WHERE p.brg_kode IN (?)`,
    [sisa]
  );
  const pusatPerKode = new Map(
    pusatRows.map((row) => [String(row.brg_kode), row])
  );

  for (const kode of sisa) {
    const pusat = pusatPerKode.get(kode);
    if (!pusat) {
      throw new Error(`SKU ${kode} tidak ditemukan di master pusat.`);
    }
    if (!String(pusat.brg_nama || "").trim()) {
      throw new Error(`SKU ${kode} di master pusat tidak punya nama barang.`);
    }
    if (Number(pusat.brg_isaktif) !== 1) {
      throw new Error(`SKU ${kode} tidak aktif di master pusat.`);
    }
  }

  const gudangAda = await gudangLokal(conn);
  const gudangCadangan = gudangAda.has(opsi.gudang) ? opsi.gudang : null;
  const user = String(opsi.user || "").slice(0, 10);
  const kolom = [...SALIN, "brg_stok", "date_create", "user_create"];
  const nilai = [...SALIN.map(() => "?"), "?", "NOW()", "?"];
  const baru = [];

  for (const kode of sisa) {
    const pusat = pusatPerKode.get(kode);
    const isi = SALIN.map((nama) => {
      if (nama !== "brg_gdg_default") return pusat[nama];
      return gudangAda.has(pusat.brg_gdg_default)
        ? pusat.brg_gdg_default
        : gudangCadangan;
    });

    try {
      await conn.query(
        `INSERT INTO tbarang (${kolom.join(", ")}) VALUES (${nilai.join(", ")})`,
        [...isi, 0, user]
      );
      baru.push(kode);
    } catch (e) {
      // User lain bisa menyimpan barang yang sama lebih dulu. Kalau sekarang
      // sudah ada di cabang, lewati saja; error lain tetap dilempar.
      if (e.code !== "ER_DUP_ENTRY") throw e;
      const [[cek]] = await conn.query(
        `SELECT 1 AS ada FROM tbarang WHERE brg_kode = ? LIMIT 1`,
        [kode]
      );
      if (!cek) throw e;
    }
  }

  return baru;
};

module.exports = {
  dbPusat,
  cariKodeLike,
  daftarBarang,
  ambilBarang,
  pastikanBarangLokal,
};
