const KEY = "opname_lokasi_history";
const MAX = 20;

/** Riwayat lokasi yang pernah dipakai di perangkat ini. */
export function readLokasiHistory(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(parsed)
      ? parsed.map((v) => String(v)).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export function pushLokasiHistory(value: string): void {
  const clean = value.trim();
  if (!clean) return;
  const next = [clean, ...readLokasiHistory().filter((v) => v !== clean)].slice(
    0,
    MAX,
  );
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // localStorage penuh: saran lokasi bukan hal kritis.
  }
}
