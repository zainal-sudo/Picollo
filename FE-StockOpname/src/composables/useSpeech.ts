import { onBeforeUnmount, ref } from "vue";

type SpeechRecognitionCtor = new () => any;

const getCtor = (): SpeechRecognitionCtor | null => {
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};

/**
 * Mesin suara kadang mengakhiri dengan tanda baca saja ("-", "...") ketika
 * tidak yakin. Transkrip seperti itu tidak menyebut barang apa pun.
 */
const adaIsi = (teks: string) => /[0-9a-zA-Z]/.test(teks);

/**
 * Pembungkus Web Speech API (SpeechRecognition).
 *
 * Dipakai dua tempat: mencari barang dan mengisi qty. Semua kegagalan
 * diterjemahkan ke pesan Indonesia yang bisa langsung ditampilkan, karena
 * penyebab tersering di lapangan adalah izin mikrofon dan halaman non-HTTPS.
 */
export function useSpeech(handlers: {
  onResult?: (text: string, isFinal: boolean, alternatif: string[]) => void;
  /**
   * Bahasa pengenalan. id-ID bawaan; en-US dipakai saat menguji apakah nama
   * barang justru lebih dikenali mesin suara berbahasa Inggris.
   */
  lang?: string;
} = {}) {
  const supported = typeof window !== "undefined" && !!getCtor();
  const listening = ref(false);
  const error = ref("");
  let recognition: any = null;
  // Ucapan terakhir yang benar-benar berisi huruf/angka. Hasil final yang kosong
  // tidak boleh menghapus apa yang sudah terbaca sebelumnya.
  let terakhir: { teks: string; alternatif: string[] } | null = null;

  function stop() {
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // sudah berhenti
      }
    }
    listening.value = false;
  }

  function start() {
    if (!supported || listening.value) return;
    const Ctor = getCtor();
    if (!Ctor) return;

    error.value = "";
    recognition = new Ctor();
    recognition.lang = handlers.lang || "id-ID";
    recognition.interimResults = true;
    recognition.continuous = false;
    terakhir = null;
    // Lebih dari satu alternatif karena kode seperti "N3" sering diformat
    // mesin id-ID menjadi kata biasa ("entry"), dan "earloop" jadi "I love".
    // Alternatif lain kadang masih menyimpan ejaan aslinya.
    recognition.maxAlternatives = 8;

    recognition.onresult = (event: any) => {
      let text = "";
      let isFinal = false;
      const alternatif: string[] = [];
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        text += result[0].transcript;
        for (let j = 1; j < result.length; j++) {
          const lain = String(result[j]?.transcript ?? "").trim();
          if (lain) alternatif.push(lain);
        }
        if (result.isFinal) isFinal = true;
      }

      // Pilih teks yang masih bisa dipakai: transkrip utama dulu, lalu alternatif
      // browser. Mesin suara kadang mengakhiri dengan "-" padahal alternatifnya
      // memuat kata yang benar ("strep").
      const kandidat = [text.trim(), ...alternatif].filter(Boolean);
      const dipakai = kandidat.find(adaIsi);

      if (dipakai) {
        const sisa = kandidat.filter((teks) => teks !== dipakai);
        terakhir = { teks: dipakai, alternatif: sisa };
        handlers.onResult?.(dipakai, isFinal, sisa);
        return;
      }

      // Tidak ada huruf/angka sama sekali. Selama masih sementara, diamkan saja;
      // saat final, pakai ucapan terakhir yang sempat terbaca.
      if (!isFinal) return;
      if (terakhir) {
        handlers.onResult?.(terakhir.teks, true, terakhir.alternatif);
        return;
      }
      error.value = "Tidak ada suara yang bisa dibaca. Coba tekan mic lagi.";
    };

    recognition.onerror = (event: any) => {
      const code = event?.error || "";
      if (code === "not-allowed" || code === "service-not-allowed") {
        error.value =
          "Izin mikrofon ditolak. Aktifkan mikrofon untuk situs ini di pengaturan browser.";
      } else if (code === "no-speech") {
        error.value = "Tidak ada suara terdeteksi. Coba tekan mic lagi.";
      } else if (code === "network") {
        error.value = "Layanan suara tidak terjangkau. Periksa koneksi internet.";
      } else if (code === "aborted") {
        // User menutup sendiri; bukan error yang perlu ditampilkan.
      } else {
        error.value = "Gagal mendengar suara. Coba lagi.";
      }
      listening.value = false;
    };

    recognition.onend = () => {
      listening.value = false;
    };

    try {
      recognition.start();
      listening.value = true;
      navigator.vibrate?.(20);
    } catch {
      error.value = "Mikrofon tidak bisa dimulai.";
      listening.value = false;
    }
  }

  function toggle() {
    if (listening.value) stop();
    else start();
  }

  onBeforeUnmount(stop);

  return { supported, listening, error, start, stop, toggle };
}
