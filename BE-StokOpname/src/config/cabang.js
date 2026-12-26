// config/cabang.js
// Varian cabang online. Penomoran Pre-DO mengikuti DO: cabang online memakai
// urutan 5001-5999 lalu 51000+.
const db = require("./database");

const ONLINE_CABANG = String(process.env.ONLINE_CABANG || "09").trim().padStart(2, "0");
const ONLINE_DATABASE = String(
  process.env.ONLINE_DATABASE || "bsmcabang9",
).trim().toLowerCase();

const isOnlineCabang = (kode) =>
  String(kode ?? "").trim().padStart(2, "0") === ONLINE_CABANG;

// Untuk service yang tidak menerima data user (mis. browse), varian dibaca
// dari database cabang yang sedang aktif pada konteks request.
const isOnline = () =>
  String(db.getCurrentDatabase() || "").toLowerCase() === ONLINE_DATABASE;

module.exports = { ONLINE_CABANG, ONLINE_DATABASE, isOnlineCabang, isOnline };
