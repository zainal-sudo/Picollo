import { onBeforeUnmount, onMounted, ref } from "vue";
import { preDoApi } from "@/api/preDoApi";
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
 * Lock pemilihan SO untuk layar form/entry.
 *
 * Lock diambil saat layar dibuka, diperbarui tiap 30 detik dan saat tab kembali
 * aktif. Lock tidak dilepas otomatis saat unmount karena pindah form → entry
 * masih bagian dari alur yang sama; pemanggil melepasnya lewat `release()` saat
 * Batal/simpan. Kalau layar ditinggalkan begitu saja, lock kedaluwarsa sendiri
 * setelah 2 menit.
 */
export function usePreDoLock(onLost?: (message: string) => void) {
  const nomorSO = ref("");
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

  async function acquire(so: string, isEdit = false): Promise<boolean> {
    const target = String(so || "").trim();
    if (!target) {
      error.value = "SO wajib dipilih.";
      return false;
    }
    try {
      await preDoApi.acquireLock(target, isEdit);
      nomorSO.value = target;
      active.value = true;
      error.value = "";
      startTimer();
      return true;
    } catch (e) {
      if (isAuthExpiredError(e)) return false;
      active.value = false;
      error.value = pesanError(e, "Gagal mengunci SO.");
      return false;
    }
  }

  async function heartbeat(): Promise<boolean> {
    const so = nomorSO.value;
    if (!active.value || !so) return false;
    try {
      await preDoApi.heartbeatLock(so);
      if (nomorSO.value !== so) return false;
      error.value = "";
      return true;
    } catch (e) {
      if (isAuthExpiredError(e)) return false;
      // Lock sudah dilepas pemanggil saat request masih berjalan.
      if (nomorSO.value !== so) return false;

      const status = (e as { response?: { status?: number } })?.response
        ?.status;
      error.value = pesanError(e, "SO ini sudah diproses user lain.");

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
    const so = nomorSO.value;
    nomorSO.value = "";
    active.value = false;
    error.value = "";
    stopTimer();
    if (so) {
      void preDoApi.releaseLock(so).catch(() => {
        // Lock akan hilang sendiri setelah TTL.
      });
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === "visible" && active.value) {
      void heartbeat();
    }
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", onVisibilityChange);
  });

  onBeforeUnmount(() => {
    stopTimer();
    document.removeEventListener("visibilitychange", onVisibilityChange);
  });

  return { nomorSO, active, error, acquire, heartbeat, release };
}
