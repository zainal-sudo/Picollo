// Penebak ucapan salah dengar. Hanya dipanggil saat aturan ejaan lama gagal,
// dan hanya boleh memilih kata yang benar-benar ada di nama barang.
const aiCfg = require("../../config/ai");
const db = require("../../config/database");

const AMBANG_LOKAL = 0.6;
const MAKS_KANDIDAT = 30;
const UMUR_CACHE = 30 * 60 * 1000;

const cache = new Map();
const sedangJalan = new Map();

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

const pecahKata = (teks) =>
  String(teks || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const normal = (teks) => {
  let t = String(teks || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [dari, ke] of GANTI_BUNYI) t = t.replaceAll(dari, ke);
  return t;
};

const rangka = (teks) =>
  normal(teks)
    .replace(/[aeiou]/g, "")
    .replace(/(.)\1+/g, "$1");

/**
 * Seberapa besar bunyi ucapan yang masih tersisa di frasa hasil. Dipakai untuk
 * menolak terjemahan yang membuang kata ("masker airlux" menjadi "masker"),
 * tetapi tetap menerima penggabungan kata ("air loop" menjadi "airloop").
 */
function cakupanRangka(asli, hasil) {
  const a = rangka(asli);
  if (!a) return 0;
  const sisa = new Map();
  for (const huruf of a) sisa.set(huruf, (sisa.get(huruf) || 0) + 1);
  let sama = 0;
  for (const huruf of rangka(hasil)) {
    const n = sisa.get(huruf) || 0;
    if (!n) continue;
    sama += 1;
    sisa.set(huruf, n - 1);
  }
  return sama / a.length;
}

/** Jumlah barang yang seluruh katanya muncul di satu frasa. */
function dukunganFrasa(data, frasa) {
  const kata = pecahKata(frasa);
  if (!kata.length) return 0;
  return data.filter((baris) => kata.every((k) => baris.kata.has(k))).length;
}

const jarakLevenshtein = (a, b) => {
  let sebelumnya = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const sekarang = [i];
    for (let j = 1; j <= b.length; j++) {
      sekarang[j] = Math.min(
        sebelumnya[j] + 1,
        sekarang[j - 1] + 1,
        sebelumnya[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    sebelumnya = sekarang;
  }
  return sebelumnya[b.length];
};

const kemiripan = (a, b) =>
  a === b ? 1 : 1 - jarakLevenshtein(a, b) / Math.max(a.length, b.length);

const dice = (a, b) => {
  if (a.length < 2 || b.length < 2) return 0;
  const sisa = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const pasangan = a.slice(i, i + 2);
    sisa.set(pasangan, (sisa.get(pasangan) || 0) + 1);
  }
  let sama = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const pasangan = b.slice(i, i + 2);
    const ada = sisa.get(pasangan) || 0;
    if (!ada) continue;
    sama += 1;
    sisa.set(pasangan, ada - 1);
  }
  return (2 * sama) / (a.length - 1 + b.length - 1);
};

// Rangka konsonan menangkap salah dengar; jumlah barang memilih kata yang
// lebih mungkin dimaksud saat skor seri.
const skorKata = (ucapan, kata, jumlah) =>
  ucapan === kata
    ? 1
    : Math.min(
        1,
        0.55 * kemiripan(rangka(ucapan), rangka(kata)) +
          0.35 * kemiripan(normal(ucapan), normal(kata)) +
          0.1 * dice(normal(ucapan), normal(kata)) +
          0.03 * Math.log(1 + jumlah),
      );

/** Jumlah barang yang memakai setiap kata, dari daftar nama yang sudah di-cache. */
function hitungKata(data) {
  const jumlah = new Map();
  for (const baris of data) {
    for (const kata of baris.kata) jumlah.set(kata, (jumlah.get(kata) || 0) + 1);
  }
  return jumlah;
}

/** Kata yang paling dekat dengan satu ucapan, urut skor menurun. */
function peringkatKata(ucapan, jumlah) {
  const hasil = [];
  for (const [kata, n] of jumlah) {
    // Kata dua huruf terlalu umum ("fm", "no") dan selalu menang secara palsu.
    if (kata.length < 3) continue;
    // Rangka satu huruf ("zzzz" -> "s") cocok dengan hampir semua kata, jadi
    // ucapan sampah tidak boleh menghasilkan tebakan dari kata seperti itu.
    if (rangka(kata).length < 2) continue;
    const skor = skorKata(ucapan, kata, n);
    if (skor >= 0.45) hasil.push({ kata, skor, jumlah: n });
  }
  hasil.sort((a, b) => b.skor - a.skor || b.jumlah - a.jumlah);
  return hasil;
}

/** Kata dekat salah satu kata ucapan, plus kata ucapan yang ada di database. */
function susunKandidat(ucapanUtuh, jumlah) {
  const token = pecahKata(ucapanUtuh);
  // Mesin suara sering menulis satu nama sebagai dua kata ("deca fix"), jadi
  // bentuk gabungan ikut dinilai: hanya dengan itu "tk fix" sampai ke DECAFIX.
  const bentuk = [ucapanUtuh, ...token];
  if (token.length > 1) {
    const gabung = token.join("");
    if (gabung.length >= 4) bentuk.push(gabung);
  }
  const skor = new Map();
  for (const bagian of bentuk) {
    for (const { kata, skor: nilai } of peringkatKata(bagian, jumlah)) {
      if (!skor.has(kata) || skor.get(kata) < nilai) skor.set(kata, nilai);
    }
  }
  return [...skor.entries()]
    .sort((a, b) => b[1] - a[1] || (jumlah.get(b[0]) || 0) - (jumlah.get(a[0]) || 0))
    .slice(0, MAKS_KANDIDAT)
    .map(([kata]) => kata);
}

/**
 * Nama barang yang mungkin dimaksud: yang katanya sudah cocok persis, lalu nama
 * terpendek untuk kata kandidat yang bunyinya dekat. Tanpa kelompok kedua, AI
 * tidak pernah melihat nama seperti DECAFIX untuk ucapan "de taufik".
 */
function susunFrasa(data, ucapanUtuh, kandidat = [], batas = 20) {
  const token = pecahKata(ucapanUtuh);
  if (!token.length) return [];
  const hasil = [];
  for (const baris of data) {
    const nama = pecahKata(baris.nama || "");
    if (!nama.length) continue;
    const kena = token.filter((kata) => baris.kata.has(kata)).length;
    if (!kena) continue;
    hasil.push({ frasa: nama.slice(0, 6).join(" "), kena, panjang: nama.length });
  }
  hasil.sort((a, b) => b.kena - a.kena || a.panjang - b.panjang);
  const urut = [...new Set(hasil.map((row) => row.frasa))];
  const terpakai = new Set(urut);

  for (const kata of kandidat.slice(0, 10)) {
    if (urut.length >= batas) break;
    const cocok = data
      .filter((baris) => baris.kata.has(kata))
      .map((baris) => pecahKata(baris.nama || ""))
      .filter((nama) => nama.length)
      .sort((a, b) => a.length - b.length || a.join("").length - b.join("").length);
    for (const nama of cocok.slice(0, 2)) {
      const frasa = nama.slice(0, 6).join(" ");
      if (terpakai.has(frasa)) continue;
      terpakai.add(frasa);
      urut.push(frasa);
    }
  }
  return urut.slice(0, batas);
}

/** Buang pagar kode dan ambil objek JSON pertama dari jawaban model. */
function bacaJson(teks) {
  const bersih = String(teks || "")
    .replace(/```[a-z]*/gi, "")
    .replace(/```/g, "");
  const awal = bersih.indexOf("{");
  const akhir = bersih.lastIndexOf("}");
  if (awal < 0 || akhir <= awal) return null;
  try {
    return JSON.parse(bersih.slice(awal, akhir + 1));
  } catch (e) {
    return null;
  }
}

/** Frasa sah hanya kalau seluruh katanya ada di kandidat database. */
function frasaSah(frasa, diizinkan) {
  const kata = pecahKata(frasa);
  if (!kata.length) return null;
  if (!kata.every((k) => diizinkan.has(k))) return null;
  return kata.join(" ");
}

async function tanyaAi(ucapan, alternatif, kandidat, jumlah, frasa) {
  // Kandidat yang bunyinya paling dekat ditandai supaya model tidak memilih
  // merek populer yang hanya mirip sebagian huruf.
  const daftar = kandidat
    .map((kata) => {
      const n = jumlah.get(kata) || 0;
      const dekat = skorKata(ucapan, kata, n) >= 0.7 ? ", dekat" : "";
      return `${kata} (${n} barang${dekat})`;
    })
    .join(", ");
  const alternatifBersih = alternatif
    .map((teks) => String(teks || "").trim())
    .filter(Boolean)
    .slice(0, 8);
  const sistem =
    "Kamu asisten gudang. Teks berasal dari mesin suara berbahasa Indonesia " +
    "yang sering salah dengar. Tulis ulang ucapan memakai HANYA kata dari " +
    "daftar kandidat, tanpa menambah kata baru, 1 sampai 5 kata. Frasa boleh " +
    "menggabungkan atau memisahkan kata bila bunyinya sama, misalnya dua kata " +
    "menjadi satu nama barang. Pertahankan kata yang sudah cocok utuh dengan " +
    "kandidat. Jangan mengganti nama barang dengan warna, ukuran, satuan, atau " +
    "merek. Bila tidak ada kata yang cocok utuh, pilih kandidat yang paling " +
    "mungkin dimaksud, dan bila beberapa kandidat mirip bunyinya, pilih yang " +
    "dipakai lebih banyak barang. Jika ucapan hanya berisi kata umum seperti " +
    "warna atau satuan, jangan mengulang kata umum itu; pilih nama barang yang " +
    "paling mungkin dimaksud dari kandidat. Daftar nama barang berisi nama nyata " +
    "di database: utamakan memilih satu nama utuh dari daftar itu bila bunyinya " +
    "cocok dengan seluruh ucapan. Kandidat bertanda dekat adalah yang bunyinya " +
    "paling mirip dengan ucapan. Alternatif mesin suara hanya petunjuk, bukan " +
    "kebenaran: pakai bila ejaannya dekat dengan ucapan, jangan berpindah ke " +
    "merek lain yang hanya mirip sebagian huruf, dan jangan mengganti ucapan " +
    "dengan kata yang jauh lebih pendek. Jawab HANYA " +
    'JSON: {"tebakan":"...","alternatif":"...","yakin":0.0}';
  const isi =
    `Ucapan: "${ucapan}".` +
    (alternatifBersih.length
      ? ` Alternatif mesin suara: ${alternatifBersih.map((t) => `"${t}"`).join(", ")}.`
      : "") +
    (frasa.length
      ? ` Nama barang yang mungkin: ${frasa.map((t) => `"${t}"`).join(", ")}.`
      : "") +
    ` Kandidat kata: ${daftar}.`;

  const url = `${aiCfg.routerUrl}/v1/chat/completions`;
  const headers = { "Content-Type": "application/json" };
  if (aiCfg.routerKey) headers.Authorization = `Bearer ${aiCfg.routerKey}`;
  if (aiCfg.bypassTokenSaver) headers["X-9Router-Token-Saver"] = "off";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), aiCfg.voiceTimeoutMs);
  const mulaiAi = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      signal: ctrl.signal,
      body: JSON.stringify({
        model: aiCfg.voiceModel,
        stream: false,
        max_tokens: 160,
        temperature: 0,
        messages: [
          { role: "system", content: sistem },
          { role: "user", content: isi },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content ?? null;
  } finally {
    clearTimeout(timer);
    if (process.env.VOICE_DEBUG === "1") {
      console.log("[voice-ai]", Date.now() - mulaiAi, "ms");
    }
  }
}

/** Cadangan tanpa internet: kata terdekat per kata ucapan. */
function tebakLokal(ucapan, jumlah, data = []) {
  const token = pecahKata(ucapan);
  if (!token.length) return null;
  const utama = [];
  const cadangan = [];
  let beda = false;
  let total = 0;
  for (const bagian of token) {
    if (jumlah.has(bagian)) {
      utama.push(bagian);
      cadangan.push(bagian);
      total += 1;
      continue;
    }
    const urut = peringkatKata(bagian, jumlah);
    const teratas = urut[0];
    if (!teratas || teratas.skor < AMBANG_LOKAL) return null;
    utama.push(teratas.kata);
    total += teratas.skor;
    beda = true;
    const kedua = urut.find((item) => item.kata !== teratas.kata);
    cadangan.push(
      kedua && teratas.skor - kedua.skor <= 0.12 ? kedua.kata : teratas.kata,
    );
  }
  if (!beda) return null;
  const hasil = {
    utama: utama.join(" "),
    alternatif: cadangan.join(" ") === utama.join(" ") ? "" : cadangan.join(" "),
    yakin: Math.min(1, total / token.length),
    sumber: "lokal",
  };

  // Transkrip dua kata kadang sebenarnya satu nama barang yang menyatu:
  // "ir look" lebih mungkin EARLOOP daripada "IR LOCK". Coba juga gabungan
  // katanya dan pilih yang benar-benar dipakai lebih banyak barang.
  if (token.length > 1) {
    const gabung = tebakLokal(token.join(""), jumlah, data);
    if (gabung) {
      const dHasil = dukunganFrasa(data, hasil.utama);
      const dGabung = dukunganFrasa(data, gabung.utama);
      if (dGabung > dHasil) return gabung;
    }
  }
  return hasil;
}

/**
 * Tebak maksud ucapan. Hasil selalu berupa kata yang ada di database, atau
 * null kalau tidak ada yang cukup dekat.
 */
async function tebak({ ucapan, alternatif = [], data = [] }) {
  const teks = String(ucapan || "").trim();
  if (!teks || !data.length) return null;
  // Ucapan tanpa rangka konsonan yang cukup ("zzzz" -> "s") akan cocok dengan
  // hampir semua kata, jadi lebih baik tidak diterjemahkan sama sekali.
  if (rangka(teks).length < 2) return null;

  const kunci = `${db.getCurrentDatabase()}|${teks.toLowerCase()}|${alternatif.join("|")}`;
  const tersimpan = cache.get(kunci);
  if (tersimpan && Date.now() - tersimpan.waktu < tersimpan.ttl) {
    return tersimpan.data;
  }
  if (sedangJalan.has(kunci)) return sedangJalan.get(kunci);

  const kerja = (async () => {
    const jumlah = hitungKata(data);
    const kandidat = susunKandidat(teks, jumlah);
    const frasa = susunFrasa(data, teks, kandidat);
    const diizinkan = new Set([
      ...kandidat,
      ...pecahKata(teks).filter((k) => jumlah.has(k)),
      ...frasa.flatMap((k) => pecahKata(k)),
    ]);
    const asli = pecahKata(teks).join(" ");
    let hasil = null;

    try {
      const jawab = await tanyaAi(teks, alternatif, kandidat, jumlah, frasa);
      const isi = bacaJson(jawab);
      const utama = frasaSah(isi?.tebakan, diizinkan);
      const alternatifAi = frasaSah(isi?.alternatif, diizinkan);
      const yakin = Number(isi?.yakin);
      // Terjemahan harus masih memuat sebagian besar bunyi ucapan. Aturan ini
      // menerima "air loop" menjadi "airloop", tetapi menolak "masker airlux"
      // yang dibuang menjadi "masker" saja.
      if (
        utama &&
        utama !== asli &&
        cakupanRangka(asli, utama) >= 0.6 &&
        Number.isFinite(yakin) &&
        yakin >= 0.5
      ) {
        hasil = {
          utama,
          alternatif:
            alternatifAi && alternatifAi !== utama && alternatifAi !== asli
              ? alternatifAi
              : "",
          yakin,
          sumber: "ai",
        };
      }
    } catch (e) {
      // AI mati, lambat, atau membalas bukan JSON: lanjut ke tebakan lokal.
    }

    if (!hasil) hasil = tebakLokal(teks, jumlah, data);

    // AI kadang memilih kata yang jauh lebih lemah bunyinya daripada kandidat
    // teratas ("decuvic" menjadi "dermafix"). Untuk ucapan satu kata, peringkat
    // bunyi yang deterministik lebih bisa dipercaya.
    if (hasil && hasil.sumber === "ai") {
      const kataAi = pecahKata(hasil.utama);
      if (kataAi.length === 1) {
        const puncak = peringkatKata(teks, jumlah)[0];
        const nAi = jumlah.get(kataAi[0]) || 0;
        if (
          puncak &&
          puncak.kata !== kataAi[0] &&
          skorKata(teks, kataAi[0], nAi) < puncak.skor - 0.1
        ) {
          hasil = tebakLokal(teks, jumlah, data);
        }
      }
    }

    // AI kadang memilih kata yang lebih dekat bunyinya walau hanya didukung
    // satu dua barang. Kalau alternatifnya didukung jauh lebih banyak, tukar
    // posisi supaya nama barang yang lebih umum tidak kalah.
    if (hasil && hasil.alternatif) {
      const utamaN = dukunganFrasa(data, hasil.utama);
      const altN = dukunganFrasa(data, hasil.alternatif);
      if (utamaN < 5 && altN >= utamaN * 3 + 1) {
        hasil = {
          ...hasil,
          utama: hasil.alternatif,
          alternatif: hasil.utama,
        };
      }
    }

    // Tebakan yang tidak dipakai satu barang pun bukan terjemahan, walaupun
    // katanya ada di database. Jatuh ke tebakan lokal yang mengecek dukungan.
    if (hasil && dukunganFrasa(data, hasil.utama) === 0) {
      hasil = tebakLokal(teks, jumlah, data);
      if (hasil && dukunganFrasa(data, hasil.utama) === 0) hasil = null;
    }

    // Ucapan satu kata sering punya dua tafsiran yang skornya berdekatan. AI
    // boleh menang, tetapi kandidat bunyi teratas tetap ditawarkan lebih dulu
    // lewat chip, jadi ejaan seperti "decuvic" tidak kehilangan DECAFIX.
    if (hasil) {
      const kataUcap = pecahKata(teks);
      const kataHasil = pecahKata(hasil.utama);
      if (kataUcap.length === 1 && kataHasil.length) {
        const puncak = peringkatKata(teks, jumlah)[0];
        const skorHasil = skorKata(
          teks,
          kataHasil[0],
          jumlah.get(kataHasil[0]) || 0,
        );
        if (
          puncak &&
          puncak.skor >= 0.7 &&
          !kataHasil.includes(puncak.kata) &&
          puncak.skor > skorHasil + 0.05
        ) {
          hasil = { ...hasil, cadangan: puncak.kata };
        }
      }
    }

    // Hasil kosong disimpan sebentar saja: kalau AI sempat mati, pencarian
    // berikutnya masih bisa mencoba lagi tanpa menunggu timeout berulang.
    cache.set(kunci, {
      waktu: Date.now(),
      ttl: hasil ? UMUR_CACHE : 5 * 60 * 1000,
      data: hasil,
    });
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    return hasil;
  })();

  sedangJalan.set(kunci, kerja);
  try {
    return await kerja;
  } finally {
    sedangJalan.delete(kunci);
  }
}

module.exports = { tebak, pecahKata };
