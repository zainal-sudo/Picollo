<script setup lang="ts">
/**
 * Bottom sheet qty + ED + batch untuk satu baris Pre-DO.
 *
 * ED dan batch selalu diisi manual. Sebagai bantuan, ditampilkan chip riwayat
 * Pre-DO lain untuk SKU + gudang yang sama (ED dan batch terpisah). Stok hanya
 * informasi dan tidak membatasi qty; validasi stok dilakukan saat DO dibuat.
 */
import { computed, ref, watch } from "vue";
import { useToast } from "vue-toastification";
import AppModal from "@/components/AppModal.vue";
import DateField from "@/components/DateField.vue";
import { preDoApi, type PreDoBatchRow } from "@/api/preDoApi";
import { isAuthExpiredError } from "@/api/axios";
import { expiredOrZero, formatTanggal, isNoExpired } from "@/utils/date";

const props = defineProps<{
  modelValue: boolean;
  sku: string;
  namaBarang: string;
  satuan: string;
  isExpired: number;
  gudang: string;
  /** Nomor Pre-DO yang sedang diubah; riwayat dokumen ini dikecualikan. */
  nomorDokumen: string;
  /** Batas qty SKU ini untuk dokumen, di luar baris yang sedang diubah. */
  maxQty: number;
  initialExpired?: string;
  initialQty?: number;
  initialBatch?: string;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: boolean): void;
  (e: "confirm", payload: { expired: string; qty: number; idBatch: string }): void;
}>();

const toast = useToast();

const loading = ref(false);
const error = ref("");
const batches = ref<PreDoBatchRow[]>([]);
const riwayatEd = ref<{ expired: string; jumlah: number }[]>([]);
const riwayatBatch = ref<{ idBatch: string; jumlah: number }[]>([]);
const qtyText = ref("");
/** Kosong berarti Tanpa ED; dikirim sebagai 1899-12-30. */
const expiredText = ref("");
const idBatch = ref("");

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

/** Qty hanya angka; karakter lain dibuang. */
function onQty(e: Event) {
  const el = e.target as HTMLInputElement;
  const bersih = el.value.replace(/\D/g, "").slice(0, 6);
  qtyText.value = bersih;
  if (el.value !== bersih) el.value = bersih;
}

function tambah() {
  const n = qtyValue.value;
  if (n < batasQty.value) qtyText.value = String(n + 1);
}

function kurangi() {
  const n = qtyValue.value;
  qtyText.value = n > 0 ? String(n - 1) : "";
}

function isiSisa() {
  qtyText.value = String(batasQty.value);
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
    const data = await preDoApi.getBatch(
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
    error.value = "";
    batches.value = [];
    riwayatEd.value = [];
    riwayatBatch.value = [];
    void muatBatch();
  },
  // Sheet dipasang dengan v-if saat dibuka → baca nilai awal saat mount.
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
      toast.warning(`Qty melebihi sisa yang bisa disiapkan (${batasQty.value}).`);
    }
    return;
  }
  emit("confirm", {
    expired: expiredOrZero(expiredText.value),
    qty: qtyValue.value,
    idBatch: String(idBatch.value || "").trim().slice(0, 20),
  });
  tutup();
}
</script>

<template>
  <AppModal :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)">
    <template #title>Qty, ED &amp; Batch</template>

    <div class="pick-card">
      <span class="pick-badge">
        <span class="material-symbols-outlined">inventory_2</span>
      </span>
      <div class="pick-main">
        <span class="pick-name">{{ namaBarang }}</span>
        <span class="pick-meta">{{ sku }} · {{ satuan }}</span>
      </div>
      <span class="pick-sisa">sisa {{ batasQty }}</span>
    </div>

    <div v-if="loading" class="loading">
      <span class="spinner" />
      <span class="small">Memuat riwayat...</span>
    </div>

    <div v-if="error" class="alert">{{ error }}</div>

    <template v-if="!loading">
      <div class="field">
        <label for="predo-qty">Qty disiapkan</label>
        <div
          class="qty-stepper"
          :class="{ 'is-invalid': qtyValue > batasQty }"
        >
          <button
            type="button"
            class="qty-step"
            aria-label="Kurangi qty"
            @click="kurangi"
          >
            −
          </button>
          <input
            id="predo-qty"
            v-model="qtyText"
            class="qty-input"
            type="text"
            inputmode="numeric"
            placeholder="0"
            aria-label="Qty disiapkan"
            @input="onQty"
          />
          <span class="qty-unit">{{ satuan }}</span>
          <button
            type="button"
            class="qty-step"
            aria-label="Tambah qty"
            @click="tambah"
          >
            +
          </button>
        </div>
        <div v-if="batasQty > 0" class="chips">
          <button
            type="button"
            class="chip chip-sm"
            :class="{ active: qtyValue === batasQty }"
            @click="isiSisa"
          >
            Isi sisa ({{ batasQty }})
          </button>
        </div>
        <p v-if="qtyValue > batasQty" class="small qty-warn">
          Qty melebihi sisa {{ batasQty }} {{ satuan }}.
        </p>
      </div>

      <div class="keypad keypad-4">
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
        <label for="predo-expired">
          ED
          <span class="label-tag">Opsional</span>
        </label>
        <DateField
          id="predo-expired"
          v-model="expiredText"
          clearable
          placeholder="Tanpa ED"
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
        <label for="predo-batch">
          Batch
          <span class="label-tag">Opsional</span>
        </label>
        <input
          id="predo-batch"
          v-model="idBatch"
          class="input"
          type="text"
          maxlength="20"
          placeholder="Nomor batch"
          autocomplete="off"
        />
      </div>
    </template>

    <p v-if="!loading" class="stok-note">
      <span class="material-symbols-outlined">inventory</span>
      <span>
        <template v-if="stokInfo">
          Stok tercatat {{ stokInfo.stokFisik }} {{ satuan }}
          <template v-if="stokInfo.dipesan">
            · dipesan Pre-DO lain {{ stokInfo.dipesan }}
          </template>
          · info saja, tidak membatasi qty.
        </template>
        <template v-else>
          ED/batch ini belum ada di stok tercatat. Qty tetap bisa disimpan.
        </template>
      </span>
    </p>

    <template #footer>
      <div class="sheet-actions">
        <button class="btn" type="button" @click="tutup">Batal</button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!bisaSimpan"
          @click="simpan"
        >
          <span class="material-symbols-outlined">check</span>
          {{ qtyValue > 0 ? `Simpan ${qtyValue} ${satuan}` : "Simpan baris" }}
        </button>
      </div>
    </template>

  </AppModal>
</template>

<style scoped>
/* Kartu ringkas barang yang sedang diisi. */
.pick-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--c-surface);
}

.pick-badge {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  flex: 0 0 auto;
  border-radius: 14px;
  background: #fff;
  color: var(--brand-600);
  box-shadow: var(--shadow-rest);
}

.pick-badge .material-symbols-outlined {
  font-size: 21px;
}

.pick-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.pick-name {
  font-size: 13.5px;
  font-weight: 800;
  line-height: 1.3;
}

.pick-meta {
  font-size: 11px;
  font-weight: 600;
  color: var(--c-muted);
}

.pick-sisa {
  flex: 0 0 auto;
  padding: 5px 10px;
  border-radius: 999px;
  background: #fff;
  color: var(--brand-700);
  font-size: 11px;
  font-weight: 800;
  box-shadow: inset 0 0 0 1px var(--brand-100);
}

/* Pengatur qty: − angka + */
.qty-stepper {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 1px solid transparent;
  border-radius: 20px;
  background: var(--c-surface);
  transition: background 0.16s ease, border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.qty-stepper:focus-within {
  background: #fff;
  border-color: var(--brand-500);
  box-shadow: 0 0 0 4px var(--c-focus-ring);
}

.qty-stepper.is-invalid {
  border-color: rgba(244, 63, 94, 0.45);
  background: #fff5f7;
}

.qty-step {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  border: 0;
  border-radius: 14px;
  background: #fff;
  color: var(--brand-700);
  font-size: 22px;
  font-weight: 800;
  line-height: 1;
  box-shadow: var(--shadow-rest);
  cursor: pointer;
  transition: transform 0.12s ease, background 0.14s ease;
}

.qty-step:active {
  transform: scale(0.94);
  background: var(--brand-50);
}

.qty-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 52px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 32px;
  font-weight: 800;
  text-align: center;
  font-variant-numeric: tabular-nums;
  outline: none;
}

.qty-input::placeholder {
  color: #b6bdcb;
  font-weight: 700;
}

.qty-unit {
  flex: 0 0 auto;
  padding-right: 4px;
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--c-muted);
}

.qty-warn {
  margin: 0;
  color: var(--c-danger);
  font-weight: 600;
}

/* Keypad 4 kolom supaya sheet lebih pendek. */
.keypad-4 {
  grid-template-columns: repeat(4, 1fr);
}

.keypad-4 button {
  height: 48px;
}

.stok-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--brand-50);
  color: var(--brand-700);
  font-size: 11.5px;
  line-height: 1.45;
}

.stok-note .material-symbols-outlined {
  font-size: 17px;
  margin-top: 1px;
}

.sheet-actions {
  display: flex;
  gap: 8px;
}

.sheet-actions .btn {
  flex: 0 0 auto;
  padding: 0 18px;
}

.sheet-actions .btn-primary {
  flex: 1 1 auto;
}
</style>
