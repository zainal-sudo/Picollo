// services/persediaan/hitungStokPenghitung.js
// Nama penghitung disimpan di thitungstok.hit_penghitung, kolom yang
// ditambahkan manual lewat ALTER TABLE. Selama kolom belum ada, alur hitung
// stok tetap jalan tanpa kolom itu supaya browse dan form tidak mati.
const db = require("../../config/database");

const LEBAR = 50;
// Hanya hasil positif yang di-cache: kalau kolom ditambahkan saat server masih
// hidup, request berikutnya langsung memakai kolom itu tanpa perlu restart.
const cache = new Map();
const sudahPeringat = new Set();

const adaKolom = async () => {
  const dbase = db.getCurrentDatabase();
  if (cache.get(dbase)) return true;
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS n FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'thitungstok'
        AND column_name = 'hit_penghitung'`
  );
  const ok = Number(row.n) > 0;
  if (ok) {
    cache.set(dbase, true);
  } else if (!sudahPeringat.has(dbase)) {
    sudahPeringat.add(dbase);
    console.warn(
      "[hitungStok] kolom hit_penghitung belum ada; nama penghitung tidak disimpan."
    );
  }
  return ok;
};

// Spasi tepi dibuang dan panjang dipotong sesuai lebar kolom.
const namaPenghitung = (nilai) => String(nilai ?? "").trim().slice(0, LEBAR);

module.exports = { adaKolom, namaPenghitung };
