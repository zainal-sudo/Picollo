<script setup lang="ts">
/** Tombol mikrofon dengan status mendengar; getar singkat saat ditekan. */
withDefaults(
  defineProps<{
    listening?: boolean;
    disabled?: boolean;
    label?: string;
  }>(),
  { listening: false, disabled: false, label: "Bicara" },
);

const emit = defineEmits<{ (e: "tap"): void }>();

function onClick() {
  navigator.vibrate?.(15);
  emit("tap");
}
</script>

<template>
  <button
    type="button"
    class="mic-btn"
    :class="{ listening }"
    :disabled="disabled"
    :aria-label="label"
    :aria-pressed="listening"
    @click="onClick"
  >
    <span class="material-symbols-outlined">{{
      listening ? "graphic_eq" : "mic"
    }}</span>
  </button>
</template>
