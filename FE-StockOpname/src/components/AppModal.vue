<script setup lang="ts">
/** Bottom sheet: tutup lewat tombol, klik area gelap, atau Escape. */
import { onMounted, onUnmounted } from "vue";

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();

function close() {
  emit("update:modelValue", false);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && props.modelValue) close();
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onUnmounted(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="modelValue"
      class="overlay"
      role="dialog"
      aria-modal="true"
      @click.self="close"
    >
      <div class="sheet">
        <div class="sheet-head">
          <h2><slot name="title" /></h2>
          <button class="icon-btn" type="button" aria-label="Tutup" @click="close">
            <span class="material-symbols-outlined">close</span>
          </button>
        </div>
        <div class="sheet-body">
          <slot />
        </div>
        <div v-if="$slots.footer" class="sheet-foot">
          <slot name="footer" />
        </div>
      </div>
    </div>
  </Teleport>
</template>
