import { computed, onBeforeUnmount, onMounted, ref } from "vue";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * Tombol "Pasang" hanya muncul kalau Chrome mengirim beforeinstallprompt.
 * Di iOS acara ini tidak ada, jadi tombol otomatis tidak tampil.
 */
export function useInstallPrompt() {
  const deferred = ref<BeforeInstallPromptEvent | null>(null);
  const installed = ref(false);

  function onBeforeInstall(event: Event) {
    event.preventDefault();
    deferred.value = event as BeforeInstallPromptEvent;
  }

  function onInstalled() {
    installed.value = true;
    deferred.value = null;
  }

  onMounted(() => {
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
  });

  onBeforeUnmount(() => {
    window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    window.removeEventListener("appinstalled", onInstalled);
  });

  const canInstall = computed(() => !!deferred.value);

  async function install(): Promise<boolean> {
    const event = deferred.value;
    if (!event) return false;
    await event.prompt();
    const choice = await event.userChoice;
    deferred.value = null;
    return choice.outcome === "accepted";
  }

  return { canInstall, installed, install };
}
