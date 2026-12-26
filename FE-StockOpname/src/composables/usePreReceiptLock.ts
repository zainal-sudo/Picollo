import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  preReceiptApi,
  releasePreReceiptLockKeepalive,
} from "@/api/preReceiptApi";
import { isAuthExpiredError } from "@/api/axios";

const HEARTBEAT_MS = 30_000;

function pesanError(e: unknown, fallback: string): string {
  return (
    (e as { response?: { data?: { message?: string } } })?.response?.data
      ?.message ||
    (e as Error)?.message ||
    fallback
  );
}

/**
 * Lock pemilihan PO untuk layar form/entry.
 *
 * Lock diambil saat layar dibuka, diperbarui tiap 30 detik dan saat tab kembali
 * aktif. Lock tidak dilepas otomatis saat unmount karena pindah form → entry
 * masih bagian dari alur yang sama; pemanggil melepasnya lewat `release()` saat
 * Batal/simpan. Kalau layar ditinggalkan begitu saja, lock kedaluwarsa sendiri
 * setelah 2 menit.
 */
export function usePreReceiptLock(onLost?: (message: string) => void) {
  const poNomor = ref("");
  const active = ref(false);
  const error = ref("");
  let timer: number | undefined;

  function stopTimer() {
    if (timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  }

  function startTimer() {
    stopTimer();
    timer = window.setInterval(() => void heartbeat(), HEARTBEAT_MS);
  }

  async function acquire(po: string, isEdit = false): Promise<boolean> {
    const target = String(po || "").trim();
    if (!target) {
      error.value = "PO wajib dipilih.";
      return false;
    }
    try {
      await preReceiptApi.acquireLock(target, isEdit);
      poNomor.value = target;
      active.value = true;
      error.value = "";
      startTimer();
      return true;
    } catch (e) {
      if (isAuthExpiredError(e)) return false;
      active.value = false;
      error.value = pesanError(e, "Gagal mengunci PO.");
      return false;
    }
  }

  async function heartbeat(): Promise<boolean> {
    const po = poNomor.value;
    if (!active.value || !po) return false;
    try {
      await preReceiptApi.heartbeatLock(po);
      if (poNomor.value !== po) return false;
      error.value = "";
      return true;
    } catch (e) {
      if (isAuthExpiredError(e)) return false;
      // Lock sudah dilepas pemanggil saat request masih berjalan.
      if (poNomor.value !== po) return false;

      const status = (e as { response?: { status?: number } })?.response
        ?.status;
      error.value = pesanError(e, "PO ini sudah diproses user lain.");

      // Hanya 409 yang berarti lock benar-benar diambil user lain. Gangguan
      // jaringan/server jangan sampai membuang lock yang masih valid.
      if (status !== 409) {
        return false;
      }

      active.value = false;
      stopTimer();
      onLost?.(error.value);
      return false;
    }
  }

  function release(): void {
    const po = poNomor.value;
    poNomor.value = "";
    active.value = false;
    error.value = "";
    stopTimer();
    if (po) {
      void preReceiptApi.releaseLock(po).catch(() => {
        // Lock akan hilang sendiri setelah TTL.
      });
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === "visible" && active.value) {
      void heartbeat();
    }
  }

  // Reload/tutup tab: lepas lock secepatnya. Kalau browser membatalkan request,
  // lock tetap kedaluwarsa sendiri setelah TTL.
  function onBeforeUnload() {
    if (active.value && poNomor.value) {
      releasePreReceiptLockKeepalive(poNomor.value);
    }
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeunload", onBeforeUnload);
  });

  onBeforeUnmount(() => {
    stopTimer();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("beforeunload", onBeforeUnload);
  });

  return { poNomor, active, error, acquire, heartbeat, release };
}
