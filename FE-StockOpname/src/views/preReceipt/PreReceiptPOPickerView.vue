<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import { preReceiptApi, type PreReceiptPORow } from "@/api/preReceiptApi";
import { isAuthExpiredError } from "@/api/axios";
import { useAuthStore } from "@/stores/authStore";
import { usePreReceiptStore } from "@/stores/preReceiptStore";
import { formatTanggal } from "@/utils/date";

const router = useRouter();
const toast = useToast();
const auth = useAuthStore();
const store = usePreReceiptStore();

const search = ref("");

const rows = ref<PreReceiptPORow[]>([]);
const total = ref<number | null>(null);
const page = ref(1);
const hasNext = ref(false);
const loading = ref(false);
const selecting = ref("");
const error = ref("");

let debounceTimer: number | undefined;
let lockTimer: number | undefined;
let pollBusy = false;

async function load(reset = true) {
  const targetPage = reset ? 1 : page.value + 1;
  if (reset) {
    rows.value = [];
  }
  loading.value = true;
  error.value = "";
  try {
    const res = await preReceiptApi.searchPO({
      search: search.value.trim(),
      page: targetPage,
      perPage: 25,
    });
    rows.value = reset ? res.items : [...rows.value, ...res.items];
    page.value = targetPage;
    total.value = reset ? res.total : total.value;
    hasNext.value = res.hasNext;
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || "Gagal memuat daftar PO.";
    error.value = pesan;
  } finally {
    loading.value = false;
  }
}

function loadMore() {
  if (!hasNext.value || loading.value) return;
  void load(false);
}

function onVisibilityChange() {
  if (document.visibilityState === "visible") void pollLocks();
}

/**
 * Buang PO yang baru saja diambil user lain. Dipanggil tiap 10 detik supaya
 * daftar berubah tanpa user menekan refresh.
 */
async function pollLocks() {
  if (document.hidden || loading.value || pollBusy) return;
  pollBusy = true;
  try {
    const locks = await preReceiptApi.getLocks();
    const lockedByOther = new Set(
      locks
        .filter((lock) => lock.userKode !== auth.userKode)
        .map((lock) => lock.poNomor),
    );
    if (!lockedByOther.size || !rows.value.length) return;

    const sebelum = rows.value.length;
    rows.value = rows.value.filter((row) => !lockedByOther.has(row.nomor));
    const hilang = sebelum - rows.value.length;
    if (hilang > 0) {
      if (total.value !== null) {
        total.value = Math.max(0, total.value - hilang);
      }
      toast.info("PO yang sedang diproses user lain disembunyikan.");
    }
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    // Gangguan sementara: polling berikutnya mencoba lagi.
  } finally {
    pollBusy = false;
  }
}

async function pilih(row: PreReceiptPORow) {
  if (selecting.value) return;

  const oldPO = store.active ? store.poNomor : "";
  // Lanjutkan draft baru untuk PO yang sama, termasuk header yang sudah diisi.
  const lanjutDraft =
    store.active && !store.isEditing && store.poNomor === row.nomor;

  if (!lanjutDraft && store.active && store.totalItem > 0) {
    const pesan = store.isEditing
      ? `Perubahan pada ${store.nomor} belum disimpan. Buang dan buat Pre-Penerimaan dari ${row.nomor}?`
      : `Draft ${store.totalItem} baris masih berjalan. Buang draft itu dan buat Pre-Penerimaan dari ${row.nomor}?`;
    if (!window.confirm(pesan)) return;
  }

  selecting.value = row.nomor;
  try {
    // Ambil lock PO baru dulu. Lock lama baru dilepas setelah lock baru
    // berhasil, supaya draft lama tidak kehilangan lock kalau PO baru ternyata
    // sudah diambil user lain.
    await preReceiptApi.acquireLock(row.nomor, false);

    if (oldPO && oldPO !== row.nomor) {
      await preReceiptApi.releaseLock(oldPO).catch(() => {
        // Lock lama akan kedaluwarsa sendiri.
      });
    }

    if (!lanjutDraft) store.clear();
    router.push({ name: "pre-penerimaan-form", query: { po: row.nomor } });
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const data = (
      e as { response?: { data?: { message?: string; code?: string } } }
    )?.response?.data;
    toast.error(data?.message || "PO gagal dipilih.");

    // PO sudah diambil user lain atau sudah tidak punya sisa: hilangkan dari
    // daftar saat itu juga.
    if (
      data?.code === "PRE_RECEIPT_LOCKED" ||
      data?.code === "PRE_RECEIPT_PO_DONE"
    ) {
      const sebelum = rows.value.length;
      rows.value = rows.value.filter((item) => item.nomor !== row.nomor);
      if (rows.value.length !== sebelum && total.value !== null) {
        total.value = Math.max(0, total.value - 1);
      }
    }
  } finally {
    selecting.value = "";
  }
}

watch(search, () => {
  window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => void load(true), 350);
});

onMounted(() => {
  void load(true);
  lockTimer = window.setInterval(() => void pollLocks(), 10_000);
  document.addEventListener("visibilitychange", onVisibilityChange);
});

onBeforeUnmount(() => {
  window.clearTimeout(debounceTimer);
  if (lockTimer !== undefined) window.clearInterval(lockTimer);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});

function batal() {
  router.replace({ name: "pre-penerimaan" });
}
</script>

<template>
  <MobileLayout title="Pilih PO" back subtitle="PO yang masih punya sisa">
    <section class="card">
      <div class="field">
        <label for="cari-po">Cari nomor PO / supplier</label>
        <input
          id="cari-po"
          v-model="search"
          class="input"
          type="search"
          placeholder="Mis. PO.2612 atau nama supplier"
          autocomplete="off"
        />
      </div>

      <button
        class="btn btn-block"
        type="button"
        :disabled="loading"
        @click="load(true)"
      >
        <span class="material-symbols-outlined">refresh</span>
        {{ loading ? "Memuat..." : "Muat ulang daftar PO" }}
      </button>

      <p v-if="total !== null" class="small muted">
        {{ total }} PO masih punya sisa yang bisa diterima.
      </p>
    </section>

    <div v-if="error" class="alert">{{ error }}</div>

    <div v-if="loading && !rows.length" class="loading">
      <span class="spinner" />
      <span class="small">Memuat PO...</span>
    </div>

    <div v-else-if="!rows.length" class="empty">
      <span class="material-symbols-outlined">receipt_long</span>
      <p>Tidak ada PO yang masih punya sisa.</p>
      <p class="small">Coba ubah kata kunci pencarian.</p>
    </div>

    <div v-else class="doc-list">
      <button
        v-for="row in rows"
        :key="row.nomor"
        class="doc-card"
        type="button"
        :disabled="selecting === row.nomor"
        @click="pilih(row)"
      >
        <div class="doc-main">
          <div class="doc-nomor">{{ row.nomor }}</div>
          <div class="doc-meta">{{ row.supplier || row.supKode }}</div>
          <div class="doc-meta">
            Sisa {{ row.jumlahBaris }} baris · {{ row.sisaQty }} qty
          </div>
        </div>
        <div class="doc-date">
          {{ selecting === row.nomor ? "Memilih..." : formatTanggal(row.tanggal) }}
        </div>
      </button>
    </div>

    <button
      v-if="hasNext"
      class="btn btn-block"
      type="button"
      :disabled="loading"
      @click="loadMore"
    >
      {{ loading ? "Memuat..." : "Muat lebih banyak" }}
    </button>

    <template #footer>
      <div class="bottom-bar">
        <div class="bar-info">
          <strong>Pilih PO</strong>
          <span>Pre-receipt lain yang belum jadi BPB ikut mengurangi sisa.</span>
        </div>
        <button class="btn" type="button" @click="batal">Batal</button>
      </div>
    </template>
  </MobileLayout>
</template>
