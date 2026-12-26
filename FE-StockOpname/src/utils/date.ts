/** Utilitas tanggal kecil; semua tanggal dikirim ke backend sebagai YYYY-MM-DD. */

const pad = (n: number) => String(n).padStart(2, "0");

/** Tanggal hari ini menurut waktu perangkat (bukan UTC). */
export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Awal bulan berjalan. */
export function monthStartISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
}

/** Akhir bulan berjalan. */
export function monthEndISO(): string {
  const d = new Date();
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
}

/** Tanggal N hari lalu (YYYY-MM-DD). */
export function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Tanggal N hari ke depan (YYYY-MM-DD). */
export function daysAheadISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Tanggal nol Delphi. Backend memakai nilai ini untuk barang tanpa expired
 * (`expiredOrZero`), jadi baris "tanpa ED" harus dikirim sebagai tanggal ini.
 */
export const NO_EXPIRED = "1899-12-30";

/** True bila nilainya berarti "tidak ada expired". */
export function isNoExpired(value?: string | null): boolean {
  const iso = String(value ?? "").slice(0, 10);
  return !iso || iso === NO_EXPIRED || iso === "0000-00-00";
}

/** Nilai expired siap kirim: kosong menjadi tanggal nol, bukan string kosong. */
export function expiredOrZero(value?: string | null): string {
  return isNoExpired(value) ? NO_EXPIRED : String(value).slice(0, 10);
}

/** YYYY-MM-DD atau ISO datetime → dd/mm/yyyy. Tanggal nol tampil "-". */
export function formatTanggal(value?: string | null): string {
  if (isNoExpired(value)) return "-";
  const iso = String(value).slice(0, 10);
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return String(value);
  return `${d}/${m}/${y}`;
}

/** ISO datetime dari backend → YYYY-MM-DD untuk input date. */
export function toDateInput(value?: string | null): string {
  if (!value) return "";
  return String(value).slice(0, 10);
}
