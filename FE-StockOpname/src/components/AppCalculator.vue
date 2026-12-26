<script setup lang="ts">
/**
 * Kalkulator pop-up stok opname (tema Entri).
 *
 * Dipakai sambil mengisi qty: panel melayang di desktop dan bottom-sheet di
 * mobile, jadi form di belakang tidak perlu ditinggal. Tombol pemicu duduk di
 * header layar Input Barang, lalu panelnya bisa dibuka/ditutup dari sana.
 *
 * Catatan penting:
 * • Tidak memakai `eval`; semua ekspresi dihitung oleh util kalkulator dengan
 *   desimal eksak (BigInt), format Indonesia (ribuan titik, desimal koma).
 * • Panel berada di atas bottom-sheet AppModal (z-index 300 > 60), sehingga
 *   tetap bisa dipakai saat sheet qty & ED sedang terbuka.
 * • Animasi menghormati `prefers-reduced-motion`.
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import {
  SKALA,
  hitungEkspresi,
  keTeksPolos,
  keTeksTampil,
  type Des,
} from "@/utils/kalkulator";

// ══════════════════════════════════════════════════════════════════════════
// State kalkulator
// ══════════════════════════════════════════════════════════════════════════
const open = ref(false);
/** Ekspresi mentah, operator ASCII: + - * / % ( ) — desimal memakai koma */
const expr = ref("");
const hasil = ref<Des | null>(null);
/** True tepat setelah "=" → input berikutnya memulai perhitungan baru */
const baruSelesai = ref(false);
const tersalin = ref(false);
const pesanError = ref("");
/** Penanda getaran animasi display; berubah tiap kali "=" ditekan. */
const denyut = ref(0);
let salinTimer: number | undefined;

const evaluasi = computed(() => {
  if (!expr.value.trim()) return { ok: false as const, pesan: "" };
  try {
    return { ok: true as const, nilai: hitungEkspresi(expr.value) };
  } catch (e) {
    return {
      ok: false as const,
      pesan: e instanceof Error ? e.message : "Ekspresi tidak valid",
    };
  }
});

/** Nilai yang siap disalin (hasil "=" atau evaluasi berjalan). */
const nilaiSiap = computed<Des | null>(() => {
  if (baruSelesai.value) return hasil.value;
  return evaluasi.value.ok ? evaluasi.value.nilai : null;
});

/** Baris utama: ekspresi yang diketik, atau hasil setelah "=". */
const tampilan = computed(() => {
  if (baruSelesai.value && hasil.value !== null) return keTeksTampil(hasil.value);
  if (!expr.value) return "0";
  return expr.value.replace(/\*/g, "\u00d7").replace(/\//g, "\u00f7");
});

/** Baris pratinjau hasil selama mengetik (bukan setelah "="). */
const pratinjau = computed(() => {
  if (baruSelesai.value || !expr.value) return "";
  if (!evaluasi.value.ok) return "";
  // Angka tunggal tanpa operator → sama dengan tampilan, tak perlu pratinjau
  if (!/[+\-*/%()]/.test(expr.value)) return "";
  return `= ${keTeksTampil(evaluasi.value.nilai)}`;
});

/** Kelas ukuran font: angka panjang (mis. 9 desimal) dikecilkan agar utuh. */
const kelasPanjang = computed(() => {
  const n = tampilan.value.length;
  if (n > 24) return "is-xlong";
  if (n > 16) return "is-long";
  return "";
});

// ══════════════════════════════════════════════════════════════════════════
// Aksi input
// ══════════════════════════════════════════════════════════════════════════
/** Setelah "=", input baru harus mulai dari kosong. */
function mulaiBaru(): boolean {
  if (baruSelesai.value) {
    baruSelesai.value = false;
    hasil.value = null;
    return true;
  }
  return false;
}

/** Segmen angka terakhir yang sedang diketik (untuk cek koma/desimal). */
function segmenTerakhir(): string {
  return expr.value.split(/[+\-*/%()]/).pop() ?? "";
}

function digit(d: string) {
  pesanError.value = "";
  if (mulaiBaru()) expr.value = "";
  const segmen = segmenTerakhir();
  if (segmen.includes(",") && (segmen.split(",")[1] ?? "").length >= SKALA) {
    return; // sudah 9 digit desimal
  }
  expr.value += d;
}

function koma() {
  pesanError.value = "";
  if (mulaiBaru()) expr.value = "";
  const akhir = expr.value.slice(-1);
  if (akhir === ")" || akhir === "%") return;
  const segmen = segmenTerakhir();
  if (segmen.includes(",")) return; // satu angka hanya boleh satu koma
  expr.value += segmen === "" ? "0," : ",";
}

function operator(op: "+" | "-" | "*" | "/") {
  pesanError.value = "";

  // Setelah "=", lanjutkan dari hasil (mis. 150 lalu "+" → "150+")
  if (baruSelesai.value && hasil.value !== null) {
    expr.value = keTeksPolos(hasil.value);
    baruSelesai.value = false;
  }

  if (!expr.value) {
    if (op === "-") expr.value = "-"; // negatif di awal
    return;
  }

  // Hanya ada tanda minus (negatif yang belum ada angkanya)
  if (expr.value === "-") {
    expr.value = op === "-" ? "-" : "";
    return;
  }

  const akhir = expr.value.slice(-1);
  if (akhir === "+" || akhir === "-" || akhir === "*" || akhir === "/") {
    expr.value = expr.value.slice(0, -1) + op; // ganti operator terakhir
    return;
  }
  if (akhir === "(") {
    if (op === "-") expr.value += "-";
    return;
  }
  if (akhir === ",") {
    expr.value = expr.value.slice(0, -1) + op;
    return;
  }
  expr.value += op;
}

function persen() {
  pesanError.value = "";
  if (baruSelesai.value) return;
  const akhir = expr.value.slice(-1);
  if (akhir === "" || akhir === "(" || /[+\-*/%]/.test(akhir)) return;
  if (akhir === ",") expr.value = expr.value.slice(0, -1);
  expr.value += "%";
}

function bukaKurung() {
  pesanError.value = "";
  if (mulaiBaru()) expr.value = "";
  const akhir = expr.value.slice(-1);
  // "2(" dibaca 2 × (…)
  if (akhir === ")" || akhir === "%" || /\d/.test(akhir)) expr.value += "*";
  expr.value += "(";
}

function tutupKurung() {
  pesanError.value = "";
  if (baruSelesai.value) return;
  const buka = (expr.value.match(/\(/g) || []).length;
  const tutup = (expr.value.match(/\)/g) || []).length;
  const akhir = expr.value.slice(-1);
  if (buka <= tutup) return;
  if (akhir === "" || /[+\-*/(]/.test(akhir)) return;
  expr.value += ")";
}

function hapusSatu() {
  pesanError.value = "";
  if (baruSelesai.value) {
    // Setelah "=", backspace kembali ke ekspresi asal
    baruSelesai.value = false;
    hasil.value = null;
    return;
  }
  expr.value = expr.value.slice(0, -1);
}

function bersihkan() {
  expr.value = "";
  hasil.value = null;
  baruSelesai.value = false;
  pesanError.value = "";
}

function hitung() {
  if (!expr.value.trim()) return;
  denyut.value += 1;
  const r = evaluasi.value;
  if (!r.ok) {
    pesanError.value = r.pesan;
    baruSelesai.value = false;
    return;
  }
  hasil.value = r.nilai;
  baruSelesai.value = true;
  pesanError.value = "";
}

async function salinHasil() {
  const v = nilaiSiap.value;
  if (v === null) return;
  try {
    await navigator.clipboard.writeText(keTeksPolos(v));
    tersalin.value = true;
    if (salinTimer !== undefined) window.clearTimeout(salinTimer);
    salinTimer = window.setTimeout(() => (tersalin.value = false), 1400);
  } catch {
    pesanError.value = "Gagal menyalin (izin clipboard ditolak browser)";
  }
}

/** Getaran kecil supaya tombol terasa "kena" di HP (kalau didukung). */
function getar(pola = 8) {
  if (typeof navigator.vibrate === "function") navigator.vibrate(pola);
}

function tekan(aksi: () => void, pola = 8) {
  getar(pola);
  aksi();
}

/**
 * Tombol keypad disusun sebagai data supaya bisa diberi animasi masuk
 * berurutan (stagger) tanpa menulis ulang handler satu per satu.
 */
interface TombolKalkulator {
  id: string;
  label?: string;
  icon?: string;
  kelas?: "fn" | "op";
  judul: string;
  aria?: string;
  aksi: () => void;
}

const tombol: TombolKalkulator[] = [
  { id: "c", label: "C", kelas: "fn", judul: "Hapus semua (Delete)", aksi: bersihkan },
  { id: "lp", label: "(", kelas: "fn", judul: "Buka kurung", aksi: bukaKurung },
  { id: "rp", label: ")", kelas: "fn", judul: "Tutup kurung", aksi: tutupKurung },
  {
    id: "bs",
    icon: "backspace",
    kelas: "fn",
    judul: "Hapus satu karakter (Backspace)",
    aria: "Hapus satu karakter",
    aksi: hapusSatu,
  },
  { id: "7", label: "7", judul: "7", aksi: () => digit("7") },
  { id: "8", label: "8", judul: "8", aksi: () => digit("8") },
  { id: "9", label: "9", judul: "9", aksi: () => digit("9") },
  { id: "bagi", label: "÷", kelas: "op", judul: "Bagi", aksi: () => operator("/") },
  { id: "4", label: "4", judul: "4", aksi: () => digit("4") },
  { id: "5", label: "5", judul: "5", aksi: () => digit("5") },
  { id: "6", label: "6", judul: "6", aksi: () => digit("6") },
  { id: "kali", label: "×", kelas: "op", judul: "Kali", aksi: () => operator("*") },
  { id: "1", label: "1", judul: "1", aksi: () => digit("1") },
  { id: "2", label: "2", judul: "2", aksi: () => digit("2") },
  { id: "3", label: "3", judul: "3", aksi: () => digit("3") },
  { id: "kurang", label: "−", kelas: "op", judul: "Kurang", aksi: () => operator("-") },
  { id: "persen", label: "%", judul: "Persen", aksi: persen },
  { id: "0", label: "0", judul: "0", aksi: () => digit("0") },
  { id: "koma", label: ",", judul: "Koma desimal (9 digit)", aksi: koma },
  { id: "tambah", label: "+", kelas: "op", judul: "Tambah", aksi: () => operator("+") },
];

// ══════════════════════════════════════════════════════════════════════════
// Panel: bottom-sheet di mobile, panel mengambang di desktop
// ══════════════════════════════════════════════════════════════════════════
const PANEL_WIDTH = 304;
const EDGE_GAP = 12;
const POSITION_KEY = "opname_kalkulator_pos_v1";
const MOBILE_QUERY = "(max-width: 640px)";

const mobile = ref(false);
const viewport = ref({ width: 0, height: 0 });
const pos = ref({ x: 0, y: 0 });
/** Elemen panel — untuk mengukur tinggi asli saat menjepit posisi desktop. */
const panelEl = ref<HTMLElement | null>(null);

/** Lebar panel mengikuti layar kecil (desktop sempit tetap aman). */
const panelWidth = computed(() =>
  Math.min(PANEL_WIDTH, Math.max(240, viewport.value.width - EDGE_GAP * 2)),
);

function tinggiPanel() {
  return panelEl.value?.offsetHeight || 430;
}

function clampPos(x: number, y: number) {
  const w = viewport.value.width || window.innerWidth;
  const h = viewport.value.height || window.innerHeight;
  const maxX = Math.max(EDGE_GAP, w - panelWidth.value - EDGE_GAP);
  // Panel tidak boleh keluar layar bawah; kalau lebih tinggi dari layar,
  // cukup menempel tepi atas (isinya bisa di-scroll).
  const maxY = Math.max(
    EDGE_GAP,
    h - Math.min(tinggiPanel(), h - EDGE_GAP * 2) - EDGE_GAP,
  );
  return {
    x: Math.min(Math.max(EDGE_GAP, x), maxX),
    y: Math.min(Math.max(EDGE_GAP, y), maxY),
  };
}

/** Gaya pembungkus: posisi absolut hanya dipakai di desktop. */
const shellStyle = computed(() => {
  if (mobile.value) return {};
  return {
    left: `${pos.value.x}px`,
    top: `${pos.value.y}px`,
    width: `${panelWidth.value}px`,
  };
});

/** Gaya panel: transform hanya dipakai saat bottom-sheet digeser ke bawah. */
const panelStyle = computed(() => {
  if (!mobile.value || sheetDragY.value === 0) return {};
  return { transform: `translateY(${sheetDragY.value}px)` };
});

function simpanPosisi() {
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify(pos.value));
  } catch {
    /* storage diblokir → posisi tetap dipakai sampai halaman ditutup */
  }
}

// ── Geser panel desktop ───────────────────────────────────────────────────
interface PanelDragState {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
}
const panelDrag = ref<PanelDragState | null>(null);

function onPanelDown(e: PointerEvent) {
  if (mobile.value) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  // Tombol di bar judul (salin/tutup) jangan memicu drag
  if ((e.target as HTMLElement | null)?.closest?.("button")) return;
  panelDrag.value = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    originX: pos.value.x,
    originY: pos.value.y,
    moved: false,
  };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onPanelMove(e: PointerEvent) {
  const d = panelDrag.value;
  if (!d || d.pointerId !== e.pointerId) return;
  const dx = e.clientX - d.startX;
  const dy = e.clientY - d.startY;
  if (!d.moved && Math.hypot(dx, dy) < 4) return; // klik kecil ≠ geser
  d.moved = true;
  pos.value = clampPos(d.originX + dx, d.originY + dy);
}

function onPanelUp(e: PointerEvent) {
  const d = panelDrag.value;
  if (!d || d.pointerId !== e.pointerId) return;
  if (d.moved) simpanPosisi();
  panelDrag.value = null;
}

// ── Geser bottom-sheet mobile (tarik ke bawah untuk menutup) ─────────────
const sheetDragY = ref(0);
const sheetDrag = ref<{ pointerId: number; startY: number } | null>(null);

function onSheetDown(e: PointerEvent) {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  sheetDrag.value = { pointerId: e.pointerId, startY: e.clientY };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onSheetMove(e: PointerEvent) {
  const d = sheetDrag.value;
  if (!d || d.pointerId !== e.pointerId) return;
  sheetDragY.value = Math.max(0, e.clientY - d.startY);
}

function onSheetUp(e: PointerEvent) {
  const d = sheetDrag.value;
  if (!d || d.pointerId !== e.pointerId) return;
  const tarik = sheetDragY.value;
  sheetDrag.value = null;
  if (tarik > 76) {
    // Lanjutkan tarikan sampai panel keluar layar, baru ditutup. Kalau
    // langsung ditutup, panel sempat berhenti di posisi tarikan terakhir.
    sheetDragY.value = Math.max(tarik, window.innerHeight);
    tutup();
    return;
  }
  sheetDragY.value = 0;
}

// ── Buka/tutup ────────────────────────────────────────────────────────────
function toggle() {
  open.value = !open.value;
}

function buka() {
  open.value = true;
}

function tutup() {
  open.value = false;
}

watch(open, (terbuka) => {
  if (!terbuka) return;
  // Panel baru dibuka: buang sisa tarikan bottom-sheet sebelumnya.
  sheetDragY.value = 0;
  pos.value = clampPos(pos.value.x, pos.value.y);
  // Setelah panel dirender, tinggi aslinya diketahui → jepit ulang.
  void nextTick(() => {
    pos.value = clampPos(pos.value.x, pos.value.y);
  });
});

function syncViewport() {
  viewport.value = { width: window.innerWidth, height: window.innerHeight };
  const sekarangMobile = window.innerWidth <= 640;
  if (sekarangMobile !== mobile.value) {
    mobile.value = sekarangMobile;
    sheetDragY.value = 0;
  }
  pos.value = clampPos(pos.value.x, pos.value.y);
}

// ══════════════════════════════════════════════════════════════════════════
// Keyboard
// ══════════════════════════════════════════════════════════════════════════
/** Aktif selama panel terbuka — tidak perlu klik ke kolom input. */
function onKeydown(e: KeyboardEvent) {
  if (!open.value) return;

  if (e.key === "Escape") {
    e.preventDefault();
    open.value = false;
    return;
  }
  if (e.key === "Tab") return;

  const el = e.target as HTMLElement | null;

  // Jangan bajak ketikan di form lain (input/textarea/select/contenteditable).
  // Panel memang tetap terbuka, tapi angka yang diketik masuk ke form itu.
  if (
    el &&
    !el.closest?.(".calc-panel") &&
    (el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.tagName === "SELECT" ||
      el.isContentEditable)
  ) {
    return;
  }

  // Tombol keypad tidak dibuat fokus (lihat @mousedown.prevent), tapi kalau
  // ada tombol lain di dalam kartu yang sedang fokus, Enter/Spasi biarkan
  // tombol itu yang menangani — jangan dobel aksi.
  if (el?.closest?.(".calc-panel") && (e.key === "Enter" || e.key === " ")) return;

  const k = e.key;

  if (/^[0-9]$/.test(k)) {
    e.preventDefault();
    digit(k);
    return;
  }
  if (k === "," || k === ".") {
    e.preventDefault();
    koma();
    return;
  }
  if (k === "+" || k === "-" || k === "*" || k === "/") {
    e.preventDefault();
    operator(k);
    return;
  }
  if (k === "x" || k === "X") {
    e.preventDefault();
    operator("*");
    return;
  }
  if (k === "%") {
    e.preventDefault();
    persen();
    return;
  }
  if (k === "(") {
    e.preventDefault();
    bukaKurung();
    return;
  }
  if (k === ")") {
    e.preventDefault();
    tutupKurung();
    return;
  }
  if (k === "Enter" || k === "=") {
    e.preventDefault();
    hitung();
    return;
  }
  if (k === "Backspace") {
    e.preventDefault();
    hapusSatu();
    return;
  }
  if (k === "Delete") {
    e.preventDefault();
    bersihkan();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (k === "c" || k === "C")) {
    e.preventDefault();
    void salinHasil();
  }
}

/** Ctrl+Shift+K — buka/tutup kalkulator dari mana saja di layar input. */
function onShortcut(e: KeyboardEvent) {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.shiftKey &&
    (e.key === "K" || e.key === "k")
  ) {
    e.preventDefault();
    toggle();
  }
}

let mq: MediaQueryList | null = null;

onMounted(() => {
  syncViewport();
  mobile.value = window.matchMedia(MOBILE_QUERY).matches;

  // Posisi awal: kanan atas, tepat di bawah app-bar
  pos.value = clampPos(window.innerWidth - panelWidth.value - 24, 76);

  // Pulihkan posisi terakhir bila ada
  try {
    const tersimpan = localStorage.getItem(POSITION_KEY);
    if (tersimpan) {
      const p = JSON.parse(tersimpan);
      if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) {
        pos.value = clampPos(p.x, p.y);
      }
    }
  } catch {
    /* localStorage bisa diblokir / isinya rusak — pakai posisi default */
  }

  mq = window.matchMedia(MOBILE_QUERY);
  mq.addEventListener("change", syncViewport);
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("keydown", onShortcut);
  window.addEventListener("resize", syncViewport);
});

onBeforeUnmount(() => {
  mq?.removeEventListener("change", syncViewport);
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("keydown", onShortcut);
  window.removeEventListener("resize", syncViewport);
  if (salinTimer !== undefined) window.clearTimeout(salinTimer);
});

defineExpose({ buka, tutup, toggle, terbuka: computed(() => open.value) });
</script>

<template>
  <!-- Tombol pemicu di header (jejer dengan tombol aksi layar lainnya) -->
  <button
    class="hdr-btn calc-trigger"
    :class="{ 'is-open': open }"
    type="button"
    aria-label="Kalkulator"
    :aria-expanded="open"
    :title="
      open
        ? 'Tutup kalkulator (Esc)'
        : 'Buka kalkulator — bisa diketik langsung (Ctrl+Shift+K)'
    "
    @click="toggle"
  >
    <span class="material-symbols-outlined calc-trigger-icon">calculate</span>
  </button>

  <Teleport to="body">
    <Transition name="calc-fade">
      <div
        v-if="open && mobile"
        class="calc-backdrop"
        aria-hidden="true"
        @click="tutup"
      />
    </Transition>

    <Transition :name="mobile ? 'calc-sheet' : 'calc-pop'">
      <div
        v-if="open"
        class="calc-shell"
        :class="{ 'is-mobile': mobile }"
        :style="shellStyle"
      >
        <div
          ref="panelEl"
          class="calc-panel"
          :class="{
            'is-mobile': mobile,
            'is-dragging': !!panelDrag,
            'is-sheet-dragging': !!sheetDrag,
          }"
          :style="panelStyle"
          role="dialog"
          aria-modal="true"
          aria-label="Kalkulator"
        >
          <span class="calc-accent" aria-hidden="true" />

          <!-- Tuas geser bottom-sheet: tarik ke bawah untuk menutup -->
          <div
            v-if="mobile"
            class="calc-grip-bar"
            title="Tarik ke bawah untuk menutup"
            @pointerdown="onSheetDown"
            @pointermove="onSheetMove"
            @pointerup="onSheetUp"
            @pointercancel="onSheetUp"
          >
            <span />
          </div>

          <!-- Bar judul = area geser panel (desktop) -->
          <div
            class="calc-bar"
            :class="{ 'is-mobile': mobile }"
            :title="mobile ? undefined : 'Geser untuk memindahkan'"
            @pointerdown="onPanelDown"
            @pointermove="onPanelMove"
            @pointerup="onPanelUp"
            @pointercancel="onPanelUp"
          >
            <span
              v-if="!mobile"
              class="material-symbols-outlined calc-grip"
              aria-hidden="true"
            >
              drag_indicator
            </span>
            <span class="calc-bar-title">Kalkulator</span>

            <button
              class="calc-hbtn"
              type="button"
              :disabled="nilaiSiap === null"
              :title="tersalin ? 'Tersalin' : 'Salin hasil (Ctrl+C)'"
              :aria-label="tersalin ? 'Hasil tersalin' : 'Salin hasil'"
              @click="salinHasil"
            >
              <span class="material-symbols-outlined">
                {{ tersalin ? "check" : "content_copy" }}
              </span>
            </button>
            <button
              class="calc-hbtn calc-close"
              type="button"
              title="Tutup (Esc)"
              aria-label="Tutup kalkulator"
              @click="tutup"
            >
              <span class="material-symbols-outlined">close</span>
            </button>
          </div>

          <!-- Display -->
          <div
            :key="denyut"
            class="calc-display"
            :class="{ 'is-error': !!pesanError }"
          >
            <div class="calc-expr" :class="kelasPanjang" :title="tampilan">
              {{ tampilan }}
            </div>
            <div v-if="pesanError" class="calc-error">{{ pesanError }}</div>
            <div v-else-if="pratinjau" class="calc-preview" :title="pratinjau">
              {{ pratinjau }}
            </div>
          </div>

          <!-- Keypad: 4 kolom. @mousedown.prevent → tombol tidak mengambil
               fokus, jadi keyboard selalu masuk ke handler global. -->
          <div class="calc-keys" @mousedown.prevent>
            <button
              v-for="(t, i) in tombol"
              :key="t.id"
              class="calc-key"
              :class="t.kelas"
              :style="{ '--i': i }"
              type="button"
              :title="t.judul"
              :aria-label="t.aria || t.label || t.judul"
              @click="tekan(t.aksi)"
            >
              <span v-if="t.icon" class="material-symbols-outlined">
                {{ t.icon }}
              </span>
              <template v-else>{{ t.label }}</template>
            </button>

            <button
              class="calc-key eq"
              type="button"
              title="Hitung (Enter)"
              @click="tekan(hitung, 18)"
            >
              =
            </button>
          </div>

          <div class="calc-hint">
            <template v-if="mobile">
              <span>Ketuk di luar atau tarik tuas ke bawah untuk menutup.</span>
            </template>
            <template v-else>
              <span><kbd>0-9</kbd> <kbd>+ - * /</kbd> <kbd>%</kbd> <kbd>( )</kbd></span>
              <span><kbd>Enter</kbd> hitung · <kbd>Esc</kbd> tutup · geser bar judul untuk pindah</span>
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* ── Tombol pemicu di header ─────────────────────────────────────────── */
.calc-trigger {
  position: relative;
}

.calc-trigger-icon {
  font-size: 22px;
  transition:
    transform 0.42s cubic-bezier(0.2, 1.4, 0.4, 1),
    filter 0.25s ease;
}

.calc-trigger.is-open {
  background: rgba(255, 255, 255, 0.26) !important;
}

.calc-trigger.is-open .calc-trigger-icon {
  transform: rotate(180deg) scale(1.08);
  filter: drop-shadow(0 0 6px rgba(255, 255, 255, 0.65));
}

.calc-trigger::after {
  content: "";
  position: absolute;
  inset: -2px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.55);
  opacity: 0;
  transform: scale(0.7);
  pointer-events: none;
}

.calc-trigger.is-open::after {
  animation: calc-ripple 0.7s ease-out;
}

@keyframes calc-ripple {
  from {
    opacity: 0.85;
    transform: scale(0.7);
  }
  to {
    opacity: 0;
    transform: scale(1.55);
  }
}

/* ── Latar gelap (hanya mobile) ──────────────────────────────────────── */
.calc-backdrop {
  position: fixed;
  inset: 0;
  z-index: 299;
  background:
    radial-gradient(
      120% 80% at 50% 100%,
      rgba(42, 85, 208, 0.28) 0%,
      transparent 62%
    ),
    rgba(10, 20, 40, 0.46);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
}

.calc-fade-enter-active,
.calc-fade-leave-active {
  transition: opacity 0.2s ease;
}
.calc-fade-enter-from,
.calc-fade-leave-to {
  opacity: 0;
}

/* ── Pembungkus panel ────────────────────────────────────────────────── */
.calc-shell {
  position: fixed;
  z-index: 300;
}

.calc-shell.is-mobile {
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  justify-content: center;
}

.calc-panel {
  position: relative;
  width: 100%;
  max-height: calc(100dvh - 24px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 12px 12px;
  border: 1px solid var(--c-border);
  border-radius: 16px;
  background: var(--c-white);
  box-shadow:
    0 30px 60px -20px rgba(15, 26, 46, 0.5),
    0 2px 6px rgba(15, 26, 46, 0.08);
  user-select: none;
  -webkit-user-select: none;
  transition: transform 0.3s cubic-bezier(0.2, 1.25, 0.36, 1);
}

.calc-panel.is-mobile {
  width: min(520px, 100%);
  max-height: min(88dvh, 720px);
  padding: 0 14px calc(14px + var(--safe-bottom));
  border-radius: 22px 22px 0 0;
  border-bottom: 0;
  box-shadow:
    0 -18px 50px rgba(15, 26, 46, 0.32),
    0 -2px 0 rgba(255, 255, 255, 0.5) inset;
}

.calc-panel.is-dragging {
  box-shadow: 0 34px 66px -18px rgba(15, 26, 46, 0.58);
}

.calc-panel.is-sheet-dragging {
  transition: none !important;
}

/* Garis aksen tema Entri dengan kilau tipis. */
.calc-accent {
  position: absolute;
  top: 0;
  left: 18px;
  right: 18px;
  height: 3px;
  overflow: hidden;
  border-radius: 0 0 999px 999px;
  background: linear-gradient(90deg, #ea580c 0%, #f97316 38%, #0ea5e9 100%);
}

.calc-accent::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(
    100deg,
    transparent 20%,
    rgba(255, 255, 255, 0.9) 50%,
    transparent 80%
  );
  transform: translateX(-100%);
  animation: calc-shimmer 3.2s ease-in-out infinite;
}

@keyframes calc-shimmer {
  0%,
  55% {
    transform: translateX(-100%);
  }
  85%,
  100% {
    transform: translateX(100%);
  }
}

/* ── Animasi buka/tutup ──────────────────────────────────────────────── */
.calc-pop-enter-active {
  transition:
    opacity 0.18s ease,
    transform 0.3s cubic-bezier(0.2, 1.35, 0.36, 1);
}
.calc-pop-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.14s ease;
}
.calc-pop-enter-from {
  opacity: 0;
  transform: scale(0.9) translateY(10px);
}
.calc-pop-leave-to {
  opacity: 0;
  transform: scale(0.96) translateY(4px);
}

.calc-sheet-enter-active {
  transition:
    transform 0.36s cubic-bezier(0.22, 1.2, 0.36, 1),
    opacity 0.2s ease;
}
.calc-sheet-leave-active {
  transition:
    transform 0.2s ease-in,
    opacity 0.16s ease;
}
.calc-sheet-enter-from {
  opacity: 0.5;
  transform: translateY(104%);
}
.calc-sheet-leave-to {
  opacity: 0;
  transform: translateY(104%);
}

/* ── Tuas bottom-sheet ───────────────────────────────────────────────── */
.calc-grip-bar {
  display: flex;
  justify-content: center;
  padding: 10px 0 4px;
  cursor: grab;
  touch-action: none;
}

.calc-grip-bar span {
  width: 44px;
  height: 5px;
  border-radius: 999px;
  background: var(--c-border);
  transition: background 0.2s ease, width 0.2s ease;
}

.calc-grip-bar:active span {
  width: 56px;
  background: var(--c-primary-light);
}

/* ── Bar judul ───────────────────────────────────────────────────────── */
.calc-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 -12px 8px;
  padding: 8px 8px 8px 6px;
  border-bottom: 1px solid var(--c-surface);
  cursor: grab;
  touch-action: none;
}

.calc-bar.is-mobile {
  margin: 0 -14px 8px;
  padding: 2px 8px 8px 10px;
  cursor: default;
}

.calc-panel.is-dragging .calc-bar {
  cursor: grabbing;
}

.calc-grip {
  flex-shrink: 0;
  font-size: 18px;
  color: var(--c-border);
}

.calc-bar-title {
  flex: 1;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--c-muted);
}

.calc-hbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition:
    background 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.calc-hbtn .material-symbols-outlined {
  font-size: 18px;
}

.calc-hbtn:hover:not(:disabled) {
  background: var(--c-primary-soft);
  color: var(--c-primary);
}

.calc-hbtn:active:not(:disabled) {
  transform: scale(0.9);
}

.calc-hbtn:disabled {
  opacity: 0.35;
  cursor: default;
}

.calc-close:hover {
  background: rgba(220, 38, 38, 0.1);
  color: var(--c-danger);
}

/* ── Display ─────────────────────────────────────────────────────────── */
.calc-display {
  padding: 10px 12px 12px;
  margin-bottom: 10px;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: linear-gradient(160deg, #f8fafc 0%, #eef4ff 100%);
  animation: calc-result-pop 0.32s cubic-bezier(0.2, 1.3, 0.36, 1);
}

.calc-display.is-error {
  border-color: rgba(220, 38, 38, 0.45);
  animation: calc-shake 0.32s ease;
}

@keyframes calc-result-pop {
  0% {
    transform: scale(1);
  }
  38% {
    transform: scale(1.035);
  }
  100% {
    transform: scale(1);
  }
}

@keyframes calc-shake {
  0%,
  100% {
    transform: translateX(0);
  }
  22% {
    transform: translateX(-5px);
  }
  46% {
    transform: translateX(4px);
  }
  70% {
    transform: translateX(-3px);
  }
  88% {
    transform: translateX(2px);
  }
}

.calc-expr {
  font-size: 24px;
  font-weight: 800;
  color: var(--c-text);
  text-align: right;
  line-height: 1.22;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Angka panjang (sampai 9 desimal) tetap terbaca utuh */
.calc-expr.is-long {
  font-size: 20px;
}
.calc-expr.is-xlong {
  font-size: 16px;
}

.calc-preview {
  margin-top: 1px;
  text-align: right;
  font-size: 12px;
  font-weight: 700;
  color: var(--c-primary);
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.calc-error {
  margin-top: 2px;
  text-align: right;
  font-size: 11px;
  font-weight: 600;
  color: var(--c-danger);
}

/* ── Keypad ──────────────────────────────────────────────────────────── */
.calc-keys {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 7px;
}

.calc-key {
  height: 42px;
  border: 1px solid var(--c-border);
  border-radius: 10px;
  background: var(--c-white);
  color: var(--c-text);
  font-size: 16px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition:
    transform 0.12s ease,
    background 0.12s ease,
    border-color 0.12s ease,
    box-shadow 0.12s ease;
  animation: calc-key-in 0.34s cubic-bezier(0.2, 1.3, 0.36, 1) both;
  animation-delay: calc(var(--i) * 13ms + 40ms);
}

.calc-key .material-symbols-outlined {
  font-size: 20px;
}

.calc-key:hover {
  background: var(--c-surface);
}

.calc-key:active {
  transform: scale(0.93);
  background: var(--c-primary-soft);
  border-color: var(--c-primary-border-soft);
  box-shadow: 0 0 0 3px var(--c-focus-ring);
}

@keyframes calc-key-in {
  from {
    opacity: 0;
    transform: translateY(9px) scale(0.94);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.calc-key.fn {
  background: var(--c-surface);
  color: var(--c-muted);
  font-size: 13px;
}

.calc-key.op {
  background: var(--c-primary-soft);
  border-color: var(--c-primary-border-soft);
  color: var(--c-primary-dark);
  font-size: 18px;
}

.calc-key.eq {
  grid-column: span 4;
  height: 46px;
  margin-top: 1px;
  border-color: var(--c-primary-dark);
  background: linear-gradient(135deg, #2a55d0 0%, #1e40af 100%);
  color: #fff;
  font-size: 20px;
  font-weight: 800;
  box-shadow: 0 6px 16px rgba(30, 64, 175, 0.28);
}

.calc-key.eq:hover {
  background: linear-gradient(135deg, #3560dd 0%, #2448b8 100%);
}

.calc-key.eq:active {
  box-shadow: 0 2px 8px rgba(30, 64, 175, 0.35);
}

/* ── Petunjuk ────────────────────────────────────────────────────────── */
.calc-hint {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 9px;
  padding-top: 8px;
  border-top: 1px solid var(--c-surface);
  font-size: 9px;
  line-height: 1.5;
  color: var(--c-muted);
}

.calc-hint kbd {
  display: inline-block;
  padding: 0 3px;
  border: 1px solid var(--c-border);
  border-bottom-width: 2px;
  border-radius: 3px;
  background: var(--c-surface);
  font-family: inherit;
  font-size: 9px;
  font-weight: 700;
  color: var(--c-muted);
}

/* ── Sentuhan mobile ─────────────────────────────────────────────────── */
@media (max-width: 640px) {
  .calc-key {
    height: 48px;
    font-size: 18px;
  }

  .calc-key.eq {
    height: 50px;
  }

  .calc-expr {
    font-size: 27px;
  }

  .calc-expr.is-long {
    font-size: 22px;
  }

  .calc-expr.is-xlong {
    font-size: 18px;
  }

  .calc-preview {
    font-size: 13px;
  }

  .calc-hbtn {
    width: 38px;
    height: 38px;
  }
}

/* Hormati preferensi pengguna yang tidak ingin animasi. */
@media (prefers-reduced-motion: reduce) {
  .calc-trigger-icon,
  .calc-trigger.is-open .calc-trigger-icon,
  .calc-accent::after,
  .calc-display,
  .calc-key,
  .calc-hbtn,
  .calc-grip-bar span {
    animation: none !important;
    transition: none !important;
  }

  .calc-pop-enter-active,
  .calc-pop-leave-active,
  .calc-sheet-enter-active,
  .calc-sheet-leave-active,
  .calc-fade-enter-active,
  .calc-fade-leave-active {
    transition-duration: 0.01ms !important;
  }

  .calc-pop-enter-from,
  .calc-pop-leave-to {
    transform: none;
  }
}
</style>
