<script setup lang="ts">
/**
 * Bottom sheet qty + ED + batch + kondisi + status untuk satu baris
 * Pre-Penerimaan.
 *
 * ED dan batch selalu diisi manual. Sebagai bantuan, ditampilkan chip riwayat
 * BPB + Pre-Penerimaan lain untuk SKU + gudang yang sama (ED dan batch
 * terpisah). Stok hanya informasi dan tidak membatasi qty; penerimaan resmi
 * dilakukan saat BPB dibuat.
 */
import { computed, ref, watch } from "vue";
import { useToast } from "vue-toastification";
import AppModal from "@/components/AppModal.vue";
import DateField from "@/components/DateField.vue";
import {
  preReceiptApi,
  type PreReceiptBatchRow,
} from "@/api/preReceiptApi";
import { isAuthExpiredError } from "@/api/axios";
import { expiredOrZero, formatTanggal, isNoExpired } from "@/utils/date";

const props = defineProps<{
  modelValue: boolean;
  sku: string;
  namaBarang: string;
  satuan: string;
  isExpired: number;
  gudang: string;
  /** Nomor Pre-Penerimaan yang sedang diubah; riwayat dokumen ini dikecualikan. */
  nomorDokumen: string;
  /** Batas qty SKU ini untuk dokumen, di luar baris yang sedang diubah. */
  maxQty: number;
  initialExpired?: string;
  initialQty?: number;
  initialBatch?: string;
  initialKondisi?: string;
  initialStatus2?: string;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: boolean): void;
  (
    e: "confirm",
    payload: {
      expired: string;
      qty: number;
      idBatch: string;
      kondisi: string;
      status2: string;
    },
  ): void;
}>();

const toast = useToast();

const loading = ref(false);
const error = ref("");
const batches = ref<PreReceiptBatchRow[]>([]);
const riwayatEd = ref<{ expired: string; jumlah: number }[]>([]);
const riwayatBatch = ref<{ idBatch: string; jumlah: number }[]>([]);
const qtyText = ref("");
/** Kosong berarti Tanpa ED; dikirim sebagai 1899-12-30. */
const expiredText = ref("");
const idBatch = ref("");
const kondisi = ref("Baik");
const status2 = ref("Terima");

const qtyValue = computed(() => Math.floor(Number(qtyText.value) || 0));
const batasQty = computed(() => Math.max(0, Number(props.maxQty) || 0));
const bisaSimpan = computed(
  () => qtyValue.value > 0 && qtyValue.value <= batasQty.value,
);

const normalBatch = (value: string) =>
  String(value || "").trim().slice(0, 20).toUpperCase();

/** Stok tercatat untuk ED/batch yang sedang diisi. */
const stokInfo = computed(() => {
  const target = expiredOrZero(expiredText.value);
  const batch = normalBatch(idBatch.value);
  const perEd = batches.value.filter(
    (row) => expiredOrZero(row.expired) === target,
  );
  if (!perEd.length) return null;
  const cocok = batch
    ? perEd.filter((row) => normalBatch(row.idBatch) === batch)
    : perEd;
  if (!cocok.length) return null;
  return cocok.reduce(
    (acc, row) => ({
      stokFisik: acc.stokFisik + (Number(row.stokFisik) || 0),
      dipesan: acc.dipesan + (Number(row.dipesan) || 0),
    }),
    { stokFisik: 0, dipesan: 0 },
  );
});

function labelEd(value: string): string {
  return isNoExpired(value) ? "Tanpa ED" : formatTanggal(value);
}

function samaEd(a: string, b: string): boolean {
  return expiredOrZero(a) === expiredOrZero(b);
}

function samaBatch(a: string, b: string): boolean {
  return normalBatch(a) === normalBatch(b);
}

function tutup() {
  emit("update:modelValue", false);
}

function pressKey(key: string) {
  if (key === "C") {
    qtyText.value = "";
    return;
  }
  if (key === "<") {
    qtyText.value = qtyText.value.slice(0, -1);
    return;
  }
  if (qtyText.value.length >= 6) return;
  qtyText.value = (qtyText.value === "0" ? "" : qtyText.value) + key;
}

function pilihEd(value: string) {
  expiredText.value = isNoExpired(value) ? "" : String(value).slice(0, 10);
}

function pilihBatch(value: string) {
  idBatch.value = String(value || "").trim().slice(0, 20);
}

async function muatBatch() {
  loading.value = true;
  error.value = "";
  try {
    const data = await preReceiptApi.getBatch(
      props.sku,
      props.gudang,
      props.nomorDokumen,
    );
    batches.value = data.batch || [];
    riwayatEd.value = data.riwayatEd || [];
    riwayatBatch.value = data.riwayatBatch || [];

    // Nilai awal baris yang sedang diubah selalu dipertahankan; tidak ada
    // pengisian otomatis dari stok atau riwayat.
    expiredText.value = isNoExpired(props.initialExpired)
      ? ""
      : expiredOrZero(props.initialExpired);
    idBatch.value = String(props.initialBatch || "").slice(0, 20);
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || "Gagal memuat riwayat ED/batch.";
    error.value = pesan;
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    qtyText.value =
      props.initialQty && Number(props.initialQty) > 0
        ? String(props.initialQty)
        : "";
    expiredText.value = isNoExpired(props.initialExpired)
      ? ""
      : expiredOrZero(props.initialExpired);
    idBatch.value = String(props.initialBatch || "").slice(0, 20);
    kondisi.value = props.initialKondisi === "Rusak" ? "Rusak" : "Baik";
    status2.value = props.initialStatus2 === "Retur" ? "Retur" : "Terima";
    error.value = "";
    batches.value = [];
    riwayatEd.value = [];
    riwayatBatch.value = [];
    void muatBatch();
  },
  // Komponen dipasang dengan v-if saat sheet dibuka, jadi nilai awal harus
  // dibaca langsung pada saat mount (bukan menunggu perubahan props).
  { immediate: true },
);

function simpan() {
  if (loading.value) {
    toast.info("Tunggu data riwayat selesai dimuat.");
    return;
  }
  if (!bisaSimpan.value) {
    if (qtyValue.value <= 0) {
      toast.warning("Qty harus lebih dari 0.");
    } else {
      toast.warning(`Qty melebihi sisa yang bisa diterima (${batasQty.value}).`);
    }
    return;
  }
  emit("confirm", {
    expired: expiredOrZero(expiredText.value),
    qty: qtyValue.value,
    idBatch: String(idBatch.value || "").trim().slice(0, 20),
    kondisi: kondisi.value,
    status2: status2.value,
  });
  tutup();
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <template #title>Qty, ED &amp; Batch</template>

    <p class="small">
      <strong>{{ namaBarang }}</strong>
    </p>
    <p class="small muted">
      {{ sku }} · {{ satuan }} · sisa bisa diterima {{ batasQty }}
      {{ satuan }}
    </p>

    <div v-if="loading" class="loading">
      <span class="spinner" />
      <span class="small">Memuat riwayat...</span>
    </div>

    <div v-if="error" class="alert">{{ error }}</div>

    <template v-if="!loading">
      <div v-if="riwayatEd.length" class="field">
        <label>ED sering dipakai</label>
        <div class="chips">
          <button
            v-for="row in riwayatEd"
            :key="row.expired"
            class="chip"
            :class="{ active: samaEd(row.expired, expiredText) }"
            type="button"
            @click="pilihEd(row.expired)"
          >
            {{ labelEd(row.expired) }} · {{ row.jumlah }}x
          </button>
        </div>
      </div>

      <div class="field">
        <label for="pre-receipt-expired">ED</label>
        <DateField
          id="pre-receipt-expired"
          v-model="expiredText"
          clearable
        />
        <p class="small muted" style="margin: 0">
          Kosongkan untuk Tanpa ED (disimpan 1899-12-30).
        </p>
      </div>

      <div v-if="riwayatBatch.length" class="field">
        <label>Batch sering dipakai</label>
        <div class="chips">
          <button
            v-for="row in riwayatBatch"
            :key="row.idBatch"
            class="chip"
            :class="{ active: samaBatch(row.idBatch, idBatch) }"
            type="button"
            @click="pilihBatch(row.idBatch)"
          >
            {{ row.idBatch }} · {{ row.jumlah }}x
          </button>
        </div>
      </div>

      <div class="field">
        <label for="pre-receipt-batch">Batch</label>
        <input
          id="pre-receipt-batch"
          v-model="idBatch"
          class="input"
          type="text"
          maxlength="20"
          placeholder="Nomor batch"
          autocomplete="off"
        />
      </div>

      <div class="field">
        <label>Kondisi</label>
        <div class="chips">
          <button
            class="chip"
            :class="{ active: kondisi === 'Baik' }"
            type="button"
            @click="kondisi = 'Baik'"
          >
            Baik
          </button>
          <button
            class="chip"
            :class="{ active: kondisi === 'Rusak' }"
            type="button"
            @click="kondisi = 'Rusak'"
          >
            Rusak
          </button>
        </div>
      </div>

      <div class="field">
        <label>Status</label>
        <div class="chips">
          <button
            class="chip"
            :class="{ active: status2 === 'Terima' }"
            type="button"
            @click="status2 = 'Terima'"
          >
            Terima
          </button>
          <button
            class="chip"
            :class="{ active: status2 === 'Retur' }"
            type="button"
            @click="status2 = 'Retur'"
          >
            Retur
          </button>
        </div>
      </div>
    </template>

    <div class="field">
      <label for="pre-receipt-qty">Qty diterima</label>
      <div class="qty-display">
        <input
          id="pre-receipt-qty"
          v-model="qtyText"
          type="number"
          inputmode="numeric"
          min="0"
          placeholder="0"
          aria-label="Qty"
        />
        <span class="muted">{{ satuan }}</span>
      </div>
    </div>

    <div class="keypad">
      <button
        v-for="key in ['1', '2', '3', '4', '5', '6', '7', '8', '9']"
        :key="key"
        type="button"
        @click="pressKey(key)"
      >
        {{ key }}
      </button>
      <button type="button" @click="pressKey('C')">C</button>
      <button type="button" @click="pressKey('0')">0</button>
      <button
        type="button"
        aria-label="Hapus satu digit"
        @click="pressKey('<')"
      >
        <span class="material-symbols-outlined">backspace</span>
      </button>
    </div>

    <p v-if="!loading" class="small muted">
      <template v-if="stokInfo">
        Stok tercatat: {{ stokInfo.stokFisik }} {{ satuan }}
        <template v-if="stokInfo.dipesan">
          · pre-receipt lain: {{ stokInfo.dipesan }}
        </template>
        · info saja, tidak membatasi qty.
      </template>
      <template v-else>
        ED/batch ini belum ada di stok tercatat. Qty tetap bisa disimpan.
      </template>
    </p>

    <template #footer>
      <div style="display: flex; gap: 8px">
        <button class="btn" type="button" @click="tutup">Batal</button>
        <button
          class="btn btn-primary"
          style="flex: 1 1 auto"
          type="button"
          :disabled="!bisaSimpan"
          @click="simpan"
        >
          <span class="material-symbols-outlined">check</span>
          Simpan baris
        </button>
      </div>
    </template>
  </AppModal>
</template>
