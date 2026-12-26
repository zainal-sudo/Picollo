import { parseSpokenNumber } from "./useVoiceNumber";

/**
 * Parser ucapan untuk sheet barang: qty dan tanggal expired sekaligus.
 *
 * Contoh yang didukung:
 *   "dua belas"                                     → qty 12
 *   "expired 25 2 2026"                             → ED 2026-02-25
 *   "exp 26-02-2026 qty 5"                          → qty 5 + ED 2026-02-26
 *   "dua belas expired dua lima februari dua ribu dua puluh enam"
 *                                                    → qty 12 + ED 2026-02-25
 *   "ed 27 februari 2001"                           → ED 2001-02-27
 *   "expired februari 2026"                         → ED 2026-02-28 (akhir bulan)
 *   "kedaluwarsa dua lima nol dua dua ribu dua puluh enam"
 *                                                    → ED 2026-02-25
 *
 * Tanggal hanya dibaca kalau didahului kata pemicu (`expired`, `exp`, `ed`,
 * `kedaluwarsa`, `kadaluarsa`). Tanpa pemicu, semua angka dianggap qty supaya
 * ucapan biasa seperti "dua belas" tidak pernah berubah jadi tanggal.
 */

const MONTHS: Record<string, number> = {
  januari: 1,
  jan: 1,
  februari: 2,
  feb: 2,
  pebruari: 2,
  maret: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  jun: 6,
  juli: 7,
  jul: 7,
  agustus: 8,
  agu: 8,
  agt: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nov: 11,
  desember: 12,
  des: 12,
  dec: 12,
};

const UNIT_WORDS = new Set([
  "nol",
  "satu",
  "dua",
  "tiga",
  "empat",
  "lima",
  "enam",
  "tujuh",
  "delapan",
  "sembilan",
]);

const SCALE_WORDS = new Set([
  "sepuluh",
  "sebelas",
  "belas",
  "puluh",
  "ratus",
  "ribu",
  "seribu",
]);

const ED_TRIGGER = /\b(expired|exp|ed|kedaluwarsa|kadaluarsa)\b/;
const QTY_TRIGGER = /\b(qty|jumlah|banyak|sebanyak|isi)\b/;

const pad = (n: number) => String(n).padStart(2, "0");

interface NumberGroup {
  value: number;
  /** Indeks token awal (inklusif). */
  start: number;
  /** Indeks token akhir (eksklusif). */
  end: number;
}

/**
 * Memecah token jadi kelompok angka beserta posisinya. Deret kata satuan tanpa
 * kata skala dibaca sebagai digit berurutan ("dua lima" → 25), sedangkan frasa
 * berskala memakai parser angka biasa ("dua puluh lima" → 25).
 */
function extractGroups(tokens: string[]): NumberGroup[] {
  const groups: NumberGroup[] = [];
  let buffer: string[] = [];
  let bufferStart = 0;

  const flush = (end: number) => {
    if (!buffer.length) return;
    const value = parseSpokenNumber(buffer.join(" "));
    if (value !== null) groups.push({ value, start: bufferStart, end });
    buffer = [];
  };

  tokens.forEach((token, index) => {
    if (/^\d+$/.test(token)) {
      flush(index);
      groups.push({ value: Number(token), start: index, end: index + 1 });
      return;
    }
    if (UNIT_WORDS.has(token) || SCALE_WORDS.has(token)) {
      if (!buffer.length) bufferStart = index;
      buffer.push(token);
      return;
    }
    flush(index);
  });
  flush(tokens.length);

  return groups;
}

function extractNumbers(part: string): number[] {
  return extractGroups(part.split(/\s+/).filter(Boolean)).map((g) => g.value);
}

function buildDate(day: number, month: number, year: number): string | null {
  if (!Number.isFinite(day) || !Number.isFinite(month) || !Number.isFinite(year)) {
    return null;
  }

  let y = Math.trunc(year);
  if (y < 100) y += y < 70 ? 2000 : 1900;

  const d = Math.trunc(day);
  const m = Math.trunc(month);

  if (y < 1900 || y > 2200) return null;
  if (m < 1 || m > 12) return null;
  if (d < 1 || d > 31) return null;

  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }

  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Hari terakhir bulan untuk ucapan yang hanya menyebut bulan dan tahun
 * ("februari 2026"). Kabisat dan tahun dua digit ikut buildDate.
 */
function buildMonthEnd(month: number, year: number): string | null {
  let y = Math.trunc(year);
  if (!Number.isFinite(month) || !Number.isFinite(y)) return null;
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (y < 1900 || y > 2200) return null;
  if (month < 1 || month > 12) return null;

  const day = new Date(Date.UTC(y, month, 0)).getUTCDate();
  return buildDate(day, month, y);
}

/** Tahun tidak disebut: pakai tahun berjalan, atau tahun depan bila sudah lewat. */
function inferYear(day: number, month: number): number {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const candidate = new Date(now.getFullYear(), month - 1, day);
  return candidate < today ? now.getFullYear() + 1 : now.getFullYear();
}

/** "25 02" / "2502" / "252" → hari & bulan. */
function splitDayMonth(values: number[]): { day: number; month: number } | null {
  if (values.length >= 2) {
    return { day: values[0], month: values[1] };
  }
  if (values.length !== 1) return null;

  const value = values[0];
  const digits = String(value);
  if (digits.length < 3 || digits.length > 4) return null;

  const day = Number(digits.slice(0, 2));
  const month = Number(digits.slice(2));
  if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
    return { day, month };
  }

  const altDay = Number(digits.slice(0, -1));
  const altMonth = Number(digits.slice(-1));
  if (altDay >= 1 && altDay <= 31 && altMonth >= 1 && altMonth <= 12) {
    return { day: altDay, month: altMonth };
  }

  return null;
}

const UNIT_VALUES: Record<string, number> = {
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
};

function readUnit(tokens: string[], index: number): number | null {
  const token = tokens[index];
  if (token === undefined) return null;
  return token in UNIT_VALUES ? UNIT_VALUES[token] : null;
}

/**
 * Membaca frasa tahun dan berhenti di pola yang sah: [ribu] [ratus] [puluh]
 * [satuan]. Sisa kata setelahnya dikembalikan ke pemanggil sebagai qty.
 *
 * Ini yang membuat "dua ribu dua puluh enam dua belas" berhenti di 2026 dan
 * menyisakan "dua belas", tanpa aturan ini seluruh frasa terbaca 2038.
 */
function parseYearPhrase(
  tokens: string[],
  start: number,
): { year: number; next: number } | null {
  const first = tokens[start];
  if (first === undefined) return null;

  if (/^\d+$/.test(first)) {
    return { year: Number(first), next: start + 1 };
  }

  let index = start;
  let total = 0;

  if (tokens[index] === "seribu") {
    total += 1000;
    index += 1;
  } else {
    const thousands = readUnit(tokens, index);
    if (thousands === null || tokens[index + 1] !== "ribu") return null;
    total += thousands * 1000;
    index += 2;
  }

  if (tokens[index] === "seratus") {
    total += 100;
    index += 1;
  } else {
    const hundreds = readUnit(tokens, index);
    if (hundreds !== null && tokens[index + 1] === "ratus") {
      total += hundreds * 100;
      index += 2;
    }
  }

  const tens = readUnit(tokens, index);
  if (tens !== null && tokens[index + 1] === "puluh") {
    total += tens * 10;
    index += 2;
  } else if (tokens[index] === "sepuluh") {
    total += 10;
    index += 1;
  } else if (tokens[index] === "sebelas") {
    total += 11;
    index += 1;
  }

  const units = readUnit(tokens, index);
  if (units !== null) {
    if (tokens[index + 1] === "belas") {
      total += units + 10;
      index += 2;
    } else {
      total += units;
      index += 1;
    }
  }

  return { year: total, next: index };
}

export function parseSpokenDate(raw: string): string | null {
  if (!raw) return null;

  const text = raw
    .toLowerCase()
    .replace(/[,;:()]+/g, " ")
    .replace(/\b(tanggal|tgl|bulan|tahun|nya|adalah|itu|pada|untuk)\b/g, " ")
    .replace(/[-/.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;

  const tokens = text.split(" ").filter(Boolean);
  const monthIdx = tokens.findIndex((token) => token in MONTHS);

  // Nama bulan menyebut bulan secara eksplisit; angka di kiri = hari, di kanan = tahun.
  if (monthIdx >= 0) {
    const month = MONTHS[tokens[monthIdx]];
    const dayValues = extractNumbers(tokens.slice(0, monthIdx).join(" "));
    const yearResult = parseYearPhrase(tokens, monthIdx + 1);

    // Tanpa angka hari, tahun wajib disebut: "expired februari" tidak ditebak.
    if (!dayValues.length) {
      return yearResult ? buildMonthEnd(month, yearResult.year) : null;
    }

    const day = dayValues[dayValues.length - 1];
    const year = yearResult ? yearResult.year : inferYear(day, month);

    return buildDate(day, month, year);
  }

  // Tahun yang diucapkan dengan "ribu" menandai batas hari/bulan dan tahun.
  const ribuIdx = tokens.findIndex((token) => token === "ribu" || token === "seribu");
  if (ribuIdx >= 0) {
    const previous = tokens[ribuIdx - 1];
    const startsAtPrefix =
      tokens[ribuIdx] === "seribu" ||
      !previous ||
      !(UNIT_WORDS.has(previous) || SCALE_WORDS.has(previous));
    const yearStart = startsAtPrefix ? ribuIdx : ribuIdx - 1;

    const yearResult = parseYearPhrase(tokens, yearStart);
    const before = extractNumbers(tokens.slice(0, yearStart).join(" "));
    if (!yearResult) return null;

    const dm = splitDayMonth(before);
    if (dm) return buildDate(dm.day, dm.month, yearResult.year);
    // Satu angka 1-12 sebelum tahun berarti bulan: "dua dua ribu dua puluh enam".
    if (before.length === 1 && before[0] >= 1 && before[0] <= 12) {
      return buildMonthEnd(before[0], yearResult.year);
    }
    return null;
  }

  const values = extractNumbers(text);
  if (!values.length) return null;

  if (values.length >= 3) {
    return buildDate(values[0], values[1], values[2]);
  }

  if (values.length === 2) {
    const [pertama, kedua] = values;
    // "2 2026": angka kedua bukan bulan yang sah, jadi itu tahun.
    if (pertama >= 1 && pertama <= 12 && kedua > 12) {
      return buildMonthEnd(pertama, kedua);
    }
    return buildDate(values[0], values[1], inferYear(values[0], values[1]));
  }

  const digits = String(values[0]);
  if (digits.length === 8) {
    return buildDate(
      Number(digits.slice(0, 2)),
      Number(digits.slice(2, 4)),
      Number(digits.slice(4)),
    );
  }
  if (digits.length === 6) {
    return buildDate(
      Number(digits.slice(0, 2)),
      Number(digits.slice(2, 4)),
      Number(digits.slice(4)),
    );
  }

  const dm = splitDayMonth(values);
  if (dm === null) return null;
  return buildDate(dm.day, dm.month, inferYear(dm.day, dm.month));
}

export interface SpokenEntry {
  /** Qty yang terdengar, null bila tidak ada. */
  qty: number | null;
  /** Tanggal expired YYYY-MM-DD, null bila tidak terbaca. */
  expired: string | null;
  /** True bila ucapan menyebut kata pemicu ED. */
  hasExpiredKeyword: boolean;
  /** True bila tanggal diisi ke hari terakhir bulan, bukan dari hari yang diucapkan. */
  akhirBulan: boolean;
}

/**
 * Memisahkan bagian tanggal dari sisa ucapan, supaya qty yang disebut sesudah
 * ED tanpa kata "qty" tetap tertangkap ("expired 25 2 2026 dua belas").
 * Sisa hanya dikembalikan kalau tanggalnya benar-benar valid, agar angka
 * tanggal yang gagal diurai tidak ikut terbaca sebagai qty.
 */
function splitDateAndQty(segment: string): {
  expired: string | null;
  rest: string;
  akhirBulan: boolean;
} {
  const kosong = { expired: null, rest: "", akhirBulan: false };
  const tokens = segment
    .replace(/[-/.]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  if (!tokens.length) return kosong;

  const monthIdx = tokens.findIndex((token) => token in MONTHS);
  if (monthIdx >= 0) {
    const month = MONTHS[tokens[monthIdx]];
    const dayValues = extractNumbers(tokens.slice(0, monthIdx).join(" "));
    const yearResult = parseYearPhrase(tokens, monthIdx + 1);

    // Bulan tanpa hari hanya dipakai kalau tahun ikut disebut.
    if (!dayValues.length) {
      if (!yearResult) return kosong;
      const akhir = buildMonthEnd(month, yearResult.year);
      if (!akhir) return kosong;
      return {
        expired: akhir,
        rest: tokens.slice(yearResult.next).join(" "),
        akhirBulan: true,
      };
    }

    const day = dayValues[dayValues.length - 1];

    if (!yearResult) {
      const inferred = buildDate(day, month, inferYear(day, month));
      if (!inferred) return kosong;
      return {
        expired: inferred,
        rest: tokens.slice(monthIdx + 1).join(" "),
        akhirBulan: false,
      };
    }

    const expired = buildDate(day, month, yearResult.year);
    if (!expired) return kosong;
    return {
      expired,
      rest: tokens.slice(yearResult.next).join(" "),
      akhirBulan: false,
    };
  }

  const ribuIdx = tokens.findIndex((token) => token === "ribu" || token === "seribu");
  if (ribuIdx >= 0) {
    const previous = tokens[ribuIdx - 1];
    const startsAtPrefix =
      tokens[ribuIdx] === "seribu" ||
      !previous ||
      !(UNIT_WORDS.has(previous) || SCALE_WORDS.has(previous));
    const yearStart = startsAtPrefix ? ribuIdx : ribuIdx - 1;

    const yearResult = parseYearPhrase(tokens, yearStart);
    if (!yearResult) return kosong;

    const before = extractNumbers(tokens.slice(0, yearStart).join(" "));
    const dm = splitDayMonth(before);
    if (dm) {
      const expired = buildDate(dm.day, dm.month, yearResult.year);
      if (!expired) return kosong;
      return {
        expired,
        rest: tokens.slice(yearResult.next).join(" "),
        akhirBulan: false,
      };
    }

    // Satu angka 1-12 sebelum tahun berarti bulan, bukan hari.
    if (before.length === 1 && before[0] >= 1 && before[0] <= 12) {
      const akhir = buildMonthEnd(before[0], yearResult.year);
      if (!akhir) return kosong;
      return {
        expired: akhir,
        rest: tokens.slice(yearResult.next).join(" "),
        akhirBulan: true,
      };
    }

    return kosong;
  }

  const groups = extractGroups(tokens);
  if (!groups.length) return kosong;

  // "2 2026 dua belas": bulan dan tahun lebih dulu, qty menyusul.
  if (groups.length >= 2) {
    const bulan = groups[0].value;
    const tahun = groups[1].value;
    if (bulan >= 1 && bulan <= 12 && tahun > 12) {
      const akhir = buildMonthEnd(bulan, tahun);
      if (akhir) {
        return {
          expired: akhir,
          rest: tokens.slice(groups[1].end).join(" "),
          akhirBulan: true,
        };
      }
    }
  }

  let dateEnd = tokens.length;
  if (groups.length > 3) {
    dateEnd = groups[2].end;
  } else if (groups.length === 2 && String(groups[0].value).length >= 6) {
    // "25022026 dua belas": tanggal delapan digit lalu qty.
    dateEnd = groups[0].end;
  }

  const expired = parseSpokenDate(tokens.slice(0, dateEnd).join(" "));
  if (!expired) return kosong;

  return { expired, rest: tokens.slice(dateEnd).join(" "), akhirBulan: false };
}

export function parseSpokenEntry(input: string): SpokenEntry {
  const text = String(input || "")
    .toLowerCase()
    .replace(/[,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) {
    return { qty: null, expired: null, hasExpiredKeyword: false, akhirBulan: false };
  }

  const edMatch = text.match(ED_TRIGGER);
  if (!edMatch || edMatch.index === undefined) {
    return {
      qty: parseSpokenNumber(text),
      expired: null,
      hasExpiredKeyword: false,
      akhirBulan: false,
    };
  }

  const before = text.slice(0, edMatch.index).trim();
  const after = text.slice(edMatch.index + edMatch[0].length).trim();

  let expired: string | null = null;
  let akhirBulan = false;
  let qtyText = before;

  // Tanggal berhenti di kata qty, jadi urutan "ED dulu lalu qty" tetap jalan.
  const qtyInAfter = after.match(QTY_TRIGGER);
  if (qtyInAfter && qtyInAfter.index !== undefined) {
    const split = splitDateAndQty(after.slice(0, qtyInAfter.index).trim());
    expired = split.expired;
    akhirBulan = split.akhirBulan;
    qtyText = `${before} ${split.rest} ${after.slice(qtyInAfter.index)}`.trim();
  } else {
    const split = splitDateAndQty(after);
    expired = split.expired;
    akhirBulan = split.akhirBulan;
    qtyText = `${before} ${split.rest}`.trim();
  }

  const qty = qtyText ? parseSpokenNumber(qtyText) : null;

  return {
    qty: qty !== null && qty >= 0 ? qty : null,
    expired,
    hasExpiredKeyword: true,
    akhirBulan,
  };
}
