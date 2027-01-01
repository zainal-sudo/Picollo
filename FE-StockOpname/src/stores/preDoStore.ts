import { computed, ref, watch } from "vue";
import { defineStore } from "pinia";
import { todayISO, expiredOrZero } from "@/utils/date";

export interface PreDoItem {
  /** Id lokal untuk kunci render; tidak dikirim ke backend. */
  id?: string;
  sku: string;
  namaBarang: string;
  satuan: string;
  expired: string;
  qty: number;
  idBatch?: string;
}

export type PreDoMode = "baru" | "edit";

interface PreDoHeader {
  nomor: string;
  tanggal: string;
  nomorSO: string;
  cusKode: string;
  customer: string;
  shipAddress: string;
  memo: string;
  gudang: string;
  gudangNama: string;
  gudangKonsinyasi: string;
  gudangKonsinyasiNama: string;
  isEcer: number;
}

interface PersistedDraft extends PreDoHeader {
  active: boolean;
  mode: PreDoMode;
  items: PreDoItem[];
}

const DRAFT_KEY = "predo_draft";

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
  return `p${Date.now().toString(36)}${urutanBaris.toString(36)}`;
}

const kunci = (row: { sku: string; expired: string; idBatch?: string }) =>
  `${String(row.sku)}|${expiredOrZero(row.expired)}|${String(
    row.idBatch || "",
  )
    .trim()
    .slice(0, 20)
    .toUpperCase()}`;

/**
 * Draft Pre-DO yang sedang diisi di HP.
 *
 * Disimpan di sessionStorage supaya tidak hilang saat layar mati. Dokumen baru
 * benar-benar dibuat di server saat tombol Simpan ditekan; nomor PDO dibuat
 * backend saat itu juga.
 */
export const usePreDoStore = defineStore("preDo", () => {
  const saved = load();

  const active = ref(Boolean(saved.active));
  const mode = ref<PreDoMode>(saved.mode === "edit" ? "edit" : "baru");
  const nomor = ref(saved.nomor || "");
  const tanggal = ref(saved.tanggal || todayISO());
  const nomorSO = ref(saved.nomorSO || "");
  const cusKode = ref(saved.cusKode || "");
  const customer = ref(saved.customer || "");
  const shipAddress = ref(saved.shipAddress || "");
  const memo = ref(saved.memo || "");
  const gudang = ref(saved.gudang || "");
  const gudangNama = ref(saved.gudangNama || "");
  const gudangKonsinyasi = ref(saved.gudangKonsinyasi || "");
  const gudangKonsinyasiNama = ref(saved.gudangKonsinyasiNama || "");
  const isEcer = ref(Number(saved.isEcer) || 0);
  const items = ref<PreDoItem[]>(saved.items || []);

  const totalItem = computed(() => items.value.length);
  const totalQty = computed(() =>
    items.value.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
  );
  const isReady = computed(
    () => active.value && !!nomorSO.value && !!gudang.value,
  );
  const isEditing = computed(() => mode.value === "edit");

  function persist() {
    const payload: PersistedDraft = {
      active: active.value,
      mode: mode.value,
      nomor: nomor.value,
      tanggal: tanggal.value,
      nomorSO: nomorSO.value,
      cusKode: cusKode.value,
      customer: customer.value,
      shipAddress: shipAddress.value,
      memo: memo.value,
      gudang: gudang.value,
      gudangNama: gudangNama.value,
      gudangKonsinyasi: gudangKonsinyasi.value,
      gudangKonsinyasiNama: gudangKonsinyasiNama.value,
      isEcer: isEcer.value,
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
      nomorSO,
      cusKode,
      customer,
      shipAddress,
      memo,
      gudang,
      gudangNama,
      gudangKonsinyasi,
      gudangKonsinyasiNama,
      isEcer,
      items,
    ],
    persist,
    { deep: true },
  );

  function start(header: PreDoHeader) {
    active.value = true;
    mode.value = "baru";
    nomor.value = header.nomor || "";
    tanggal.value = header.tanggal || todayISO();
    nomorSO.value = header.nomorSO;
    cusKode.value = header.cusKode || "";
    customer.value = header.customer || "";
    shipAddress.value = header.shipAddress || "";
    memo.value = header.memo || "";
    gudang.value = header.gudang || "";
    gudangNama.value = header.gudangNama || "";
    gudangKonsinyasi.value = header.gudangKonsinyasi || "";
    gudangKonsinyasiNama.value = header.gudangKonsinyasiNama || "";
    isEcer.value = Number(header.isEcer) || 0;
    items.value = [];
  }

  /**
   * Muat dokumen tersimpan ke draft supaya bisa diubah. Nomor asli dipakai,
   * jadi simpan berikutnya memperbarui dokumen yang sama.
   */
  function loadDocument(doc: PreDoHeader & { items: PreDoItem[] }) {
    active.value = true;
    mode.value = "edit";
    nomor.value = doc.nomor;
    tanggal.value = doc.tanggal || todayISO();
    nomorSO.value = doc.nomorSO;
    cusKode.value = doc.cusKode || "";
    customer.value = doc.customer || "";
    shipAddress.value = doc.shipAddress || "";
    memo.value = doc.memo || "";
    gudang.value = doc.gudang;
    gudangNama.value = doc.gudangNama || doc.gudang;
    gudangKonsinyasi.value = doc.gudangKonsinyasi || "";
    gudangKonsinyasiNama.value = doc.gudangKonsinyasiNama || "";
    isEcer.value = Number(doc.isEcer) || 0;
    items.value = doc.items.map((item) => ({
      ...item,
      id: item.id || idBaris(),
      expired: expiredOrZero(item.expired),
      qty: Number(item.qty) || 0,
    }));
  }

  function updateHeader(patch: Partial<PreDoHeader>) {
    if (patch.tanggal !== undefined) tanggal.value = patch.tanggal;
    if (patch.nomorSO !== undefined) nomorSO.value = patch.nomorSO;
    if (patch.cusKode !== undefined) cusKode.value = patch.cusKode;
    if (patch.customer !== undefined) customer.value = patch.customer;
    if (patch.shipAddress !== undefined) shipAddress.value = patch.shipAddress;
    if (patch.memo !== undefined) memo.value = patch.memo;
    if (patch.gudang !== undefined) gudang.value = patch.gudang;
    if (patch.gudangNama !== undefined) gudangNama.value = patch.gudangNama;
    if (patch.gudangKonsinyasi !== undefined) {
      gudangKonsinyasi.value = patch.gudangKonsinyasi;
    }
    if (patch.gudangKonsinyasiNama !== undefined) {
      gudangKonsinyasiNama.value = patch.gudangKonsinyasiNama;
    }
    if (patch.isEcer !== undefined) isEcer.value = Number(patch.isEcer) || 0;
    if (patch.nomor !== undefined) nomor.value = patch.nomor;
  }

  /** Qty draft saat ini untuk satu SKU (semua ED). */
  function qtyForSku(sku: string): number {
    return items.value
      .filter((row) => String(row.sku) === String(sku))
      .reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  }

  /**
   * Simpan satu baris qty + ED + batch. Baris dengan SKU, ED, dan batch yang
   * sama digabung karena ketiganya membentuk PK tdo_dtl_tampung.
   */
  function simpanBaris(
    item: PreDoItem,
    editingIndex: number | null,
  ): "baru" | "diperbarui" | "digabung" {
    const bersih: PreDoItem = {
      ...item,
      expired: expiredOrZero(item.expired),
      qty: Number(item.qty) || 0,
      satuan: item.satuan.trim() || "PCS",
      idBatch: String(item.idBatch || "").trim().slice(0, 20),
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
    patch: { qty?: number; expired?: string; idBatch?: string },
  ) {
    const row = items.value[index];
    if (!row) return;
    if (patch.qty !== undefined) row.qty = Number(patch.qty) || 0;
    if (patch.expired !== undefined) row.expired = expiredOrZero(patch.expired);
    if (patch.idBatch !== undefined) {
      row.idBatch = String(patch.idBatch || "").trim().slice(0, 20);
    }
  }

  function removeItem(index: number) {
    items.value.splice(index, 1);
  }

  function clear() {
    active.value = false;
    mode.value = "baru";
    nomor.value = "";
    tanggal.value = todayISO();
    nomorSO.value = "";
    cusKode.value = "";
    customer.value = "";
    shipAddress.value = "";
    memo.value = "";
    gudang.value = "";
    gudangNama.value = "";
    gudangKonsinyasi.value = "";
    gudangKonsinyasiNama.value = "";
    isEcer.value = 0;
    items.value = [];
    sessionStorage.removeItem(DRAFT_KEY);
  }

  return {
    active,
    mode,
    nomor,
    tanggal,
    nomorSO,
    cusKode,
    customer,
    shipAddress,
    memo,
    gudang,
    gudangNama,
    gudangKonsinyasi,
    gudangKonsinyasiNama,
    isEcer,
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
