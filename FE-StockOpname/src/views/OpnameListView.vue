<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import AppModal from "@/components/AppModal.vue";
import IconBadge from "@/components/IconBadge.vue";
import SkeletonList from "@/components/SkeletonList.vue";
import DateField from "@/components/DateField.vue";
import { hitungStokApi } from "@/api/hitungStokApi";
import type {
  HitungStokDetailRow,
  HitungStokRow,
} from "@/api/hitungStokApi";
import { hitungStokFormApi } from "@/api/hitungStokFormApi";
import { isAuthExpiredError } from "@/api/axios";
import { useAuthStore } from "@/stores/authStore";
import { useOpnameStore } from "@/stores/opnameStore";
import { useInstallPrompt } from "@/composables/useInstallPrompt";
import {
  expiredOrZero,
  formatTanggal,
  monthEndISO,
  monthStartISO,
} from "@/utils/date";

const router = useRouter();
const route = useRoute();
const toast = useToast();
const auth = useAuthStore();
const opname = useOpnameStore();
const { canInstall, install } = useInstallPrompt();

const startDate = ref(monthStartISO());
const endDate = ref(monthEndISO());

const rows = ref<HitungStokRow[]>([]);
const loading = ref(false);
const error = ref("");

const detailOpen = ref(false);
const detailLoading = ref(false);
const detailRows = ref<HitungStokDetailRow[]>([]);
const detailHead = ref<HitungStokRow | null>(null);
const editLoading = ref(false);
// Nama gudang dipakai saat membuka dokumen untuk diubah; dimuat sekali.
const namaGudang = ref<Record<string, string>>({});

let debounceTimer: number | undefined;

async function load() {
  loading.value = true;
  error.value = "";
  try {
    rows.value = await hitungStokApi.getBrowse(startDate.value, endDate.value);
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    error.value = "Gagal memuat daftar hitung stok.";
  } finally {
    loading.value = false;
  }
}

watch([startDate, endDate], () => {
  window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(load, 350);
});

onMounted(async () => {
  await Promise.all([load(), muatNamaGudang()]);

  const saved = route.query.saved;
  const updated = route.query.updated;
  if (typeof updated === "string" && updated) {
    toast.success(`Dokumen ${updated} diperbarui.`);
    router.replace({ name: "list" });
    return;
  }
  if (typeof saved === "string" && saved) {
    toast.success(`Dokumen ${saved} tersimpan.`);
    router.replace({ name: "list" });
  }
});

/** Peta kode ke nama gudang. Kegagalan di sini tidak menghalangi edit. */
async function muatNamaGudang() {
  try {
    const daftar = await hitungStokFormApi.getGudang();
    namaGudang.value = Object.fromEntries(
      daftar.map((g) => [g.kode, g.nama]),
    );
  } catch {
    // Nama gudang hanya pelengkap tampilan; kode gudang tetap dipakai.
  }
}

onBeforeUnmount(() => window.clearTimeout(debounceTimer));

async function openDetail(row: HitungStokRow) {
  detailHead.value = row;
  detailRows.value = [];
  detailOpen.value = true;
  detailLoading.value = true;
  try {
    detailRows.value = await hitungStokApi.getDetail(row.Nomor);
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    toast.error("Gagal memuat rincian dokumen.");
    detailOpen.value = false;
  } finally {
    detailLoading.value = false;
  }
}

function addNew() {
  router.push({ name: "form" });
}

/**
 * Buka dokumen tersimpan di layar input. Draft yang sedang berjalan
 * dikonfirmasi dulu supaya barisnya tidak hilang tanpa disadari.
 */
async function editDocument() {
  const head = detailHead.value;
  if (!head) return;

  const sedangEdit = opname.isEditing && opname.nomor === head.Nomor;
  if (!sedangEdit && opname.active && opname.totalItem > 0) {
    const pesan = opname.isEditing
      ? `Perubahan pada ${opname.nomor} belum disimpan. Buang perubahan itu dan buka ${head.Nomor}?`
      : `Draft ${opname.totalItem} baris masih berjalan. Buang draft itu dan buka ${head.Nomor}?`;
    if (!window.confirm(pesan)) return;
  }

  if (sedangEdit) {
    detailOpen.value = false;
    router.push({ name: "entry" });
    return;
  }

  editLoading.value = true;
  try {
    const dokumen = await hitungStokFormApi.getDetailForm(head.Nomor);
    opname.loadDocument({
      nomor: dokumen.nomor,
      tanggal: dokumen.tanggal,
      gudang: dokumen.gudang,
      gudangNama: namaGudang.value[dokumen.gudang] || dokumen.gudang,
      lokasi: dokumen.lokasi,
      penghitung: dokumen.penghitung,
      items: dokumen.detail.map((row) => ({
        sku: row.manual ? "0" : String(row.sku),
        namaBarang: row.namaBarang || "",
        satuan: row.satuan || "PCS",
        expired: expiredOrZero(row.expired),
        idBatch: String(row.idBatch || "").trim().slice(0, 20),
        qty: Number(row.qty) || 0,
        manual: row.manual === true,
      })),
    });
    detailOpen.value = false;
    router.push({ name: "entry" });
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    toast.error("Gagal memuat dokumen untuk diubah.");
  } finally {
    editLoading.value = false;
  }
}

function logout() {
  auth.logout();
  router.replace({ name: "login" });
}

async function runInstall() {
  const ok = await install();
  if (ok) toast.success("Aplikasi dipasang ke layar utama.");
}
</script>

<template>
  <MobileLayout
    title="Hitung Stok"
    back
    :subtitle="auth.user?.nama || auth.userKode"
  >
    <template #actions>
      <button
        v-if="canInstall"
        class="hdr-btn"
        type="button"
        aria-label="Pasang aplikasi"
        @click="runInstall"
      >
        <span class="material-symbols-outlined">install_mobile</span>
      </button>
      <button class="hdr-btn" type="button" aria-label="Muat ulang" @click="load">
        <span class="material-symbols-outlined">refresh</span>
      </button>
      <button class="hdr-btn" type="button" aria-label="Keluar" @click="logout">
        <span class="material-symbols-outlined">logout</span>
      </button>
    </template>

    <section class="card">
      <div class="field" style="gap: 8px">
        <span class="section-title">Periode</span>
        <div style="display: flex; gap: 8px; align-items: center">
          <DateField v-model="startDate" compact aria-label="Tanggal awal" />
          <span class="muted small">s/d</span>
          <DateField v-model="endDate" compact aria-label="Tanggal akhir" />
        </div>
      </div>
    </section>

    <div v-if="error" class="alert">{{ error }}</div>

    <SkeletonList v-if="loading" :count="3" />

    <div v-else-if="!rows.length" class="empty">
      <span class="empty-badge">
        <span class="material-symbols-outlined">inventory_2</span>
      </span>
      <p>Belum ada hitung stok pada periode ini.</p>
      <p class="small">Tekan tombol Tambah untuk membuat dokumen baru.</p>
    </div>

    <template v-else>
      <div class="section-head">
        <span class="section-title">Dokumen</span>
        <span class="small muted">{{ rows.length }} dokumen</span>
      </div>

      <div class="doc-list">
        <button
          v-for="row in rows"
          :key="row.Nomor"
          class="doc-card"
          type="button"
          @click="openDetail(row)"
        >
          <IconBadge icon="inventory_2" tone="brand" :size="42" />
          <div class="doc-main">
            <div class="doc-top">
              <span class="doc-nomor">{{ row.Nomor }}</span>
              <span class="doc-date">{{ formatTanggal(row.Tanggal) }}</span>
            </div>
            <div class="doc-meta">{{ row.Gudang }} · {{ row.Lokasi || "-" }}</div>
          </div>
          <span class="material-symbols-outlined doc-chevron">chevron_right</span>
        </button>
      </div>
    </template>

    <template #footer>
      <div class="cta-bar">
        <button class="btn btn-primary" type="button" @click="addNew">
          <span class="material-symbols-outlined">add</span>
          Tambah
        </button>
      </div>
    </template>

    <AppModal v-model="detailOpen">
      <template #title>Rincian {{ detailHead?.Nomor }}</template>

      <p v-if="detailHead" class="small muted">
        {{ formatTanggal(detailHead.Tanggal) }} · {{ detailHead.Gudang }} ·
        {{ detailHead.Lokasi || "-" }}
      </p>

      <div v-if="detailLoading" class="loading">
        <span class="spinner" />
        <span class="small">Memuat rincian...</span>
      </div>

      <div v-else-if="!detailRows.length" class="empty">
        <p class="small">Dokumen ini belum punya baris barang.</p>
      </div>

      <div v-else class="item-list">
        <div v-for="(item, index) in detailRows" :key="index" class="item-row">
          <div class="item-main">
            <div class="item-name">{{ item.Nama || item.Kode }}</div>
            <div class="item-meta">
              ED {{ item.Expired ? formatTanggal(item.Expired) : "-" }}
              <template v-if="item.IdBatch"> · Batch {{ item.IdBatch }}</template>
            </div>
          </div>
          <div class="item-qty">{{ item.Jumlah }} {{ item.Satuan }}</div>
        </div>
      </div>

      <template #footer>
        <div style="display: flex; gap: 8px">
          <button class="btn" type="button" @click="detailOpen = false">
            Tutup
          </button>
          <button
            class="btn btn-primary"
            style="flex: 1 1 auto"
            type="button"
            :disabled="editLoading || !detailHead"
            @click="editDocument"
          >
            <span class="material-symbols-outlined">edit</span>
            {{ editLoading ? "Memuat..." : "Ubah" }}
          </button>
        </div>
      </template>
    </AppModal>
  </MobileLayout>
</template>
