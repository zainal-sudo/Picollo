const db = require("../../config/database");
const { adaKolom } = require("./hitungStokPenghitung");
const { adaKolom: adaKolomManual } = require("./hitungStokManual");

/**
 * Browse Hitung Stok — sesuai SQLMaster Delphi
 */
const getBrowse = async (startDate, endDate) => {
  // Kolom penghitung masih opsional: kalau belum dibuat, browse tetap tampil
  // dengan nilai kosong.
  const kolomPenghitung = (await adaKolom())
    ? "IFNULL(h.hit_penghitung, '')"
    : "''";
  const kolomManual = (await adaKolomManual())
    ? `(SELECT COUNT(*) FROM thitungstok_dtl dm
         WHERE dm.hitd_hit_nomor = h.hit_nomor
           AND dm.hitd_brg_kode = 0
           AND IFNULL(dm.hitd_nama_manual, '') <> '')`
    : "0";
  const [rows] = await db.query(
    `SELECT
       h.hit_nomor AS Nomor,
       DATE_FORMAT(h.hit_tanggal, '%Y-%m-%d') AS Tanggal,
       g.gdg_nama AS Gudang,
       IFNULL(h.hit_lokasi, '') AS Lokasi,
       ${kolomPenghitung} AS Penghitung,
       ${kolomManual} AS \`Manual\`
     FROM thitungstok h
     INNER JOIN tgudang g ON g.gdg_kode = h.hit_gdg_kode
     WHERE h.hit_tanggal BETWEEN ? AND ?
     ORDER BY h.hit_nomor`,
    [startDate, endDate]
  );
  return rows;
};

/**
 * Browse Detail Hitung Stok — sesuai SQLDetail Delphi
 */
const getBrowseDetail = async (nomor) => {
  const pakaiManual = await adaKolomManual();
  const kolomKode = pakaiManual
    ? `CASE WHEN d.hitd_brg_kode = 0 AND IFNULL(d.hitd_nama_manual, '') <> ''
         THEN 'MANUAL' ELSE d.hitd_brg_kode END`
    : "d.hitd_brg_kode";
  const kolomNama = pakaiManual
    ? `CASE WHEN d.hitd_brg_kode = 0 AND IFNULL(d.hitd_nama_manual, '') <> ''
         THEN d.hitd_nama_manual ELSE IFNULL(b.brg_nama, '') END`
    : "IFNULL(b.brg_nama, '')";
  const [rows] = await db.query(
    `SELECT
       d.hitd_hit_nomor AS Nomor,
       ${kolomKode} AS Kode,
       ${kolomNama} AS Nama,
       d.hitd_qty AS Jumlah,
       d.hitd_satuan AS Satuan,
       IFNULL(DATE_FORMAT(d.hitd_expired, '%Y-%m-%d'), '') AS Expired,
       IFNULL(d.hitd_idbatch, '') AS IdBatch,
       d.hitd_nourut AS Urut
     FROM thitungstok_dtl d
     INNER JOIN thitungstok h ON h.hit_nomor = d.hitd_hit_nomor
     LEFT JOIN tbarang b ON b.brg_kode = d.hitd_brg_kode
     WHERE d.hitd_hit_nomor = ?
     ORDER BY d.hitd_nourut`,
    [nomor]
  );
  return rows;
};

/**
 * Delete Hitung Stok — paritas cxButton4 Delphi (hapus dtl lalu hdr).
 */
const deleteData = async (nomor) => {
  const conn = await db.getConnection();
  await conn.beginTransaction();
  try {
    await conn.query(`DELETE FROM thitungstok_dtl WHERE hitd_hit_nomor = ?`, [nomor]);
    await conn.query(`DELETE FROM thitungstok WHERE hit_nomor = ?`, [nomor]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
};

module.exports = { getBrowse, getBrowseDetail, deleteData };