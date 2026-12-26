// utils/nomorNonPajak.js
// Nomor non-pajak varian cabang online: urutan mulai 5001, berhenti di 5999,
// lalu loncat ke 51000 dan seterusnya.
const db = require("../config/database");

const nomorNonPajakOnline = async (nomorQuery, prefix) => {
  const [rows] = await db.query(nomorQuery, [`${prefix}%`]);

  let lastNum = 0;
  for (const r of rows) {
    const nomor = String(Object.values(r)[0] || "");
    const suffix = Number(nomor.split(".").pop());
    if (Number.isFinite(suffix) && suffix > lastNum) lastNum = suffix;
  }

  // Suffix 6000-50999 hanya mungkin berasal dari bug penomoran web lama
  // (15000 + RIGHT(nomor,3)); jangan diteruskan, langsung ke 51000.
  const next =
    lastNum < 5001
      ? 5001
      : lastNum < 5999
        ? lastNum + 1
        : lastNum < 51000
          ? 51000
          : lastNum + 1;

  return `${prefix}${next}`;
};

module.exports = { nomorNonPajakOnline };
