/**
 * Mesin hitung kalkulator stok opname.
 *
 * Ekspresi diurai sendiri (tokenizer + recursive descent), bukan `eval`.
 * Aritmetika memakai BigInt berskala 10^9 (fixed point), jadi:
 *   • 0,1 + 0,2 tepat 0,3 (bukan 0,30000000000000004);
 *   • tersedia sampai 9 digit di belakang koma;
 *   • pembagian dibulatkan "setengah menjauhi nol" pada digit ke-9.
 *
 * Format input/tampilan mengikuti Indonesia: ribuan titik, desimal koma.
 */

/** Jumlah digit di belakang koma yang didukung. */
export const SKALA = 9;
/** Semua nilai disimpan sebagai bilangan bulat: nilai asli × 10^9. */
const FAKTOR = 10n ** BigInt(SKALA);

export type Des = bigint;

/** Teks "1.234,5" / "12,345" → nilai berskala (tanpa pemisah ribuan). */
export function dariTeks(teks: string): Des {
  const [utuh, pecahan = ""] = teks.split(",");
  const digitPecahan = (pecahan + "0".repeat(SKALA)).slice(0, SKALA);
  return BigInt((utuh || "0") + digitPecahan);
}

/** Pembagian bulat dengan pembulatan setengah menjauhi nol. */
export function bulatkan(pembilang: bigint, penyebut: bigint): bigint {
  if (penyebut === 0n) throw new Error("Tidak bisa dibagi nol");
  const negatif = (pembilang < 0n) !== (penyebut < 0n);
  const a = pembilang < 0n ? -pembilang : pembilang;
  const b = penyebut < 0n ? -penyebut : penyebut;
  const q = a / b;
  const r = a % b;
  const hasil = r * 2n >= b ? q + 1n : q;
  return negatif ? -hasil : hasil;
}

export const tambah = (a: Des, b: Des): Des => a + b;
export const kurang = (a: Des, b: Des): Des => a - b;
export const kali = (a: Des, b: Des): Des => bulatkan(a * b, FAKTOR);
export const bagi = (a: Des, b: Des): Des => bulatkan(a * FAKTOR, b);

/** Desimal → teks tanpa pemisah ribuan, koma sebagai desimal. */
export function keTeksPolos(v: Des): string {
  const negatif = v < 0n;
  const abs = negatif ? -v : v;
  const utuh = (abs / FAKTOR).toString();
  const sisa = (abs % FAKTOR)
    .toString()
    .padStart(SKALA, "0")
    .replace(/0+$/, "");
  return (negatif && abs !== 0n ? "-" : "") + utuh + (sisa ? "," + sisa : "");
}

/** Desimal → teks tampilan: ribuan titik, desimal koma (tanpa nol ekor). */
export function keTeksTampil(v: Des): string {
  const polos = keTeksPolos(v);
  const negatif = polos.startsWith("-");
  const badan = negatif ? polos.slice(1) : polos;
  const [utuh, pecahan] = badan.split(",");
  const utuhRapi = utuh.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (negatif ? "-" : "") + utuhRapi + (pecahan ? "," + pecahan : "");
}

// ── Tokenizer ─────────────────────────────────────────────────────────────
interface Token {
  t: "num" | "op" | "lp" | "rp" | "pct";
  /** Hanya untuk token angka. */
  nilai?: Des;
  /** Hanya untuk token operator: + - * / */
  op?: "+" | "-" | "*" | "/";
}

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (ch === " " || ch === "\u00a0") {
      i += 1;
      continue;
    }

    // Angka: digit + satu koma desimal
    if (ch >= "0" && ch <= "9") {
      let mentah = "";
      while (
        i < src.length &&
        ((src[i] >= "0" && src[i] <= "9") || src[i] === ",")
      ) {
        mentah += src[i];
        i += 1;
      }
      const bagian = mentah.split(",");
      if (bagian.length > 2) throw new Error("Angka punya lebih dari satu koma");
      if ((bagian[1] || "").length > SKALA) {
        throw new Error(`Maksimal ${SKALA} digit di belakang koma`);
      }
      out.push({ t: "num", nilai: dariTeks(mentah) });
      continue;
    }

    if (ch === ",") throw new Error("Koma harus berada di dalam angka");

    if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
      out.push({ t: "op", op: ch });
      i += 1;
      continue;
    }
    if (ch === "\u00d7" /* × */) {
      out.push({ t: "op", op: "*" });
      i += 1;
      continue;
    }
    if (ch === "\u00f7" /* ÷ */) {
      out.push({ t: "op", op: "/" });
      i += 1;
      continue;
    }
    if (ch === "\u2212" /* − */) {
      out.push({ t: "op", op: "-" });
      i += 1;
      continue;
    }
    if (ch === "%") {
      out.push({ t: "pct" });
      i += 1;
      continue;
    }
    if (ch === "(") {
      out.push({ t: "lp" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      out.push({ t: "rp" });
      i += 1;
      continue;
    }

    throw new Error(`Karakter tidak dikenal: ${ch}`);
  }

  return out;
}

// ── Parser (recursive descent) ────────────────────────────────────────────
//   expr    := term (('+' | '-') term)*
//   term    := unary (('*' | '/') unary)*
//   unary   := ('+' | '-') unary | postfix
//   postfix := primary ('%')*          → "10%" dibaca 0,1
//   primary := angka | '(' expr ')'
export function hitungEkspresi(src: string): Des {
  const tokens = tokenize(src);
  if (tokens.length === 0) throw new Error("Belum ada angka");

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];

  function parseExpr(): Des {
    let v = parseTerm();
    while (peek()?.t === "op" && (peek()?.op === "+" || peek()?.op === "-")) {
      const op = peek()?.op;
      pos += 1;
      const kanan = parseTerm();
      v = op === "+" ? tambah(v, kanan) : kurang(v, kanan);
    }
    return v;
  }

  function parseTerm(): Des {
    let v = parseUnary();
    while (peek()?.t === "op" && (peek()?.op === "*" || peek()?.op === "/")) {
      const op = peek()?.op;
      pos += 1;
      const kanan = parseUnary();
      v = op === "*" ? kali(v, kanan) : bagi(v, kanan);
    }
    return v;
  }

  function parseUnary(): Des {
    if (peek()?.t === "op" && (peek()?.op === "-" || peek()?.op === "+")) {
      const negatif = peek()?.op === "-";
      pos += 1;
      const v = parseUnary();
      return negatif ? -v : v;
    }
    return parsePostfix();
  }

  function parsePostfix(): Des {
    let v = parsePrimary();
    while (peek()?.t === "pct") {
      pos += 1;
      v = bulatkan(v, 100n); // 10% → 0,1
    }
    return v;
  }

  function parsePrimary(): Des {
    const tk = peek();
    if (!tk) throw new Error("Ekspresi belum lengkap");
    if (tk.t === "num") {
      pos += 1;
      return tk.nilai as Des;
    }
    if (tk.t === "lp") {
      pos += 1;
      const v = parseExpr();
      if (peek()?.t !== "rp") throw new Error("Kurung tutup kurang");
      pos += 1;
      return v;
    }
    throw new Error("Ekspresi belum lengkap");
  }

  const nilaiAkhir = parseExpr();
  if (pos < tokens.length) throw new Error("Ekspresi tidak valid");
  return nilaiAkhir;
}
