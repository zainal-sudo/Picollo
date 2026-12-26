<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import AppModal from "@/components/AppModal.vue";
import AppCalculator from "@/components/AppCalculator.vue";
import MicButton from "@/components/MicButton.vue";
import DateField from "@/components/DateField.vue";
import {
  hitungStokFormApi,
  type HitungStokBatchRincian,
  type HitungStokSkuOption,
  type VoiceTebakan,
} from "@/api/hitungStokFormApi";
import { isAuthExpiredError } from "@/api/axios";
import { useOpnameStore } from "@/stores/opnameStore";
import { useAuthStore } from "@/stores/authStore";
import { useSpeech } from "@/composables/useSpeech";
import { parseSpokenEntry } from "@/composables/useVoiceEntry";
import { kandidatPencarian, rapikanUcapan } from "@/utils/voiceSearch";
import { pushLokasiHistory } from "@/utils/lokasi";
import { formatTanggal, isNoExpired, expiredOrZero } from "@/utils/date";

const router = useRouter();
const toast = useToast();
const store = useOpnameStore();
const auth = useAuthStore();

/**
 * Stok sistem dan rincian batch hanya untuk user Finance. Role dicek lewat kode
 * maupun nama, sama seperti pengecekan di server, supaya tombol tidak tampil
 * untuk Piutang atau Gudang.
 */
const isFinance = computed(() => {
  const kode = String(auth.user?.kode || "").trim().toUpperCase();
  const nama = String(auth.user?.nama || "").trim().toUpperCase();
  return kode === "FINANCE" || nama === "FINANCE";
});
const tampilStok = computed(() => isFinance.value);

/** Pegangan ke komponen kalkulator untuk tombol pintas di sheet qty. */
const kalkulatorRef = ref<InstanceType<typeof AppCalculator> | null>(null);

function bukaKalkulator() {
  kalkulatorRef.value?.buka();
}

// Judul mengikuti mode: dokumen baru atau pembaruan dokumen tersimpan.
const judulLayar = computed(() =>
  store.isEditing ? "Ubah Hitung Stok" : "Input Barang",
);
const subjudulLayar = computed(() =>
  store.isEditing
    ? `${store.nomor} · ${store.gudangNama}`
    : `${store.gudangNama} · ${store.lokasi || "Tanpa lokasi"}`,
);

/* ── Pencarian barang ─────────────────────────────────────────────── */
const query = ref("");
const results = ref<HitungStokSkuOption[]>([]);
const searching = ref(false);
const queryError = ref("");
const hasilSuara = ref<{ teks: string; alternatif: string[] } | null>(null);
// Hasil sementara mesin suara. Hanya ditampilkan, tidak dipakai mencari, supaya
// ejaan antara ("dkvic") tidak sempat menimpa hasil final ("di kafe").
const mendengar = ref("");
let interimSuara = "";
const dibaca = ref<{ asli: string; pakai: string; suara: boolean } | null>(null);
// Teks yang benar-benar didengar mesin suara. Selalu ditampilkan, supaya
// operator tahu mik menangkap "love" padahal maksudnya "earloop".
const didengar = ref<string | null>(null);
const mirip = ref(false);
// Barang yang menurut mesin suara mungkin dimaksud. Tampil sebagai chip dan
// tidak pernah dipilih otomatis.
const saranBarang = ref<HitungStokSkuOption[]>([]);
// Tebakan dari server untuk pencarian suara ini. Disimpan terpisah karena
// baris hasil tetap tampil walau catatannya sudah tidak perlu diulang.
const tebakan = ref<VoiceTebakan | null>(null);
// Ucapan suara yang sedang dicari. Dipakai untuk menyimpan koreksi saat
// operator memilih barang yang tidak cocok harfiah dengan ucapannya.
const suaraUcapan = ref<string | null>(null);
// Ucapan yang hasilnya kosong atau belum yakin. Disimpan sebentar supaya kalau
// operator menemukan barangnya lewat ketikan, pilihan itu tetap mengajari
// pencarian suara berikutnya.
const ucapanTertunda = ref<{ teks: string; waktu: number } | null>(null);
const UCAPAN_TERTUNDA_MS = 120_000;
let searchTimer: number | undefined;
// Pencarian lama yang selesai belakangan tidak boleh menimpa hasil terbaru.
let urutCari = 0;

/* ── Uji bahasa mesin suara ──────────────────────────────────────────── */
// ?voice=en memaksa en-US, ?voice=id kembali ke id-ID, ?voice=1 menampilkan
// rekap, ?voice=0 menghapus semua pengaturan uji. Disimpan di perangkat supaya
// uji di HP tidak perlu ubah kode.
const KUNCI_BAHASA = "bsm_voice_lang";
const KUNCI_REKAP = "bsm_voice_rekap";
const KUNCI_STAT = "bsm_voice_stat";

type StatSuara = { lang: string; ucapan: string; hasil: number; waktu: number };

function bacaUjiSuara() {
  const param = new URLSearchParams(window.location.search).get("voice");
  if (param === "0") {
    localStorage.removeItem(KUNCI_BAHASA);
    localStorage.removeItem(KUNCI_REKAP);
    localStorage.removeItem(KUNCI_STAT);
  }
  const lang =
    param === "en"
      ? "en-US"
      : param === "id"
        ? "id-ID"
        : localStorage.getItem(KUNCI_BAHASA) || "id-ID";
  const rekap =
    param === "1" ||
    (param !== "0" && localStorage.getItem(KUNCI_REKAP) === "1");
  if (param === "en" || param === "id") localStorage.setItem(KUNCI_BAHASA, lang);
  if (param === "1") localStorage.setItem(KUNCI_REKAP, "1");
  return { lang, rekap };
}

const ujiSuara = bacaUjiSuara();

function bacaStatSuara(): StatSuara[] {
  try {
    const data = JSON.parse(localStorage.getItem(KUNCI_STAT) || "[]");
    return Array.isArray(data) ? data.slice(-100) : [];
  } catch {
    return [];
  }
}

const statSuara = ref<StatSuara[]>(bacaStatSuara());

/** Rekap per bahasa: berapa ucapan yang menghasilkan barang dengan kata utuh. */
const ringkasStat = computed(() => {
  const per = new Map<string, { total: number; kena: number }>();
  for (const row of statSuara.value) {
    const isi = per.get(row.lang) || { total: 0, kena: 0 };
    isi.total += 1;
    if (row.hasil > 0) isi.kena += 1;
    per.set(row.lang, isi);
  }
  return [...per.entries()]
    .map(([lang, isi]) => `${lang} ${isi.kena}/${isi.total}`)
    .join(" · ");
});

function catatStatSuara(ucapan: string, hasil: number) {
  const data = [
    ...statSuara.value,
    { lang: ujiSuara.lang, ucapan, hasil, waktu: Date.now() },
  ].slice(-100);
  statSuara.value = data;
  try {
    localStorage.setItem(KUNCI_STAT, JSON.stringify(data));
  } catch {
    // Rekap hanya alat ukur; penyimpanan penuh tidak boleh mengganggu pencarian.
  }
}

const searchVoice = useSpeech({
  lang: ujiSuara.lang,
  onResult: (text, final, alternatif) => {
    if (!text) return;
    if (!final) {
      // Hasil sementara hanya ditampilkan. Kalau langsung dipakai mencari,
      // ejaan antara dan final saling menimpa dan hasil di layar ikut berkedip.
      mendengar.value = text;
      interimSuara = text;
      return;
    }
    // Final kadang jauh dari hasil antara. Ejaan antara tetap dikirim sebagai
    // alternatif supaya kata yang sempat terbaca benar tidak hilang.
    const sela = interimSuara;
    const alt = [...alternatif];
    if (
      sela &&
      rapikanUcapan(sela) !== rapikanUcapan(text) &&
      !alt.some((a) => rapikanUcapan(a) === rapikanUcapan(sela))
    ) {
      alt.unshift(sela);
    }
    mendengar.value = "";
    interimSuara = "";
    const sama = query.value === text;
    hasilSuara.value = { teks: text, alternatif: alt };
    query.value = text;
    // Kalau teks final sama persis dengan isi kolom, watcher tidak jalan, jadi
    // pencarian diulang di sini supaya alternatif baru ikut dipakai. Kalau
    // berbeda, watcher yang menjadwalkan pencarian.
    if (sama) {
      window.clearTimeout(searchTimer);
      runSearch(text);
    }
  },
});
const searchListening = searchVoice.listening;
const searchSupported = searchVoice.supported;
const searchVoiceError = searchVoice.error;
function toggleSearchMic() {
  if (!searchListening.value) {
    mendengar.value = "";
    interimSuara = "";
  }
  searchVoice.toggle();
}

/** Ketikan sendiri dicari apa adanya; hanya hasil suara yang boleh dieja ulang. */
function lupakanSuara() {
  hasilSuara.value = null;
}

/** Saran "Mungkin juga" dipakai sebagai pencarian harfiah berikutnya. */
function pilihTebakan(frasa: string) {
  hasilSuara.value = null;
  didengar.value = null;
  tebakan.value = null;
  suaraUcapan.value = null;
  if (rapikanUcapan(query.value) === rapikanUcapan(frasa)) {
    runSearch(frasa);
    return;
  }
  query.value = frasa;
}

const labelTebakan = computed(() => {
  const t = tebakan.value;
  if (!t || t.sumber === "koreksi") return "";
  if (t.sumber === "alternatif") return "dari alternatif suara";
  if (t.sumber === "lokal") return "tebakan lokal";
  return t.ragu ? "perkiraan AI" : "AI";
});

// Tebakan lemah hanya boleh tampil sebagai chip, bukan sebagai klaim
// "dianggap ...". Angka 0,8 sama dengan ambang yakin tebakan AI.
const tebakanTampil = computed(() => {
  const t = tebakan.value;
  if (!t) return false;
  return t.sumber === "koreksi" || Number(t.yakin || 0) >= 0.8;
});

function daftarCoba(term: string): string[] {
  const suara = hasilSuara.value;
  // Spasi ekstra atau huruf besar dari transkrip tidak boleh membuang jalur
  // suara, karena hanya jalur itu yang mencoba ejaan alternatif.
  if (!suara || rapikanUcapan(suara.teks) !== rapikanUcapan(term)) return [term];
  // Alternatif browser ikut dicoba sampai delapan karena kata salah dengar
  // ("I love" untuk "earloop") kadang baru muncul di alternatif berikutnya.
  return kandidatPencarian(suara.teks, suara.alternatif).slice(0, 8);
}

const KARAKTER_REGEX = /[.*+?^${}()|[\]\\]/g;

/**
 * Cocok kuat kalau kata kunci muncul sebagai kata utuh di nama barang atau
 * sama dengan SKU. Yang cuma nyempil di tengah kata (mis. "entri" di
 * "CENTRIFUGE") dianggap lemah, supaya pencarian lanjut ke ejaan berikutnya.
 */
function cocokKuat(item: HitungStokSkuOption, term: string): boolean {
  const cari = term.toLowerCase();
  if (String(item.sku).toLowerCase() === cari) return true;
  const pola = new RegExp(
    `(^|[^a-z0-9])${cari.replace(KARAKTER_REGEX, "\\$&")}([^a-z0-9]|$)`,
  );
  return pola.test(item.namaBarang.toLowerCase());
}

watch(query, (value) => {
  window.clearTimeout(searchTimer);
  // Pencarian yang masih jalan saat istilah berubah tidak boleh menimpa daftar
  // kosong atau hasil istilah baru saat jawabannya baru tiba.
  ++urutCari;
  mendengar.value = "";
  interimSuara = "";
  dibaca.value = null;
  didengar.value = null;
  mirip.value = false;
  saranBarang.value = [];
  tebakan.value = null;
  suaraUcapan.value = null;
  const term = value.trim();
  if (!term) {
    results.value = [];
    return;
  }
  // Hasil suara sudah final saat watcher ini jalan, jadi jeda tunggu ketikan
  // dipersingkat. Ketukan manual tetap 350 ms supaya belum mencari di tiap huruf.
  const dariSuara =
    rapikanUcapan(hasilSuara.value?.teks ?? "") === rapikanUcapan(term);
  searchTimer = window.setTimeout(() => runSearch(term), dariSuara ? 120 : 350);
});

async function runSearch(term: string) {
  const urut = ++urutCari;
  const kandidat = daftarCoba(term);
  const dariSuara =
    rapikanUcapan(hasilSuara.value?.teks ?? "") === rapikanUcapan(term);
  // Kandidat dipakai berurutan: yang pertama punya kecocokan persis menang.
  // Kalau tidak ada yang persis, daftar skor dari server ditampilkan apa adanya,
  // termasuk hasil terdekat yang sudah diurutkan paling mendekati.
  let cadangan: HitungStokSkuOption[] = [];
  let pakai: string | null = null;
  let adaMirip = false;
  // Chip saran dikumpulkan dari semua kandidat ejaan, bukan hanya yang pertama.
  const kumpulanSaran: HitungStokSkuOption[] = [];

  searching.value = true;
  queryError.value = "";
  didengar.value = dariSuara ? term : null;
  tebakan.value = null;
  suaraUcapan.value = dariSuara ? term : null;
  // Ucapan baru menggantikan ucapan gagal sebelumnya.
  if (dariSuara) ucapanTertunda.value = null;
  const alternatifSuara = hasilSuara.value?.alternatif ?? [];
  try {
    for (let i = 0; i < kandidat.length; i++) {
      const kata = kandidat[i];
      // Satu ucapan, satu panggilan AI. Semua alternatif browser ikut di
      // permintaan pertama, jadi server bisa membandingkan semuanya sekaligus.
      const opsi =
        dariSuara && i === 0
          ? { sumber: "suara" as const, alternatif: alternatifSuara }
          : undefined;
      const rows = await hitungStokFormApi.searchSKU(store.gudang, kata, opsi);
      if (urut !== urutCari) return;
      for (const row of rows) {
        if (row.saran && !kumpulanSaran.some((ada) => ada.sku === row.sku)) {
          kumpulanSaran.push(row);
        }
      }
      // Baris saran hanya jadi chip "Mungkin maksud", tidak pernah hasil.
      const hasil = rows.filter((row) => !row.saran);
      if (!hasil.length) continue;

      if (dariSuara) {
        // Hasil suara sudah diperingkat server. Kandidat berikutnya hanya
        // dicoba kalau hasil pertama benar-benar kosong.
        results.value = hasil;
        adaMirip = hasil.some((row) => row.mirip);
        const tebakanServer = hasil.find((row) => row.tebakan)?.tebakan;
        if (tebakanServer) tebakan.value = tebakanServer;
        const dibacaServer = hasil.find((row) => row.dibaca)?.dibaca;
        pakai = tebakanServer ? null : dibacaServer || term;
        break;
      }

      // Server menebak kata yang salah dengar, selalu dari nama barang nyata.
      // Tebakan dan alternatifnya sudah tersusun di daftar, jadi pencarian
      // berhenti di sini tanpa mencoba kandidat berikutnya.
      const tebakanServer = hasil.find((row) => row.tebakan)?.tebakan;
      if (tebakanServer) {
        results.value = hasil;
        adaMirip = hasil.some((row) => row.mirip);
        tebakan.value = tebakanServer;
        pakai = null;
        break;
      }

      // Server sudah menerjemahkan ejaan yang diucapkan ("apron entri" menjadi
      // "apron n3"). Hasilnya langsung dipakai, tanpa menembak kandidat lain.
      const dibacaServer = hasil.find((row) => row.dibaca)?.dibaca;
      if (dibacaServer) {
        results.value = hasil;
        adaMirip = hasil.some((row) => row.mirip);
        pakai = dibacaServer;
        break;
      }

      if (hasil.some((row) => !row.mirip && cocokKuat(row, kata))) {
        results.value = hasil;
        adaMirip = hasil.some((row) => row.mirip);
        pakai = kata;
        break;
      }
      if (!cadangan.length) cadangan = hasil;
    }

    if (!pakai && !tebakan.value) {
      results.value = cadangan;
      adaMirip = cadangan.some((row) => row.mirip);
      pakai = cadangan.length ? term : null;
    }

    saranBarang.value = kumpulanSaran.slice(0, 3);
    mirip.value = adaMirip;
    const sama = !pakai || rapikanUcapan(pakai) === rapikanUcapan(term);
    dibaca.value = pakai && !sama ? { asli: term, pakai, suara: dariSuara } : null;
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    if (urut !== urutCari) return;
    queryError.value = "Pencarian barang gagal. Coba lagi.";
    results.value = [];
    saranBarang.value = [];
  } finally {
    if (urut === urutCari) {
      searching.value = false;
      if (dariSuara) {
        catatStatSuara(term, results.value.filter((row) => !row.mirip).length);
      }
      // Ucapan yang kosong atau belum yakin tetap diingat sebentar: kalau
      // operator lalu mengetik dan memilih barangnya, pilihan itu dicatat
      // sebagai koreksi untuk ucapan tadi.
      if (
        dariSuara &&
        (!results.value.length || mirip.value || tebakan.value)
      ) {
        ucapanTertunda.value = { teks: term, waktu: Date.now() };
      }
    }
  }
}

/* ── Sheet qty & ED ───────────────────────────────────────────────── */
const sheetOpen = ref(false);
const selected = ref<HitungStokSkuOption | null>(null);
const editingIndex = ref<number | null>(null);
const qtyText = ref("");
const expiredText = ref("");
const idBatchText = ref("");
const batches = ref<string[]>([]);
const batchLoading = ref(false);
const voiceHeard = ref("");
const voiceNote = ref("");
const batchHeard = ref("");
const batchNote = ref("");

const qtyValue = computed(() => Math.floor(Number(qtyText.value) || 0));
const judulSheet = computed(() => {
  if (selected.value?.manual) {
    return editingIndex.value !== null ? "Ubah barang manual" : "Input barang manual";
  }
  return editingIndex.value !== null ? "Ubah qty & ED" : "Input qty & ED";
});

/**
 * Daftar "Sudah dihitung" menampilkan baris yang terakhir ditambahkan paling
 * atas. Index asli tetap ikut supaya tombol ubah dan hapus mengenai baris yang
 * benar, walaupun urutan tampilnya dibalik.
 */
const daftarTampil = computed(() =>
  store.items
    .map((row, index) => ({ row, index }))
    .reverse(),
);

// Stok gudang memakai pemisah ribuan Indonesia dan paling banyak dua desimal.
// Sisa kg/liter tetap terlihat tanpa membuat kartu penuh angka panjang.
const angkaStok = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 2,
});
const formatStok = (nilai?: number) =>
  typeof nilai === "number" && Number.isFinite(nilai)
    ? angkaStok.format(nilai)
    : "-";

/** Label batch: tanggal nol ditulis apa adanya, bukan "-", supaya jelas. */
const labelExpired = (value?: string | null) =>
  isNoExpired(value) ? "Tanpa expired" : formatTanggal(value);

/* ── Popup status batch dari angka stok ────────────────────────────── */
// Angka stok di kartu pencarian bisa diketuk untuk melihat dari batch mana
// saldo itu berasal. Ini hanya alat baca: tidak menambah baris opname dan
// tidak mengubah stok sama sekali.
const batchOpen = ref(false);
const batchItem = ref<HitungStokSkuOption | null>(null);
const batchRows = ref<HitungStokBatchRincian[]>([]);
const batchLoadingDetail = ref(false);
const batchError = ref("");

const batchTotal = computed(() =>
  batchRows.value.reduce((total, row) => total + row.saldo, 0),
);
const batchMinus = computed(() =>
  batchRows.value.filter((row) => row.saldo < -0.0001),
);
// Istilahnya mengikuti laporan Status Batch Stok: total minus, ada batch minus
// tetapi total aman (salah expired), atau tidak ada batch minus (aman).
const batchStatus = computed(() => {
  if (batchTotal.value < -0.0001) {
    return { label: "Stok minus", tone: "minus" };
  }
  if (batchMinus.value.length) {
    return { label: "Salah expired", tone: "warn" };
  }
  return { label: "Aman", tone: "ok" };
});

async function lihatBatch(item: HitungStokSkuOption) {
  if (item.manual) return;
  batchItem.value = item;
  batchRows.value = [];
  batchError.value = "";
  batchOpen.value = true;
  batchLoadingDetail.value = true;
  try {
    batchRows.value = await hitungStokFormApi.skuBatchDetail(
      store.gudang,
      item.sku,
    );
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    batchError.value = "Gagal memuat rincian batch. Coba lagi.";
  } finally {
    batchLoadingDetail.value = false;
  }
}

/**
 * Baris yang sudah tersimpan untuk kode yang sedang dibuka. Satu SKU boleh
 * punya beberapa ED, jadi baris lama ditawarkan sebagai chip: ketuk untuk
 * mengubah, atau biarkan kosong untuk menambah baris baru. Urutannya mengikuti
 * daftar utama, yakni baris terbaru lebih dulu.
 */
const barisTersimpan = computed(() => {
  const sku = selected.value?.sku;
  if (!sku || selected.value?.manual) return [];
  return store.items
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => !row.manual && String(row.sku) === String(sku))
    .reverse();
});

/**
 * Satu mikrofon untuk qty dan ED. Hasil sementara langsung mengisi field
 * supaya operator melihat apa yang terdengar; keputusan tetap di tombol
 * Simpan baris, jadi salah ucap cukup diulang tanpa menyentuh data.
 */
const entryVoice = useSpeech({
  onResult: (text, isFinal) => {
    if (!text) return;
    voiceHeard.value = text;

    const parsed = parseSpokenEntry(text);
    if (parsed.qty !== null && parsed.qty >= 0) {
      qtyText.value = String(Math.floor(parsed.qty));
    }
    if (parsed.expired) {
      expiredText.value = parsed.expired;
    }

    if (!isFinal) return;

    if (!parsed.qty && !parsed.expired) {
      voiceNote.value = parsed.hasExpiredKeyword
        ? 'Tanggal ED belum dikenali. Sebut lengkap, mis. "expired 25 2 2026" atau "expired februari 2026".'
        : "Belum ada angka yang terdengar. Sebut qty, mis. \"dua belas\".";
      return;
    }

    const parts: string[] = [];
    if (parsed.qty) parts.push(`qty ${Math.floor(parsed.qty)}`);
    if (parsed.expired) {
      // Tanggal yang diisi otomatis ke akhir bulan diberi penanda, supaya
      // operator tahu harinya bukan hasil dengar.
      const akhir = parsed.akhirBulan ? " (akhir bulan)" : "";
      parts.push(`ED ${formatTanggal(parsed.expired)}${akhir}`);
    }
    voiceNote.value = `Terisi ${parts.join(" · ")}. Periksa lalu simpan baris.`;
  },
});
const entryListening = entryVoice.listening;
const entrySupported = entryVoice.supported;
const entryVoiceError = entryVoice.error;

function normalIdBatch(value: string): string {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 20);
}

/** Ucapan ID batch: buang tanda baca dan kata perintah, lalu seragamkan huruf. */
function rapikanBatchSuara(value: string): string {
  return String(value || "")
    .replace(/[.,!?;:"'()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(id\s+batch|nomor\s+batch|no\.?\s+batch|batch)\s+/i, "")
    .slice(0, 20)
    .toUpperCase();
}

const batchVoice = useSpeech({
  onResult: (text, isFinal) => {
    if (!text) return;
    batchHeard.value = text;
    const batch = rapikanBatchSuara(text);
    if (batch) idBatchText.value = batch;
    if (!isFinal) return;
    batchNote.value = batch
      ? `ID batch terisi "${batch}". Periksa lalu simpan baris.`
      : 'ID batch belum terdengar. Coba sebut mis. "batch B 281".';
  },
});
const batchListening = batchVoice.listening;
const batchSupported = batchVoice.supported;
const batchVoiceError = batchVoice.error;

function toggleEntryMic() {
  voiceNote.value = "";
  if (!entryVoice.listening) batchVoice.stop();
  entryVoice.toggle();
}

function toggleBatchMic() {
  batchNote.value = "";
  if (!batchVoice.listening) entryVoice.stop();
  batchVoice.toggle();
}

/** Chip batch: jalan pintas memilih ED yang sudah terdaftar untuk SKU ini. */
async function loadBatches(sku: string) {
  batches.value = [];
  batchLoading.value = true;
  try {
    const rows = await hitungStokFormApi.skuBatch(store.gudang, sku);
    batches.value = rows.filter((value) => value && !isNoExpired(value));
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    // Chip batch hanya jalan pintas; gagal memuat tidak menghalangi input manual.
  } finally {
    batchLoading.value = false;
  }
}

function resetSheetVoice() {
  voiceHeard.value = "";
  voiceNote.value = "";
  entryVoice.stop();
  batchHeard.value = "";
  batchNote.value = "";
  batchVoice.stop();
}

/**
 * Ketikan dianggap menunjuk barang kalau semua katanya muncul di nama atau kode.
 * Dipakai hanya untuk memutuskan apakah pilihan operator layak diingat, jadi
 * potongan kata sudah cukup ("deca" untuk DECAFIX).
 */
function cocokKetikan(item: HitungStokSkuOption, teks: string): boolean {
  const kata = teks
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((k) => k.length >= 2);
  if (!kata.length) return false;
  const nama = item.namaBarang.toLowerCase();
  const sku = String(item.sku).toLowerCase();
  return kata.every((k) => nama.includes(k) || sku.includes(k));
}

/**
 * Simpan pilihan operator supaya ucapan yang sama langsung menampilkan barang
 * itu lain kali. Yang disimpan hanya pilihan yang tidak cocok harfiah dengan
 * ucapannya, jadi "earloop" yang benar tidak mengotori ingatan.
 *
 * Ucapan yang tadi gagal menemukan barang ikut dipakai di sini selama masih
 * baru: operator yang mengetik ulang lalu memilih barang sedang menunjukkan
 * maksud ucapannya, dan tanpa ini justru kasus tersulit tidak pernah diingat.
 */
function catatKoreksiVokal(item: HitungStokSkuOption) {
  const tertunda = ucapanTertunda.value;
  const masihBaru =
    tertunda !== null && Date.now() - tertunda.waktu < UCAPAN_TERTUNDA_MS;
  const ucapan =
    suaraUcapan.value || (masihBaru && tertunda ? tertunda.teks : null);
  if (!ucapan || cocokKuat(item, ucapan)) return;
  // Ucapan yang sudah tidak dipakai lagi hanya diingat kalau ketikan operator
  // memang menunjuk barang yang dipilih. Tanpa syarat ini, mengetik barang lain
  // setelah ucapan gagal akan mengajari hal yang keliru.
  // Ketukan pada hasil pencarian biasa juga bukan bukti koreksi. Hanya chip
  // "Mungkin maksud" atau ketikan yang menyebut barang itu yang diingat.
  if (!item.saran && !cocokKetikan(item, query.value.trim())) return;
  // Sekali per pencarian, supaya klik pada beberapa baris tidak menambah
  // hitungan berulang untuk ucapan yang sama.
  suaraUcapan.value = null;
  ucapanTertunda.value = null;
  hitungStokFormApi
    .simpanKoreksiVokal({ ucapan, sku: item.sku, nama: item.namaBarang })
    .then(() => {
      toast.info(`Dicatat: "${ucapan}" untuk ${item.namaBarang}.`);
    })
    .catch(() => {
      // Ingatan koreksi hanya penyempurna, bukan syarat pencarian.
    });
}

/**
 * Menekan hasil pencarian selalu membuka input baris baru. Satu SKU boleh
 * dihitung dengan beberapa ED, dan baris yang sudah ada ditawarkan lewat chip
 * di dalam sheet supaya tidak ada baris yang tertimpa tanpa sengaja.
 */
function openAdd(item: HitungStokSkuOption) {
  catatKoreksiVokal(item);

  selected.value = { ...item, manual: false };
  editingIndex.value = null;
  qtyText.value = "";
  expiredText.value = "";
  idBatchText.value = "";
  sheetOpen.value = true;
  resetSheetVoice();
  loadBatches(item.sku);
}

/** Chip baris tersimpan: buka baris itu dalam mode ubah. */
function pilihBaris(index: number) {
  const row = store.items[index];
  if (!row) return;
  editingIndex.value = index;
  qtyText.value = String(row.qty);
  expiredText.value = isNoExpired(row.expired) ? "" : row.expired;
  idBatchText.value = row.idBatch || "";
}

/** Kembali ke mode tambah tanpa menutup sheet. */
function mulaiBarisBaru() {
  editingIndex.value = null;
  qtyText.value = "";
  expiredText.value = "";
  idBatchText.value = "";
}

/** Baris manual: nama dan satuan diketik karena belum ada di master barang. */
function openManual() {
  selected.value = {
    sku: "0",
    namaBarang: query.value.trim(),
    satuan: "PCS",
    manual: true,
  };
  editingIndex.value = null;
  qtyText.value = "";
  expiredText.value = "";
  idBatchText.value = "";
  batches.value = [];
  sheetOpen.value = true;
  resetSheetVoice();
}

function openEdit(index: number) {
  const row = store.items[index];
  if (!row) return;
  selected.value = {
    sku: row.sku,
    namaBarang: row.namaBarang,
    satuan: row.satuan,
    manual: row.manual === true,
  };
  editingIndex.value = index;
  qtyText.value = String(row.qty);
  expiredText.value = isNoExpired(row.expired) ? "" : row.expired;
  idBatchText.value = row.idBatch || "";
  sheetOpen.value = true;
  resetSheetVoice();
  if (row.manual) batches.value = [];
  else loadBatches(row.sku);
}

function closeSheet() {
  sheetOpen.value = false;
  selected.value = null;
  editingIndex.value = null;
  expiredText.value = "";
  idBatchText.value = "";
  batches.value = [];
  resetSheetVoice();
}

function pressKey(key: string) {
  if (key === "C") {
    qtyText.value = "";
    return;
  }
  if (key === "<") {
    qtyText.value = qtyText.value.slice(0, -1);
    return;
  }
  if (qtyText.value.length >= 6) return;
  qtyText.value = (qtyText.value === "0" ? "" : qtyText.value) + key;
}

function resetSearch() {
  query.value = "";
  results.value = [];
  queryError.value = "";
  hasilSuara.value = null;
  mendengar.value = "";
  interimSuara = "";
  dibaca.value = null;
  mirip.value = false;
  saranBarang.value = [];
  ucapanTertunda.value = null;
}

function confirmQty() {
  const current = selected.value;
  if (!current) return;

  const nama = current.namaBarang.trim();
  const satuan = current.satuan.trim() || "PCS";
  if (current.manual) {
    if (nama.length < 2) {
      toast.warning("Nama barang manual minimal 2 karakter.");
      return;
    }
    if (satuan.length > 10) {
      toast.warning("Satuan maksimal 10 karakter.");
      return;
    }
  }
  if (qtyValue.value <= 0) {
    toast.warning("Qty harus lebih dari 0.");
    return;
  }

  const hasil = store.simpanBaris(
    {
      sku: current.manual ? "0" : current.sku,
      namaBarang: current.manual ? nama : current.namaBarang,
      satuan,
      expired: expiredText.value,
      idBatch: normalIdBatch(idBatchText.value),
      qty: qtyValue.value,
      manual: current.manual === true,
    },
    editingIndex.value,
  );

  if (hasil === "diperbarui") {
    toast.success("Baris diperbarui.");
  } else {
    toast.success(`${nama || current.namaBarang} masuk daftar.`);
  }
  closeSheet();
  resetSearch();
}

function removeItem(index: number) {
  const row = store.items[index];
  if (!row) return;
  if (!window.confirm(`Hapus ${row.namaBarang} dari daftar?`)) return;
  store.removeItem(index);
}

/* ── Simpan dokumen ───────────────────────────────────────────────── */
const saveOpen = ref(false);
const saving = ref(false);
const jumlahManual = computed(
  () => store.items.filter((row) => row.manual).length,
);

function askSave() {
  if (!store.totalItem) {
    toast.warning("Belum ada barang yang dihitung.");
    return;
  }
  saveOpen.value = true;
}

async function doSave() {
  saving.value = true;
  const modeEdit = store.isEditing;
  const nomorLama = store.nomor;
  try {
    const res = await hitungStokFormApi.save({
      // Mode edit memperbarui dokumen yang sama; nomornya tidak berubah.
      isEdit: modeEdit,
      nomor: modeEdit ? nomorLama : store.nomor,
      tanggal: store.tanggal,
      gudang: store.gudang,
      lokasi: store.lokasi,
      penghitung: store.penghitung,
      detail: store.items.map((row) => ({
        sku: row.manual ? "0" : row.sku,
        qty: row.qty,
        satuan: row.satuan,
        expired: expiredOrZero(row.expired),
        idBatch: row.idBatch || "",
        namaBarang: row.namaBarang,
        manual: row.manual === true,
      })),
    });
    pushLokasiHistory(store.lokasi);
    store.clear();
    saveOpen.value = false;
    router.replace({
      name: "list",
      query: modeEdit ? { updated: res.nomor } : { saved: res.nomor },
    });
  } catch (e) {
    if (isAuthExpiredError(e)) return;
    toast.error(
      modeEdit
        ? "Gagal memperbarui dokumen. Periksa koneksi lalu coba lagi."
        : "Gagal menyimpan dokumen. Periksa koneksi lalu coba lagi.",
    );
  } finally {
    saving.value = false;
  }
}

function discard() {
  const pesan = store.isEditing
    ? `Batalkan perubahan pada ${store.nomor}? Semua perubahan yang belum disimpan akan hilang.`
    : "Batalkan dokumen ini? Semua baris yang sudah diinput akan hilang.";
  if (!window.confirm(pesan)) {
    return;
  }
  store.clear();
  router.replace({ name: "list" });
}

onMounted(() => {
  if (!store.isReady) {
    toast.info("Lengkapi header dokumen terlebih dahulu.");
    router.replace({ name: "form" });
  }
});

onBeforeUnmount(() => window.clearTimeout(searchTimer));
</script>

<template>
  <MobileLayout
    :title="judulLayar"
    :subtitle="subjudulLayar"
    back
  >
    <template #actions>
      <AppCalculator ref="kalkulatorRef" />
      <button class="hdr-btn" type="button" aria-label="Batalkan" @click="discard">
        <span class="material-symbols-outlined">close</span>
      </button>
    </template>

    <section class="card" style="display: flex; flex-direction: column; gap: 8px">
      <span class="section-title">Cari barang</span>
      <div class="search-row">
        <input
          id="search-input"
          v-model="query"
          class="input"
          type="search"
          placeholder="Nama atau kode barang"
          autocomplete="off"
          autocapitalize="none"
          @input="lupakanSuara"
        />
        <MicButton
          :listening="searchListening"
          :disabled="!searchSupported"
          label="Cari dengan suara"
          @tap="toggleSearchMic"
        />
      </div>
      <p class="small muted">
        Tekan mic lalu sebutkan nama barang, atau ketik langsung.
      </p>
      <button class="manual-link" type="button" @click="openManual">
        Barang tidak ada di sistem? Input manual
      </button>
      <div v-if="searchVoiceError" class="alert">{{ searchVoiceError }}</div>
      <div v-if="!searchSupported" class="alert info">
        Browser ini tidak mendukung input suara. Gunakan Chrome di Android, atau
        ketik manual.
      </div>
      <div v-if="queryError" class="alert">{{ queryError }}</div>
    </section>

    <section
      v-if="mendengar || dibaca || tebakan || didengar || mirip"
      class="voice-trace"
      aria-live="polite"
    >
      <p v-if="mendengar" class="voice-line small muted">
        Mendengar "{{ mendengar }}..."
      </p>
      <p v-if="dibaca && !mendengar" class="voice-line">
        <template v-if="dibaca.suara">
          Didengar "{{ dibaca.asli }}" · dicari sebagai
          "<strong>{{ dibaca.pakai }}</strong>"
        </template>
        <template v-else>
          Dicari sebagai "<strong>{{ dibaca.pakai }}</strong>"
        </template>
      </p>
      <template v-else-if="tebakan && tebakanTampil && !mendengar">
        <p class="voice-line">
          <template v-if="tebakan.sumber === 'koreksi'">
            Diingat sebagai "<strong>{{ tebakan.frase }}</strong>"
          </template>
          <template v-else>
            Didengar "{{ didengar }}" · dianggap
            "<strong>{{ tebakan.frase }}</strong>"
            <span v-if="labelTebakan" class="voice-tag">
              ({{ labelTebakan }})
            </span>
          </template>
        </p>
        <div v-if="tebakan.alternatif?.length" class="voice-alts">
          <span class="small muted">Mungkin juga</span>
          <button
            v-for="alt in tebakan.alternatif"
            :key="alt"
            class="chip chip-voice"
            type="button"
            @click="pilihTebakan(alt)"
          >
            {{ alt }}
          </button>
        </div>
      </template>
      <p v-else-if="didengar && !mendengar" class="voice-line">
        Didengar "{{ didengar }}"
      </p>
      <p
        v-if="ujiSuara.rekap && hasilSuara?.alternatif?.length"
        class="voice-line small muted"
      >
        Alternatif suara:
        {{ hasilSuara.alternatif.join(" · ") }}
      </p>
      <p v-if="mirip" class="voice-line small muted">
        Sebagian hasil bukan kecocokan persis. Periksa dulu sebelum memilih.
      </p>
      <p v-if="ucapanTertunda && results.length" class="voice-line small muted">
        Bukan barangnya? Ketik namanya lalu pilih barang yang benar, ucapan tadi
        ikut diingat.
      </p>
    </section>

    <div v-if="saranBarang.length" class="voice-alts">
      <span class="small muted">Mungkin maksud</span>
      <button
        v-for="item in saranBarang"
        :key="item.sku"
        class="chip chip-voice"
        type="button"
        @click="openAdd(item)"
      >
        {{ item.namaBarang }}
      </button>
    </div>

    <p v-if="ujiSuara.rekap && ringkasStat" class="small muted">
      Uji suara ({{ ujiSuara.lang }}): {{ ringkasStat }}
    </p>

    <div v-if="searching" class="loading">
      <span class="spinner" />
      <span class="small">Mencari barang...</span>
    </div>

    <div v-else-if="query && !results.length" class="empty">
      <span class="material-symbols-outlined">search_off</span>
      <p v-if="saranBarang.length">
        Tidak ada hasil persis. Periksa "Mungkin maksud" di atas.
      </p>
      <p v-else>Tidak ada barang yang cocok.</p>
      <p v-if="ucapanTertunda" class="small">
        Coba ketik nama barangnya. Kalau ketemu, pilih barangnya. Ucapan tadi
        otomatis diingat untuk pencarian berikutnya.
      </p>
      <p v-else class="small">Coba kata kunci lain atau ejaan yang lebih pendek.</p>
    </div>

    <div v-else-if="results.length" class="result-list">
      <div v-for="item in results" :key="item.sku" class="result-item">
        <button class="result-open" type="button" @click="openAdd(item)">
          <div class="result-main">
            <div class="result-name">{{ item.namaBarang }}</div>
            <div v-if="item.mirip" class="result-tag">Hasil terdekat</div>
            <div class="result-meta">
              {{ item.sku }} · {{ item.satuan }}
            </div>
          </div>
        </button>
        <!--
          Stok sistem di gudang aktif, khusus user Finance. Ketuk angkanya
          untuk melihat saldo per batch tanpa menambah baris.
        -->
        <button
          v-if="tampilStok && typeof item.stok === 'number'"
          class="result-stok"
          type="button"
          :aria-label="`Lihat rincian batch ${item.namaBarang}`"
          @click="lihatBatch(item)"
        >
          <span class="result-stok-label">Stok</span>
          <span class="result-stok-value">{{ formatStok(item.stok) }}</span>
          <span class="result-stok-unit">{{ item.satuan }}</span>
        </button>
      </div>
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
        <span class="section-title">Sudah dihitung</span>
        <span class="small muted">{{ store.totalItem }} baris</span>
      </div>

      <div class="item-list">
        <div
          v-for="({ row, index }) in daftarTampil"
          :key="row.id || index"
          class="item-row"
        >
          <div class="item-main">
            <div class="item-name">
              {{ row.namaBarang }}
              <span v-if="row.manual" class="tag-manual">MANUAL</span>
            </div>
            <div class="item-meta">
              ED {{ formatTanggal(row.expired) }}
              <template v-if="row.idBatch"> · Batch {{ row.idBatch }}</template>
            </div>
          </div>
          <div class="item-qty">{{ row.qty }} {{ row.satuan }}</div>
          <button
            class="icon-btn"
            type="button"
            aria-label="Ubah qty"
            @click="openEdit(index)"
          >
            <span class="material-symbols-outlined">edit</span>
          </button>
          <button
            class="icon-btn danger"
            type="button"
            aria-label="Hapus baris"
            @click="removeItem(index)"
          >
            <span class="material-symbols-outlined">delete</span>
          </button>
        </div>
      </div>
    </section>

    <div v-else class="empty">
      <span class="material-symbols-outlined">qr_code_scanner</span>
      <p>Belum ada barang dihitung.</p>
      <p class="small">Cari barang di atas, lalu isi qty & ED lewat suara.</p>
    </div>

    <template #footer>
      <div class="bottom-bar">
        <div class="bar-info">
          <strong>{{ store.totalItem }} baris · {{ store.totalQty }} qty</strong>
          <span>{{ formatTanggal(store.tanggal) }} · {{ store.nomor || "Nomor otomatis" }}</span>
        </div>
        <button class="btn btn-primary" type="button" @click="askSave">
          <span class="material-symbols-outlined">save</span>
          Simpan
        </button>
      </div>
    </template>

    <!-- Sheet input qty & ED -->
    <AppModal v-model="sheetOpen">
      <template #title>{{ judulSheet }}</template>

      <template v-if="selected">
        <div v-if="selected.manual" class="field">
          <label for="sheet-nama">Nama barang</label>
          <input
            id="sheet-nama"
            v-model="selected.namaBarang"
            class="input"
            type="text"
            placeholder="Nama barang di rak"
            maxlength="100"
            autocomplete="off"
          />
        </div>
        <p v-else class="small">
          <strong>{{ selected.namaBarang }}</strong>
        </p>

        <div v-if="selected.manual" class="field">
          <label for="sheet-satuan">Satuan</label>
          <input
            id="sheet-satuan"
            v-model="selected.satuan"
            class="input"
            type="text"
            placeholder="PCS"
            maxlength="10"
            autocomplete="off"
          />
        </div>
        <p v-else class="small muted">
          {{ selected.sku }} · {{ selected.satuan }}
        </p>

        <p v-if="selected.manual" class="small muted">
          Baris ini ditandai MANUAL. Koreksi stok belum bisa mengambil dokumen
          yang berisi barang manual.
        </p>

        <div class="voice-panel">
          <MicButton
            :listening="entryListening"
            :disabled="!entrySupported"
            label="Sebut qty dan ED"
            @tap="toggleEntryMic"
          />
          <div class="voice-copy">
            <strong class="small">
              {{ entryListening ? "Mendengarkan..." : "Sebut qty & ED" }}
            </strong>
            <span class="small muted">
              "dua belas expired 25 2 2026"
            </span>
          </div>
        </div>

        <p v-if="voiceHeard" class="small voice-heard">
          Didengar: "{{ voiceHeard }}"
        </p>
        <div v-if="voiceNote" class="alert info">{{ voiceNote }}</div>
        <div v-if="entryVoiceError" class="alert">{{ entryVoiceError }}</div>
        <div v-if="!entrySupported" class="alert info">
          Browser ini tidak mendukung input suara. Isi qty dan ED secara manual.
        </div>

        <div class="field">
          <div class="qty-head">
            <label for="sheet-qty">Qty</label>
            <button
              class="qty-calc"
              type="button"
              aria-label="Buka kalkulator"
              @click="bukaKalkulator"
            >
              <span class="material-symbols-outlined">calculate</span>
              Hitung
            </button>
          </div>
          <div class="qty-display">
            <input
              id="sheet-qty"
              v-model="qtyText"
              type="number"
              inputmode="numeric"
              min="0"
              placeholder="0"
              aria-label="Qty"
            />
            <span class="muted">{{ selected.satuan }}</span>
          </div>
        </div>

        <div class="keypad">
          <button v-for="key in ['1', '2', '3', '4', '5', '6', '7', '8', '9']" :key="key" type="button" @click="pressKey(key)">
            {{ key }}
          </button>
          <button type="button" @click="pressKey('C')">C</button>
          <button type="button" @click="pressKey('0')">0</button>
          <button type="button" aria-label="Hapus satu digit" @click="pressKey('<')">
            <span class="material-symbols-outlined">backspace</span>
          </button>
        </div>

        <div class="field">
          <label for="sheet-expired">Expired (ED)</label>
          <DateField id="sheet-expired" v-model="expiredText" clearable />
          <div v-if="batchLoading" class="small muted">Memuat batch...</div>
          <div v-else-if="!selected.manual && batches.length" class="chips">
            <button
              v-for="batch in batches"
              :key="batch"
              class="chip"
              :class="{ active: batch === expiredText }"
              type="button"
              @click="expiredText = batch"
            >
              {{ formatTanggal(batch) }}
            </button>
          </div>
        </div>

        <div class="field">
          <label for="sheet-batch">
            ID Batch
            <span class="label-tag">Opsional</span>
          </label>
          <div class="search-row">
            <input
              id="sheet-batch"
              v-model="idBatchText"
              class="input"
              type="text"
              maxlength="20"
              placeholder="Nomor / ID batch"
              autocomplete="off"
              autocapitalize="characters"
            />
            <MicButton
              :listening="batchListening"
              :disabled="!batchSupported"
              label="Sebut ID batch"
              @tap="toggleBatchMic"
            />
          </div>
          <p v-if="batchHeard" class="small voice-heard">
            Didengar: "{{ batchHeard }}"
          </p>
          <div v-if="batchNote" class="alert info">{{ batchNote }}</div>
          <div v-if="batchVoiceError" class="alert">{{ batchVoiceError }}</div>
          <p v-if="!batchSupported" class="small muted">
            Input suara ID batch tidak didukung browser ini; ketik manual.
          </p>
        </div>

        <div
          v-if="!selected.manual && (barisTersimpan.length || editingIndex !== null)"
          class="field"
        >
          <label>Baris tersimpan untuk kode ini</label>
          <div class="chips">
            <button
              v-for="baris in barisTersimpan"
              :key="baris.index"
              class="chip"
              :class="{ active: baris.index === editingIndex }"
              type="button"
              @click="pilihBaris(baris.index)"
            >
              {{ formatTanggal(baris.row.expired) }} · {{ baris.row.qty }}
              {{ baris.row.satuan }}
            </button>
            <button
              v-if="editingIndex !== null"
              class="chip"
              type="button"
              @click="mulaiBarisBaru"
            >
              + Baris baru
            </button>
          </div>
          <p class="small muted">
            Nama dan ED yang sama boleh dibuat beberapa baris. Ketuk baris untuk
            mengubah qty atau ED.
          </p>
        </div>
      </template>

      <template v-if="selected" #footer>
        <div style="display: flex; gap: 8px">
          <button class="btn" type="button" @click="closeSheet">Batal</button>
          <button
            class="btn btn-primary"
            style="flex: 1 1 auto"
            type="button"
            @click="confirmQty"
          >
            <span class="material-symbols-outlined">check</span>
            Simpan baris
          </button>
        </div>
      </template>
    </AppModal>

    <!-- Rincian batch dari angka stok; hanya baca, tidak mengubah apa pun -->
    <AppModal v-model="batchOpen">
      <template #title>Status batch stok</template>

      <template v-if="batchItem">
        <div>
          <p class="batch-item-name">{{ batchItem.namaBarang }}</p>
          <p class="small muted">
            {{ batchItem.sku }} · {{ batchItem.satuan }} · {{ store.gudangNama }}
          </p>
        </div>

        <div v-if="batchLoadingDetail" class="loading">
          <span class="spinner" />
          <span class="small">Memuat rincian batch...</span>
        </div>

        <div v-else-if="batchError" class="alert">{{ batchError }}</div>

        <template v-else-if="batchRows.length">
          <div class="batch-summary">
            <div class="batch-summary-main">
              <span class="batch-summary-label">Total stok sistem</span>
              <strong class="batch-summary-value">
                {{ formatStok(batchTotal) }} {{ batchItem.satuan }}
              </strong>
            </div>
            <span class="batch-status" :class="`is-${batchStatus.tone}`">
              {{ batchStatus.label }}
            </span>
          </div>

          <p v-if="batchMinus.length" class="small muted">
            Ada {{ batchMinus.length }} batch minus. Total bisa tetap plus karena
            minus tertutup batch lain — ini yang disebut salah expired.
          </p>

          <div class="batch-list">
            <div
              v-for="row in batchRows"
              :key="row.expired"
              class="batch-row"
              :class="{ minus: row.saldo < 0 }"
            >
              <div class="batch-row-main">
                <span class="batch-expired">
                  {{ labelExpired(row.expired) }}
                </span>
                <span class="batch-flow small muted">
                  Masuk {{ formatStok(row.masuk) }} · Keluar
                  {{ formatStok(row.keluar) }}
                </span>
              </div>
              <span class="batch-saldo" :class="{ minus: row.saldo < 0 }">
                {{ formatStok(row.saldo) }}
              </span>
            </div>
          </div>

          <p class="small muted">
            Angka di atas stok sistem, bukan hasil hitung. Qty fisik tetap diisi
            lewat form qty & ED.
          </p>
        </template>

        <div v-else class="empty">
          <span class="material-symbols-outlined">inventory_2</span>
          <p>Belum ada mutasi stok untuk barang ini di gudang aktif.</p>
        </div>
      </template>

      <template #footer>
        <button
          class="btn btn-primary"
          style="width: 100%"
          type="button"
          @click="batchOpen = false"
        >
          Tutup
        </button>
      </template>
    </AppModal>

    <!-- Konfirmasi simpan dokumen -->
    <AppModal v-model="saveOpen">
      <template #title>{{
        store.isEditing ? "Simpan perubahan" : "Simpan hitung stok"
      }}</template>
      <p class="small">
        {{ store.gudangNama }} · {{ store.lokasi || "Tanpa lokasi" }}
      </p>
      <p v-if="store.isEditing" class="small muted">
        Dokumen {{ store.nomor }} · nomor tidak berubah
      </p>
      <p v-if="store.penghitung" class="small muted">
        Penghitung: {{ store.penghitung }}
      </p>
      <p class="small muted">
        {{ store.totalItem }} baris · total {{ store.totalQty }} qty
      </p>
      <p v-if="jumlahManual" class="small manual-note">
        {{ jumlahManual }} barang manual belum terdata. Dokumen ini belum bisa
        diambil oleh koreksi stok sampai baris manual dipetakan ke SKU sistem.
      </p>
      <p v-if="!store.isEditing" class="small muted">
        Nomor dokumen dibuat otomatis oleh server saat disimpan.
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
.manual-link {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: none;
  color: var(--c-link);
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.manual-link:focus-visible {
  outline: 2px solid var(--c-link);
  outline-offset: 2px;
}

.tag-manual {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 5px;
  border: 1px solid var(--c-warning-border);
  color: var(--c-warning-text);
  font-size: 10px;
  font-weight: 700;
  vertical-align: middle;
}

.manual-note {
  color: var(--c-warning-text);
}

/* Baris label Qty + tombol kalkulator. Tombol hanya muncul di tema Entri. */
.qty-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.qty-calc {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid var(--c-primary-border-soft);
  border-radius: 999px;
  background: var(--c-primary-soft-2);
  color: var(--c-primary-dark);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    transform 0.16s ease,
    background 0.16s ease,
    box-shadow 0.16s ease;
}

.qty-calc .material-symbols-outlined {
  font-size: 16px;
}

.qty-calc:active {
  transform: scale(0.95);
  background: var(--c-primary-soft);
  box-shadow: 0 0 0 3px var(--c-focus-ring);
}

@media (prefers-reduced-motion: reduce) {
  .qty-calc {
    transition: none;
  }

  .qty-calc:active {
    transform: none;
  }
}
</style>
