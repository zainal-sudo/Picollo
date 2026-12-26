import { computed, ref, watch } from "vue";
import { defineStore } from "pinia";
import { todayISO, expiredOrZero } from "@/utils/date";

export interface DraftItem {
  /** Id lokal untuk kunci render; tidak dikirim ke backend. */
  id?: string;
  sku: string;
  namaBarang: string;
  satuan: string;
  expired: string;
  /** ID/nomor batch fisik; opsional, maksimal 20 karakter. */
  idBatch?: string;
  qty: number;
  /** Baris yang namanya diketik operator karena belum ada di master barang. */
  manual?: boolean;
}

interface PersistedDraft {
  active: boolean;
  /** "baru" untuk dokumen yang belum punya nomor, "edit" untuk dokumen tersimpan. */
  mode?: OpnameMode;
  nomor: string;
  tanggal: string;
  gudang: string;
  gudangNama: string;
  lokasi: string;
  penghitung: string;
  items: DraftItem[];
}

export type OpnameMode = "baru" | "edit";

const DRAFT_KEY = "opname_draft";

function load(): Partial<PersistedDraft> {
  try {
    return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}");
  } catch {
    return {};
  }
}

let urutanBaris = 0;

function idBaris(): string {
  urutanBaris += 1;
  return `b${Date.now().toString(36)}${urutanBaris.toString(36)}`;
}

/**
 * Draft dokumen hitung stok yang sedang diisi di HP.
 *
 * Disimpan di sessionStorage supaya tidak hilang saat layar mati atau browser
 * memuat ulang. Di server, dokumen baru benar-benar dibuat ketika tombol
 * Simpan ditekan (nomor HT dibuat backend saat itu).
 */
export const useOpnameStore = defineStore("opname", () => {
  const saved = load();

  const active = ref(Boolean(saved.active));
  // Draft lama dari sebelum ada fitur ubah tidak punya mode, jadi dianggap baru.
  const mode = ref<OpnameMode>(saved.mode === "edit" ? "edit" : "baru");
  const nomor = ref(saved.nomor || "");
  const tanggal = ref(saved.tanggal || todayISO());
  const gudang = ref(saved.gudang || "");
  const gudangNama = ref(saved.gudangNama || "");
  const lokasi = ref(saved.lokasi || "");
  // Nama orang yang menghitung; opsional, tapi ikut tersimpan di dokumen.
  const penghitung = ref(saved.penghitung || "");
  const items = ref<DraftItem[]>(saved.items || []);

  const totalItem = computed(() => items.value.length);
  const totalQty = computed(() =>
    items.value.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
  );
  const isReady = computed(() => active.value && !!gudang.value);
  const isEditing = computed(() => mode.value === "edit");

  function persist() {
    const payload: PersistedDraft = {
      active: active.value,
      mode: mode.value,
      nomor: nomor.value,
      tanggal: tanggal.value,
      gudang: gudang.value,
      gudangNama: gudangNama.value,
      lokasi: lokasi.value,
      penghitung: penghitung.value,
      items: items.value,
    };
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
    } catch {
      // Kuota penuh: abaikan, draft tetap hidup di memori.
    }
  }

  watch(
    [active, mode, nomor, tanggal, gudang, gudangNama, lokasi, penghitung, items],
    persist,
    { deep: true },
  );

  function start(header: {
    tanggal: string;
    gudang: string;
    gudangNama: string;
    lokasi: string;
    penghitung?: string;
    nomor?: string;
  }) {
    active.value = true;
    mode.value = "baru";
    tanggal.value = header.tanggal;
    gudang.value = header.gudang;
    gudangNama.value = header.gudangNama;
    lokasi.value = header.lokasi;
    penghitung.value = header.penghitung || "";
    nomor.value = header.nomor || "";
    items.value = [];
  }

  /**
   * Muat dokumen yang sudah tersimpan ke draft supaya bisa diubah dari HP.
   * Nomor di sini nomor asli, bukan pratinjau, jadi simpan berikutnya
   * memperbarui dokumen yang sama.
   */
  function loadDocument(doc: {
    nomor: string;
    tanggal: string;
    gudang: string;
    gudangNama?: string;
    lokasi?: string;
    penghitung?: string;
    items: DraftItem[];
  }) {
    active.value = true;
    mode.value = "edit";
    nomor.value = doc.nomor;
    tanggal.value = doc.tanggal || todayISO();
    gudang.value = doc.gudang;
    gudangNama.value = doc.gudangNama || doc.gudang;
    lokasi.value = doc.lokasi || "";
    penghitung.value = doc.penghitung || "";
    items.value = doc.items.map((item) => ({
      ...item,
      id: item.id || idBaris(),
      expired: expiredOrZero(item.expired),
      idBatch: String(item.idBatch || "").trim().slice(0, 20),
      qty: Number(item.qty) || 0,
      manual: item.manual === true,
    }));
  }

  /**
   * Expired selalu disimpan sebagai tanggal nyata; "tanpa ED" memakai tanggal
   * nol (1899-12-30), sama seperti nilai yang tersimpan di database.
   */
  function addItem(item: DraftItem) {
    simpanBaris(item, null);
  }

  /**
   * Simpan baris ke draft. Nama atau SKU yang sama dengan expired yang sama
   * tidak digabung: tiap baris disimpan apa adanya dan dibedakan oleh id lokal.
   * Mode ubah memperbarui baris yang sedang dibuka.
   */
  function simpanBaris(item: DraftItem, editingIndex: number | null): "baru" | "diperbarui" {
    const bersih: DraftItem = {
      ...item,
      id: item.id || idBaris(),
      expired: expiredOrZero(item.expired),
      idBatch: String(item.idBatch || "").trim().slice(0, 20),
      qty: Number(item.qty) || 0,
      satuan: item.satuan.trim() || "PCS",
    };

    if (editingIndex !== null) {
      const row = items.value[editingIndex];
      if (row) {
        row.sku = bersih.sku;
        row.namaBarang = bersih.namaBarang;
        row.satuan = bersih.satuan;
        row.expired = bersih.expired;
        row.idBatch = bersih.idBatch;
        row.qty = bersih.qty;
        row.manual = bersih.manual;
      }
      return "diperbarui";
    }

    items.value.push(bersih);
    return "baru";
  }

  function setQty(index: number, qty: number) {
    const row = items.value[index];
    if (row) row.qty = qty;
  }

  /** Ubah qty dan/atau expired pada baris yang sudah ada. */
  function updateItem(
    index: number,
    patch: { qty?: number; expired?: string; namaBarang?: string; satuan?: string },
  ) {
    const row = items.value[index];
    if (!row) return;
    if (patch.qty !== undefined) row.qty = Number(patch.qty);
    if (patch.expired !== undefined) row.expired = expiredOrZero(patch.expired);
    if (patch.namaBarang !== undefined) row.namaBarang = patch.namaBarang;
    if (patch.satuan !== undefined) row.satuan = patch.satuan;
  }

  function removeItem(index: number) {
    items.value.splice(index, 1);
  }

  function clear() {
    active.value = false;
    mode.value = "baru";
    nomor.value = "";
    tanggal.value = todayISO();
    gudang.value = "";
    gudangNama.value = "";
    lokasi.value = "";
    penghitung.value = "";
    items.value = [];
    sessionStorage.removeItem(DRAFT_KEY);
  }

  return {
    active,
    mode,
    nomor,
    tanggal,
    gudang,
    gudangNama,
    lokasi,
    penghitung,
    items,
    totalItem,
    totalQty,
    isReady,
    isEditing,
    start,
    loadDocument,
    addItem,
    simpanBaris,
    setQty,
    updateItem,
    removeItem,
    clear,
  };
});
