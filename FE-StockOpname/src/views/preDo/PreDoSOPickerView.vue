<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import IconBadge from "@/components/IconBadge.vue";
import SkeletonList from "@/components/SkeletonList.vue";
import DateField from "@/components/DateField.vue";
import { preDoApi, type PreDoSORow } from "@/api/preDoApi";
import { isAuthExpiredError } from "@/api/axios";
import { useAuthStore } from "@/stores/authStore";
import { usePreDoStore } from "@/stores/preDoStore";
import {
  daysAgoISO,
  formatTanggal,
  todayISO,
} from "@/utils/date";

const router = useRouter();
const toast = useToast();
const auth = useAuthStore();
const store = usePreDoStore();

const startDate = ref(daysAgoISO(30));
const endDate = ref(todayISO());
const search = ref("");

const rows = ref<PreDoSORow[]>([]);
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
    const res = await preDoApi.searchSO({
      search: search.value.trim(),
      startDate: startDate.value,
      endDate: endDate.value,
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
        ?.message || "Gagal memuat daftar SO.";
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
 * Buang SO yang baru saja diambil user lain. Dipanggil tiap 10 detik supaya
 * daftar berubah tanpa user menekan refresh.
 */
async function pollLocks() {
  if (document.hidden || loading.value || pollBusy) return;
  pollBusy = true;
  try {
    const locks = await preDoApi.getLocks();
    const lockedByOther = new Set(
      locks
        .filter((lock) => lock.userKode !== auth.userKode)
        .map((lock) => lock.soNomor),
    );
    if (!lockedByOther.size || !rows.value.length) return;

    const sebelum = rows.value.length;
    rows.value = rows.value.filter((row) => !lockedByOther.has(row.nomor));
    const hilang = sebelum - rows.value.length;
    if (hilang > 0) {
      if (total.value !== null) {
        total.value = Math.max(0, total.value - hilang);
      }
      toast.info("SO yang sedang diproses user lain disembunyikan.");
    }
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    // Gangguan sementara: polling berikutnya mencoba lagi.
  } finally {
    pollBusy = false;
  }
}

async function pilih(row: PreDoSORow) {
  if (selecting.value) return;

  const oldSO = store.active ? store.nomorSO : "";
  // Lanjutkan draft baru untuk SO yang sama, termasuk header yang sudah diisi.
  const lanjutDraft =
    store.active && !store.isEditing && store.nomorSO === row.nomor;

  if (!lanjutDraft && store.active && store.totalItem > 0) {
    const pesan = store.isEditing
      ? `Perubahan pada ${store.nomor} belum disimpan. Buang dan buat Pre-DO dari ${row.nomor}?`
      : `Draft ${store.totalItem} baris masih berjalan. Buang draft itu dan buat Pre-DO dari ${row.nomor}?`;
    if (!window.confirm(pesan)) return;
  }

  selecting.value = row.nomor;
  try {
    // Ambil lock SO baru dulu. Lock lama baru dilepas setelah lock baru
    // berhasil, supaya draft lama tidak kehilangan lock kalau SO baru ternyata
    // sudah diambil user lain.
    await preDoApi.acquireLock(row.nomor, false);

    if (oldSO && oldSO !== row.nomor) {
      await preDoApi.releaseLock(oldSO).catch(() => {
        // Lock lama akan kedaluwarsa sendiri.
      });
    }

    if (!lanjutDraft) store.clear();
    router.push({ name: "pre-do-form", query: { so: row.nomor } });
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const data = (
      e as { response?: { data?: { message?: string; code?: string } } }
    )?.response?.data;
    toast.error(data?.message || "SO gagal dipilih.");

    // SO sudah diambil user lain atau sudah selesai disiapkan: hilangkan
    // dari daftar saat itu juga.
    if (data?.code === "PRE_DO_LOCKED" || data?.code === "PRE_DO_SO_DONE") {
      const sebelum = rows.value.length;
      rows.value = rows.value.filter((item) => item.nomor !== row.nomor);
      if (
        rows.value.length !== sebelum &&
        total.value !== null
      ) {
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

watch([startDate, endDate], () => {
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
</script>

<template>
  <MobileLayout title="Pilih SO" back subtitle="SO yang masih perlu disiapkan">
    <template #actions>
      <button
        class="hdr-btn"
        type="button"
        aria-label="Muat ulang daftar SO"
        :disabled="loading"
        @click="load(true)"
      >
        <span class="material-symbols-outlined">refresh</span>
      </button>
    </template>

    <section class="card filter-card">
      <div class="field">
        <label for="cari-so">Cari nomor SO / customer</label>
        <input
          id="cari-so"
          v-model="search"
          class="input"
          type="search"
          placeholder="Mis. 01-SO.2612 atau nama customer"
          autocomplete="off"
        />
      </div>

      <div class="field">
        <span class="section-title">Periode SO</span>
        <div class="date-row">
          <DateField
            v-model="startDate"
            compact
            aria-label="Tanggal awal"
          />
          <span class="date-sep">s/d</span>
          <DateField v-model="endDate" compact aria-label="Tanggal akhir" />
        </div>
      </div>
    </section>

    <div v-if="error" class="alert">{{ error }}</div>

    <SkeletonList v-if="loading && !rows.length" :count="4" />

    <div v-else-if="!rows.length" class="empty">
      <span class="empty-badge">
        <span class="material-symbols-outlined">receipt_long</span>
      </span>
      <p>Tidak ada SO yang perlu disiapkan pada periode ini.</p>
      <p class="small">Coba ubah periode atau kata kunci pencarian.</p>
    </div>

    <template v-else>
      <div class="section-head">
        <span class="section-title">SO tersedia</span>
        <span v-if="total !== null" class="small muted">
          {{ total }} SO
        </span>
      </div>

      <div class="doc-list">
        <button
          v-for="row in rows"
          :key="row.nomor"
          class="doc-card"
          type="button"
          :disabled="!!selecting"
          @click="pilih(row)"
        >
          <IconBadge icon="receipt_long" tone="brand" :size="42" />
          <div class="doc-main">
            <div class="doc-top">
              <span class="doc-nomor">{{ row.nomor }}</span>
              <span class="doc-date">{{ formatTanggal(row.tanggal) }}</span>
            </div>
            <div class="doc-meta">{{ row.customer || row.cusKode }}</div>
            <div class="doc-meta">
              Sisa {{ row.sisaBaris }} baris · {{ row.sisaQty }} qty
            </div>
          </div>
          <span v-if="selecting === row.nomor" class="doc-chevron">
            <span class="spinner tiny" />
          </span>
          <span v-else class="material-symbols-outlined doc-chevron">
            chevron_right
          </span>
        </button>
      </div>
    </template>

    <button
      v-if="hasNext"
      class="btn btn-block"
      type="button"
      :disabled="loading"
      @click="loadMore"
    >
      {{ loading ? "Memuat..." : "Muat lebih banyak" }}
    </button>

  </MobileLayout>
</template>
