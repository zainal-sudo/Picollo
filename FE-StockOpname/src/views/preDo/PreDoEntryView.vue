<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import AppModal from "@/components/AppModal.vue";
import PreDoBatchSheet from "@/components/PreDoBatchSheet.vue";
import { preDoApi, type PreDoSOLine, type PreDoSO } from "@/api/preDoApi";
import { isAuthExpiredError } from "@/api/axios";
import { usePreDoLock } from "@/composables/usePreDoLock";
import { usePreDoStore } from "@/stores/preDoStore";
import { expiredOrZero, formatTanggal } from "@/utils/date";

const router = useRouter();
const toast = useToast();
const store = usePreDoStore();

const so = ref<PreDoSO | null>(null);
const loading = ref(true);
const error = ref("");
const filter = ref("");

const sheetOpen = ref(false);
const selectedLine = ref<PreDoSOLine | null>(null);
const editingIndex = ref<number | null>(null);
const sheetInit = ref({ expired: "", qty: 0, idBatch: "" });

const saveOpen = ref(false);
const saving = ref(false);
const lockLost = ref(false);
const lock = usePreDoLock((message) => {
  lockLost.value = true;
  error.value = message;
  toast.error(message);
});

const daftarTampil = computed(() =>
  store.items.map((row, index) => ({ row, index })).reverse(),
);

const barisSO = computed(() => {
  const kata = filter.value.trim().toLowerCase();
  const lines = so.value?.detail || [];
  return lines.filter((line) => {
    const dipakai = store.qtyForSku(line.sku);
    if (line.sisa <= 0 && dipakai <= 0) return false;
    if (!kata) return true;
    return (
      String(line.namaBarang).toLowerCase().includes(kata) ||
      String(line.sku).toLowerCase().includes(kata)
    );
  });
});

const totalSisaBaris = computed(
  () => barisSO.value.filter((line) => line.sisa > 0).length,
);

onMounted(async () => {
  if (!store.isReady) {
    toast.info("Pilih SO dan lengkapi header terlebih dahulu.");
    router.replace({ name: "pre-do-so" });
    return;
  }

  const terkunciSO = await lock.acquire(store.nomorSO, store.isEditing);
  if (!terkunciSO) {
    lockLost.value = true;
    error.value = lock.error.value || "Gagal mengunci SO.";
    toast.error(error.value);
    loading.value = false;
    return;
  }

  await muatSO();
});

async function muatSO() {
  loading.value = true;
  error.value = "";
  try {
    so.value = await preDoApi.getSO(
      store.nomorSO,
      store.isEditing ? store.nomor : "",
    );
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || "Gagal memuat baris SO.";
    error.value = pesan;
  } finally {
    loading.value = false;
  }
}

function maxUntuk(sku: string, index: number | null): number {
  const line = (so.value?.detail || []).find(
    (row) => String(row.sku) === String(sku),
  );
  const sisa = line ? Number(line.sisa) || 0 : 0;
  const dipakai = store.qtyForSku(sku);
  const current =
    index !== null ? Number(store.items[index]?.qty) || 0 : 0;
  return Math.max(0, sisa - (dipakai - current));
}

/** Sisa SO yang masih bisa diisi setelah memperhitungkan draft di layar. */
function sisaBisaDiisi(line: PreDoSOLine): number {
  return Math.max(0, (Number(line.sisa) || 0) - store.qtyForSku(line.sku));
}

function bukaTambah(line: PreDoSOLine) {
  selectedLine.value = line;
  editingIndex.value = null;
  sheetInit.value = { expired: "", qty: 0, idBatch: "" };
  sheetOpen.value = true;
}

function bukaUbah(index: number) {
  const row = store.items[index];
  if (!row) return;
  const line = (so.value?.detail || []).find(
    (item) => String(item.sku) === String(row.sku),
  );
  if (!line) {
    toast.error("Baris SO untuk SKU ini tidak ditemukan.");
    return;
  }
  selectedLine.value = line;
  editingIndex.value = index;
  sheetInit.value = {
    expired: row.expired,
    qty: row.qty,
    idBatch: row.idBatch || "",
  };
  sheetOpen.value = true;
}

function konfirmasiBaris(payload: {
  expired: string;
  qty: number;
  idBatch: string;
}) {
  const line = selectedLine.value;
  if (!line) return;
  const hasil = store.simpanBaris(
    {
      sku: line.sku,
      namaBarang: line.namaBarang,
      satuan: line.satuan || "PCS",
      expired: expiredOrZero(payload.expired),
      qty: payload.qty,
      idBatch: payload.idBatch,
    },
    editingIndex.value,
  );

  if (hasil === "diperbarui") toast.success("Baris diperbarui.");
  else if (hasil === "digabung") toast.success("Qty digabung dengan baris yang sama.");
  else toast.success(`${line.namaBarang} masuk daftar.`);

  selectedLine.value = null;
  editingIndex.value = null;
}

function hapusBaris(index: number) {
  const row = store.items[index];
  if (!row) return;
  if (!window.confirm(`Hapus ${row.namaBarang} dari daftar?`)) return;
  store.removeItem(index);
}

function askSave() {
  if (lockLost.value) {
    toast.warning("SO ini sudah diambil user lain. Pre-DO tidak bisa disimpan.");
    return;
  }
  if (!store.totalItem) {
    toast.warning("Belum ada barang yang disiapkan.");
    return;
  }
  saveOpen.value = true;
}

async function doSave() {
  const modeEdit = store.isEditing;
  saving.value = true;
  try {
    // Pastikan lock masih milik user ini. Kalau sempat kedaluwarsa dan belum
    // diambil orang lain, heartbeat akan mengambilnya kembali.
    const masihTerkunci = await lock.heartbeat();
    if (!masihTerkunci) {
      saveOpen.value = false;
      toast.error(lock.error.value || "Lock SO tidak aktif. Pilih SO lagi.");
      return;
    }

    const res = await preDoApi.save({
      isEdit: modeEdit,
      nomor: modeEdit ? store.nomor : "",
      tanggal: store.tanggal,
      nomorSO: store.nomorSO,
      cusKode: store.cusKode,
      shipAddress: store.shipAddress,
      memo: store.memo,
      gdgKode: store.gudang,
      gdgKonsinyasi: store.gudangKonsinyasi,
      isEcer: store.isEcer,
      detail: store.items.map((row) => ({
        sku: row.sku,
        qty: row.qty,
        satuan: row.satuan,
        expired: expiredOrZero(row.expired),
        idBatch: row.idBatch || "",
        namaBarang: row.namaBarang,
      })),
    });
    lock.release();
    store.clear();
    saveOpen.value = false;
    router.replace({
      name: "pre-do",
      query: modeEdit ? { updated: res.nomor } : { saved: res.nomor },
    });
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || "Gagal menyimpan Pre-DO.";
    toast.error(pesan);
  } finally {
    saving.value = false;
  }
}

function batal() {
  const pesan = store.isEditing
    ? `Batalkan perubahan pada ${store.nomor}? Semua perubahan yang belum disimpan akan hilang.`
    : "Batalkan Pre-DO ini? Semua baris yang sudah disiapkan akan hilang.";
  if (!window.confirm(pesan)) return;
  lock.release();
  store.clear();
  router.replace({ name: "pre-do" });
}
</script>

<template>
  <MobileLayout
    :title="store.isEditing ? 'Ubah Pre-DO' : 'Pre-DO'"
    back
    :subtitle="`${store.nomorSO} · ${store.gudangNama}`"
  >
    <div v-if="loading" class="loading">
      <span class="spinner" />
      <span class="small">Memuat baris SO...</span>
    </div>

    <div v-if="error" class="alert">{{ error }}</div>

    <section v-if="so" class="card">
      <div class="field" style="gap: 6px">
        <p class="brief-cust" style="margin: 0">
          {{ so.customer || so.cusKode }}
        </p>
        <p class="small muted" style="margin: 0">
          {{ store.nomor || "Nomor otomatis" }} ·
          {{ formatTanggal(store.tanggal) }}
        </p>
        <p class="small" style="margin: 0">
          <span class="brief-tag">
            {{ totalSisaBaris }} baris masih punya sisa
          </span>
        </p>
      </div>
    </section>

    <section class="card">
      <div class="field">
        <label for="cari-baris">Cari barang di SO</label>
        <input
          id="cari-baris"
          v-model="filter"
          class="input"
          type="search"
          placeholder="Nama atau kode barang"
          autocomplete="off"
        />
      </div>
    </section>

    <div v-if="barisSO.length" class="card">
      <div
        style="
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 10px;
        "
      >
        <span class="section-title">Barang di SO</span>
        <span class="count-pill">{{ barisSO.length }} baris</span>
      </div>
      <div class="item-list">
        <button
          v-for="line in barisSO"
          :key="line.sku"
          class="item-row item-button"
          type="button"
          @click="bukaTambah(line)"
        >
          <div class="item-main">
            <div class="item-name">{{ line.namaBarang || line.sku }}</div>
            <div class="item-meta">
              {{ line.sku }} · qty {{ line.qty }} · kirim {{ line.qtyKirim }} ·
              disiapkan {{ line.qtyDisiapkan }}
            </div>
            <div v-if="store.qtyForSku(line.sku)" class="item-meta siap">
              Di draft: {{ store.qtyForSku(line.sku) }} {{ line.satuan }} ·
              bisa diisi {{ sisaBisaDiisi(line) }}
            </div>
          </div>
          <div class="item-qty">sisa {{ line.sisa }}</div>
          <span class="item-add" aria-hidden="true">
            <span class="material-symbols-outlined">add</span>
          </span>
        </button>
      </div>
    </div>

    <div v-else-if="!loading && !store.totalItem" class="empty">
      <span class="material-symbols-outlined">inventory</span>
      <p>Tidak ada barang SO yang perlu disiapkan.</p>
    </div>

    <section v-if="store.items.length" class="card">
      <div
        style="
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 10px;
        "
      >
        <span class="section-title">Sudah disiapkan</span>
        <span class="count-pill">{{ store.totalItem }} baris</span>
      </div>

      <div class="item-list">
        <div
          v-for="({ row, index }) in daftarTampil"
          :key="row.id || index"
          class="item-row"
        >
          <div class="item-main">
            <div class="item-name">{{ row.namaBarang || row.sku }}</div>
            <div class="item-meta">
              {{ row.sku }} · ED {{ formatTanggal(row.expired) }}
              <template v-if="row.idBatch"> · batch {{ row.idBatch }}</template>
            </div>
          </div>
          <div class="item-qty">{{ row.qty }} {{ row.satuan }}</div>
          <button
            class="icon-btn"
            type="button"
            aria-label="Ubah qty"
            @click="bukaUbah(index)"
          >
            <span class="material-symbols-outlined">edit</span>
          </button>
          <button
            class="icon-btn danger"
            type="button"
            aria-label="Hapus baris"
            @click="hapusBaris(index)"
          >
            <span class="material-symbols-outlined">delete</span>
          </button>
        </div>
      </div>
    </section>

    <div v-else-if="!loading && !barisSO.length" class="empty">
      <span class="material-symbols-outlined">assignment</span>
      <p>Belum ada barang yang disiapkan.</p>
      <p class="small">Ketuk baris SO di atas untuk mengisi qty dan ED.</p>
    </div>

    <template #footer>
      <div class="bottom-bar">
        <div class="bar-info">
          <strong>{{ store.totalItem }} baris · {{ store.totalQty }} qty</strong>
          <span class="mono">{{ store.nomor || "Nomor otomatis" }}</span>
        </div>
        <div class="bar-actions">
          <button class="btn" type="button" @click="batal">Batal</button>
          <button
            class="btn btn-primary"
            type="button"
            :disabled="lockLost"
            @click="askSave"
          >
            <span class="material-symbols-outlined">save</span>
            Simpan
          </button>
        </div>
      </div>
    </template>

    <PreDoBatchSheet
      v-if="selectedLine"
      v-model="sheetOpen"
      :sku="selectedLine.sku"
      :nama-barang="selectedLine.namaBarang"
      :satuan="selectedLine.satuan"
      :is-expired="selectedLine.isExpired"
      :gudang="store.gudang"
      :nomor-dokumen="store.isEditing ? store.nomor : ''"
      :max-qty="maxUntuk(selectedLine.sku, editingIndex)"
      :initial-expired="sheetInit.expired"
      :initial-qty="sheetInit.qty"
      :initial-batch="sheetInit.idBatch"
      @confirm="konfirmasiBaris"
    />

    <AppModal v-model="saveOpen">
      <template #title>
        {{ store.isEditing ? "Simpan perubahan" : "Simpan Pre-DO" }}
      </template>
      <p class="small">
        {{ store.nomorSO }} · {{ store.customer }}
      </p>
      <p class="small muted">
        {{ store.gudangNama }} · {{ formatTanggal(store.tanggal) }}
      </p>
      <p v-if="store.isEditing" class="small muted">
        Dokumen {{ store.nomor }} · nomor tidak berubah
      </p>
      <p class="small muted">
        {{ store.totalItem }} baris · total {{ store.totalQty }} qty
      </p>
      <p v-if="!store.isEditing" class="small muted">
        Nomor Pre-DO dibuat otomatis oleh server saat disimpan.
      </p>
      <div style="display: flex; gap: 8px; margin-top: 8px">
        <button class="btn" type="button" :disabled="saving" @click="saveOpen = false">
          Batal
        </button>
        <button
          class="btn btn-primary"
          style="flex: 1 1 auto"
          type="button"
          :disabled="saving"
          @click="doSave"
        >
          <span v-if="saving" class="spinner" />
          <span>{{ saving ? "Menyimpan..." : "Simpan dokumen" }}</span>
        </button>
      </div>
    </AppModal>
  </MobileLayout>
</template>

<style scoped>
.item-button {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.item-button:active {
  background: #f3f6fa;
}

.siap {
  color: #1c7a45;
  font-weight: 600;
}

.item-add {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background: var(--brand-50);
  color: var(--brand-600);
}

.item-add .material-symbols-outlined {
  font-size: 19px;
}
</style>
