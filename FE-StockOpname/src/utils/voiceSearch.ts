/**
 * Kandidat kata kunci dari hasil SpeechRecognition.
 *
 * Penutur Indonesia menyebut kode seperti "N3" sebagai "en tri", dan mesin
 * id-ID menuliskannya sebagai kata yang ada di kamusnya: "entry". Pencarian
 * mentah lalu cocok ke nol baris padahal barangnya ada. Di sini ucapan dipecah
 * lagi menjadi ejaan huruf/angka supaya "entry" terbaca "n3".
 *
 * Syarat keras: potongan harus menghabiskan seluruh kata tanpa sisa huruf.
 * Kata seperti "kasa" atau "hari" berhenti di tengah lalu dibuang, jadi
 * pencarian nama barang biasa tidak ikut berubah.
 */

/**
 * Nama huruf (Indonesia, plus ejaan Inggris yang sering muncul di transkrip)
 * dan angka yang diucapkan. Kunci yang lebih panjang diprioritaskan supaya
 * "three" menang atas "tri" dan "enam" menang atas "en".
 */
const FRAGMENTS: Record<string, string> = {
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

const KEYS = Object.keys(FRAGMENTS).sort((a, b) => b.length - a.length);

function ejaKata(kata: string): string | null {
  let sisa = kata;
  let hasil = "";
  while (sisa) {
    const potong = KEYS.find((kunci) => sisa.startsWith(kunci));
    if (!potong) return null;
    hasil += FRAGMENTS[potong];
    sisa = sisa.slice(potong.length);
  }
  return hasil;
}

export function rapikanUcapan(teks: string): string {
  // Tanda baca akhir kalimat ikut terbawa transkrip ("entri.", "Entri,") dan
  // membuat ejaan kata gagal; tanda hubung dibiarkan karena bagian kode barang.
  return teks
    .replace(/[.,!?;:"'()]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    // Token tanpa huruf/angka ("-" saat mesin suara tidak yakin) bukan kata
    // kunci. Menyisakannya membuat pencarian kosong dan hasil sebelumnya hilang.
    .split(" ")
    .filter((kata) => /[a-z0-9]/.test(kata))
    .join(" ");
}

/**
 * Daftar kata kunci terurut: ejaan asli lebih dulu (pencarian persis tetap
 * menang), lalu hasil pecah huruf/angka, lalu alternatif dari browser.
 */
export function kandidatPencarian(
  ucapan: string,
  alternatif: string[] = [],
): string[] {
  const bersih = rapikanUcapan(ucapan);
  if (!bersih) return [];

  const daftar = [bersih];

  const kata = bersih.split(" ");
  const ejaan = kata.map(ejaKata);
  if (ejaan.every((bagian) => bagian !== null)) {
    daftar.push(ejaan.join(""), ejaan.join(" "));
  } else if (kata.some((bagian) => bagian.length <= 2)) {
    // Kode pendek kadang ikut terpisah ("n 3"); gabungannya masih berguna.
    daftar.push(bersih.replace(/\s+/g, ""));
  }

  for (const teks of alternatif) {
    const isi = rapikanUcapan(teks);
    if (isi) daftar.push(isi);
  }

  return [...new Set(daftar)];
}
