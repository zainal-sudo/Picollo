<script setup lang="ts">
/**
 * Logo Piccolo: monogram "P" putih dengan lubang kotak (peti gudang) di
 * perutnya. SVG inline supaya tetap tajam dan tidak menambah permintaan
 * jaringan. `flat` dipakai di atas latar biru (panel login).
 */
import { useId } from "vue";

withDefaults(defineProps<{ size?: number; flat?: boolean }>(), {
  size: 32,
  flat: false,
});

const uid = useId();
const gradId = `piccolo-grad-${uid}`;
const glossId = `piccolo-gloss-${uid}`;
const maskId = `piccolo-mask-${uid}`;
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 64 64"
    role="img"
    aria-label="Piccolo"
    class="piccolo-logo"
  >
    <defs>
      <linearGradient :id="gradId" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#4D86FF" />
        <stop offset="52%" stop-color="#1449F2" />
        <stop offset="100%" stop-color="#0228F8" />
      </linearGradient>
      <radialGradient :id="glossId" cx="0.2" cy="0.08" r="0.9">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.3" />
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
      </radialGradient>
      <mask :id="maskId">
        <rect width="64" height="64" fill="#fff" />
        <rect x="30.95" y="22.2" width="8.6" height="8.6" rx="2.4" fill="#000" />
      </mask>
    </defs>

    <rect
      width="64"
      height="64"
      rx="19"
      :fill="flat ? 'rgba(255,255,255,0.16)' : `url(#${gradId})`"
    />
    <rect
      v-if="!flat"
      width="64"
      height="64"
      rx="19"
      :fill="`url(#${glossId})`"
    />
    <rect
      x="0.75"
      y="0.75"
      width="62.5"
      height="62.5"
      rx="18.5"
      fill="none"
      stroke="#ffffff"
      stroke-opacity="0.22"
      stroke-width="1.5"
    />

    <g :mask="`url(#${maskId})`" fill="#fff">
      <rect x="17.75" y="16" width="9.5" height="32" rx="4.75" />
      <circle cx="35.25" cy="26.5" r="11" />
    </g>
  </svg>
</template>

<style scoped>
.piccolo-logo {
  display: block;
  flex: 0 0 auto;
}
</style>
