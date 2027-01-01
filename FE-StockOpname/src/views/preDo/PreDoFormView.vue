<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter, onBeforeRouteLeave } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import DateField from "@/components/DateField.vue";
import SelectField from "@/components/SelectField.vue";
import {
  preDoApi,
  type PreDoDetail,
  type PreDoSO,
} from "@/api/preDoApi";
import { isAuthExpiredError } from "@/api/axios";
import { usePreDoLock } from "@/composables/usePreDoLock";
import { usePreDoStore } from "@/stores/preDoStore";
import { expiredOrZero, formatTanggal, todayISO } from "@/utils/date";

const route = useRoute();
const router = useRouter();
const toast = useToast();
const store = usePreDoStore();

const modeEdit = computed(() => typeof route.query.nomor === "string");
const nomorLama = computed(() =>
  typeof route.query.nomor === "string" ? route.query.nomor : "",
);
const soDariQuery = computed(() =>
  typeof route.query.so === "string" ? route.query.so : "",
);

const so = ref<PreDoSO | null>(null);
const detail = ref<PreDoDetail | null>(null);
const nomor = ref("");
const tanggal = ref(todayISO());
const gudang = ref("");
const gudangKonsinyasi = ref("");
const memo = ref("");
const gudangOptions = ref<{ kode: string; nama: string }[]>([]);
const gudangKonsinyasiOptions = ref<{ kode: string; nama: string }[]>([]);
const loading = ref(true);
const loadingGudang = ref(false);
const loadingGudangKonsinyasi = ref(false);
const gudangKonsinyasiDimuat = ref(false);
const error = ref("");
const lockLost = ref(false);

const lock = usePreDoLock((message) => {
  lockLost.value = true;
  error.value = message;
  toast.error(message);
});

let nomorTimer: number | undefined;

const gudangNama = computed(
  () => gudangOptions.value.find((g) => g.kode === gudang.value)?.nama || "",
);

const gudangKonsinyasiNama = computed(
  () =>
    gudangKonsinyasiOptions.value.find(
      (g) => g.kode === gudangKonsinyasi.value,
    )?.nama || "",
);

const hasKonsinyasi = computed(
  () =>
    so.value?.hasKonsinyasi === true ||
    (so.value?.detail || []).some((d) => Number(d.isKonsinyasi) === 1),
);

const nomorTampil = computed(() => {
  if (modeEdit.value) return nomor.value || nomorLama.value;
  return nomor.value || "Dibuat otomatis saat disimpan";
});

const terkunci = computed(() => detail.value?.locked === true);

const bisaLanjut = computed(
  () =>
    !!so.value &&
    !!gudang.value &&
    (!hasKonsinyasi.value || !!gudangKonsinyasi.value) &&
    !terkunci.value &&
    !lockLost.value,
);

async function muatGudangKonsinyasi() {
  if (gudangKonsinyasiDimuat.value) return;
  loadingGudangKonsinyasi.value = true;
  try {
    gudangKonsinyasiOptions.value = await preDoApi.getGudang("", true);
    gudangKonsinyasiDimuat.value = true;
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    error.value = "Gagal memuat data gudang konsinyasi.";
  } finally {
    loadingGudangKonsinyasi.value = false;
  }
}

async function refreshNomor() {
  if (modeEdit.value || !so.value || !tanggal.value) return;
  try {
    nomor.value = await preDoApi.getMaxNomor(
      tanggal.value,
      so.value.isTax,
      so.value.nomor,
    );
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    nomor.value = "";
  }
}

watch(tanggal, () => {
  window.clearTimeout(nomorTimer);
  nomorTimer = window.setTimeout(refreshNomor, 300);
});

onMounted(async () => {
  loadingGudang.value = true;
  try {
    gudangOptions.value = await preDoApi.getGudang();
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    error.value = "Gagal memuat data gudang.";
  } finally {
    loadingGudang.value = false;
  }

  try {
    if (modeEdit.value) {
      await muatEdit(nomorLama.value);
    } else if (soDariQuery.value) {
      await muatBaru(soDariQuery.value);
    } else {
      toast.info("Pilih SO terlebih dahulu.");
      router.replace({ name: "pre-do-so" });
      return;
    }
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    // Kalau lock sudah didapat tetapi data gagal dimuat, lepas lagi supaya
    // user lain tidak menunggu TTL.
    lock.release();
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || (e as Error)?.message || "Gagal memuat data Pre-DO.";
    error.value = pesan;
  } finally {
    loading.value = false;
  }

  if (hasKonsinyasi.value) await muatGudangKonsinyasi();
  await refreshNomor();
});

onBeforeUnmount(() => window.clearTimeout(nomorTimer));

// Layar form → entry masih satu alur, jadi lock TIDAK dilepas di situ. Keluar
// ke layar lain (kembali ke picker/daftar, logout) berarti alur dibatalkan:
// lepas lock supaya SO tidak terkunci sampai TTL.
onBeforeRouteLeave((to) => {
  if (to.name !== "pre-do-entry") lock.release();
});

async function muatBaru(nomorSO: string) {
  const terkunciSO = await lock.acquire(nomorSO, false);
  if (!terkunciSO) {
    throw new Error(lock.error.value || "Gagal mengunci SO.");
  }

  const data = await preDoApi.getSO(nomorSO);
  so.value = data;

  const lanjutDraft =
    store.active && !store.isEditing && store.nomorSO === nomorSO;

  tanggal.value = lanjutDraft ? store.tanggal : todayISO();
  gudang.value = lanjutDraft ? store.gudang : "";
  gudangKonsinyasi.value = lanjutDraft ? store.gudangKonsinyasi : "";
  memo.value = lanjutDraft ? store.memo : data.memo || "";
  nomor.value = lanjutDraft ? store.nomor : "";
}

async function muatEdit(nomorPDO: string) {
  const lanjutDraft = store.isEditing && store.nomor === nomorPDO;

  let head: PreDoDetail;
  if (lanjutDraft) {
    // Draft sudah memuat seluruh baris dan perubahan; jangan timpa dengan
    // data server yang mungkin belum termasuk perubahan yang belum disimpan.
    head = {
      nomor: store.nomor,
      tanggal: store.tanggal,
      nomorSO: store.nomorSO,
      cusKode: store.cusKode,
      customer: store.customer,
      shipAddress: store.shipAddress,
      memo: store.memo,
      gudang: store.gudang,
      gudangNama: store.gudangNama,
      gudangKonsinyasi: store.gudangKonsinyasi,
      gudangKonsinyasiNama: store.gudangKonsinyasiNama,
      isEcer: store.isEcer,
      isClosed: 0,
      nomorDO: "",
      locked: false,
      detail: [],
    };
  } else {
    head = await preDoApi.getDetail(nomorPDO);
  }
  detail.value = head;

  if (head.locked) {
    toast.warning("Pre-DO ini sudah dibuatkan DO dan tidak dapat diubah.");
  } else {
    // Kunci SO juga saat mengubah dokumen, supaya user lain tidak membuka SO
    // yang sama di tengah pengeditan.
    const terkunciSO = await lock.acquire(head.nomorSO, true);
    if (!terkunciSO) {
      throw new Error(lock.error.value || "Gagal mengunci SO.");
    }
  }

  so.value = await preDoApi.getSO(head.nomorSO, head.nomor);
  nomor.value = head.nomor;
  tanggal.value = head.tanggal || todayISO();
  gudang.value = head.gudang;
  gudangKonsinyasi.value = head.gudangKonsinyasi || "";
  memo.value = head.memo || "";

  if (!lanjutDraft && !head.locked) {
    store.loadDocument({
      nomor: head.nomor,
      tanggal: head.tanggal,
      nomorSO: head.nomorSO,
      cusKode: head.cusKode,
      customer: head.customer,
      shipAddress: head.shipAddress,
      memo: head.memo,
      gudang: head.gudang,
      gudangNama: head.gudangNama,
      gudangKonsinyasi: head.gudangKonsinyasi || "",
      gudangKonsinyasiNama: head.gudangKonsinyasiNama || "",
      isEcer: head.isEcer,
      items: head.detail.map((row) => ({
        sku: String(row.sku),
        namaBarang: row.namaBarang || "",
        satuan: row.satuan || "PCS",
        expired: expiredOrZero(row.expired),
        qty: Number(row.qty) || 0,
        idBatch: row.idBatch || "",
      })),
    });
  }
}

function lanjut() {
  if (!so.value) return;
  if (lockLost.value) {
    toast.warning("SO ini sudah diambil user lain. Pilih SO lagi.");
    return;
  }
  if (!gudang.value) {
    error.value = "Pilih gudang terlebih dahulu.";
    return;
  }
  if (hasKonsinyasi.value && !gudangKonsinyasi.value) {
    error.value = "Pilih gudang konsinyasi terlebih dahulu.";
    return;
  }
  if (terkunci.value) {
    toast.warning("Pre-DO yang sudah dibuatkan DO tidak dapat diubah.");
    return;
  }
  if (modeEdit.value && nomor.value) {
    const bulanNomor = String(nomor.value).split(".")[1] || "";
    const bulanBaru = `${tanggal.value.slice(2, 4)}${tanggal.value.slice(5, 7)}`;
    if (bulanNomor && bulanNomor !== bulanBaru) {
      error.value =
        "Tanggal Pre-DO yang diubah tidak boleh beda bulan dan tahun.";
      return;
    }
  }

  const header = {
    nomor: modeEdit.value ? nomor.value : "",
    tanggal: tanggal.value || todayISO(),
    nomorSO: so.value.nomor,
    cusKode: so.value.cusKode,
    customer: so.value.customer,
    shipAddress: so.value.shipAddress,
    memo: memo.value.trim(),
    gudang: gudang.value,
    gudangNama: gudangNama.value,
    gudangKonsinyasi: hasKonsinyasi.value ? gudangKonsinyasi.value : "",
    gudangKonsinyasiNama: hasKonsinyasi.value
      ? gudangKonsinyasiNama.value
      : "",
    isEcer: so.value.isEcer,
  };

  const lanjutDraft =
    store.active && store.nomorSO === so.value.nomor && store.mode === (modeEdit.value ? "edit" : "baru");

  if (lanjutDraft) {
    store.updateHeader(header);
  } else {
    store.start(header);
  }

  router.push({ name: "pre-do-entry" });
}
</script>

<template>
  <MobileLayout
    :title="modeEdit ? 'Ubah Pre-DO' : 'Pre-DO Baru'"
    back
    subtitle="Header dokumen"
  >
    <div v-if="loading" class="loading">
      <span class="spinner" />
      <span class="small">Memuat data...</span>
    </div>

    <div v-else-if="error && !so" class="alert">{{ error }}</div>

    <template v-else-if="so">
      <div v-if="terkunci" class="alert">
        Pre-DO ini sudah dibuatkan DO. Dokumen hanya bisa dilihat.
      </div>

      <section class="card">
        <div class="field" style="gap: 6px">
          <div class="brief-head">
            <span class="brief-tag">SO {{ so.nomor }}</span>
            <span class="small muted">{{ formatTanggal(so.tanggal) }}</span>
          </div>
          <p class="brief-cust" style="margin: 0">
            {{ so.customer || so.cusKode }}
          </p>
          <p class="small muted" style="margin: 0">
            {{ so.alamat || so.shipAddress || "Tanpa alamat" }}
          </p>
        </div>
      </section>

      <section
        class="card"
        style="display: flex; flex-direction: column; gap: 14px"
      >
        <div
          style="
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
          "
        >
          <span class="section-title">Informasi dokumen</span>
          <span class="step-pill">Langkah 1 dari 2</span>
        </div>

        <div class="info-row">
          <span class="info-icon" aria-hidden="true">
            <span class="material-symbols-outlined" style="font-size: 20px">
              receipt_long
            </span>
          </span>
          <span class="info-body">
            <span class="info-label">Nomor dokumen</span>
            <span class="info-value" :class="{ muted: !nomor }">
              {{ nomor || "Dibuat otomatis saat disimpan" }}
            </span>
          </span>
        </div>

        <div class="field">
          <label for="tanggal">Tanggal Pre-DO</label>
          <DateField id="tanggal" v-model="tanggal" :disabled="terkunci" />
        </div>

        <div class="field">
          <label for="gudang">Gudang</label>
          <SelectField
            id="gudang"
            v-model="gudang"
            icon="inventory_2"
            placeholder="Pilih gudang"
            :options="gudangOptions"
            :loading="loadingGudang"
            :disabled="terkunci"
          />
        </div>

        <div v-if="hasKonsinyasi" class="field">
          <label for="gudangKonsinyasi">
            Gudang konsinyasi
            <span class="label-tag">Wajib</span>
          </label>
          <SelectField
            id="gudangKonsinyasi"
            v-model="gudangKonsinyasi"
            icon="inventory_2"
            placeholder="Pilih gudang konsinyasi"
            :options="gudangKonsinyasiOptions"
            :loading="loadingGudangKonsinyasi"
            :disabled="terkunci"
          />
        </div>

        <div class="field">
          <label for="memo">
            Memo / keterangan
            <span class="label-tag">Opsional</span>
          </label>
          <input
            id="memo"
            v-model="memo"
            class="input"
            type="text"
            maxlength="100"
            placeholder="Tambahkan catatan untuk gudang"
            :disabled="terkunci"
          />
        </div>
      </section>

      <div v-if="error" class="alert">{{ error }}</div>
    </template>

    <template #footer>
      <div v-if="so" class="bottom-bar">
        <div class="bar-info">
          <strong>{{ gudangNama || "Gudang belum dipilih" }}</strong>
          <span class="mono">{{ nomorTampil }}</span>
        </div>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!bisaLanjut"
          @click="lanjut"
        >
          <span class="material-symbols-outlined">arrow_forward</span>
          Lanjut
        </button>
      </div>
    </template>
  </MobileLayout>
</template>
