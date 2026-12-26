<script setup lang="ts">
/**
 * Dropdown pilihan yang ramah dipakai form dokumen.
 *
 * Bukan <select> bawaan: pilihannya tampil sebagai panel membulat dengan
 * centang pada nilai aktif, jadi tidak terasa kaku di HP maupun desktop.
 * Nilai tetap satu string (kode) seperti select biasa.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";

type Opsi = Record<string, unknown>;

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: Opsi[];
    valueKey?: string;
    labelKey?: string;
    placeholder?: string;
    disabled?: boolean;
    loading?: boolean;
    /** Nama ikon Material Symbols di kiri kontrol. */
    icon?: string;
    id?: string;
    ariaLabel?: string;
  }>(),
  {
    valueKey: "kode",
    labelKey: "nama",
    placeholder: "Pilih",
    disabled: false,
    loading: false,
    icon: "",
    id: undefined,
    ariaLabel: undefined,
  },
);

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const open = ref(false);
const rootRef = ref<HTMLElement | null>(null);
const searchRef = ref<HTMLInputElement | null>(null);
const cari = ref("");

const nilai = (o: Opsi) => String(o[props.valueKey] ?? "");
const teks = (o: Opsi) => String(o[props.labelKey] ?? "");

const dipilih = computed(() =>
  props.options.find((o) => nilai(o) === String(props.modelValue)),
);

const label = computed(() => (dipilih.value ? teks(dipilih.value) : ""));

const opsiTampil = computed(() => {
  const kata = cari.value.trim().toLowerCase();
  if (!kata) return props.options;
  return props.options.filter((o) => {
    const kode = nilai(o).toLowerCase();
    const nama = teks(o).toLowerCase();
    return kode.includes(kata) || nama.includes(kata);
  });
});

function tutup() {
  open.value = false;
  cari.value = "";
}

async function toggle() {
  if (props.disabled || props.loading) return;
  if (open.value) {
    tutup();
    return;
  }
  cari.value = "";
  open.value = true;
  await nextTick();
  searchRef.value?.focus();
}

function pilih(value: string) {
  emit("update:modelValue", value);
  tutup();
}

function onDocClick(e: MouseEvent) {
  if (!open.value) return;
  if (rootRef.value?.contains(e.target as Node)) return;
  tutup();
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && open.value) tutup();
}

onMounted(() => {
  document.addEventListener("click", onDocClick);
  window.addEventListener("keydown", onKey);
});

onBeforeUnmount(() => {
  document.removeEventListener("click", onDocClick);
  window.removeEventListener("keydown", onKey);
});
</script>

<template>
  <div ref="rootRef" class="picker">
    <button
      :id="id"
      class="picker-trigger"
      :class="{
        'is-open': open,
        'has-value': !!modelValue,
        'is-disabled': disabled,
      }"
      type="button"
      :disabled="disabled || loading"
      :aria-expanded="open"
      :aria-label="ariaLabel || undefined"
      aria-haspopup="listbox"
      @click="toggle"
    >
      <span v-if="icon" class="material-symbols-outlined picker-icon">
        {{ icon }}
      </span>
      <span class="picker-text" :class="{ 'is-empty': !modelValue }">
        {{ loading ? "Memuat..." : label || placeholder }}
      </span>
      <span
        class="material-symbols-outlined picker-chevron"
        :class="{ 'is-open': open }"
      >
        expand_more
      </span>
    </button>

    <Transition name="picker-drop">
      <div v-if="open" class="picker-panel">
        <div class="picker-search">
          <span class="material-symbols-outlined picker-search-icon" aria-hidden="true">
            search
          </span>
          <input
            ref="searchRef"
            v-model="cari"
            class="picker-search-input"
            type="search"
            placeholder="Cari pilihan..."
            aria-label="Cari pilihan"
            autocomplete="off"
            enterkeyhint="search"
          />
        </div>

        <div class="picker-options" role="listbox">
          <button
            v-for="(o, i) in opsiTampil"
            :key="nilai(o)"
            class="picker-option"
            :class="{ 'is-active': nilai(o) === String(modelValue) }"
            :style="{ '--i': i }"
            type="button"
            role="option"
            :aria-selected="nilai(o) === String(modelValue)"
            @click="pilih(nilai(o))"
          >
            <span class="picker-option-label">{{ teks(o) }}</span>
            <span
              v-if="nilai(o) === String(modelValue)"
              class="material-symbols-outlined picker-check"
            >
              check
            </span>
          </button>

          <div v-if="!opsiTampil.length" class="picker-empty">
            {{ cari.trim() ? "Pilihan tidak ditemukan." : "Belum ada pilihan." }}
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>
