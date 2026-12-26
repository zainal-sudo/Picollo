<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import DateField from "@/components/DateField.vue";
import SelectField from "@/components/SelectField.vue";
import { hitungStokApi } from "@/api/hitungStokApi";
import { hitungStokFormApi } from "@/api/hitungStokFormApi";
import { isAuthExpiredError } from "@/api/axios";
import { useOpnameStore } from "@/stores/opnameStore";
import { readLokasiHistory } from "@/utils/lokasi";
import { daysAgoISO, todayISO } from "@/utils/date";

const router = useRouter();
const toast = useToast();
const store = useOpnameStore();

const tanggal = ref(store.active && store.tanggal ? store.tanggal : todayISO());
const gudang = ref(store.active ? store.gudang : "");
const lokasi = ref(store.active ? store.lokasi : "");
const penghitung = ref(store.active ? store.penghitung : "");
const nomor = ref(store.nomor);
const gudangOptions = ref<{ kode: string; nama: string }[]>([]);
const loadingGudang = ref(false);
const suggestions = ref<string[]>(readLokasiHistory());
const error = ref("");

const gudangNama = computed(
  () => gudangOptions.value.find((g) => g.kode === gudang.value)?.nama || "",
);

const canStart = computed(() => !!gudang.value);

let nomorTimer: number | undefined;

async function refreshNomor() {
  if (!tanggal.value) return;
  try {
    nomor.value = await hitungStokFormApi.getMaxNomor(tanggal.value);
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
    gudangOptions.value = await hitungStokFormApi.getGudang();
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    error.value = "Gagal memuat data gudang.";
  } finally {
    loadingGudang.value = false;
  }

  await refreshNomor();
  await seedLokasiSuggestions();
});

onBeforeUnmount(() => window.clearTimeout(nomorTimer));

/**
 * Saran lokasi = riwayat perangkat + nilai lokasi dari dokumen 90 hari
 * terakhir. Operator sering memakai nama rak yang sama, jadi ini menghemat
 * ketikan tanpa perlu master lokasi baru di backend.
 */
async function seedLokasiSuggestions() {
  try {
    const rows = await hitungStokApi.getBrowse(daysAgoISO(90), todayISO());
    const fromServer = rows
      .map((row) => (row.Lokasi || "").trim())
      .filter(Boolean);
    suggestions.value = [
      ...new Set([...readLokasiHistory(), ...fromServer]),
    ].slice(0, 12);
  } catch {
    // Saran bersifat opsional; kegagalan di sini tidak menghalangi input.
  }
}

function pickLokasi(value: string) {
  lokasi.value = value;
}

function start() {
  error.value = "";
  if (!gudang.value) {
    error.value = "Pilih gudang terlebih dahulu.";
    return;
  }

  // Mulai dokumen baru berarti membuang baris draft yang belum disimpan.
  // Saat sedang mengubah dokumen tersimpan, yang dibuang adalah perubahannya.
  if (store.active && store.totalItem > 0) {
    const pesan = store.isEditing
      ? `Perubahan pada ${store.nomor} belum disimpan. Mulai dokumen baru dan buang perubahan itu?`
      : `Draft ${store.totalItem} baris masih berjalan. Mulai dokumen baru dan buang draft itu?`;
    if (!window.confirm(pesan)) {
      return;
    }
  }

  store.start({
    tanggal: tanggal.value || todayISO(),
    gudang: gudang.value,
    gudangNama: gudangNama.value,
    lokasi: lokasi.value.trim(),
    penghitung: penghitung.value.trim(),
    nomor: nomor.value,
  });
  toast.info("Dokumen baru dimulai. Tambahkan barang yang dihitung.");
  router.push({ name: "entry" });
}

function continueDraft() {
  router.push({ name: "entry" });
}

function discardDraft() {
  store.clear();
  toast.info("Draft dihapus.");
}
</script>

<template>
  <MobileLayout title="Hitung Stok Baru" back subtitle="Isi header dokumen">
    <section v-if="store.active && store.totalItem > 0" class="card">
      <div class="field" style="gap: 8px">
        <span class="section-title">{{
          store.isEditing ? "Dokumen sedang diubah" : "Draft berjalan"
        }}</span>
        <p class="small">
          {{ store.isEditing ? `${store.nomor} · ` : "" }}{{ store.gudangNama }} ·
          {{ store.lokasi || "-" }} · {{ store.totalItem }} baris
        </p>
        <div style="display: flex; gap: 8px">
          <button class="btn btn-primary" type="button" @click="continueDraft">
            <span class="material-symbols-outlined">play_arrow</span>
            Lanjutkan
          </button>
          <button class="btn btn-danger" type="button" @click="discardDraft">
            {{ store.isEditing ? "Buang perubahan" : "Hapus draft" }}
          </button>
        </div>
      </div>
    </section>

    <section class="card" style="display: flex; flex-direction: column; gap: 12px">
      <span class="section-title">Informasi dokumen</span>

      <div class="field">
        <label for="tanggal">Tanggal hitung</label>
        <DateField id="tanggal" v-model="tanggal" />
      </div>

      <div class="field">
        <label for="nomor">Nomor dokumen</label>
        <input
          id="nomor"
          class="input"
          type="text"
          readonly
          :value="nomor || 'Dibuat otomatis saat disimpan'"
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
        />
      </div>

      <div class="field">
        <label for="lokasi">Lokasi / rak</label>
        <input
          id="lokasi"
          v-model="lokasi"
          class="input"
          type="text"
          placeholder="Mis. RAK DALAM"
          autocomplete="off"
        />
        <div v-if="suggestions.length" class="chips">
          <button
            v-for="s in suggestions"
            :key="s"
            class="chip"
            :class="{ active: s === lokasi }"
            type="button"
            @click="pickLokasi(s)"
          >
            {{ s }}
          </button>
        </div>
      </div>

      <div class="field">
        <label for="penghitung">Penghitung</label>
        <input
          id="penghitung"
          v-model="penghitung"
          class="input"
          type="text"
          placeholder="Nama yang menghitung"
          autocomplete="off"
        />
      </div>
    </section>

    <div v-if="error" class="alert">{{ error }}</div>

    <template #footer>
      <div class="bottom-bar">
        <div class="bar-info">
          <strong>{{ gudangNama || "Gudang belum dipilih" }}</strong>
          <span>{{ lokasi || "Tanpa lokasi" }}</span>
        </div>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!canStart"
          @click="start"
        >
          <span class="material-symbols-outlined">arrow_forward</span>
          Mulai
        </button>
      </div>
    </template>
  </MobileLayout>
</template>
