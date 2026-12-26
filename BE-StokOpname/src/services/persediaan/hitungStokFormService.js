const db = require("../../config/database");
const { expiredOrZero } = require("../../utils/date");
const voiceResolver = require("./voiceResolverService");
const voiceKoreksi = require("./voiceKoreksiService");
const { adaKolom: adaKolomPenghitung, namaPenghitung } = require("./hitungStokPenghitung");
const { adaKolom: adaKolomManual, namaManual } = require("./hitungStokManual");
const barangPusat = require("./barangPusat");

// Penanda manual diturunkan dari kode 0 + nama terisi, bukan kolom flag
// terpisah. Klien baru mengirim `manual`, tetapi data lama atau klien lain
// bisa hanya mengirim kode 0 dengan nama, jadi keduanya dikenali.
const isManualRow = (d) => {
  if (d.manual === true) return true;
  const sku = String(d.sku ?? "").trim();
  if (sku === "MANUAL") return true;
  return sku === "0" && String(d.namaBarang ?? "").trim() !== "";
};

// -- Generate Nomor Otomatis ------------------------------------------
// Format: HT.{yymm}.{4digit}
const getMaxNomor = async (tanggal) => {
  const d = new Date(tanggal);
  const yy = String(d.getFullYear()).slice(2);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const prefix = `HT.${yy}${mm}.`;

  const [[row]] = await db.query(
    `SELECT IFNULL(MAX(CAST(RIGHT(hit_nomor, 4) AS UNSIGNED)), 0) AS max_val
     FROM thitungstok
     WHERE hit_nomor LIKE ?`,
    [`${prefix}%`]
  );
  const nextNum = 10000 + Number(row.max_val) + 1;
  return `${prefix}${String(nextNum).slice(-4)}`;
};

// -- Lookup Gudang ----------------------------------------------------
const getGudang = async () => {
  const [rows] = await db.query(
    `SELECT gdg_kode AS kode, gdg_nama AS nama FROM tgudang ORDER BY gdg_nama`
  );
  return rows;
};

// -- Lookup SKU, satu baris per kode barang ----------------------------
// Saldo stok satu gudang untuk sekumpulan SKU. tmasterstok menyimpan mutasi
// masuk dan keluar, jadi saldo adalah selisih total keduanya (rumus yang sama
// dengan laporan Entri). Dibaca sekali untuk semua kode, bukan per barang.
// Gudang kosong berarti pemanggil tidak butuh stok (sumber selain Entri),
// jadi peta kosong dikembalikan dan baris tidak diberi properti stok.
const petaStokSKU = async (kode, gudang) => {
  if (!gudang || !kode.length) return new Map();
  const [rows] = await db.query(
    `SELECT mst_brg_kode AS sku,
            ROUND(IFNULL(SUM(mst_stok_in - mst_stok_out), 0), 4) AS stok
       FROM tmasterstok
      WHERE mst_gdg_kode = ? AND mst_brg_kode IN (?)
      GROUP BY mst_brg_kode`,
    [gudang, kode]
  );
  return new Map(
    rows.map((row) => [String(row.sku), Number(row.stok) || 0])
  );
};

// Expired tidak ikut: daftar pilihan cukup kode, nama, satuan, dan stok,
// sedangkan batch expired dibaca terpisah saat sheet dibuka.
// Stok diambil untuk gudang yang sedang dihitung, karena hitung stok selalu
// per gudang dan stok cabang (brg_stok) menggabungkan semua gudang.
// Barang lokal didahulukan; kode yang hanya ada di pusat diambil dari master
// pusat, lalu disalin ke cabang saat dokumen disimpan.
const ambilSKU = async (kodeList, batas = 100, gudang = "") => {
  const kode = [...new Set((kodeList || []).map((k) => String(k)))].filter(Boolean);
  if (!kode.length) return [];
  const [rows] = await db.query(
    `SELECT
       b.brg_kode AS sku,
       b.brg_nama AS namaBarang,
       b.brg_satuan AS satuan
     FROM tbarang b
     WHERE b.brg_kode IN (?)
     GROUP BY b.brg_kode, b.brg_nama, b.brg_satuan
     ORDER BY b.brg_nama
     LIMIT ${Number(batas)}`,
    [kode]
  );
  const stok = await petaStokSKU(kode, gudang);
  // Gudang kosong berarti stok tidak diminta (sumber selain Entri), jadi baris
  // dibiarkan tanpa properti stok sama sekali.
  const lengkapi = (row) =>
    gudang ? { ...row, stok: stok.get(String(row.sku)) || 0 } : row;
  const lokal = rows.map(lengkapi);
  const ada = new Set(lokal.map((row) => String(row.sku)));
  const sisa = kode.filter((k) => !ada.has(k));
  // Barang yang baru ada di master pusat belum punya mutasi di cabang, jadi
  // stok gudangnya memang 0 sampai barang itu diterima.
  if (!sisa.length) return lokal;
  const pusat = await barangPusat.ambilBarang(sisa, batas);
  return [...lokal, ...pusat.map(lengkapi)];
};

// Tanggal expired yang sudah terdaftar untuk satu SKU di gudang ini. Dipakai
// chip batch di sheet, karena daftar pencarian tidak lagi membawa expired.
// Tanggal nol (1899-12-30 / 0000-00-00) berarti "tanpa expired", bukan batch.
const daftarExpiredSKU = async (gudang, sku) => {
  const [rows] = await db.query(
    `SELECT DISTINCT DATE_FORMAT(mst_expired_date, '%Y-%m-%d') AS expired
     FROM tmasterstok
     WHERE mst_brg_kode = ?
       AND mst_gdg_kode = ?
       AND mst_expired_date NOT IN ('1899-12-30', '0000-00-00')
     ORDER BY mst_expired_date`,
    [sku, gudang]
  );
  return rows.map((row) => row.expired);
};

// Saldo sistem per batch (barang + expired) di satu gudang. Dipakai popup
// status batch saat angka stok di kartu pencarian diketuk.
// Dua tanggal nol (1899-12-30 dan 0000-00-00) adalah bucket "tanpa expired"
// yang sama, jadi digabung di sini; kalau tidak, satu barang bisa tampil dua
// baris yang sebenarnya satu batch. Batch minus ditaruh paling atas supaya
// masalah alokasi expired langsung terlihat.
const TANPA_EXPIRED = "1899-12-30";

const rincianBatchSKU = async (gudang, sku) => {
  const [rows] = await db.query(
    `SELECT
       CASE
         WHEN mst_expired_date IS NULL
           OR DATE_FORMAT(mst_expired_date, '%Y-%m-%d') IN ('0000-00-00', '1899-12-30')
         THEN '${TANPA_EXPIRED}'
         ELSE DATE_FORMAT(mst_expired_date, '%Y-%m-%d')
       END AS expired,
       ROUND(IFNULL(SUM(mst_stok_in), 0), 4) AS masuk,
       ROUND(IFNULL(SUM(mst_stok_out), 0), 4) AS keluar,
       ROUND(IFNULL(SUM(mst_stok_in - mst_stok_out), 0), 4) AS saldo
     FROM tmasterstok
     WHERE mst_brg_kode = ?
       AND mst_gdg_kode = ?
     GROUP BY expired`,
    [sku, gudang]
  );
  return rows
    .map((row) => ({
      expired: String(row.expired),
      masuk: Number(row.masuk) || 0,
      keluar: Number(row.keluar) || 0,
      saldo: Number(row.saldo) || 0,
    }))
    .sort((a, b) => {
      const aMinus = a.saldo < 0;
      const bMinus = b.saldo < 0;
      if (aMinus !== bMinus) return aMinus ? -1 : 1;
      const aTanpa = a.expired === TANPA_EXPIRED;
      const bTanpa = b.expired === TANPA_EXPIRED;
      if (aTanpa !== bTanpa) return aTanpa ? -1 : 1;
      return a.expired.localeCompare(b.expired);
    });
};

// Pencarian LIKE ringan: hanya kode barang, tanpa join stok. Dipakai untuk
// beberapa varian ejaan, lalu detailnya diambil sekali lewat ambilSKU.
// Pencarian ikut menyentuh master pusat untuk barang yang belum ada di cabang.
const cariSkuLike = (pola, batas = 100) =>
  barangPusat.cariKodeLike(pola, batas);

/**
 * Pencocokan nama barang untuk pencarian barang.
 *
 * Pengenalan suara PWA berjalan dengan bahasa Indonesia, jadi kata Inggris
 * ditulis menurut bunyi Indonesia ("earloop" menjadi "irlup"), dan kode seperti
 * "N3" bisa tertulis "M3" atau "entri". Ketikan operator juga sering memakai
 * ejaan yang sama. Karena itu setiap pencarian dicocokkan langsung ke kata-kata
 * nama barang dan SKU yang ada di database, lalu diberi skor:
 *   1,00 kata sama persis            "n3"  ~ "RICE COOKER N3"
 *   0,90 kode sejenis beda 1 huruf   "m3"  ~ "N3 BLOOD LANCETTE"
 *   0-1  kemiripan rangka konsonan   "irlup" ~ "MASKER EARLOOP" (ambang 0,85)
 *   0,50 hanya potongan LIKE         "entri" ~ "CENTRIFUGE"
 * Hasil diurutkan dari skor tertinggi, jadi nama barang yang paling mungkin
 * dimaksud muncul lebih dulu, sementara kecocokan persis tetap ikut tampil.
 */
const GANTI_BUNYI = [
  ["ph", "f"],
  ["ck", "k"],
  ["c", "k"],
  ["q", "k"],
  ["v", "f"],
  ["z", "s"],
  ["y", "i"],
  ["x", "ks"],
  // "syringe" diucapkan "sirinj": bunyi j dan g sama-sama dj.
  ["j", "g"],
];
const SKOR_KODE_SEJENIS = 0.9;
const SKOR_LIKE = 0.5;
const AMBANG_RANGKA = 0.85;
const MAKS_TERDEKAT = 15;
const MAKS_ALTERNATIF = 8;
// Delapan alternatif suara bisa menghasilkan puluhan varian ejaan. Dibatasi
// supaya satu pencarian tidak menembak puluhan query LIKE sekaligus; urutannya
// sudah dari ejaan asli, gabungan, lalu alternatif, jadi yang penting tetap ikut.
const MAKS_VARIAN = 20;
// Jalur bunyi membandingkan setiap barang dengan Levenshtein, jadi paling mahal.
// Cukup untuk ejaan asli dan gabungannya; alternatif sisanya tetap dicari lewat
// LIKE supaya pencarian suara tidak terasa lambat.
const MAKS_RANGKA_VARIAN = 3;

// Kata yang tidak cukup menunjukkan barang tertentu. Ucapan yang hanya berisi
// kata ini ("biru", "box", "xl") belum boleh dianggap yakin, karena barang biru
// atau dus bisa banyak dan maksud operator belum tentu warna atau kemasannya.
const KATA_UMUM = new Set([
  "warna", "merah", "biru", "hijau", "kuning", "hitam", "putih", "abu", "abuabu",
  "orange", "oranye", "pink", "ungu", "coklat", "cokelat", "bening", "transparan",
  "kecil", "sedang", "besar", "panjang", "pendek", "tebal", "tipis", "jumbo",
  "ukuran", "size", "xs", "s", "m", "l", "xl", "xxl", "xxxl",
  "pcs", "pc", "box", "dus", "pack", "pak", "roll", "gulung", "botol", "tube",
  "sachet", "ampul", "vial", "strip", "lembar", "buah", "unit", "set", "pot",
  "isi", "barang", "item", "stok", "obat", "alat", "medis", "baru", "tipe",
  "type", "nomor", "no",
]);
// Kata sambung yang sering salah dengar: mesin id-ID menulis "with" sebagai
// "wit" atau "wid". Saat tidak cocok dengan nama mana pun, kata ini dilewati
// supaya kata lain yang benar tetap bisa memilih barang.
const KATA_SAMBUNG = new Set([
  "with",
  "withs",
  "wit",
  "wits",
  "wid",
  "wif",
  "wis",
  "wiv",
  "dengan",
  "untuk",
]);
// Batas LIKE 60 kode: cukup beragam untuk dipilih operator, tanpa membaca
// ratusan SKU yang akhirnya terpotong batas tampil.
const MAKS_LIKE = 60;
const MAKS_BARIS = 300;
const MAKS_TAMPIL = 60;
const UMUR_CACHE_NAMA = 10 * 60 * 1000;

let cacheNama = { dbase: "", waktu: 0, data: [] };

const pecahKata = (teks) =>
  String(teks)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

// Ejaan huruf dan angka seperti diucapkan. "N3" diucapkan "en tri" dan ditulis
// mesin suara sebagai "entri" atau "entry", padahal barangnya berkode N3.
// Hanya varian yang berbentuk kode (ada huruf dan angka) yang dipakai, supaya
// kata biasa seperti "tri" tidak berubah menjadi pencarian angka "3".
const EJAAN = {
  sembilan: "9",
  delapan: "8",
  three: "3",
  seven: "7",
  eight: "8",
  empat: "4",
  tujuh: "7",
  tiga: "3",
  lima: "5",
  four: "4",
  five: "5",
  nine: "9",
  satu: "1",
  tree: "3",
  zero: "0",
  enam: "6",
  eks: "x",
  six: "6",
  two: "2",
  one: "1",
  tri: "3",
  try: "3",
  dua: "2",
  nol: "0",
  bee: "b",
  see: "c",
  dee: "d",
  gee: "g",
  ell: "l",
  pee: "p",
  tee: "t",
  vee: "v",
  zee: "z",
  jay: "j",
  kay: "k",
  eye: "i",
  you: "u",
  why: "y",
  zed: "z",
  zet: "z",
  ess: "s",
  ex: "x",
  be: "b",
  ce: "c",
  de: "d",
  ef: "f",
  ge: "g",
  ha: "h",
  je: "j",
  ka: "k",
  ki: "q",
  el: "l",
  em: "m",
  en: "n",
  pe: "p",
  er: "r",
  es: "s",
  te: "t",
  ve: "v",
  we: "w",
  ye: "y",
  a: "a",
  e: "e",
  i: "i",
  o: "o",
  u: "u",
};
const KUNCI_EJAAN = Object.keys(EJAAN).sort((a, b) => b.length - a.length);
const POLA_KODE_UCAP = /^(?=.*[a-z])(?=.*\d)[a-z0-9]{1,4}$/;

// Kata yang terbukti salah didengar dan kata yang dimaksud, diisi dari kejadian
// nyata: "earloop" ditulis mesin suara "I love", "airlux", atau "sherlock".
// Frasa dicocokkan utuh per kata.
const SALAH_DENGAR = [
  { dengar: ["i", "love"], maksud: "earloop" },
  { dengar: ["love"], maksud: "earloop" },
  { dengar: ["air", "loop"], maksud: "earloop" },
  { dengar: ["air", "loup"], maksud: "earloop" },
  { dengar: ["ear", "loop"], maksud: "earloop" },
  { dengar: ["airlux"], maksud: "earloop" },
  { dengar: ["airluk"], maksud: "earloop" },
  { dengar: ["sherlock"], maksud: "earloop" },
  { dengar: ["sherlok"], maksud: "earloop" },
  // DECAFIX 10X5: mesin suara menulisnya sebagai nama orang atau tempat.
  { dengar: ["de", "taufik"], maksud: "decafix" },
  { dengar: ["detaufik"], maksud: "decafix" },
  { dengar: ["de", "kafe"], maksud: "decafix" },
  { dengar: ["de", "cafe"], maksud: "decafix" },
  { dengar: ["decafe"], maksud: "decafix" },
  { dengar: ["tk", "fix"], maksud: "decafix" },
  { dengar: ["tkfix"], maksud: "decafix" },
  // Ejaan lapangan berikutnya: konsonannya tetap d-k-f-k, vokalnya bergeser.
  // Didaftarkan supaya barang ini tidak bergantung pada AI yang sedang sibuk.
  { dengar: ["decavic"], maksud: "decafix" },
  { dengar: ["decovic"], maksud: "decafix" },
  { dengar: ["dkvic"], maksud: "decafix" },
  { dengar: ["decavix"], maksud: "decafix" },
  { dengar: ["decafic"], maksud: "decafix" },
  { dengar: ["decafik"], maksud: "decafix" },
  { dengar: ["dekafik"], maksud: "decafix" },
  { dengar: ["dekavik"], maksud: "decafix" },
  { dengar: ["deca", "vik"], maksud: "decafix" },
  { dengar: ["deka", "vik"], maksud: "decafix" },
  { dengar: ["deca", "fik"], maksud: "decafix" },
  { dengar: ["deka", "fik"], maksud: "decafix" },
  { dengar: ["dek", "afik"], maksud: "decafix" },
  // "kafe" dan "cafe" hanya muncul di DECAFIX, jadi aman dipetakan langsung.
  // Kata sambung di depannya ("di kafe", "the cafe") dibuang saat pemetaan.
  { dengar: ["kafe"], maksud: "decafix" },
  { dengar: ["cafe"], maksud: "decafix" },
  { dengar: ["dikafe"], maksud: "decafix" },
  { dengar: ["dekafe"], maksud: "decafix" },
  { dengar: ["dikafix"], maksud: "decafix" },
  { dengar: ["dekafix"], maksud: "decafix" },
  { dengar: ["dekapix"], maksud: "decafix" },
  { dengar: ["decapix"], maksud: "decafix" },
  { dengar: ["deca", "fix"], maksud: "decafix" },
  { dengar: ["deka", "fix"], maksud: "decafix" },
];

// Kata sambung yang sering ikut tertangkap mesin suara di depan nama barang.
// Dibuang hanya dari hasil pemetaan kamus, bukan dari ejaan asli.
const KATA_SAMBUNG_UCAP = new Set(["di", "de", "d", "the", "t"]);

const gantiFrasa = (kata, dari, maksud) => {
  const hasil = [];
  for (let i = 0; i < kata.length; i++) {
    if (dari.every((k, j) => kata[i + j] === k)) {
      hasil.push(maksud);
      i += dari.length - 1;
    } else {
      hasil.push(kata[i]);
    }
  }
  return hasil;
};

const ejaKata = (kata) => {
  let sisa = kata;
  let hasil = "";
  while (sisa) {
    const potong = KUNCI_EJAAN.find((kunci) => sisa.startsWith(kunci));
    if (!potong) return null;
    hasil += EJAAN[potong];
    sisa = sisa.slice(potong.length);
  }
  return hasil;
};

// Satuan diucapkan terpisah dari angkanya: "10 mili", "sepuluh mili",
// "ten mililiter". Nama barang menulisnya menempel ("10ML"), jadi ucapan harus
// disatukan lebih dulu sebelum aturan kode yang sudah ada ikut mencocokkan.
const SATUAN_UCAP = {
  "mili liter": "ml",
  "mili litre": "ml",
  "milli liter": "ml",
  "em el": "ml",
  millilitre: "ml",
  milliliter: "ml",
  mililitre: "ml",
  mililiter: "ml",
  milli: "ml",
  mili: "ml",
  emel: "ml",
  ml: "ml",
  "ce ce": "cc",
  "si si": "cc",
  cc: "cc",
};

const ANGKA_SATU = {
  nol: 0,
  satu: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const ANGKA_PULUHAN = {
  sepuluh: 10,
  sebelas: 11,
  seratus: 100,
  seribu: 1000,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  thousand: 1000,
};

const PULUHAN_INGGRIS = new Set([
  "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
]);

// Angka di depan satuan saja yang disatukan. "10" tanpa satuan dibiarkan,
// karena terlalu umum untuk dijadikan kata kunci.
const bacaAngka = (kata, i) => {
  const kini = kata[i];
  if (!kini) return null;
  if (/^\d+$/.test(kini)) return { nilai: Number(kini), pakai: 1 };

  if (Object.hasOwn(ANGKA_PULUHAN, kini)) {
    const lanjut = kata[i + 1];
    if (PULUHAN_INGGRIS.has(kini) && ANGKA_SATU[lanjut] > 0) {
      return { nilai: ANGKA_PULUHAN[kini] + ANGKA_SATU[lanjut], pakai: 2 };
    }
    return { nilai: ANGKA_PULUHAN[kini], pakai: 1 };
  }

  if (!Object.hasOwn(ANGKA_SATU, kini)) return null;
  const satu = ANGKA_SATU[kini];
  const lanjut = kata[i + 1];
  if (lanjut === "belas") return { nilai: 10 + satu, pakai: 2 };
  if (lanjut === "puluh") {
    const sisa = ANGKA_SATU[kata[i + 2]];
    return sisa === undefined
      ? { nilai: 10 * satu, pakai: 2 }
      : { nilai: 10 * satu + sisa, pakai: 3 };
  }
  if (lanjut === "ratus" || lanjut === "hundred") {
    return { nilai: 100 * satu, pakai: 2 };
  }
  if (lanjut === "ribu" || lanjut === "thousand") {
    return { nilai: 1000 * satu, pakai: 2 };
  }
  return { nilai: satu, pakai: 1 };
};

const bacaSatuan = (kata, i) => {
  const dua = `${kata[i] || ""} ${kata[i + 1] || ""}`;
  if (Object.hasOwn(SATUAN_UCAP, dua)) return { tulis: SATUAN_UCAP[dua], pakai: 2 };
  const satu = kata[i] || "";
  if (Object.hasOwn(SATUAN_UCAP, satu)) return { tulis: SATUAN_UCAP[satu], pakai: 1 };
  return null;
};

const normalisasiSatuan = (kata) => {
  const hasil = [];
  for (let i = 0; i < kata.length; i++) {
    const angka = bacaAngka(kata, i);
    const satuan = angka && bacaSatuan(kata, i + angka.pakai);
    if (!satuan) {
      hasil.push(kata[i]);
      continue;
    }
    hasil.push(`${angka.nilai}${satuan.tulis}`);
    i += angka.pakai + satuan.pakai - 1;
  }
  return hasil;
};

/**
 * Kata kunci yang dicari: ejaan asli lebih dulu, lalu versi kodenya, lalu
 * versi kamus salah dengar.
 *
 * Terjemahan dilakukan per kelompok kata, bukan per frasa. Dulu "entri" berhasil
 * menjadi "n3", tetapi "apron entri" gagal karena kata "apron" tidak bisa dieja.
 * Sekarang kelompok yang bisa dieja diterjemahkan di posisinya sendiri:
 * "apron entri" -> "apron n3", "apron en tri" -> "apron n3", "n 3" -> "n3".
 * Kode hasil terjemahan harus punya huruf dan angka (maksimal 4 karakter),
 * supaya kata biasa seperti "tri" tidak berubah menjadi pencarian angka "3".
 */
const bisaJadiKode = (kata) => kata.length <= 2 || ejaKata(kata) !== null;

// Kelompokkan kata yang bisa dieja menjadi kode ("en", "tri" -> "n3").
const gabungKode = (kata) => {
  const bagian = [];
  let gabung = [];
  const tutupGabung = () => {
    if (!gabung.length) return;
    const mentah = gabung.join("");
    const kode = ejaKata(mentah) ?? mentah;
    bagian.push(POLA_KODE_UCAP.test(kode) ? kode : gabung.join(" "));
    gabung = [];
  };

  for (const k of kata) {
    if (bisaJadiKode(k)) {
      gabung.push(k);
      continue;
    }
    tutupGabung();
    bagian.push(k);
  }
  tutupGabung();
  return bagian.join(" ");
};

/**
 * Padanan kamus untuk satu ejaan. Dipisah dari varianPencarian supaya pencarian
 * bisa membedakan ejaan karangan mesin suara dari padanan yang sudah dikurasi.
 */
const varianKamus = (search) => {
  const dasar = String(search).toLowerCase().replace(/\s+/g, " ").trim();
  if (!dasar) return [];
  const kata = pecahKata(dasar);
  if (!kata.length) return [];
  const hasil = [];
  for (const { dengar, maksud } of SALAH_DENGAR) {
    const ada = kata.some((_, i) => dengar.every((k, j) => kata[i + j] === k));
    if (!ada) continue;
    // "di kafe" menjadi "di decafix" sebelum kata sambungnya dibuang.
    const ganti = gantiFrasa(kata, dengar, maksud)
      .filter((k) => !KATA_SAMBUNG_UCAP.has(k))
      .join(" ");
    if (ganti && ganti !== dasar && !hasil.includes(ganti)) hasil.push(ganti);
  }
  return hasil;
};

const varianPencarian = (search) => {
  const dasar = String(search).toLowerCase().replace(/\s+/g, " ").trim();
  if (!dasar) return [];
  const kata = pecahKata(dasar);
  if (!kata.length) return [];

  const daftar = [dasar];
  const varian = gabungKode(kata);
  if (varian && varian !== dasar) daftar.push(varian);

  const kataSatuan = normalisasiSatuan(kata);
  if (kataSatuan.join(" ") !== kata.join(" ")) {
    const varianSatuan = gabungKode(kataSatuan);
    if (varianSatuan && !daftar.includes(varianSatuan)) daftar.push(varianSatuan);
  }

  // Kamus dipakai sebagai varian tambahan, bukan pengganti: ejaan asli tetap
  // dicari, jadi "airloop" (barang MEDIA AIRLOOP) tidak tertukar dengan earloop.
  for (const ganti of varianKamus(dasar)) {
    if (!daftar.includes(ganti)) daftar.push(ganti);
  }

  return daftar;
};

/**
 * Varian gabungan untuk transkrip yang terpisah dua kata. Mesin suara sering
 * menulis "earloop" sebagai "ear loop" atau "air loop", dan pencarian utuh
 * seperti itu tidak menemukan apa pun. Hanya kata huruf yang digabung, supaya
 * "n 3" tetap ditangani jalur kode.
 */
const varianGabung = (search) => {
  const kata = pecahKata(search);
  if (kata.length < 2) return [];
  if (!kata.every((k) => /^[a-z]+$/.test(k))) return [];

  const hasil = [];
  const semua = kata.join("");
  // Batas bawah 4 supaya transkrip yang terpecah dua potongan pendek tetap
  // digabung: "DK vx" -> "dkvx" menemukan DECAFIX, sedangkan "n 3" tidak
  // pernah sampai ke sini karena mengandung angka.
  if (semua.length >= 4 && semua.length <= 24) hasil.push(semua);

  // Pasangan bersebelahan: "masker air loop" -> "masker airloop".
  for (let i = 0; i < kata.length - 1; i++) {
    const pasangan = kata[i] + kata[i + 1];
    if (pasangan.length < 5) continue;
    hasil.push(
      [...kata.slice(0, i), pasangan, ...kata.slice(i + 2)].join(" ")
    );
  }
  return [...new Set(hasil)];
};

// Rangka kata ucapan dihitung sekali per kata, bukan sekali per baris: tanpa
// ini pencarian berbasis bunyi memanggil fungsi yang sama ribuan kali.
const cacheRangka = new Map();

const rangkaKata = (kata) => {
  const tersimpan = cacheRangka.get(kata);
  if (tersimpan !== undefined) return tersimpan;
  // Huruf besar dibuang oleh filter [^a-z0-9], jadi teks dinormalkan dulu:
  // "DKvx" dan "dkvx" harus menghasilkan rangka yang sama.
  let teks = String(kata || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  for (const [dari, ke] of GANTI_BUNYI) teks = teks.replaceAll(dari, ke);
  const hasil = teks.replace(/[aeiou]/g, "").replace(/(.)\1+/g, "$1");
  if (cacheRangka.size > 5000) cacheRangka.clear();
  cacheRangka.set(kata, hasil);
  return hasil;
};

// Kode barang pendek berangka ("n3", "m3", "a4") dibandingkan sebagai kode,
// bukan lewat rangka konsonan: rangkanya cuma satu huruf dan terlalu umum.
const POLA_KODE = /^(?=.*\d)(?=.*[a-z])[a-z0-9]{2,4}$/;

// Huruf yang mudah tertukar saat didengar: "N3" ditulis "M3" karena em dan en
// berselisih satu huruf. Pasangan lain dibatasi pada huruf yang memang mirip
// bunyinya, supaya "m3" tidak menarik semua kode berakhiran 3 seperti "f3".
const BUNYI_MIRIP = {
  m: "n",
  n: "m",
  b: "p",
  p: "b",
  d: "t",
  t: "d",
  g: "k",
  k: "g",
  f: "v",
  v: "f",
  s: "z",
  z: "s",
  l: "r",
  r: "l",
  i: "e",
  e: "i",
  u: "o",
  o: "u",
};

const hurufMirip = (a, b) => a === b || BUNYI_MIRIP[a] === b;

const bedaSatuHuruf = (a, b) => {
  if (a.length !== b.length || a === b) return false;
  let beda = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    // Angka harus sama persis: "m3" boleh dekat ke "n3", tidak ke "m4".
    if (/\d/.test(a[i]) || /\d/.test(b[i])) return false;
    if (!hurufMirip(a[i], b[i])) return false;
    beda += 1;
    if (beda > 1) return false;
  }
  return beda === 1;
};

const jarakLevenshtein = (a, b) => {
  let sebelumnya = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const sekarang = [i];
    for (let j = 1; j <= b.length; j++) {
      sekarang[j] = Math.min(
        sebelumnya[j] + 1,
        sekarang[j - 1] + 1,
        sebelumnya[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    sebelumnya = sekarang;
  }
  return sebelumnya[b.length];
};

const kemiripan = (a, b) =>
  a === b ? 1 : 1 - jarakLevenshtein(a, b) / Math.max(a.length, b.length);

// Kata pendek ("x", "3") dilewati: rangkanya terlalu umum dan memunculkan
// kecocokan palsu ke nama barang yang sama sekali lain.
const rangkaKataNamaValid = (kata) =>
  kata.length >= 3 && rangkaKata(kata).length >= 3;

const siapkanBaris = (nama, sku) => {
  const kataNama = pecahKata(nama);
  const kata = new Set([...kataNama, ...pecahKata(sku)]);
  const semua = [...kata];

  // Nama barang sering terdiri dari dua kata yang diucapkan menyatu: mesin suara
  // menulis "DECAFIX" sebagai "DKvx", padahal di database namanya "DECA FIX".
  // Rangka per kata cuma menyisakan "dk" (dibuang karena terlalu pendek) dan
  // "fks", jadi pasangan kata dan gabungan seluruh nama ikut disiapkan.
  const rangkaGabung = [];
  for (let i = 0; i < kataNama.length - 1; i++) {
    const gabung = kataNama[i] + kataNama[i + 1];
    if (gabung.length >= 4) rangkaGabung.push(rangkaKata(gabung));
  }
  if (kataNama.length >= 2 && kataNama.length <= 4) {
    rangkaGabung.push(rangkaKata(kataNama.join("")));
  }

  return {
    nama,
    kata,
    kode: semua.filter((k) => POLA_KODE.test(k)),
    rangka: semua.filter(rangkaKataNamaValid).map(rangkaKata),
    rangkaGabung: [...new Set(rangkaGabung)],
  };
};

// Kapasitas ("10ml") harus sama persis: 10ML dan 1ML barang yang berbeda, jadi
// kemiripan rangka tidak dipakai untuk token ukuran.
const POLA_UKURAN = /^\d+(ml|cc|ltr)$/;

// Nilai mentah per kata: 1 = kata sama, 0,9 = kode sejenis, selain itu nilai
// kemiripan rangka konsonan (0-1). Ambang diterapkan pada rata-rata satu baris,
// supaya ucapan dua kata seperti "blod lanset" tidak gugur hanya karena satu
// katanya sedikit meleset ("lanset" ~ "lancette" = 0,75).
const nilaiKata = (ucap, baris, pakaiRangka) => {
  if (baris.kata.has(ucap)) return { nilai: 1, sama: true, jenis: "kata" };
  if (POLA_UKURAN.test(ucap)) {
    return { nilai: 0, sama: false, jenis: "kosong" };
  }
  if (POLA_KODE.test(ucap) && baris.kode.some((kode) => bedaSatuHuruf(ucap, kode))) {
    return { nilai: SKOR_KODE_SEJENIS, sama: false, jenis: "kode" };
  }
  if (!pakaiRangka || !rangkaKataNamaValid(ucap)) {
    return { nilai: 0, sama: false, jenis: "kosong" };
  }
  const rangkaUcap = rangkaKata(ucap);
  let terbaik = 0;
  for (const rangka of baris.rangka) {
    const nilai = kemiripan(rangkaUcap, rangka);
    if (nilai > terbaik) terbaik = nilai;
  }
  // Rangka gabungan hanya menambah peluang cocok; nilainya tetap dibandingkan
  // dengan ambang yang sama, jadi nama panjang tidak otomatis dianggap mirip.
  for (const rangka of baris.rangkaGabung || []) {
    const nilai = kemiripan(rangkaUcap, rangka);
    if (nilai > terbaik) terbaik = nilai;
  }
  return { nilai: terbaik, sama: false, jenis: "rangka" };
};

const nilaiBaris = (kataUcap, baris, pakaiRangka) => {
  const kosong = { nilai: 0, sama: false, tertutup: false, isi: 0, generik: false, rangka: false };
  if (!kataUcap.length) return kosong;

  let total = 0;
  let dinilai = 0;
  let sama = true;
  let tertutup = true;
  let isi = 0;
  let generik = true;
  let rangka = false;
  for (const ucap of kataUcap) {
    const hasil = nilaiKata(ucap, baris, pakaiRangka);
    const dikenal =
      hasil.jenis === "kata" ||
      hasil.jenis === "kode" ||
      (hasil.jenis === "rangka" && hasil.nilai > 0);
    if (!dikenal && KATA_SAMBUNG.has(ucap)) continue;

    // Rangka yang hampir sama ("siring" ~ "syringe") sudah cukup yakin untuk
    // dianggap tertutup, jadi AI tidak dipanggil dan pencarian tetap cepat.
    const yakin =
      hasil.jenis === "kata" ||
      hasil.jenis === "kode" ||
      (hasil.jenis === "rangka" && hasil.nilai >= AMBANG_RANGKA);

    dinilai += 1;
    total += hasil.nilai;
    if (!hasil.sama) sama = false;
    if (!yakin) tertutup = false;
    if (hasil.jenis === "rangka") rangka = true;
    if (!KATA_UMUM.has(ucap)) {
      generik = false;
      if (hasil.jenis === "kata" || hasil.jenis === "kode") isi += 1;
    }
  }
  if (!dinilai) return kosong;

  return {
    nilai: total / dinilai,
    sama,
    tertutup,
    isi,
    generik: generik && isi === 0,
    rangka,
  };
};

// Daftar nama dipakai setiap pencarian suara; cache per database supaya
// tbarang tidak dibaca ulang di setiap ketukan. Barang pusat yang belum ada di
// cabang ikut, supaya ejaan dan ucapan bisa menemukannya.
const daftarNama = async () => {
  const dbase = db.getCurrentDatabase();
  const sekarang = Date.now();
  if (cacheNama.dbase === dbase && sekarang - cacheNama.waktu < UMUR_CACHE_NAMA) {
    return cacheNama.data;
  }
  const rows = await barangPusat.daftarBarang();
  const data = rows.map((row) => ({
    sku: row.sku,
    ...siapkanBaris(row.nama || "", row.sku || ""),
  }));
  cacheNama = { dbase, waktu: sekarang, data };
  return data;
};

// Satu putaran pencarian untuk sekumpulan varian ejaan, dipakai ejaan asli,
// ejaan kode, alternatif mesin suara, maupun tebakan AI.
const mutuBaris = (info) => {
  if (info.tertutup && !info.generik && info.isi > 0) return 3 + info.nilai;
  if (info.tertutup) return 2 + info.nilai;
  if (info.rangka) return 1 + info.nilai;
  return info.nilai;
};

const jalankanPencarian = async (varian, petaSumber = new Map()) => {
  if (!varian.length) return null;

  // LIKE tiap varian (ejaan asli, ejaan kode, alternatif, atau tebakan),
  // digabung tanpa duplikat. Join barang baru dijalankan sekali setelah SKU
  // terpilih.
  const hasilLike = await Promise.all(
    varian.map((kata) => cariSkuLike(`%${kata}%`))
  );
  // LIKE dicatat per varian, bukan digabung. Satu alternatif jelek ("the fix")
  // yang kebetulan kena LIKE tidak boleh mematikan jalur bunyi untuk varian
  // yang benar ("DKvx"), karena justru varian itulah yang tidak punya hasil LIKE.
  const adaLike = new Map();
  varian.forEach((kata, i) => adaLike.set(kata, hasilLike[i].length > 0));
  const skuLike = new Set(hasilLike.flat());
  // LIKE dari ejaan asli dan dari alternatif dipisah: hanya yang pertama boleh
  // menjadi hasil, yang kedua paling jauh jadi chip.
  const skuLikeAsli = new Set();
  const skuLikeAlternatif = new Set();
  varian.forEach((kata, i) => {
    const sumber = petaSumber.get(kata) || "asli";
    const target =
      sumber === "alternatif" || sumber === "gabung-alt"
        ? skuLikeAlternatif
        : skuLikeAsli;
    for (const sku of hasilLike[i]) target.add(String(sku));
  });

  const daftarKata = varian
    .map((kata) => ({ teks: kata, kata: pecahKata(kata) }))
    .filter((bagian) => bagian.kata.length);
  if (!daftarKata.length) return null;
  const dasar = daftarKata[0].teks;

  // Rangka konsonan dimatikan per varian yang sudah punya hasil LIKE, karena
  // rangka pendek ("entri" dan "natura" sama-sama "ntr") bisa menenggelamkan
  // hasil yang benar. Varian tanpa LIKE tetap memakai jalur bunyi, tetapi hanya
  // beberapa varian pertama: jalur ini membandingkan seluruh katalog sehingga
  // delapan alternatif suara membuat pencarian terasa lambat.
  const pakaiRangka = new Set(
    varian.slice(0, MAKS_RANGKA_VARIAN).filter((kata) => !adaLike.get(kata))
  );
  const data = await daftarNama();
  const skorSku = new Map();
  // SKU yang pernah cocok dengan ejaan asli atau gabungannya. Barang ini tetap
  // hasil walau kata yang menang kebetulan berasal dari alternatif.
  const skuAsli = new Set();
  for (const baris of data) {
    let terbaik = null;
    let dariAsli = false;
    for (const bagian of daftarKata) {
      const hasil = nilaiBaris(bagian.kata, baris, pakaiRangka.has(bagian.teks));
      if (hasil.nilai < AMBANG_RANGKA && !hasil.tertutup) continue;
      const sumber = petaSumber.get(bagian.teks) || "asli";
      // Padanan kamus yang datang dari alternatif tetap bukti terkurasi, bukan
      // tebakan mesin suara, jadi diperlakukan seperti ejaan asli.
      if (sumber === "asli" || sumber === "gabung" || sumber === "kamus-alt")
        dariAsli = true;
      const calon = {
        nilai: hasil.sama ? 1 : hasil.nilai,
        persis: hasil.sama,
        dibaca: bagian.teks,
        tertutup: hasil.tertutup,
        isi: hasil.isi,
        generik: hasil.generik,
        rangka: hasil.rangka,
        sumber,
      };
      if (!terbaik || mutuBaris(calon) > mutuBaris(terbaik)) terbaik = calon;
    }
    if (terbaik) {
      skorSku.set(baris.sku, terbaik);
      if (dariAsli) skuAsli.add(String(baris.sku));
    }
  }

  for (const sku of skuLike) {
    if (!skorSku.has(sku)) {
      // Hanya potongan LIKE, bukan kata utuh: beri tag "Hasil terdekat" supaya
      // "love" di dalam "GLOVE" tidak tampil seolah barang yang dimaksud.
      skorSku.set(sku, {
        nilai: SKOR_LIKE,
        persis: false,
        dibaca: null,
        tertutup: false,
        isi: 0,
        generik: false,
        rangka: false,
        sumber: "like",
      });
    }
  }

  // Kata isi yang tertutup utuh (atau kode sejenis) berarti aturan lama sudah
  // cukup. Kata umum dan kemiripan rangka tidak dihitung yakin, supaya "biru"
  // dan "airlux" tetap diteruskan ke AI: "airlux" menghasilkan rangka yang sama
  // dengan EARLOOP maupun MEDIA AIRLOOP, dan hanya AI yang bisa memilih.
  const barisKuat = [...skorSku.values()].filter(
    (info) => info.tertutup && !info.generik && info.isi > 0
  );
  // Varian gabungan yang hanya menghasilkan satu dua barang belum cukup bukti:
  // "air loop" bisa berarti AIRLOOP (1 barang) atau EARLOOP (26 barang), jadi
  // AI masih diberi kesempatan memilih. Gabungan yang didukung banyak barang
  // ("ear loop" -> EARLOOP) langsung dipercaya tanpa AI.
  // Alternatif mesin suara tidak pernah dihitung yakin: satu ejaan nyasar
  // ("dvc", "kovac") tidak boleh mematikan tebakan AI untuk ucapan aslinya.
  // Pengecualian: alternatif yang cocok dengan kamus salah dengar, karena
  // padanannya sudah dikurasi ("dkvic" dari hasil sementara, misalnya).
  const kuatAsli = barisKuat.some(
    (info) => info.sumber === "asli" || info.sumber === "kamus-alt"
  );
  const kuatGabung =
    barisKuat.filter((info) => info.sumber === "gabung").length >= 5;
  const kuat = kuatAsli || kuatGabung;
  // Ejaan asli sudah menghasilkan sesuatu, walau hanya kemiripan: alternatif
  // turun jadi cadangan dan tidak boleh menjadi hasil pencarian.
  const adaAsli = [...skorSku.values()].some(
    (info) =>
      info.sumber === "asli" ||
      info.sumber === "gabung" ||
      info.sumber === "kamus-alt"
  );
  return {
    skorSku,
    skuLike,
    dasar,
    data,
    kuat,
    adaAsli,
    skuAsli,
    skuLikeAsli,
    skuLikeAlternatif,
  };
};

const searchSKU = async (gudang, search = "", opsi = {}) => {
  const mulai = Date.now();
  const rapikan = (teks) =>
    String(teks || "").toLowerCase().replace(/\s+/g, " ").trim();
  const alternatif =
    opsi.sumber === "suara"
      ? [...new Set((opsi.alternatif || []).map(rapikan).filter(Boolean))].slice(
          0,
          MAKS_ALTERNATIF
        )
      : [];

  // Ejaan asli, ejaan kode lama, varian gabungan kata, dan semua alternatif
  // mesin suara dicari bersama. Alternatif tidak pernah menggantikan ejaan
  // asli, hanya menambah tafsiran yang mungkin.
  const varianAsli = varianPencarian(search);
  const varianGabungAsli = varianGabung(search);
  const varianAlternatif = alternatif.flatMap((teks) => varianPencarian(teks));
  const varianGabungAlternatif = alternatif.flatMap((teks) =>
    varianGabung(teks)
  );
  // Padanan kamus yang datang dari alternatif browser tetap dihitung bukti
  // terkurasi. Tanpa ini, hasil sementara "dkvic" yang benar bisa kalah oleh
  // final mesin suara yang meleset.
  const kamusAlternatif = new Set(
    alternatif.flatMap((teks) => varianKamus(teks))
  );
  const petaSumber = new Map();
  for (const teks of varianAsli) petaSumber.set(teks, "asli");
  for (const teks of varianGabungAsli) {
    if (!petaSumber.has(teks)) petaSumber.set(teks, "gabung");
  }
  for (const teks of varianAlternatif) {
    if (petaSumber.has(teks)) continue;
    petaSumber.set(
      teks,
      kamusAlternatif.has(teks) ? "kamus-alt" : "alternatif"
    );
  }
  for (const teks of varianGabungAlternatif) {
    if (petaSumber.has(teks)) continue;
    petaSumber.set(
      teks,
      kamusAlternatif.has(teks) ? "kamus-alt" : "gabung-alt"
    );
  }
  const varian = [
    ...new Set([
      ...varianAsli,
      ...varianGabungAsli,
      ...varianAlternatif,
      ...varianGabungAlternatif,
    ]),
  ].slice(0, MAKS_VARIAN);

  const inti = await jalankanPencarian(varian, petaSumber);
  if (!inti) return [];
  const {
    skorSku,
    skuLike,
    dasar,
    data,
    kuat: kuatAwal,
    adaAsli,
    skuAsli,
    skuLikeAsli,
    skuLikeAlternatif,
  } = inti;

  // SKU yang hanya cocok lewat alternatif mesin suara. Dicatat sekarang karena
  // penggabungan tebakan AI bisa menimpa sumber barisnya. Barang yang juga
  // cocok lewat ejaan asli atau LIKE asli tetap hasil pencarian.
  const skuAlternatif = new Set();
  for (const [sku, info] of skorSku) {
    if (info.sumber !== "alternatif" && info.sumber !== "gabung-alt") continue;
    if (skuAsli.has(String(sku))) continue;
    skuAlternatif.add(String(sku));
  }
  for (const sku of skuLikeAlternatif) {
    if (skuAsli.has(sku) || skuLikeAsli.has(sku)) continue;
    skuAlternatif.add(sku);
  }

  let tebakan = null;
  let prioritas = [];
  // Chip "Mungkin maksud", urut: produk frasa tebakan, lalu alternatif AI,
  // lalu baris alternatif yang turun jadi cadangan.
  const saranTebakan = [];

  // Koreksi operator dibaca lebih dulu. Saat pencarian sudah punya hasil kuat,
  // koreksi hanya boleh menguatkan barang yang sudah kuat itu. Koreksi yang
  // menunjuk barang lain tidak boleh menggeser hasil terkurasi, karena satu
  // ketukan keliru bisa menetap selamanya.
  const koreksiSemua =
    opsi.sumber === "suara"
      ? await voiceKoreksi.cariTeratas({ cabang: opsi.cabang, ucapan: search })
      : [];
  const koreksiKuat = (row) => {
    // Kunci skor bisa berupa angka atau teks, tergantung driver database.
    for (const [sku, info] of skorSku) {
      if (String(sku) !== String(row.sku)) continue;
      return !!(info.tertutup && !info.generik && info.isi > 0);
    }
    return false;
  };
  // Kamus dikurasi, jadi koreksi tidak boleh menggeser hasil kamus yang sudah
  // kuat. Di luar itu, koreksi operator tetap menang seperti sebelumnya.
  const koreksi =
    kuatAwal && varianKamus(search).length
      ? koreksiSemua.filter(koreksiKuat)
      : koreksiSemua;
  if (koreksi.length) {
    prioritas = koreksi.map((row) => row.sku);
    tebakan = {
      sumber: "koreksi",
      frase: koreksi[0].nama || "",
      yakin: 1,
      alternatif: koreksi.slice(1).map((row) => row.nama).filter(Boolean),
    };
  } else if (opsi.sumber === "suara" && !kuatAwal) {
    // Barang yang sudah muncul dari ucapan itu sendiri tetap hasil pencarian.
    // Hanya barang yang datang semata-mata dari tebakan AI yang jadi chip.
    const skuAwal = new Set([...skorSku.keys()].map(String));
    const hasil = await voiceResolver.tebak({
      ucapan: search,
      alternatif,
      data,
    });
    if (hasil) {
      const petaAi = new Map();
      petaAi.set(hasil.utama, "ai");
      if (hasil.alternatif) petaAi.set(hasil.alternatif, "ai-alt");
      const tambahan = await jalankanPencarian(
        [hasil.utama, hasil.alternatif].filter(Boolean),
        petaAi
      );
      if (tambahan && tambahan.skorSku.size) {
        for (const [sku, info] of tambahan.skorSku) {
          const lama = skorSku.get(sku);
          if (!lama) {
            skorSku.set(sku, { ...info, dibaca: null });
            continue;
          }
          if (mutuBaris(info) >= mutuBaris(lama)) {
            for (const kunci of [
              "nilai",
              "persis",
              "tertutup",
              "isi",
              "generik",
              "rangka",
              "sumber",
            ]) {
              lama[kunci] = info[kunci];
            }
          }
        }
        // Tebakan baru dianggap yakin kalau AI sendiri yakin dan tebakan
        // utamanya didukung cukup banyak barang. Kalau tidak, hasil harfiah
        // tetap di atas dan tebakan hanya jadi saran.
        const barisUtamaAi = [...tambahan.skorSku.values()].filter(
          (info) =>
            info.sumber === "ai" &&
            info.tertutup &&
            !info.generik &&
            info.isi > 0
        ).length;
        const ragu = !(Number(hasil.yakin) >= 0.75 && barisUtamaAi >= 5);
        tebakan = {
          sumber: hasil.sumber,
          frase: hasil.utama,
          yakin: hasil.yakin,
          ragu,
          alternatif: hasil.alternatif ? [hasil.alternatif] : [],
        };

        // Tebakan dipakai sebagai chip "Mungkin maksud": tidak pernah dipilih
        // otomatis, tetapi mengetuknya langsung membuka barangnya dan sekaligus
        // mengajari ucapan ini. Produk dari frasa tebakan didahulukan supaya
        // DECAFIX tampil sebelum merek lain yang hanya mirip bunyinya.
        const calonSaran = [];
        for (const [sku, info] of tambahan.skorSku) {
          if (info.sumber !== "ai" && info.sumber !== "ai-alt") continue;
          if (!info.tertutup || info.generik || info.isi === 0) continue;
          if (skuAwal.has(String(sku))) continue;
          calonSaran.push({
            sku: String(sku),
            utama: info.dibaca === hasil.utama ? 0 : 1,
            nilai: info.nilai,
          });
        }
        calonSaran.sort((a, b) => a.utama - b.utama || b.nilai - a.nilai);
        // Tebakan lemah tidak boleh memenuhi tiga slot chip. Sisakan satu slot
        // untuk kandidat lain yang mungkin lebih dekat bunyinya.
        const tebakanLemah =
          tebakan !== null &&
          tebakan.sumber !== "koreksi" &&
          Number(tebakan.yakin || 0) < 0.8;
        // Kandidat bunyi teratas tetap ditawarkan walau AI memilih kata lain,
        // supaya ejaan yang mirip DECAFIX tidak hilang dari chip.
        if (hasil.cadangan) {
          const skuCadangan = await cariSkuLike(`%${hasil.cadangan}%`, 2);
          for (const sku of skuCadangan) {
            if (skuAwal.has(String(sku))) continue;
            saranTebakan.push(String(sku));
          }
        }
        for (const baris of calonSaran.slice(0, tebakanLemah ? 2 : 3)) {
          saranTebakan.push(baris.sku);
        }
      }
    }
  }

  // Peringkat hasil: tebakan AI yang yakin, kata isi utuh, gabungan kata,
  // alternatif mesin suara, kata umum saja, lalu rangka/LIKE terdekat. Saat AI
  // ragu, tebakannya turun di bawah hasil harfiah supaya tidak menyesatkan.
  const aiRagu = tebakan?.sumber === "ai" && tebakan.ragu;
  const tierBaris = (info) => {
    if (info.tertutup && !info.generik && info.isi > 0) {
      if (info.sumber === "ai") return aiRagu ? 3.6 : 5;
      if (info.sumber === "ai-alt") return aiRagu ? 3.1 : 4.2;
      if (info.sumber === "gabung-alt") return 4.4;
      return info.sumber === "alternatif" ? 4.5 : 4.8;
    }
    if (info.tertutup) {
      if (info.sumber === "ai") return aiRagu ? 2.8 : 3.4;
      if (info.sumber === "ai-alt") return aiRagu ? 2.6 : 2.9;
      if (info.sumber === "gabung-alt") return 3.1;
      return info.sumber === "alternatif" ? 3 : 3.2;
    }
    return info.rangka ? 1.5 : 1;
  };
  for (const info of skorSku.values()) info.grup = tierBaris(info);

  if (!tebakan) {
    const adaEjaanAsliKuat = [...skorSku.values()].some(
      (info) =>
        info.sumber !== "alternatif" &&
        info.sumber !== "like" &&
        info.tertutup &&
        !info.generik &&
        info.isi > 0
    );
    const frasaAlternatif = [
      ...new Set(
        [...skorSku.values()]
          .filter(
            (info) =>
              info.sumber === "alternatif" &&
              info.tertutup &&
              !info.generik &&
              info.isi > 0 &&
              info.dibaca
          )
          .map((info) => info.dibaca)
      ),
    ];
    if (!adaEjaanAsliKuat && frasaAlternatif.length) {
      tebakan = {
        sumber: "alternatif",
        frase: frasaAlternatif[0],
        // Alternatif hanya tafsiran cadangan, bukan bukti setara ejaan asli.
        yakin: 0.6,
        ragu: true,
        alternatif: frasaAlternatif.slice(1, 3),
      };
    }
  }

  // Alternatif hanya cadangan. Begitu ejaan asli atau tebakan memberi jawaban,
  // barang yang cuma cocok lewat alternatif dipindah ke chip, supaya "dvc" atau
  // "kovac" dari mesin suara tidak menggeser barang yang sebenarnya dimaksud.
  const demoteAlternatif =
    adaAsli || (tebakan !== null && tebakan.sumber !== "alternatif");
  const saranAlternatif = demoteAlternatif
    ? [...skuAlternatif].sort(
        (a, b) =>
          (skorSku.get(String(b))?.nilai || 0) -
          (skorSku.get(String(a))?.nilai || 0)
      )
    : [];
  // Semua kandidat saran disingkirkan dari daftar hasil, tetapi chip yang
  // ditampilkan tetap dibatasi tiga: DECAFIX plus dua pembanding terdekat.
  const skuSembunyi = new Set([...saranTebakan, ...saranAlternatif]);
  const skuSaran = new Set(
    [...new Set([...saranTebakan, ...saranAlternatif])].slice(0, 3)
  );

  // Hasil persis disisakan dan yang terdekat didahulukan. Saat ada tebakan,
  // jatah diperbesar supaya seluruh keluarga kata ikut tampil.
  const urutSkor = (a, b) =>
    (b[1].grup || 0) - (a[1].grup || 0) ||
    b[1].nilai - a[1].nilai ||
    String(a[0]).localeCompare(String(b[0]));
  const batasTerdekat = tebakan ? MAKS_TAMPIL : MAKS_TERDEKAT;
  // Stok hanya dibaca untuk sumber Entri. Pencarian sumber lain tetap ringan
  // karena tidak menyentuh tmasterstok sama sekali.
  const gudangStok = opsi.stok ? gudang : "";
  const terdekat = [...skorSku.entries()]
    .filter(
      ([sku, info]) =>
        !skuSembunyi.has(String(sku)) &&
        !skuLike.has(sku) &&
        info.nilai >= AMBANG_RANGKA
    )
    .sort(urutSkor)
    .slice(0, batasTerdekat)
    .map(([sku]) => sku);
  // Hasil LIKE ikut diurutkan skor: varian ejaan kode ("n3") naik di atas
  // potongan kata biasa ("entri" di "CENTRIFUGE"). Baris cadangan dibuang di
  // sini juga, supaya tidak menghabiskan jatah tampil lalu hilang di akhir.
  const urutLike = [...skuLike]
    .filter((sku) => !skuSembunyi.has(String(sku)))
    .map((sku) => [sku, skorSku.get(sku)])
    .sort(urutSkor)
    .map(([sku]) => sku);
  const pilih = [...new Set([...terdekat, ...urutLike])].slice(
    0,
    MAKS_TERDEKAT + MAKS_LIKE
  );
  if (!pilih.length && !prioritas.length && !skuSaran.size) return [];

  // Baris diambil per kelompok: yang katanya cocok utuh dulu, baru potongan
  // LIKE. Satu query gabungan bisa kehabisan LIMIT sebelum kelompok kedua
  // terbaca, karena urutan abjad menaruh "GLOVE" di depan "MASKER EARLOOP".
  const pilihKuat = pilih.filter((sku) => skorSku.get(sku)?.persis);
  const pilihLemah = pilih.filter((sku) => !skorSku.get(sku)?.persis);
  const [rowsKuat, rowsLemah] = await Promise.all([
    pilihKuat.length
      ? ambilSKU(pilihKuat, MAKS_BARIS, gudangStok)
      : [],
    pilihLemah.length
      ? ambilSKU(pilihLemah, MAKS_BARIS, gudangStok)
      : [],
  ]);
  const rows = [...rowsKuat, ...rowsLemah];
  const hasil = rows.map((row) => {
    const info = skorSku.get(row.sku);
    return {
      ...row,
      ...(info && !info.persis ? { mirip: true } : {}),
      // Beri tahu FE ejaan mana yang dipakai, supaya catatan "dicari sebagai"
      // bisa tampil dan pencarian suara tidak perlu mencoba kandidat berikutnya.
      ...(info && info.dibaca && info.dibaca !== dasar
        ? { dibaca: info.dibaca }
        : {}),
    };
  });
  hasil.sort(
    (a, b) =>
      (skorSku.get(b.sku)?.grup || 0) - (skorSku.get(a.sku)?.grup || 0) ||
      (skorSku.get(b.sku)?.nilai || 0) - (skorSku.get(a.sku)?.nilai || 0) ||
      String(a.namaBarang).localeCompare(String(b.namaBarang))
  );

  // Kata utuh didahulukan, potongan LIKE mengisi sisa tempat, jadi GLOVE tidak
  // bisa menggeser EARLOOP keluar dari daftar.
  const kuat = hasil.filter((row) => skorSku.get(row.sku)?.persis);
  const lemah = hasil.filter((row) => !skorSku.get(row.sku)?.persis);
  const sisa = Math.max(0, MAKS_TAMPIL - kuat.length);
  let akhir = [...kuat.slice(0, MAKS_TAMPIL), ...lemah.slice(0, sisa)];

  // Koreksi operator selalu di urutan pertama, termasuk SKU yang tidak cocok
  // dengan ejaan ucapan sama sekali.
  if (prioritas.length) {
    const peta = new Map(akhir.map((row) => [String(row.sku), row]));
    const belum = prioritas.filter((sku) => !peta.has(String(sku)));
    if (belum.length) {
      const rowsPrioritas = await ambilSKU(belum, MAKS_BARIS, gudangStok);
      for (const row of rowsPrioritas) peta.set(String(row.sku), row);
    }
    const depan = prioritas.map((sku) => peta.get(String(sku))).filter(Boolean);
    const sisanya = akhir
      .filter((row) => !prioritas.includes(String(row.sku)))
      .slice(0, Math.max(0, MAKS_TAMPIL - depan.length));
    akhir = [...depan, ...sisanya];
  }

  // Chip "Mungkin maksud" berisi tebakan AI dan alternatif yang diturunkan,
  // termasuk barang yang tidak masuk hasil utama. Ditaruh di akhir dengan
  // penanda supaya FE bisa memisahkannya dan tidak menampilkannya dua kali.
  if (skuSaran.size) {
    const peta = new Map(akhir.map((row) => [String(row.sku), row]));
    const belum = [...skuSaran].filter((sku) => !peta.has(String(sku)));
    if (belum.length) {
      const rowsSaran = await ambilSKU(belum, MAKS_BARIS, gudangStok);
      for (const row of rowsSaran) peta.set(String(row.sku), row);
    }
    const saran = [...skuSaran]
      .map((sku) => peta.get(String(sku)))
      .filter(Boolean)
      .map((row) => ({ ...row, saran: true }));
    akhir = [
      ...akhir.filter((row) => !skuSembunyi.has(String(row.sku))),
      ...saran,
    ];
  }

  // Jejak sementara untuk menelusuri apa yang sebenarnya didengar mesin suara
  // di perangkat lapangan. Mati secara bawaan.
  if (process.env.VOICE_DEBUG === "1" && opsi.sumber === "suara") {
    const dibacaUnik = [
      ...new Set(akhir.map((row) => row.dibaca).filter(Boolean)),
    ];
    console.log(
      "[voice]",
      JSON.stringify({
        ucapan: search,
        alternatif,
        tebakan: tebakan
          ? {
              sumber: tebakan.sumber,
              frase: tebakan.frase,
              yakin: tebakan.yakin,
              ragu: !!tebakan.ragu,
            }
          : null,
        dibaca: dibacaUnik,
        jumlah: akhir.length,
        saran: skuSaran.size,
        cadangan: skuSembunyi.size,
        kuat: kuatAwal,
        ms: Date.now() - mulai,
      })
    );
  }

  return akhir.map((row) => (tebakan ? { ...row, tebakan } : row));
};

// -- Load Form Edit ---------------------------------------------------
const getDetailForm = async (nomor) => {
  const kolomPenghitung = (await adaKolomPenghitung())
    ? "IFNULL(hit_penghitung, '')"
    : "''";
  const pakaiManual = await adaKolomManual();
  const kolomNamaManual = pakaiManual ? "IFNULL(d.hitd_nama_manual, '')" : "''";
  const [[header]] = await db.query(
    `SELECT
       hit_nomor AS nomor,
       DATE_FORMAT(hit_tanggal, '%Y-%m-%d') AS tanggal,
       hit_gdg_kode AS gudang,
       IFNULL(hit_lokasi, '') AS lokasi,
       ${kolomPenghitung} AS penghitung
     FROM thitungstok
     WHERE hit_nomor = ?`,
    [nomor]
  );

  if (!header) throw new Error("Hitung stok tidak ditemukan.");

  const [detailRows] = await db.query(
    `SELECT
       d.hitd_brg_kode AS sku,
       ${kolomNamaManual} AS namaManual,
       IFNULL(b.brg_nama, '') AS namaBarang,
       d.hitd_satuan AS satuan,
       d.hitd_qty AS qty,
       IFNULL(DATE_FORMAT(d.hitd_expired, '%Y-%m-%d'), '') AS expired,
       IFNULL(d.hitd_idbatch, '') AS idBatch,
       d.hitd_nourut AS nourut
     FROM thitungstok_dtl d
     LEFT JOIN tbarang b ON b.brg_kode = d.hitd_brg_kode
     WHERE d.hitd_hit_nomor = ?
     ORDER BY d.hitd_nourut`,
    [nomor]
  );

  return {
    ...header,
    detail: detailRows.map((d, i) => {
      const manual =
        pakaiManual &&
        Number(d.sku) === 0 &&
        String(d.namaManual || "").trim() !== "";
      return {
        no: i + 1,
        sku: manual ? "0" : String(d.sku ?? ""),
        qty: Number(d.qty),
        satuan: d.satuan,
        expired: d.expired || "",
        idBatch: String(d.idBatch || "").trim().slice(0, 20),
        namaBarang: manual ? d.namaManual : d.namaBarang || "",
        manual,
      };
    }),
  };
};

// -- Save Data --------------------------------------------------------
const saveData = async (payload, user) => {
  const { isEdit, nomor, tanggal, gudang, lokasi, penghitung, detail } = payload;
  const pakaiPenghitung = await adaKolomPenghitung();
  const nama = namaPenghitung(penghitung);
  // Baris disimpan apa adanya. Barang atau expired yang sama boleh muncul
  // beberapa kali dan dibedakan oleh hitd_nourut saat ditulis ke database.
  const detailFinal = Array.isArray(detail)
    ? detail.map((d) => {
        const manual = isManualRow(d);
        return {
          ...d,
          manual,
          namaBarang: manual ? namaManual(d.namaBarang) : d.namaBarang,
          expired: expiredOrZero(d.expired),
          idBatch: String(d.idBatch ?? "").trim().slice(0, 20),
          qty: Number(d.qty) || 0,
        };
      })
    : [];
  const adaManual = detailFinal.some((d) => d.manual);
  if (
    Array.isArray(detail) &&
    detail.some((d) => isManualRow(d) && !namaManual(d.namaBarang))
  ) {
    throw new Error("Nama barang manual wajib diisi.");
  }
  // Baris tanpa SKU dan tanpa nama tidak boleh masuk ke database. Saat dokumen
  // tersimpan dibuka untuk diubah, baris seperti ini bisa muncul kalau kolom
  // nama manual hilang, jadi lebih baik simpan ditolak.
  if (
    Array.isArray(detail) &&
    detail.some((d) => {
      const kode = String(d?.sku ?? "").trim();
      return (kode === "" || kode === "0") && !isManualRow(d);
    })
  ) {
    throw new Error(
      "Ada baris tanpa SKU dan tanpa nama barang manual. Pilih SKU atau isi nama barang manual."
    );
  }
  // Jangan buang baris manual diam-diam kalau kolomnya belum dibuat. Lebih
  // baik simpan gagal dengan pesan jelas daripada data hitung hilang.
  const pakaiManual = await adaKolomManual();
  if (adaManual && !pakaiManual) {
    throw new Error(
      "Baris barang manual belum bisa disimpan: kolom thitungstok_dtl.hitd_nama_manual belum ada. Jalankan ALTER TABLE lalu simpan ulang."
    );
  }

  const conn = await db.getConnection();
  await conn.beginTransaction();

  try {
    // Salin dulu barang pusat yang belum ada di cabang. thitungstok memakai
    // MyISAM, jadi rollback tidak menghapus header; dengan urutan ini, gagal
    // salin tidak meninggalkan dokumen kosong.
    await barangPusat.pastikanBarangLokal(
      detailFinal.filter((d) => !d.manual).map((d) => d.sku),
      conn,
      { gudang, user: user?.kode || "" }
    );

    let actualNomor = nomor;

    if (isEdit) {
      // Nomor bisa datang dari HP setelah dokumen dimuat ulang; pastikan
      // dokumennya masih ada sebelum header dan detailnya ditimpa.
      const [[adaDokumen]] = await conn.query(
        `SELECT 1 AS ada FROM thitungstok WHERE hit_nomor = ? LIMIT 1`,
        [nomor]
      );
      if (!adaDokumen) {
        throw new Error(
          "Hitung stok tidak ditemukan. Muat ulang daftar lalu buka dokumennya lagi."
        );
      }
      const nilai = [gudang, lokasi];
      if (pakaiPenghitung) nilai.push(nama);
      await conn.query(
        `UPDATE thitungstok SET
           hit_gdg_kode = ?, hit_lokasi = ?${
             pakaiPenghitung ? ", hit_penghitung = ?" : ""
           },
           date_modified = NOW(), user_modified = ?
         WHERE hit_nomor = ?`,
        [...nilai, user.kode, nomor]
      );
    } else {
      actualNomor = await getMaxNomor(tanggal);
      await conn.query(
        `INSERT INTO thitungstok
           (hit_nomor, hit_tanggal, hit_lokasi${
             pakaiPenghitung ? ", hit_penghitung" : ""
           }, hit_gdg_kode, date_create, user_create)
         VALUES (?, ?, ?${pakaiPenghitung ? ", ?" : ""}, ?, NOW(), ?)`,
        [
          actualNomor,
          tanggal,
          lokasi,
          ...(pakaiPenghitung ? [nama] : []),
          gudang,
          user.kode,
        ]
      );
    }

    // Delete detail lama
    await conn.query(
      `DELETE FROM thitungstok_dtl WHERE hitd_hit_nomor = ?`,
      [actualNomor]
    );

    // Insert detail baru, satu baris per baris yang dikirim. Baris manual
    // memakai kode 0 dan namanya disimpan di hitd_nama_manual.
    let nourut = 1;
    for (const d of detailFinal) {
      if (pakaiManual) {
        await conn.query(
          `INSERT INTO thitungstok_dtl
             (hitd_hit_nomor, hitd_brg_kode, hitd_nama_manual, hitd_satuan, hitd_qty, hitd_expired, hitd_idbatch, hitd_nourut)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            actualNomor,
            d.manual ? 0 : d.sku,
            d.manual ? d.namaBarang : "",
            d.satuan,
            d.qty,
            expiredOrZero(d.expired),
            d.idBatch,
            nourut,
          ]
        );
      } else {
        await conn.query(
          `INSERT INTO thitungstok_dtl
             (hitd_hit_nomor, hitd_brg_kode, hitd_satuan, hitd_qty, hitd_expired, hitd_idbatch, hitd_nourut)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            actualNomor,
            d.sku,
            d.satuan,
            d.qty,
            expiredOrZero(d.expired),
            d.idBatch,
            nourut,
          ]
        );
      }
      nourut++;
    }

    await conn.commit();
    return { nomor: actualNomor };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
};

module.exports = {
  getMaxNomor,
  getGudang,
  searchSKU,
  daftarExpiredSKU,
  rincianBatchSKU,
  getDetailForm,
  saveData,
};
