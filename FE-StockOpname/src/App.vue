<script setup lang="ts">
/**
 * Kerangka aplikasi. Token bisa kedaluwarsa kapan saja (JWT 8 jam), jadi
 * event `auth:expired` dari interceptor axios langsung mengakhiri sesi dan
 * membawa user kembali ke layar login tanpa perlu muat ulang manual.
 */
import { onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import { useAuthStore } from "@/stores/authStore";

const router = useRouter();
const auth = useAuthStore();

function onAuthExpired() {
  // Token habis bukan tindakan user: pertahankan draft supaya bisa dilanjutkan
  // setelah login ulang.
  auth.logout({ keepDrafts: true });
  if (router.currentRoute.value.name !== "login") {
    router.replace({ name: "login", query: { expired: "1" } });
  }
}

onMounted(() => window.addEventListener("auth:expired", onAuthExpired));
onUnmounted(() => {
  window.removeEventListener("auth:expired", onAuthExpired);
});
</script>

<template>
  <router-view />
</template>
