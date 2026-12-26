<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import AppModal from "@/components/AppModal.vue";
import IconBadge from "@/components/IconBadge.vue";
import StatusPill from "@/components/StatusPill.vue";
import SkeletonList from "@/components/SkeletonList.vue";
import DateField from "@/components/DateField.vue";
import {
  preReceiptApi,
  type PreReceiptDetail,
  type PreReceiptListRow,
} from "@/api/preReceiptApi";
import { isAuthExpiredError } from "@/api/axios";
import { useAuthStore } from "@/stores/authStore";
import { usePreReceiptStore } from "@/stores/preReceiptStore";
import {
  formatTanggal,
  monthEndISO,
  monthStartISO,
} from "@/utils/date";

const router = useRouter();
const route = useRoute();
const toast = useToast();
const auth = useAuthStore();
const store = usePreReceiptStore();

const startDate = ref(monthStartISO());
const endDate = ref(monthEndISO());
const status = ref<"all" | "open" | "closed">("all");
const search = ref("");

const rows = ref<PreReceiptListRow[]>([]);
const loading = ref(false);
const error = ref("");

const detailOpen = ref(false);
const detailLoading = ref(false);
const detail = ref<PreReceiptDetail | null>(null);
const editLoading = ref(false);
const deleting = ref(false);

let debounceTimer: number | undefined;

async function load() {
  loading.value = true;
  error.value = "";
  try {
    rows.value = await preReceiptApi.list({
      startDate: startDate.value,
      endDate: endDate.value,
      status: status.value,
      search: search.value.trim(),
    });
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || "Gagal memuat daftar Pre-Penerimaan.";
    error.value = pesan;
  } finally {
    loading.value = false;
  }
}

watch([startDate, endDate, status, search], () => {
  window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => void load(), 350);
});

onMounted(async () => {
  await load();

  const saved = route.query.saved;
  const updated = route.query.updated;
  if (typeof updated === "string" && updated) {
    toast.success(`Pre-Penerimaan ${updated} diperbarui.`);
    router.replace({ name: "pre-penerimaan" });
    return;
  }
  if (typeof saved === "string" && saved) {
    toast.success(`Pre-Penerimaan ${saved} tersimpan.`);
    router.replace({ name: "pre-penerimaan" });
  }
});

onBeforeUnmount(() => window.clearTimeout(debounceTimer));

async function bukaDetail(row: PreReceiptListRow) {
  detail.value = null;
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    detail.value = await preReceiptApi.getDetail(row.nomor);
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    toast.error("Gagal memuat rincian Pre-Penerimaan.");
    detailOpen.value = false;
  } finally {
    detailLoading.value = false;
  }
}

function tambah() {
  router.push({ name: "pre-penerimaan-po" });
}

async function ubah() {
  const head = detail.value;
  if (!head) return;
  if (head.locked) {
    toast.warning("Pre-Penerimaan ini sudah dipakai BPB dan tidak dapat diubah.");
    return;
  }

  const lanjutDraft = store.isEditing && store.nomor === head.nomor;

  if (!lanjutDraft && store.active && store.totalItem > 0) {
    const pesan = store.isEditing
      ? `Perubahan pada ${store.nomor} belum disimpan. Buang perubahan itu dan buka ${head.nomor}?`
      : `Draft ${store.totalItem} baris masih berjalan. Buang draft itu dan buka ${head.nomor}?`;
    if (!window.confirm(pesan)) return;
  }

  editLoading.value = true;
  try {
    // Ambil lock SEBELUM masuk layar edit. Kalau user lain sedang membuka PO
    // yang sama, jangan buang draft yang sekarang.
    await preReceiptApi.acquireLock(head.poNomor, true);

    if (lanjutDraft) {
      detailOpen.value = false;
      router.push({ name: "pre-penerimaan-entry" });
      return;
    }

    store.clear();
    detailOpen.value = false;
    router.push({
      name: "pre-penerimaan-form",
      query: { nomor: head.nomor },
    });
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || "Gagal membuka Pre-Penerimaan.";
    toast.error(pesan);
  } finally {
    editLoading.value = false;
  }
}

async function hapus() {
  const head = detail.value;
  if (!head) return;
  if (head.locked) {
    toast.warning(
      "Pre-Penerimaan ini sudah dipakai BPB dan tidak dapat dihapus.",
    );
    return;
  }
  if (
    !window.confirm(
      `Hapus Pre-Penerimaan ${head.nomor}? Qty ini akan kembali menjadi sisa PO.`,
    )
  ) {
    return;
  }

  deleting.value = true;
  try {
    await preReceiptApi.remove(head.nomor);
    toast.success(`Pre-Penerimaan ${head.nomor} dihapus.`);
    detailOpen.value = false;
    detail.value = null;
    await load();
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || "Gagal menghapus Pre-Penerimaan.";
    toast.error(pesan);
  } finally {
    deleting.value = false;
  }
}

function logout() {
  auth.logout();
  router.replace({ name: "login" });
}
</script>

<template>
  <MobileLayout title="Pre-Penerimaan" back subtitle="Input barang sebelum BPB">
    <template #actions>
      <button
        class="hdr-btn"
        type="button"
        aria-label="Muat ulang"
        @click="load"
      >
        <span class="material-symbols-outlined">refresh</span>
      </button>
      <button
        class="hdr-btn"
        type="button"
        aria-label="Keluar"
        @click="logout"
      >
        <span class="material-symbols-outlined">logout</span>
      </button>
    </template>

    <section class="card filter-card">
      <div class="field" style="gap: 8px">
        <span class="section-title">Periode</span>
        <div style="display: flex; gap: 8px; align-items: center">
          <DateField v-model="startDate" compact aria-label="Tanggal awal" />
          <span class="muted small">s/d</span>
          <DateField v-model="endDate" compact aria-label="Tanggal akhir" />
        </div>
      </div>

      <div class="field">
        <label for="cari-dokumen">Cari nomor / PO / supplier</label>
        <input
          id="cari-dokumen"
          v-model="search"
          class="input"
          type="search"
          placeholder="Mis. PRI.2612 atau nama supplier"
          autocomplete="off"
        />
      </div>

      <div class="chips">
        <button
          class="chip"
          :class="{ active: status === 'all' }"
          type="button"
          @click="status = 'all'"
        >
          Semua
        </button>
        <button
          class="chip"
          :class="{ active: status === 'open' }"
          type="button"
          @click="status = 'open'"
        >
          Belum BPB
        </button>
        <button
          class="chip"
          :class="{ active: status === 'closed' }"
          type="button"
          @click="status = 'closed'"
        >
          Sudah BPB
        </button>
      </div>
    </section>

    <div v-if="error" class="alert">{{ error }}</div>

    <SkeletonList v-if="loading" :count="3" />

    <div v-else-if="!rows.length" class="empty">
      <span class="empty-badge">
        <span class="material-symbols-outlined">inventory_2</span>
      </span>
      <p>Belum ada Pre-Penerimaan pada periode ini.</p>
      <p class="small">Tekan tombol Tambah untuk memilih PO.</p>
    </div>

    <div v-else class="doc-list">
      <button
        v-for="row in rows"
        :key="row.nomor"
        class="doc-card"
        type="button"
        @click="bukaDetail(row)"
      >
        <IconBadge icon="move_to_inbox" tone="amber" :size="42" />
        <div class="doc-main">
          <div class="doc-top">
            <span class="doc-nomor">{{ row.nomor }}</span>
            <span class="doc-date">{{ formatTanggal(row.tanggal) }}</span>
          </div>
          <div class="doc-meta">
            {{ row.poNomor }} · {{ row.supplier || row.supKode }}
          </div>
          <div class="doc-meta">
            {{ row.gudangNama || row.gudang }} · {{ row.jumlahBaris }} baris ·
            {{ row.totalQty }} qty
          </div>
          <div class="status-row">
            <StatusPill
              :closed="!!row.isClosed"
              open-label="Belum BPB"
              closed-label="Sudah BPB"
            />
            <span v-if="row.nomorBPB" class="small muted">
              {{ row.nomorBPB }}
            </span>
          </div>
        </div>
        <span class="material-symbols-outlined doc-chevron">chevron_right</span>
      </button>
    </div>

    <template #footer>
      <div class="cta-bar">
        <button class="btn btn-primary" type="button" @click="tambah">
          <span class="material-symbols-outlined">add</span>
          Tambah
        </button>
      </div>
    </template>

    <AppModal v-model="detailOpen">
      <template #title>Pre-Penerimaan {{ detail?.nomor || "" }}</template>

      <div v-if="detailLoading" class="loading">
        <span class="spinner" />
        <span class="small">Memuat rincian...</span>
      </div>

      <template v-else-if="detail">
        <p class="small">
          <strong>{{ detail.supplier || detail.supKode }}</strong>
        </p>
        <p class="small muted">
          {{ detail.poNomor }} · {{ formatTanggal(detail.tanggal) }} ·
          {{ detail.gudangNama || detail.gudang }}
        </p>
        <p class="small muted">
          Status:
          {{
            detail.locked
              ? `sudah dipakai BPB ${detail.nomorBPB}`
              : "belum dibuatkan BPB"
          }}
        </p>
        <p v-if="detail.memo" class="small muted">Memo: {{ detail.memo }}</p>

        <div v-if="!detail.detail.length" class="empty">
          <p class="small">Dokumen ini belum punya baris barang.</p>
        </div>

        <div v-else class="item-list">
          <div
            v-for="(item, index) in detail.detail"
            :key="index"
            class="item-row"
          >
            <div class="item-main">
              <div class="item-name">{{ item.namaBarang || item.sku }}</div>
              <div class="item-meta">
                {{ item.sku }} · ED {{ formatTanggal(item.expired) }}
                <template v-if="item.idBatch">
                  · batch {{ item.idBatch }}
                </template>
              </div>
              <div class="item-meta">
                {{ item.kondisi }} · {{ item.status2 }}
              </div>
            </div>
            <div class="item-qty">{{ item.qty }} {{ item.satuan }}</div>
          </div>
        </div>
      </template>

      <template #footer>
        <div style="display: flex; gap: 8px; flex-wrap: wrap">
          <button class="btn" type="button" @click="detailOpen = false">
            Tutup
          </button>
          <button
            class="btn btn-danger"
            type="button"
            :disabled="deleting || detailLoading || !detail || detail.locked"
            @click="hapus"
          >
            <span class="material-symbols-outlined">delete</span>
            {{ deleting ? "Menghapus..." : "Hapus" }}
          </button>
          <button
            class="btn btn-primary"
            style="flex: 1 1 auto"
            type="button"
            :disabled="editLoading || detailLoading || !detail || detail.locked"
            @click="ubah"
          >
            <span class="material-symbols-outlined">edit</span>
            {{ editLoading ? "Memuat..." : "Ubah" }}
          </button>
        </div>
      </template>
    </AppModal>
  </MobileLayout>
</template>

<style scoped>
.status-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}

.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}

.badge.open {
  background: #fff4dc;
  color: #8a5a00;
}

.badge.closed {
  background: #e3f5ea;
  color: #1c7a45;
}
</style>
