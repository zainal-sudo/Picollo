/**
 * Parser angka dari ucapan bahasa Indonesia.
 *
 * Contoh yang didukung:
 *   "dua belas"        → 12
 *   "dua puluh lima"   → 25
 *   "seratus dua"      → 102
 *   "12"               → 12
 *   "dua belas koma lima" → 12.5
 *
 * SpeechRecognition kadang mengembalikan digit langsung, kadang kata. Keduanya
 * ditangani di sini supaya layar input tidak perlu tahu asalnya.
 */

const UNITS: Record<string, number> = {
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

/**
 * Angka diucapkan dibagi tiga tingkat: `total` (ribuan), `group` (ratusan),
 * dan `low` (puluhan/satuan). Pemisahan ini yang membuat "tiga ratus dua puluh
 * satu" jadi 321, bukan 3021: `ratus` mengalikan ratusan saja, bukan seluruh
 * angka yang sudah terkumpul.
 */
function parseWords(part: string): number | null {
  const tokens = part.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;

  let total = 0;
  let group = 0;
  let low = 0;
  let seen = false;
  let hasScale = false;
  const digits: number[] = [];

  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      total += Number(token);
      group = 0;
      low = 0;
      seen = true;
      hasScale = true;
      continue;
    }
    if (token in UNITS) {
      low += UNITS[token];
      digits.push(UNITS[token]);
      seen = true;
      continue;
    }
    switch (token) {
      case "sepuluh":
        low += 10;
        hasScale = true;
        seen = true;
        break;
      case "sebelas":
        low += 11;
        hasScale = true;
        seen = true;
        break;
      case "belas":
        low += 10;
        hasScale = true;
        seen = true;
        break;
      case "puluh":
        low = (low || 1) * 10;
        hasScale = true;
        seen = true;
        break;
      case "ratus":
        group += (low || 1) * 100;
        low = 0;
        hasScale = true;
        seen = true;
        break;
      case "seratus":
        group += 100;
        hasScale = true;
        seen = true;
        break;
      case "ribu":
        total += (group + low || 1) * 1000;
        group = 0;
        low = 0;
        hasScale = true;
        seen = true;
        break;
      case "seribu":
        total += 1000;
        group = 0;
        low = 0;
        hasScale = true;
        seen = true;
        break;
      default:
        // Kata lain (mis. "buah", "pcs") diabaikan.
        break;
    }
  }

  if (!seen) return null;

  // Tanpa kata skala, digit yang disebut berurutan dibaca sebagai satu angka:
  // "satu dua tiga" → 123, bukan 6.
  if (!hasScale && digits.length > 1) {
    return Number(digits.join(""));
  }

  return total + group + low;
}

export function parseSpokenNumber(input: string): number | null {
  if (!input) return null;

  let text = input
    .toLowerCase()
    .replace(/\bkoma\b/g, ",")
    .replace(/[^a-z0-9,.\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;

  // "12,5" / "12.5" yang sudah berbentuk angka.
  if (/^\d+([.,]\d+)?$/.test(text)) {
    return Number(text.replace(",", "."));
  }

  text = text.replace(/\./g, " ");
  const [intPart, decPart] = text.split(",");

  const intValue = parseWords(intPart);
  if (intValue === null) return null;
  if (decPart === undefined) return intValue;

  const decValue = parseWords(decPart);
  if (decValue === null) return intValue;

  const fraction = String(decValue).replace(/\D/g, "");
  return Number(`${intValue}.${fraction || "0"}`);
}
