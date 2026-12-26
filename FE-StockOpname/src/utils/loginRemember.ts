/**
 * Penyimpanan kredensial login di perangkat (localStorage).
 *
 * CATATAN KEAMANAN
 * Data di sini hanya di-OBFUSCATE (XOR + base64), BUKAN dienkripsi. Siapa pun
 * yang bisa membuka DevTools / profil browser perangkat ini tetap bisa
 * membacanya. Karena itu:
 *   - fitur ini opt-in (checkbox default mati),
 *   - ada masa berlaku (30 hari) supaya tidak tersimpan selamanya,
 *   - jangan dipakai di perangkat yang dipakai bersama.
 *
 * Kunci penyimpanan dibedakan dari aplikasi Entri supaya sesi stok opname
 * tidak saling menimpa.
 */

const STORAGE_KEY = "opname_login_saved_cred";
const XOR_KEY = "StokOpnameEntri#2026";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const FORMAT_VERSION = 1;

export interface SavedLogin {
  username: string;
  password: string;
  savedAt: number;
}

interface SavedLoginPayload extends SavedLogin {
  v: number;
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  // Potong per chunk supaya tidak kena limit argumen String.fromCharCode.
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
};

const fromBase64 = (value: string): Uint8Array => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const xorBytes = (bytes: Uint8Array): Uint8Array => {
  const key = new TextEncoder().encode(XOR_KEY);
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = bytes[i] ^ key[i % key.length];
  }
  return out;
};

const encode = (payload: SavedLoginPayload): string =>
  toBase64(xorBytes(new TextEncoder().encode(JSON.stringify(payload))));

const decode = (raw: string): SavedLoginPayload => {
  const json = new TextDecoder().decode(xorBytes(fromBase64(raw)));
  return JSON.parse(json) as SavedLoginPayload;
};

const isSavedLogin = (value: unknown): value is SavedLoginPayload => {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<SavedLoginPayload>;
  return (
    row.v === FORMAT_VERSION &&
    typeof row.username === "string" &&
    typeof row.password === "string" &&
    typeof row.savedAt === "number"
  );
};

/** Simpan kredensial. Gagal diam-diam kalau localStorage tidak tersedia. */
export const saveLogin = (data: Omit<SavedLogin, "savedAt">): boolean => {
  try {
    const payload: SavedLoginPayload = {
      v: FORMAT_VERSION,
      username: data.username,
      password: data.password,
      savedAt: Date.now(),
    };
    localStorage.setItem(STORAGE_KEY, encode(payload));
    return true;
  } catch {
    return false;
  }
};

/**
 * Ambil kredensial tersimpan. Mengembalikan null jika kosong, rusak,
 * formatnya tidak dikenal, atau sudah lewat masa berlaku (30 hari).
 */
export const loadLogin = (): SavedLogin | null => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    let payload: SavedLoginPayload;
    try {
      payload = decode(raw);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }

    if (!isSavedLogin(payload)) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    if (Date.now() - payload.savedAt > MAX_AGE_MS) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }

    return {
      username: payload.username,
      password: payload.password,
      savedAt: payload.savedAt,
    };
  } catch {
    return null;
  }
};

/** Hapus kredensial tersimpan. */
export const clearLogin = (): void => {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Tidak ada yang bisa dilakukan; login tetap jalan tanpa fitur ini.
  }
};

/** Sisa masa berlaku dalam hari (dibulatkan ke atas), 0 jika tidak ada. */
export const savedLoginDaysLeft = (saved: SavedLogin | null): number => {
  if (!saved) return 0;
  const left = saved.savedAt + MAX_AGE_MS - Date.now();
  return left > 0 ? Math.ceil(left / (24 * 60 * 60 * 1000)) : 0;
};

export const SAVED_LOGIN_MAX_DAYS = Math.round(
  MAX_AGE_MS / (24 * 60 * 60 * 1000),
);
