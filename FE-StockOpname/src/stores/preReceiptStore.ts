import { computed, ref, watch } from "vue";
import { defineStore } from "pinia";
import { todayISO, expiredOrZero } from "@/utils/date";

export interface PreReceiptItem {
  /** Id lokal untuk kunci render; tidak dikirim ke backend. */
  id?: string;
  sku: string;
  namaBarang: string;
  satuan: string;
  expired: string;
  qty: number;
  idBatch?: string;
  kondisi: string;
  status2: string;
}

export type PreReceiptMode = "baru" | "edit";

interface PreReceiptHeader {
  nomor: string;
  tanggal: string;
  poNomor: string;
  supKode?: string;
  supplier: string;
  memo: string;
  gudang: string;
  gudangNama: string;
  isTax: number;
}

interface PersistedDraft extends PreReceiptHeader {
  active: boolean;
  mode: PreReceiptMode;
  items: PreReceiptItem[];
}

const DRAFT_KEY = "pre_receipt_draft";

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
  return `r${Date.now().toString(36)}${urutanBaris.toString(36)}`;
}

const normalBatch = (value?: string) =>
  String(value || "")
    .trim()
    .slice(0, 20)
    .toUpperCase();

const normalKondisi = (value?: string) =>
  String(value || "").trim() === "Rusak" ? "Rusak" : "Baik";

const normalStatus2 = (value?: string) =>
  String(value || "").trim() === "Retur" ? "Retur" : "Terima";

/** Key baris mengikuti PK tbpb_dtl_tampung. */
const kunci = (row: {
  sku: string;
  expired: string;
  idBatch?: string;
  kondisi?: string;
  status2?: string;
}) =>
  `${String(row.sku)}|${expiredOrZero(row.expired)}|${normalBatch(
    row.idBatch,
  )}|${normalKondisi(row.kondisi)}|${normalStatus2(row.status2)}`;

/**
 * Draft Pre-Penerimaan yang sedang diisi di HP.
 *
 * Disimpan di sessionStorage supaya tidak hilang saat layar mati. Dokumen baru
 * benar-benar dibuat di server saat tombol Simpan ditekan; nomor PRI dibuat
 * backend saat itu juga.
 */
export const usePreReceiptStore = defineStore("preReceipt", () => {
  const saved = load();

  const active = ref(Boolean(saved.active));
  const mode = ref<PreReceiptMode>(saved.mode === "edit" ? "edit" : "baru");
  const nomor = ref(saved.nomor || "");
  const tanggal = ref(saved.tanggal || todayISO());
  const poNomor = ref(saved.poNomor || "");
  const supKode = ref(saved.supKode || "");
  const supplier = ref(saved.supplier || "");
  const memo = ref(saved.memo || "");
  const gudang = ref(saved.gudang || "");
  const gudangNama = ref(saved.gudangNama || "");
  const isTax = ref(Number(saved.isTax) || 0);
  const items = ref<PreReceiptItem[]>(saved.items || []);

  const totalItem = computed(() => items.value.length);
  const totalQty = computed(() =>
    items.value.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
  );
  const isReady = computed(
    () => active.value && !!poNomor.value && !!gudang.value,
  );
  const isEditing = computed(() => mode.value === "edit");

  function persist() {
    const payload: PersistedDraft = {
      active: active.value,
      mode: mode.value,
      nomor: nomor.value,
      tanggal: tanggal.value,
      poNomor: poNomor.value,
      supKode: supKode.value,
      supplier: supplier.value,
      memo: memo.value,
      gudang: gudang.value,
      gudangNama: gudangNama.value,
      isTax: isTax.value,
      items: items.value,
    };
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
    } catch {
      // Kuota penuh: abaikan, draft tetap hidup di memori.
    }
  }

  watch(
    [
      active,
      mode,
      nomor,
      tanggal,
      poNomor,
      supKode,
      supplier,
      memo,
      gudang,
      gudangNama,
      isTax,
      items,
    ],
    persist,
    { deep: true },
  );

  function start(header: PreReceiptHeader) {
    active.value = true;
    mode.value = "baru";
    nomor.value = header.nomor || "";
    tanggal.value = header.tanggal || todayISO();
    poNomor.value = header.poNomor;
    supKode.value = header.supKode || "";
    supplier.value = header.supplier || "";
    memo.value = header.memo || "";
    gudang.value = header.gudang || "";
    gudangNama.value = header.gudangNama || "";
    isTax.value = Number(header.isTax) || 0;
    items.value = [];
  }

  /**
   * Muat dokumen tersimpan ke draft supaya bisa diubah. Nomor asli dipakai,
   * jadi simpan berikutnya memperbarui dokumen yang sama.
   */
  function loadDocument(doc: PreReceiptHeader & { items: PreReceiptItem[] }) {
    active.value = true;
    mode.value = "edit";
    nomor.value = doc.nomor;
    tanggal.value = doc.tanggal || todayISO();
    poNomor.value = doc.poNomor;
    supKode.value = doc.supKode || "";
    supplier.value = doc.supplier || "";
    memo.value = doc.memo || "";
    gudang.value = doc.gudang;
    gudangNama.value = doc.gudangNama || doc.gudang;
    isTax.value = Number(doc.isTax) || 0;
    items.value = doc.items.map((item) => ({
      ...item,
      id: item.id || idBaris(),
      expired: expiredOrZero(item.expired),
      qty: Number(item.qty) || 0,
      kondisi: normalKondisi(item.kondisi),
      status2: normalStatus2(item.status2),
    }));
  }

  function updateHeader(patch: Partial<PreReceiptHeader>) {
    if (patch.tanggal !== undefined) tanggal.value = patch.tanggal;
    if (patch.poNomor !== undefined) poNomor.value = patch.poNomor;
    if (patch.supKode !== undefined) supKode.value = patch.supKode;
    if (patch.supplier !== undefined) supplier.value = patch.supplier;
    if (patch.memo !== undefined) memo.value = patch.memo;
    if (patch.gudang !== undefined) gudang.value = patch.gudang;
    if (patch.gudangNama !== undefined) gudangNama.value = patch.gudangNama;
    if (patch.isTax !== undefined) isTax.value = Number(patch.isTax) || 0;
    if (patch.nomor !== undefined) nomor.value = patch.nomor;
  }

  /** Qty draft saat ini untuk satu SKU (semua ED/batch/kondisi). */
  function qtyForSku(sku: string): number {
    return items.value
      .filter((row) => String(row.sku) === String(sku))
      .reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  }

  /**
   * Simpan satu baris qty + ED + batch + kondisi + status. Baris dengan
   * kombinasi yang sama digabung karena kombinasi itu membentuk PK
   * tbpb_dtl_tampung.
   */
  function simpanBaris(
    item: PreReceiptItem,
    editingIndex: number | null,
  ): "baru" | "diperbarui" | "digabung" {
    const bersih: PreReceiptItem = {
      ...item,
      expired: expiredOrZero(item.expired),
      qty: Number(item.qty) || 0,
      satuan: item.satuan.trim() || "PCS",
      idBatch: String(item.idBatch || "").trim().slice(0, 20),
      kondisi: normalKondisi(item.kondisi),
      status2: normalStatus2(item.status2),
    };
    const kunciBaru = kunci(bersih);

    const duplikat = items.value.findIndex(
      (row, index) => index !== editingIndex && kunci(row) === kunciBaru,
    );

    if (editingIndex !== null) {
      const row = items.value[editingIndex];
      if (!row) return "baru";
      if (duplikat >= 0) {
        items.value[duplikat].qty += bersih.qty;
        items.value.splice(editingIndex, 1);
        return "digabung";
      }
      row.sku = bersih.sku;
      row.namaBarang = bersih.namaBarang;
      row.satuan = bersih.satuan;
      row.expired = bersih.expired;
      row.qty = bersih.qty;
      row.idBatch = bersih.idBatch;
      row.kondisi = bersih.kondisi;
      row.status2 = bersih.status2;
      return "diperbarui";
    }

    if (duplikat >= 0) {
      items.value[duplikat].qty += bersih.qty;
      return "digabung";
    }

    items.value.push({ ...bersih, id: bersih.id || idBaris() });
    return "baru";
  }

  function updateItem(
    index: number,
    patch: {
      qty?: number;
      expired?: string;
      idBatch?: string;
      kondisi?: string;
      status2?: string;
    },
  ) {
    const row = items.value[index];
    if (!row) return;
    if (patch.qty !== undefined) row.qty = Number(patch.qty) || 0;
    if (patch.expired !== undefined) row.expired = expiredOrZero(patch.expired);
    if (patch.idBatch !== undefined) {
      row.idBatch = String(patch.idBatch || "").trim().slice(0, 20);
    }
    if (patch.kondisi !== undefined) row.kondisi = normalKondisi(patch.kondisi);
    if (patch.status2 !== undefined) row.status2 = normalStatus2(patch.status2);
  }

  function removeItem(index: number) {
    items.value.splice(index, 1);
  }

  function clear() {
    active.value = false;
    mode.value = "baru";
    nomor.value = "";
    tanggal.value = todayISO();
    poNomor.value = "";
    supKode.value = "";
    supplier.value = "";
    memo.value = "";
    gudang.value = "";
    gudangNama.value = "";
    isTax.value = 0;
    items.value = [];
    sessionStorage.removeItem(DRAFT_KEY);
  }

  return {
    active,
    mode,
    nomor,
    tanggal,
    poNomor,
    supKode,
    supplier,
    memo,
    gudang,
    gudangNama,
    isTax,
    items,
    totalItem,
    totalQty,
    isReady,
    isEditing,
    start,
    loadDocument,
    updateHeader,
    qtyForSku,
    simpanBaris,
    updateItem,
    removeItem,
    clear,
  };
});
