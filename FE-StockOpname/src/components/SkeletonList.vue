<script setup lang="ts">
/** Rangka kartu saat daftar dokumen sedang dimuat. */
withDefaults(defineProps<{ count?: number }>(), { count: 3 });
</script>

<template>
  <div class="doc-list" aria-hidden="true">
    <div v-for="n in count" :key="n" class="skel-card">
      <span class="skel skel-badge" />
      <div class="skel-lines">
        <span class="skel skel-line w-40" />
        <span class="skel skel-line w-70" />
        <span class="skel skel-line w-55" />
      </div>
    </div>
  </div>
</template>
