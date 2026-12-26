<script setup lang="ts">
/**
 * Kontrol tanggal yang ramah dipakai semua layar.
 *
 * Nilai tetap YYYY-MM-DD seperti input date biasa, tetapi yang tampil
 * dd/mm/yyyy dengan ikon kalender. Ketuk untuk membuka kalender kecil milik
 * aplikasi sendiri, jadi bentuknya sama di semua perangkat.
 *
 * Panel kalender dipasang lewat Teleport dan posisinya dihitung, supaya tidak
 * terpotong saat dipakai di dalam sheet yang bisa di-scroll.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = withDefaults(
  defineProps<{
    modelValue: string;
    id?: string;
    disabled?: boolean;
    /** Versi kecil untuk baris filter dua kolom. */
    compact?: boolean;
    placeholder?: string;
    ariaLabel?: string;
    /** Tampilkan tombol "Kosongkan" (mis. ED opsional). */
    clearable?: boolean;
  }>(),
  {
    id: undefined,
    disabled: false,
    compact: false,
    placeholder: "Pilih tanggal",
    ariaLabel: undefined,
    clearable: false,
  },
);

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const BULAN = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];
const HARI = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

/** Perkiraan tinggi panel untuk menentukan arah buka. */
const TINGGI_PANEL = 348;

const pad = (n: number) => String(n).padStart(2, "0");

const isoDari = (tahun: number, bulan: number, tgl: number) => {
  const d = new Date(tahun, bulan, tgl);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const tahunIni = new Date().getFullYear();
const hariIni = isoDari(
  tahunIni,
  new Date().getMonth(),
  new Date().getDate(),
);

type ModePanel = "hari" | "bulan" | "tahun";

const JML_TAHUN = 16;

const open = ref(false);
const rootRef = ref<HTMLElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const posisi = ref({ left: 0, top: 0, width: 320 });
const mode = ref<ModePanel>("hari");
const tahunMulai = ref(new Date().getFullYear() - 4);

const panel = ref({
  tahun: new Date().getFullYear(),
  bulan: new Date().getMonth(),
});

const tampil = computed(() => {
  const iso = String(props.modelValue || "").slice(0, 10);
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return "";
  return `${d}/${m}/${y}`;
});

const daftarTahun = computed(() =>
  Array.from({ length: JML_TAHUN }, (_, i) => tahunMulai.value + i),
);
const labelRentangTahun = computed(
  () => `${tahunMulai.value}–${tahunMulai.value + JML_TAHUN - 1}`,
);
const labelKiri = computed(() => {
  if (mode.value === "tahun") return "Rentang tahun sebelumnya";
  if (mode.value === "bulan") return "Tahun sebelumnya";
  return "Bulan sebelumnya";
});
const labelKanan = computed(() => {
  if (mode.value === "tahun") return "Rentang tahun berikutnya";
  if (mode.value === "bulan") return "Tahun berikutnya";
  return "Bulan berikutnya";
});

/** Sel kalender 6 minggu penuh, mulai Senin. */
const sel = computed(() => {
  const { tahun, bulan } = panel.value;
  const offset = (new Date(tahun, bulan, 1).getDay() + 6) % 7;
  const jumlah = new Date(tahun, bulan + 1, 0).getDate();
  const selSebelum = new Date(tahun, bulan, 0).getDate();
  const hasil: { tgl: number; iso: string; bulanIni: boolean }[] = [];

  for (let i = offset - 1; i >= 0; i--) {
    const tgl = selSebelum - i;
    hasil.push({ tgl, iso: isoDari(tahun, bulan - 1, tgl), bulanIni: false });
  }
  for (let tgl = 1; tgl <= jumlah; tgl++) {
    hasil.push({ tgl, iso: isoDari(tahun, bulan, tgl), bulanIni: true });
  }
  while (hasil.length % 7 || hasil.length < 35) {
    const tgl = hasil.length - (offset + jumlah) + 1;
    hasil.push({ tgl, iso: isoDari(tahun, bulan + 1, tgl), bulanIni: false });
  }
  return hasil;
});

function siapkanPanel() {
  const iso = String(props.modelValue || "").slice(0, 10);
  const [y, m] = iso.split("-").map(Number);
  if (y && m) panel.value = { tahun: y, bulan: m - 1 };
  else {
    const now = new Date();
    panel.value = { tahun: now.getFullYear(), bulan: now.getMonth() };
  }
  mode.value = "hari";
  tahunMulai.value = panel.value.tahun - 4;
}

/** Tempatkan panel di dekat kolom, tetap di dalam layar. */
function tempatkan() {
  const el = rootRef.value;
  if (!el) return;

  const kotak = el.getBoundingClientRect();
  const lebar = Math.min(320, window.innerWidth - 24);
  const kiri = Math.min(
    Math.max(kotak.left, 12),
    Math.max(12, window.innerWidth - 12 - lebar),
  );

  let atas = kotak.bottom + 6;
  if (
    atas + TINGGI_PANEL > window.innerHeight - 8 &&
    kotak.top - TINGGI_PANEL - 6 > 8
  ) {
    atas = kotak.top - TINGGI_PANEL - 6;
  }

  posisi.value = { left: kiri, top: Math.max(8, atas), width: lebar };
}

function toggle() {
  if (props.disabled) return;
  if (open.value) {
    open.value = false;
    return;
  }
  siapkanPanel();
  tempatkan();
  open.value = true;
}

function geser(arah: number) {
  const d = new Date(panel.value.tahun, panel.value.bulan + arah, 1);
  panel.value = { tahun: d.getFullYear(), bulan: d.getMonth() };
}

function geserHalaman(arah: number) {
  if (mode.value === "hari") {
    geser(arah);
  } else if (mode.value === "bulan") {
    panel.value = { ...panel.value, tahun: panel.value.tahun + arah };
  } else {
    tahunMulai.value += arah * JML_TAHUN;
  }
}

function bukaMode(m: ModePanel) {
  if (m === "tahun") tahunMulai.value = panel.value.tahun - 4;
  mode.value = m;
}

function pilihBulan(bulan: number) {
  panel.value = { ...panel.value, bulan };
  mode.value = "hari";
}

function pilihTahun(tahun: number) {
  panel.value = { ...panel.value, tahun };
  mode.value = "hari";
}

function pilih(iso: string) {
  emit("update:modelValue", iso);
  open.value = false;
}

function kosongkan() {
  emit("update:modelValue", "");
  open.value = false;
}

function onDocClick(e: MouseEvent) {
  if (!open.value) return;
  const target = e.target as Node;
  if (rootRef.value?.contains(target) || panelRef.value?.contains(target)) return;
  open.value = false;
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && open.value) open.value = false;
}

/** Panel mengikuti kolomnya saat di-scroll; menutup bila kolom keluar layar. */
function onScroll() {
  if (!open.value) return;
  const kotak = rootRef.value?.getBoundingClientRect();
  if (!kotak || kotak.bottom < 0 || kotak.top > window.innerHeight) {
    open.value = false;
    return;
  }
  tempatkan();
}

onMounted(() => {
  document.addEventListener("click", onDocClick, true);
  window.addEventListener("keydown", onKey);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);
});

onBeforeUnmount(() => {
  document.removeEventListener("click", onDocClick, true);
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("scroll", onScroll, true);
  window.removeEventListener("resize", onScroll);
});

watch(
  () => props.disabled,
  (mati) => {
    if (mati) open.value = false;
  },
);
</script>

<template>
  <div ref="rootRef" class="date-field-wrap" :class="{ 'is-compact': compact }">
    <button
      :id="id"
      class="date-field"
      :class="{
        'is-open': open,
        'has-value': !!tampil,
        'is-disabled': disabled,
      }"
      type="button"
      :disabled="disabled"
      :aria-expanded="open"
      :aria-label="ariaLabel || undefined"
      aria-haspopup="dialog"
      @click="toggle"
    >
      <span class="date-glyph" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <rect x="3.4" y="4.8" width="17.2" height="15.6" rx="4" />
          <path d="M8 3.2v3.2M16 3.2v3.2M3.4 10h17.2" />
        </svg>
      </span>

      <span class="date-text" :class="{ 'is-empty': !tampil }">
        {{ tampil || placeholder }}
      </span>

      <span
        v-if="!compact"
        class="material-symbols-outlined date-chevron"
        :class="{ 'is-open': open }"
        aria-hidden="true"
      >
        expand_more
      </span>
    </button>

    <Teleport to="body">
      <Transition name="picker-drop">
        <div
          v-if="open"
          ref="panelRef"
          class="date-panel"
          role="dialog"
          aria-label="Pilih tanggal"
          :style="{
            left: `${posisi.left}px`,
            top: `${posisi.top}px`,
            width: `${posisi.width}px`,
          }"
        >
          <div class="date-panel-head">
            <button
              type="button"
              class="date-nav"
              :aria-label="labelKiri"
              @click="geserHalaman(-1)"
            >
              <span class="material-symbols-outlined">arrow_back</span>
            </button>

            <div class="date-panel-title">
              <template v-if="mode === 'hari'">
                <button
                  type="button"
                  class="date-title-btn"
                  aria-label="Pilih bulan"
                  @click="bukaMode('bulan')"
                >
                  {{ BULAN[panel.bulan] }}
                  <span class="material-symbols-outlined" aria-hidden="true">
                    expand_more
                  </span>
                </button>
                <button
                  type="button"
                  class="date-title-btn"
                  aria-label="Pilih tahun"
                  @click="bukaMode('tahun')"
                >
                  {{ panel.tahun }}
                  <span class="material-symbols-outlined" aria-hidden="true">
                    expand_more
                  </span>
                </button>
              </template>
              <button
                v-else-if="mode === 'bulan'"
                type="button"
                class="date-title-btn"
                aria-label="Pilih tahun"
                @click="bukaMode('tahun')"
              >
                {{ panel.tahun }}
                <span class="material-symbols-outlined" aria-hidden="true">
                  expand_more
                </span>
              </button>
              <span v-else class="date-panel-range">{{ labelRentangTahun }}</span>
            </div>

            <button
              type="button"
              class="date-nav"
              :aria-label="labelKanan"
              @click="geserHalaman(1)"
            >
              <span class="material-symbols-outlined">arrow_forward</span>
            </button>
          </div>

          <template v-if="mode === 'hari'">
            <div class="date-week" aria-hidden="true">
              <span v-for="h in HARI" :key="h">{{ h }}</span>
            </div>

            <div class="date-grid">
              <button
                v-for="c in sel"
                :key="c.iso + c.bulanIni"
                class="date-day"
                :class="{
                  'is-out': !c.bulanIni,
                  'is-today': c.iso === hariIni,
                  'is-selected': c.iso === String(modelValue).slice(0, 10),
                }"
                type="button"
                :aria-selected="c.iso === String(modelValue).slice(0, 10)"
                @click="pilih(c.iso)"
              >
                {{ c.tgl }}
              </button>
            </div>
          </template>

          <div v-else-if="mode === 'bulan'" class="date-options is-month">
            <button
              v-for="(nama, i) in BULAN"
              :key="nama"
              type="button"
              class="date-option"
              :class="{ 'is-active': i === panel.bulan }"
              :aria-pressed="i === panel.bulan"
              @click="pilihBulan(i)"
            >
              {{ nama }}
            </button>
          </div>

          <div v-else class="date-options is-year">
            <button
              v-for="tahun in daftarTahun"
              :key="tahun"
              type="button"
              class="date-option"
              :class="{
                'is-active': tahun === panel.tahun,
                'is-today': tahun === tahunIni && tahun !== panel.tahun,
              }"
              :aria-pressed="tahun === panel.tahun"
              @click="pilihTahun(tahun)"
            >
              {{ tahun }}
            </button>
          </div>

          <div class="date-panel-foot">
            <button type="button" class="chip chip-sm" @click="pilih(hariIni)">
              Hari ini
            </button>
            <button
              v-if="clearable && modelValue"
              type="button"
              class="chip chip-sm"
              @click="kosongkan"
            >
              Kosongkan
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
