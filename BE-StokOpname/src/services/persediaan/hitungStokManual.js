// Nama barang manual disimpan di thitungstok_dtl.hitd_nama_manual, kolom yang
// ditambahkan manual lewat ALTER TABLE. Baris manual memakai kode 0 supaya
// tidak menunjuk barang master yang salah.
const db = require("../../config/database");

const LEBAR = 100;
// Hanya hasil positif yang di-cache, jadi kolom yang ditambahkan saat server
// hidup langsung dipakai pada request berikutnya.
const cache = new Map();
const sudahPeringat = new Set();

const adaKolom = async () => {
  const dbase = db.getCurrentDatabase();
  if (cache.get(dbase)) return true;
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS n FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'thitungstok_dtl'
        AND column_name = 'hitd_nama_manual'`
  );
  const ok = Number(row.n) > 0;
  if (ok) {
    cache.set(dbase, true);
  } else if (!sudahPeringat.has(dbase)) {
    sudahPeringat.add(dbase);
    console.warn(
      "[hitungStok] kolom hitd_nama_manual belum ada; baris manual tidak bisa disimpan."
    );
  }
  return ok;
};

const namaManual = (nilai) => String(nilai ?? "").trim().slice(0, LEBAR);

module.exports = { adaKolom, namaManual, LEBAR };
