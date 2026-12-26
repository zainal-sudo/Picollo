<script setup lang="ts">
/**
 * Beranda Piccolo: sapaan, satu kartu aksi utama, pintasan pekerjaan gudang,
 * dan ringkasan cabang. Menu yang tampil mengikuti hak akses dari login;
 * tidak ada data contoh.
 */
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import MobileLayout from "@/components/MobileLayout.vue";
import AppModal from "@/components/AppModal.vue";
import IconBadge from "@/components/IconBadge.vue";
import { useAuthStore } from "@/stores/authStore";
import { useInstallPrompt } from "@/composables/useInstallPrompt";

const router = useRouter();
const toast = useToast();
const auth = useAuthStore();
const { canInstall, install } = useInstallPrompt();

const accountOpen = ref(false);

const namaTampil = computed(() => auth.user?.nama || auth.userKode || "Petugas");

const sapaan = computed(() => {
  const nama = namaTampil.value.trim().split(/\s+/)[0] || "Petugas";
  return `Halo, ${nama}`;
});

const inisial = computed(() =>
  namaTampil.value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((kata) => kata.charAt(0).toUpperCase())
    .join(""),
);

function logout() {
  auth.logout();
  router.replace({ name: "login" });
}

async function runInstall() {
  const ok = await install();
  if (ok) {
    toast.success("Aplikasi dipasang ke layar utama.");
    accountOpen.value = false;
  }
}
</script>

<template>
  <MobileLayout
    :title="sapaan"
    :subtitle="'Aplikasi Stok Opname'"
    hero
    nav
  >
    <template #actions>
      <button
        v-if="canInstall"
        class="hdr-btn"
        type="button"
        aria-label="Pasang aplikasi"
        @click="runInstall"
      >
        <span class="material-symbols-outlined">install_mobile</span>
      </button>
      <button
        class="hdr-avatar"
        type="button"
        aria-label="Buka akun"
        @click="accountOpen = true"
      >
        {{ inisial }}
      </button>
    </template>

    <section class="promo-card">
      <span class="promo-tag">Hitung Stok</span>
      <h2>Mulai hitung stok gudang</h2>
      <p>Catat stok fisik, lalu koreksi selisihnya langsung dari HP.</p>
      <button
        class="promo-cta"
        type="button"
        @click="router.push({ name: 'list' })"
      >
        Buka Hitung Stok
        <span class="material-symbols-outlined">arrow_forward</span>
      </button>
    </section>

    <div class="section-head">
      <span class="section-title">Pekerjaan</span>
      <span class="small muted">Pilih menu</span>
    </div>

    <div class="quick-row">
      <button
        class="quick-item"
        type="button"
        @click="router.push({ name: 'list' })"
      >
        <IconBadge icon="inventory_2" tone="brand" />
        <span class="q-label">Hitung Stok</span>
      </button>

      <button
        v-if="auth.canAccessPreDo"
        class="quick-item"
        type="button"
        @click="router.push({ name: 'pre-do' })"
      >
        <IconBadge icon="local_shipping" tone="mint" />
        <span class="q-label">Pre-DO</span>
      </button>

      <button
        v-if="auth.canAccessPreReceipt"
        class="quick-item"
        type="button"
        @click="router.push({ name: 'pre-penerimaan' })"
      >
        <IconBadge icon="move_to_inbox" tone="amber" />
        <span class="q-label">Pre-Penerimaan</span>
      </button>
    </div>

    <AppModal v-model="accountOpen">
      <template #title>Akun</template>

      <div class="account-head">
        <span class="avatar">{{ inisial }}</span>
        <div>
          <strong>{{ namaTampil }}</strong>
          <span>{{ auth.userKode }}</span>
        </div>
      </div>

      <div class="account-list">
        <div class="account-row">
          <span class="material-symbols-outlined">lock</span>
          <span>
            Hak akses
            <span class="row-sub">
              {{ auth.canAccessPreDo ? "Pre-DO" : "" }}
              {{ auth.canAccessPreReceipt ? "· Pre-Penerimaan" : "" }}
            </span>
          </span>
        </div>

        <button
          v-if="canInstall"
          class="account-row"
          type="button"
          @click="runInstall"
        >
          <span class="material-symbols-outlined">install_mobile</span>
          <span>Pasang ke layar utama</span>
          <span class="material-symbols-outlined chevron">chevron_right</span>
        </button>

        <button class="account-row danger" type="button" @click="logout">
          <span class="material-symbols-outlined">logout</span>
          <span>Keluar akun</span>
        </button>
      </div>
    </AppModal>

    <template #footer>
      <nav class="bottom-nav" aria-label="Navigasi utama">
        <button class="nav-item active" type="button" aria-current="page">
          <span class="material-symbols-outlined">home</span>
          Beranda
        </button>
        <button class="nav-item" type="button" @click="accountOpen = true">
          <span class="material-symbols-outlined">person</span>
          Akun
        </button>
      </nav>
    </template>
  </MobileLayout>
</template>
