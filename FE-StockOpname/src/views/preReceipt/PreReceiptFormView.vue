<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter, onBeforeRouteLeave } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import DateField from "@/components/DateField.vue";
import SelectField from "@/components/SelectField.vue";
import {
  preReceiptApi,
  type PreReceiptDetail,
  type PreReceiptPO,
} from "@/api/preReceiptApi";
import { isAuthExpiredError } from "@/api/axios";
import { usePreReceiptLock } from "@/composables/usePreReceiptLock";
import { usePreReceiptStore } from "@/stores/preReceiptStore";
import { expiredOrZero, todayISO } from "@/utils/date";

const route = useRoute();
const router = useRouter();
const toast = useToast();
const store = usePreReceiptStore();

const modeEdit = computed(() => typeof route.query.nomor === "string");
const nomorLama = computed(() =>
  typeof route.query.nomor === "string" ? route.query.nomor : "",
);
const poDariQuery = computed(() =>
  typeof route.query.po === "string" ? route.query.po : "",
);

const po = ref<PreReceiptPO | null>(null);
const detail = ref<PreReceiptDetail | null>(null);
const nomor = ref("");
const tanggal = ref(todayISO());
const gudang = ref("");
const memo = ref("");
const gudangOptions = ref<{ kode: string; nama: string }[]>([]);
const loading = ref(true);
const loadingGudang = ref(false);
const error = ref("");
const lockLost = ref(false);

const lock = usePreReceiptLock((message) => {
  lockLost.value = true;
  error.value = message;
  toast.error(message);
});

let nomorTimer: number | undefined;

const gudangNama = computed(
  () => gudangOptions.value.find((g) => g.kode === gudang.value)?.nama || "",
);

const nomorTampil = computed(() => {
  if (modeEdit.value) return nomor.value || nomorLama.value;
  return nomor.value || "Dibuat otomatis saat disimpan";
});

const terkunci = computed(() => detail.value?.locked === true);

const bisaLanjut = computed(
  () =>
    !!po.value && !!gudang.value && !terkunci.value && !lockLost.value,
);

/** Gudang default dokumen: WH-00 PUSAT. */
const GUDANG_DEFAULT = "WH-00";

function gudangAwal(): string {
  return gudangOptions.value.some((g) => g.kode === GUDANG_DEFAULT)
    ? GUDANG_DEFAULT
    : "";
}

async function refreshNomor() {
  if (modeEdit.value || !po.value || !tanggal.value) return;
  try {
    nomor.value = await preReceiptApi.getMaxNomor(
      tanggal.value,
      po.value.isTax,
      po.value.nomor,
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
    gudangOptions.value = await preReceiptApi.getGudang();
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    error.value = "Gagal memuat data gudang.";
  } finally {
    loadingGudang.value = false;
  }

  try {
    if (modeEdit.value) {
      await muatEdit(nomorLama.value);
    } else if (poDariQuery.value) {
      await muatBaru(poDariQuery.value);
    } else {
      toast.info("Pilih PO terlebih dahulu.");
      router.replace({ name: "pre-penerimaan-po" });
      return;
    }
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    // Kalau lock sudah didapat tetapi data gagal dimuat, lepas lagi supaya
    // user lain tidak menunggu TTL.
    lock.release();
    const pesan =
      (e as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || (e as Error)?.message || "Gagal memuat data PO.";
    error.value = pesan;
  } finally {
    loading.value = false;
  }

  await refreshNomor();
});

onBeforeUnmount(() => window.clearTimeout(nomorTimer));

// Layar form → entry masih satu alur, jadi lock TIDAK dilepas di situ. Keluar
// ke layar lain (kembali ke picker/daftar, logout) berarti alur dibatalkan:
// lepas lock supaya PO tidak terkunci sampai TTL.
onBeforeRouteLeave((to) => {
  if (to.name !== "pre-penerimaan-entry") lock.release();
});

async function muatBaru(poNomor: string) {
  const terkunciPO = await lock.acquire(poNomor, false);
  if (!terkunciPO) {
    throw new Error(lock.error.value || "Gagal mengunci PO.");
  }

  const data = await preReceiptApi.getPO(poNomor);
  po.value = data;

  const lanjutDraft =
    store.active && !store.isEditing && store.poNomor === poNomor;

  tanggal.value = lanjutDraft ? store.tanggal : todayISO();
  gudang.value = lanjutDraft ? store.gudang : gudangAwal();
  memo.value = lanjutDraft ? store.memo : data.memo || "";
  nomor.value = lanjutDraft ? store.nomor : "";
}

async function muatEdit(nomorPPB: string) {
  const lanjutDraft = store.isEditing && store.nomor === nomorPPB;

  let head: PreReceiptDetail;
  if (lanjutDraft) {
    // Draft sudah memuat seluruh baris dan perubahan; jangan timpa dengan
    // data server yang mungkin belum termasuk perubahan yang belum disimpan.
    head = {
      nomor: store.nomor,
      tanggal: store.tanggal,
      poNomor: store.poNomor,
      supKode: store.supKode,
      supplier: store.supplier,
      memo: store.memo,
      gudang: store.gudang,
      gudangNama: store.gudangNama,
      isTax: store.isTax,
      isClosed: 0,
      nomorBPB: "",
      locked: false,
      detail: [],
    };
  } else {
    head = await preReceiptApi.getDetail(nomorPPB);
  }
  detail.value = head;

  if (head.locked) {
    toast.warning("Pre-Penerimaan ini sudah dipakai BPB dan tidak dapat diubah.");
  } else {
    // Kunci PO juga saat mengubah dokumen, supaya user lain tidak membuka PO
    // yang sama di tengah pengeditan.
    const terkunciPO = await lock.acquire(head.poNomor, true);
    if (!terkunciPO) {
      throw new Error(lock.error.value || "Gagal mengunci PO.");
    }
  }

  po.value = await preReceiptApi.getPO(head.poNomor, head.nomor);
  nomor.value = head.nomor;
  tanggal.value = head.tanggal || todayISO();
  gudang.value = head.gudang;
  memo.value = head.memo || "";

  if (!lanjutDraft && !head.locked) {
    store.loadDocument({
      nomor: head.nomor,
      tanggal: head.tanggal,
      poNomor: head.poNomor,
      supKode: head.supKode,
      supplier: head.supplier,
      memo: head.memo,
      gudang: head.gudang,
      gudangNama: head.gudangNama,
      isTax: head.isTax,
      items: head.detail.map((row) => ({
        sku: String(row.sku),
        namaBarang: row.namaBarang || "",
        satuan: row.satuan || "PCS",
        expired: expiredOrZero(row.expired),
        qty: Number(row.qty) || 0,
        idBatch: row.idBatch || "",
        kondisi: row.kondisi || "Baik",
        status2: row.status2 || "Terima",
      })),
    });
  }
}

function lanjut() {
  if (!po.value) return;
  if (lockLost.value) {
    toast.warning("PO ini sudah diambil user lain. Pilih PO lagi.");
    return;
  }
  if (!gudang.value) {
    error.value = "Pilih gudang terlebih dahulu.";
    return;
  }
  if (terkunci.value) {
    toast.warning("Pre-Penerimaan yang sudah dipakai BPB tidak dapat diubah.");
    return;
  }
  if (modeEdit.value && nomor.value) {
    const bulanNomor = String(nomor.value).split(".")[1] || "";
    const bulanBaru = `${tanggal.value.slice(2, 4)}${tanggal.value.slice(5, 7)}`;
    if (bulanNomor && bulanNomor !== bulanBaru) {
      error.value =
        "Tanggal Pre-Penerimaan yang diubah tidak boleh beda bulan dan tahun.";
      return;
    }
  }

  const header = {
    nomor: modeEdit.value ? nomor.value : "",
    tanggal: tanggal.value || todayISO(),
    poNomor: po.value.nomor,
    supKode: po.value.supKode,
    supplier: po.value.supplier,
    memo: memo.value.trim(),
    gudang: gudang.value,
    gudangNama: gudangNama.value,
    isTax: po.value.isTax,
  };

  const lanjutDraft =
    store.active &&
    store.poNomor === po.value.nomor &&
    store.mode === (modeEdit.value ? "edit" : "baru");

  if (lanjutDraft) {
    store.updateHeader(header);
  } else {
    store.start(header);
  }

  router.push({ name: "pre-penerimaan-entry" });
}
</script>

<template>
  <MobileLayout
    :title="modeEdit ? 'Ubah Pre-Penerimaan' : 'Pre-Penerimaan Baru'"
    back
    subtitle="Header dokumen"
  >
    <div v-if="loading" class="loading">
      <span class="spinner" />
      <span class="small">Memuat data...</span>
    </div>

    <div v-else-if="error && !po" class="alert">{{ error }}</div>

    <template v-else-if="po">
      <div v-if="terkunci" class="alert">
        Pre-Penerimaan ini sudah dipakai BPB. Dokumen hanya bisa dilihat.
      </div>

      <section class="card">
        <div class="field" style="gap: 6px">
          <span class="section-title">PO {{ po.nomor }}</span>
          <p class="small" style="margin: 0">
            <strong>{{ po.supplier || po.supKode }}</strong>
          </p>
          <p class="small muted" style="margin: 0">
            {{ po.alamat || "Tanpa alamat" }}
          </p>
        </div>
      </section>

      <section
        class="card"
        style="display: flex; flex-direction: column; gap: 12px"
      >
        <span class="section-title">Informasi dokumen</span>

        <div class="field">
          <label for="tanggal">Tanggal Pre-Penerimaan</label>
          <DateField id="tanggal" v-model="tanggal" :disabled="terkunci" />
        </div>

        <div class="field">
          <label for="nomor">Nomor dokumen</label>
          <input
            id="nomor"
            class="input"
            type="text"
            readonly
            :value="nomorTampil"
          />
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

        <div class="field">
          <label for="memo">Memo / keterangan</label>
          <input
            id="memo"
            v-model="memo"
            class="input"
            type="text"
            maxlength="100"
            placeholder="Opsional"
            :disabled="terkunci"
          />
        </div>
      </section>

      <div v-if="error" class="alert">{{ error }}</div>
    </template>

    <template #footer>
      <div v-if="po" class="bottom-bar">
        <div class="bar-info">
          <strong>{{ gudangNama || "Gudang belum dipilih" }}</strong>
          <span>{{ nomorTampil }}</span>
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
