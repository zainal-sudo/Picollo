// Ingatan koreksi pencarian suara: ucapan salah dengar ke SKU pilihan operator.
// Tabel dibuat saat pertama dipakai; kegagalannya tidak mematahkan pencarian.
const db = require("../../config/database");

const MAKS_UMUR_HARI = 180;
const MAKS_SIMPAN = 500;
// Ejaan yang diingat jarang diucapkan sama persis lagi, jadi cabang ini
// membandingkan bunyi untuk koreksi yang sudah tersimpan.
const AMBANG_MIRIP = 0.62;
const MAKS_DIPINDAI = 200;

let ensured = false;

const rapikan = (teks) =>
  String(teks || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 191);

const GANTI_BUNYI = [
  ["ph", "f"],
  ["ck", "k"],
  ["c", "k"],
  ["q", "k"],
  ["v", "f"],
  ["z", "s"],
  ["y", "i"],
  ["x", "ks"],
];

const huruf = (teks) => {
  let t = String(teks || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [dari, ke] of GANTI_BUNYI) t = t.replaceAll(dari, ke);
  return t;
};

const rangka = (teks) =>
  huruf(teks).replace(/[aeiou]/g, "").replace(/(.)\1+/g, "$1");

const jarak = (a, b) => {
  if (a === b) return 0;
  const lebar = b.length + 1;
  let sebelumnya = Array.from({ length: lebar }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const baris = [i];
    for (let j = 1; j <= b.length; j++) {
      baris[j] = Math.min(
        sebelumnya[j] + 1,
        baris[j - 1] + 1,
        sebelumnya[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    sebelumnya = baris;
  }
  return sebelumnya[b.length];
};

const kemiripan = (a, b) =>
  a === b
    ? 1
    : a.length && b.length
      ? 1 - jarak(a, b) / Math.max(a.length, b.length)
      : 0;

const skorUcapan = (a, b) =>
  Math.min(
    1,
    0.55 * kemiripan(rangka(a), rangka(b)) +
      0.45 * kemiripan(huruf(a), huruf(b)),
  );

async function ensureTable() {
  if (ensured) return;
  await db.query(
    "CREATE TABLE IF NOT EXISTS tvoice_koreksi (" +
      "id BIGINT AUTO_INCREMENT PRIMARY KEY," +
      "cabang VARCHAR(10) NOT NULL DEFAULT ''," +
      "ucapan VARCHAR(191) NOT NULL," +
      "sku VARCHAR(30) NOT NULL," +
      "nama VARCHAR(191) NOT NULL DEFAULT ''," +
      "jumlah INT NOT NULL DEFAULT 1," +
      "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
      "UNIQUE KEY uq_koreksi (cabang, ucapan, sku)," +
      "KEY idx_ucapan (cabang, ucapan, jumlah)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
  );
  ensured = true;
}

/** Simpan satu pilihan operator. Ucapan dan SKU sama akan menambah hitungan. */
async function catat({ cabang = "", ucapan, sku, nama = "" }) {
  const teks = rapikan(ucapan);
  const kode = String(sku || "").trim().slice(0, 30);
  if (!teks || !kode) return false;
  try {
    await ensureTable();
    await db.query(
      `INSERT INTO tvoice_koreksi (cabang, ucapan, sku, nama, jumlah)
       VALUES (?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         nama = VALUES(nama),
         jumlah = jumlah + 1,
         updated_at = CURRENT_TIMESTAMP`,
      [String(cabang || "").slice(0, 10), teks, kode, String(nama || "").slice(0, 191)],
    );
    await bersihkan(String(cabang || "").slice(0, 10));
    return true;
  } catch (e) {
    // Koreksi hanya penyempurna; pencarian tetap jalan tanpa ingatan ini.
    return false;
  }
}

/** SKU yang paling sering dipilih untuk ucapan ini, terbaru lebih dulu saat seri. */
async function cariTeratas({ cabang = "", ucapan, batas = 5 }) {
  const teks = rapikan(ucapan);
  if (!teks) return [];
  const kode = String(cabang || "").slice(0, 10);
  const ambil = Number(batas) || 5;
  try {
    await ensureTable();
    const [persis] = await db.query(
      `SELECT sku, nama, jumlah
       FROM tvoice_koreksi
       WHERE cabang = ? AND ucapan = ?
       ORDER BY jumlah DESC, updated_at DESC
       LIMIT ${ambil}`,
      [kode, teks],
    );
    if (persis.length) {
      return persis.map((row) => ({
        sku: String(row.sku),
        nama: row.nama || "",
        jumlah: Number(row.jumlah) || 0,
        persis: true,
      }));
    }

    // Transkrip berikutnya jarang sama persis ("de taufik." atau "de taufik
    // lagi"), jadi koreksi cabang ini dicocokkan lewat bunyi.
    const [rows] = await db.query(
      `SELECT ucapan, sku, nama, jumlah
       FROM tvoice_koreksi
       WHERE cabang = ?
       ORDER BY updated_at DESC
       LIMIT ${MAKS_DIPINDAI}`,
      [kode],
    );
    const terbaik = new Map();
    for (const row of rows) {
      const skor = skorUcapan(teks, row.ucapan);
      if (skor < AMBANG_MIRIP) continue;
      const sku = String(row.sku);
      const lama = terbaik.get(sku);
      if (lama && lama.skor >= skor) continue;
      terbaik.set(sku, {
        sku,
        nama: row.nama || "",
        jumlah: Number(row.jumlah) || 0,
        skor,
        persis: false,
      });
    }
    return [...terbaik.values()]
      .sort((a, b) => b.skor - a.skor || b.jumlah - a.jumlah)
      .slice(0, ambil)
      .map(({ sku, nama, jumlah, persis }) => ({ sku, nama, jumlah, persis }));
  } catch (e) {
    return [];
  }
}

// Jaga tabel tetap kecil: buang entri tua dan sisakan 500 pilihan terbaru
// per cabang.
async function bersihkan(cabang) {
  try {
    await db.query(
      "DELETE FROM tvoice_koreksi WHERE updated_at < DATE_SUB(NOW(), INTERVAL ? DAY)",
      [MAKS_UMUR_HARI],
    );
    await db.query(
      `DELETE FROM tvoice_koreksi
       WHERE cabang = ?
         AND id NOT IN (
           SELECT id FROM (
             SELECT id FROM tvoice_koreksi
             WHERE cabang = ?
             ORDER BY updated_at DESC
             LIMIT ${MAKS_SIMPAN}
           ) tetap
         )`,
      [cabang, cabang],
    );
  } catch (e) {
    // Pembersihan bersifat pemeliharaan, bukan syarat pencarian.
  }
}

module.exports = { catat, cariTeratas, rapikan, bersihkan };
