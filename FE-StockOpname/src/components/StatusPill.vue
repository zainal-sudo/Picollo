<script setup lang="ts">
/** Pil status dokumen: sudah atau belum diproses ke dokumen resmi. */
withDefaults(
  defineProps<{
    closed: boolean;
    openLabel?: string;
    closedLabel?: string;
  }>(),
  {
    openLabel: "Belum diproses",
    closedLabel: "Sudah diproses",
  },
);
</script>

<template>
  <span class="status-pill" :class="closed ? 'is-closed' : 'is-open'">
    <i class="dot" aria-hidden="true" />
    {{ closed ? closedLabel : openLabel }}
  </span>
</template>

<style scoped>
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.status-pill .dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.is-open {
  background: #fff5e6;
  color: #b45309;
}

.is-closed {
  background: #e6f8f1;
  color: #0f9d74;
}
</style>
