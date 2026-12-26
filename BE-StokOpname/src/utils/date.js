// Format tanggal memakai penanggalan LOKAL, bukan UTC.
//
// mysql2 dengan `timezone: "+07:00"` mengubah kolom DATE/DATETIME menjadi
// Date JS pada tengah malam WIB. Memakai toISOString() (UTC) lalu slice(0,10)
// menghasilkan tanggal satu hari lebih awal — itu penyebab kolom tanggal tgl 15
// tampil 14. Untuk tanggal yang dibangun di JS (new Date(y, m, d)), getter
// lokal juga harus dipakai supaya hasilnya konsisten dengan cara Date itu dibuat.
//
// Non-Date (string "YYYY-MM-DD" dari DATE_FORMAT, dll) diteruskan apa adanya.
const ymd = (d) => {
  if (!(d instanceof Date) || isNaN(d.getTime())) return String(d ?? "").slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const EMPTY_EXPIRED = "1899-12-30";

const expiredOrZero = (value) => {
  const s = String(value ?? "").slice(0, 10).trim();
  return !s || s === "0000-00-00" ? EMPTY_EXPIRED : s;
};

module.exports = { ymd, expiredOrZero };

// Self-check offline — dijalankan langsung:
//   node src/utils/date.js
if (require.main === module) {
  const assert = require("assert");
  // Date tengah malam WIB 15 Okt (sama seperti yang dibentuk mysql2 / new Date)
  // harus tetap "15", bukan meleset ke 14 lewat konversi UTC.
  assert.strictEqual(ymd(new Date(2026, 9, 15)), "2026-10-15", "getter lokal tanggal 15");
  assert.strictEqual(ymd(new Date(2026, 11, 31)), "2026-12-31", "batas akhir tahun");
  assert.strictEqual(ymd(new Date(2026, 0, 5)), "2026-01-05", "pad bulan");
  assert.strictEqual(ymd("2026-10-15"), "2026-10-15", "string diteruskan");
  assert.strictEqual(ymd(null), "", "null -> kosong");
  assert.strictEqual(expiredOrZero(""), "1899-12-30", "expired kosong");
  assert.strictEqual(expiredOrZero(null), "1899-12-30", "expired null");
  assert.strictEqual(expiredOrZero("0000-00-00"), "1899-12-30", "expired zero date");
  assert.strictEqual(expiredOrZero("2026-10-15"), "2026-10-15", "expired valid");
  console.log("date.js: 9 assert PASS");
  process.exit(0);
}
