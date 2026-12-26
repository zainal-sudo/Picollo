<script setup lang="ts">
/** Kotak ikon berwarna untuk kartu pekerjaan dan kartu dokumen. */
withDefaults(
  defineProps<{
    icon: string;
    tone?: "brand" | "mint" | "violet" | "amber";
    size?: number;
  }>(),
  { tone: "brand", size: 44 },
);
</script>

<template>
  <span
    class="icon-badge"
    :class="`tone-${tone}`"
    :style="{ width: `${size}px`, height: `${size}px` }"
    aria-hidden="true"
  >
    <span class="material-symbols-outlined">{{ icon }}</span>
  </span>
</template>
