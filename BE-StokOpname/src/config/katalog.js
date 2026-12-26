const mysql = require("mysql2/promise");
const db = require("./database");

/**
 * Katalog cabang multi-sumber.
 *
 * Satu server MySQL bisa berisi dua aplikasi:
 *   - Entri : <entripusat>.tcabang, nama database cabang ada di kolom `cbg_database`
 *   - BSM   : <bsm>.tcabang,        nama database cabang ada di kolom `dbase`
 *
 * Keduanya dibaca terpisah lalu digabung. Nilai `dbase` tetap menjadi kunci
 * yang dikirim frontend saat login karena nama database cabang unik di server.
 * `sumber` hanya untuk memfilter pilihan di layar login.
 */
const VERSI = "2026-12-05-katalog-ganda";

const TTL_MS = 5 * 60 * 1000;
let cache = { at: 0, rows: [] };
let statusKatalog = {};

// Pool tanpa database default: cukup untuk membaca schema lain lewat
// `database.tabel`. Tidak bergantung pada DB_NAME yang mungkin hanya berisi
// katalog BSM atau Entri.
const pool = mysql.createPool({ ...db.baseConfig });

const daftarFase = (nilai) =>
  String(nilai || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

// entri3 selalu ikut walau CABANG_FASE1 di server salah isi.
const FASE_ENTRI = [
  ...new Set([...daftarFase(process.env.CABANG_FASE1 || "entri3"), "entri3"]),
];

const KATALOG = [
  {
    sumber: "entri",
    database: String(process.env.DB_KATALOG_ENTRI || "entripusat").trim(),
    fase: FASE_ENTRI,
  },
  {
    sumber: "bsm",
    database: String(process.env.DB_KATALOG_BSM || "bsm").trim(),
    // Kosong berarti semua cabang BSM ditampilkan.
    fase: daftarFase(process.env.CABANG_FASE1_BSM || ""),
  },
];

const bersih = (nama) => String(nama || "").replace(/`/g, "").trim();

// Kolom nama database berbeda antara katalog Entri dan BSM.
const kolomDatabase = async (database) => {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME nama
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME = 'tcabang'
        AND COLUMN_NAME IN ('cbg_database', 'dbase')`,
    [database]
  );
  const nama = rows.map((r) => String(r.nama).toLowerCase());
  if (nama.includes("cbg_database")) return "cbg_database";
  if (nama.includes("dbase")) return "dbase";
  return null;
};

const bacaKatalog = async (sumber, opsi = {}) => {
  const { kecualikanDiri = true } = opsi;
  const database = bersih(sumber.database);
  const kolom = await kolomDatabase(database);
  if (!kolom) {
    const err = new Error(`tabel tcabang tidak ada di ${database}`);
    err.code = "ER_NO_SUCH_TABLE";
    throw err;
  }

  const [rows] = await pool.query(
    `SELECT cbg_kode, cbg_nama, \`${kolom}\` AS dbase
       FROM \`${database}\`.tcabang
      ORDER BY cbg_kode`
  );
  const katalogDb = database.toLowerCase();
  return rows
    .map((r) => {
      const dbase = String(r.dbase || "").trim().toLowerCase();
      const kode = String(r.cbg_kode ?? "").trim();
      const nama = String(r.cbg_nama || dbase).trim();
      return {
        kode,
        cbg_kode: kode,
        cbg_nama: nama,
        dbase,
        sumber: sumber.sumber,
        // Label dropdown, mis. `entri3 (PKRT)`.
        label: `${dbase} (${nama})`,
        cbg_label: `${dbase} (${nama})`,
        _dari: katalogDb,
      };
    })
    .filter((r) => r.dbase && r.kode)
    // Database katalog sendiri tidak ditawarkan untuk diaudit.
    .filter((r) => !kecualikanDiri || r.dbase !== katalogDb)
    // Fase kosong = tampilkan semua cabang pada sumber tersebut.
    .filter((r) => !sumber.fase.length || sumber.fase.includes(r.dbase));
};

// Cadangan: kalau katalog Entri tidak terbaca / tidak menyebut entri3, cari
// schema lain yang punya tcabang.cbg_database (mis. entri3.tcabang).
const cariEntriCadangan = async (sudahDibaca) => {
  let daftarSchema;
  try {
    const [rows] = await pool.query(
      `SELECT DISTINCT TABLE_SCHEMA schema_name
         FROM information_schema.COLUMNS
        WHERE TABLE_NAME = 'tcabang'
          AND COLUMN_NAME = 'cbg_database'
          AND TABLE_SCHEMA NOT IN
              ('information_schema','mysql','performance_schema','sys')
        ORDER BY TABLE_SCHEMA`
    );
    daftarSchema = rows
      .map((r) => String(r.schema_name).trim())
      .filter(Boolean);
  } catch {
    return [];
  }

  const hasil = [];
  for (const database of daftarSchema) {
    const kunciDb = database.toLowerCase();
    if (sudahDibaca.has(kunciDb)) continue;
    try {
      const rows = await bacaKatalog(
        { sumber: "entri", database, fase: FASE_ENTRI },
        { kecualikanDiri: false }
      );
      if (rows.length) {
        hasil.push(...rows);
        sudahDibaca.add(kunciDb);
      }
    } catch {
      // lewati schema yang tidak bisa dibaca
    }
  }
  return hasil;
};

const listCabang = async () => {
  if (Date.now() - cache.at < TTL_MS && cache.rows.length) return cache.rows;

  const hasil = [];
  const status = {};
  for (const sumber of KATALOG) {
    try {
      const rows = await bacaKatalog(sumber);
      hasil.push(...rows);
      status[sumber.sumber] = {
        database: sumber.database,
        ok: true,
        jumlah: rows.length,
      };
    } catch (err) {
      // Satu katalog gagal tidak mematikan katalog lain.
      status[sumber.sumber] = {
        database: sumber.database,
        ok: false,
        error: err.code || err.message,
      };
      console.warn(
        `[katalog] ${sumber.sumber} (${sumber.database}) dilewati: ${
          err.code || err.message
        }`
      );
    }
  }

  // Pastikan database fase Entri (terutama entri3) benar-benar ada.
  const entriAda = new Set(
    hasil.filter((r) => r.sumber === "entri").map((r) => r.dbase)
  );
  if (FASE_ENTRI.some((nama) => !entriAda.has(nama))) {
    const sudahDibaca = new Set(KATALOG.map((k) => k.database.toLowerCase()));
    for (const dbase of entriAda) sudahDibaca.add(dbase);
    const cadangan = await cariEntriCadangan(sudahDibaca);
    if (cadangan.length) hasil.push(...cadangan);
  }

  // Gabungkan unik per sumber + dbase. Baris dari tcabang milik database itu
  // sendiri dianggap paling akurat bila ada duplikat antar-schema.
  const peta = new Map();
  for (const row of hasil) {
    const kunci = `${row.sumber}:${row.dbase}`;
    const ada = peta.get(kunci);
    if (!ada) {
      peta.set(kunci, row);
      continue;
    }
    const baruSendiri = row._dari === row.dbase;
    const adaSendiri = ada._dari === ada.dbase;
    if (baruSendiri && !adaSendiri) peta.set(kunci, row);
  }
  const daftar = [...peta.values()].map(({ _dari, ...row }) => row);

  for (const nama of ["entri", "bsm"]) {
    if (status[nama] && status[nama].ok) {
      status[nama].jumlah = daftar.filter((r) => r.sumber === nama).length;
    }
  }
  if (status.entri && status.entri.ok) {
    status.entri.cabang = [
      ...new Set(daftar.filter((r) => r.sumber === "entri").map((r) => r.dbase)),
    ];
  }
  statusKatalog = status;

  const urutan = { entri: 0, bsm: 1 };
  daftar.sort((a, b) => {
    const beda = (urutan[a.sumber] ?? 9) - (urutan[b.sumber] ?? 9);
    if (beda !== 0) return beda;
    return String(a.dbase).localeCompare(String(b.dbase), "id", {
      numeric: true,
    });
  });

  cache = { at: Date.now(), rows: daftar };
  return daftar;
};

const getByDbase = async (dbase) => {
  const kunci = String(dbase || "").trim().toLowerCase();
  if (!kunci) return null;
  const rows = await listCabang();
  return rows.find((r) => r.dbase === kunci) || null;
};

const infoKatalog = () => ({
  versi: VERSI,
  entri: statusKatalog.entri || {
    database: KATALOG[0].database,
    ok: null,
  },
  bsm: statusKatalog.bsm || {
    database: KATALOG[1].database,
    ok: null,
  },
});

module.exports = { VERSI, listCabang, getByDbase, infoKatalog };
