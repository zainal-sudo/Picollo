<script setup lang="ts">
/**
 * Kerangka layar mobile: header gradien sticky, isi yang bisa di-scroll, dan
 * slot footer untuk bottom bar. Lebar dibatasi 520px supaya tetap enak dibuka
 * di tablet/desktop tanpa melebar.
 *
 * `hero` menampilkan baris merek Piccolo di atas judul besar (dipakai Beranda).
 * `nav` menambah ruang bawah untuk navigasi bawah.
 */
import { useRouter } from "vue-router";
import PiccoloLogo from "@/components/PiccoloLogo.vue";

withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    back?: boolean;
    hero?: boolean;
    nav?: boolean;
  }>(),
  { back: false, hero: false, nav: false },
);

const router = useRouter();

function goBack() {
  if (window.history.length > 1) router.back();
  else router.replace("/");
}
</script>

<template>
  <div class="page" :class="{ 'has-nav': nav }">
    <header class="hdr" :class="{ 'hdr-hero': hero }">
      <div v-if="hero" class="hdr-brand">
        <PiccoloLogo :size="30" />
        <span class="brand-name">Piccolo</span>
        <div class="hdr-actions" style="margin-left: auto">
          <slot name="actions" />
        </div>
      </div>

      <div class="hdr-top">
        <button
          v-if="back"
          class="hdr-btn"
          type="button"
          aria-label="Kembali"
          @click="goBack"
        >
          <span class="material-symbols-outlined">arrow_back</span>
        </button>
        <div class="hdr-title">
          <strong>{{ title }}</strong>
          <span v-if="subtitle" class="hdr-sub">{{ subtitle }}</span>
        </div>
        <div v-if="!hero" class="hdr-actions">
          <slot name="actions" />
        </div>
      </div>

      <slot name="hero" />
    </header>

    <div class="page-body">
      <slot />
    </div>

    <slot name="footer" />
  </div>
</template>
