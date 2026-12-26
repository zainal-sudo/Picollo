<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import { useToast } from "vue-toastification";
import PiccoloLogo from "@/components/PiccoloLogo.vue";
import { useAuthStore } from "@/stores/authStore";
import { authApi, type AuthUserOption } from "@/api/authApi";
import {
  clearLogin,
  loadLogin,
  saveLogin,
  SAVED_LOGIN_MAX_DAYS,
  savedLoginDaysLeft,
} from "@/utils/loginRemember";

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const toast = useToast();

const username = ref("");
const password = ref("");
const loading = ref(false);
const error = ref("");
const version = __APP_VERSION__;
const build = __APP_BUILD__;

const showPass = ref(false);
const passwordRef = ref<HTMLInputElement | null>(null);

// ── Daftar user aplikasi ────────────────────────────────────────────────
const users = ref<AuthUserOption[]>([]);
const usersLoading = ref(false);
const userError = ref("");
const userOpen = ref(false);
const userBtnRef = ref<HTMLElement | null>(null);
const userPanelRef = ref<HTMLElement | null>(null);
const usernameRef = ref<HTMLInputElement | null>(null);

/** Kata kunci untuk menyaring daftar user saat user mengetik. */
const userQuery = ref("");

const visibleUsers = computed(() => {
  const q = userQuery.value.trim().toLowerCase();
  if (!q) return users.value;
  return users.value.filter(
    (u) =>
      String(u.kode || "").toLowerCase().includes(q) ||
      String(u.nama || "").toLowerCase().includes(q),
  );
});

const userHint = computed(
  () => "Pilih user dari daftar, atau ketik username sendiri.",
);

const emptyUserText = computed(
  () => "Daftar user tidak tersedia. Ketik username manual.",
);

const sameKode = (a: string, b: string) =>
  String(a).trim().toUpperCase() === String(b).trim().toUpperCase();

async function loadUsers() {
  userError.value = "";
  usersLoading.value = true;
  try {
    users.value = await authApi.listUsers();
  } catch (e: any) {
    users.value = [];
    userError.value =
      e?.response?.data?.message ||
      "Gagal memuat daftar user. Periksa koneksi ke server.";
  } finally {
    usersLoading.value = false;
  }
}

function openUser() {
  if (loading.value) return;
  userQuery.value = "";
  userOpen.value = true;
  // Coba lagi bila daftar sebelumnya gagal dimuat.
  if (!users.value.length && !usersLoading.value) void loadUsers();
}

function onUserInput() {
  userQuery.value = username.value;
  if (!userOpen.value) userOpen.value = true;
}

/** Samakan huruf besar/kecil dengan kode user di daftar. */
function normalizeUsername() {
  const cocok = users.value.find((u) => sameKode(u.kode, username.value));
  if (cocok) username.value = cocok.kode;
}

function toggleUser() {
  if (loading.value || usersLoading.value) return;
  if (userOpen.value) {
    userOpen.value = false;
    return;
  }
  userOpen.value = true;
  userQuery.value = "";
}

function selectUser(kode: string) {
  username.value = kode;
  userQuery.value = "";
  userOpen.value = false;
  void nextTick(() => passwordRef.value?.focus());
}

// ── Simpan password di perangkat (opt-in, 30 hari) ──────────────────────
const rememberPassword = ref(false);
const hasSavedLogin = ref(false);
const savedRemainingDays = ref(0);

function restoreSavedLogin() {
  const saved = loadLogin();
  if (!saved) return;

  hasSavedLogin.value = true;
  savedRemainingDays.value = savedLoginDaysLeft(saved);

  if (users.value.length && !users.value.some((u) => sameKode(u.kode, saved.username))) {
    return;
  }

  username.value = saved.username;
  password.value = saved.password;
  rememberPassword.value = true;
}

function forgetSavedLogin() {
  clearLogin();
  hasSavedLogin.value = false;
  savedRemainingDays.value = 0;
  rememberPassword.value = false;
  password.value = "";
  toast.info("Password tersimpan di perangkat ini dihapus.");
  void nextTick(() => passwordRef.value?.focus());
}

// Tutup dropdown saat klik di luar.
function onDocumentClick(e: MouseEvent) {
  if (!userOpen.value) return;
  const target = e.target as Node;
  if (
    userBtnRef.value?.contains(target) ||
    userPanelRef.value?.contains(target)
  ) {
    return;
  }
  userOpen.value = false;
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && userOpen.value) userOpen.value = false;
}

onMounted(async () => {
  document.addEventListener("click", onDocumentClick);
  window.addEventListener("keydown", onKeydown);

  if (route.query.expired) {
    toast.info("Sesi berakhir. Silakan masuk lagi.");
  }
  try {
    await loadUsers();
    restoreSavedLogin();
  } catch {
    error.value = "Gagal memuat daftar user. Periksa koneksi ke server.";
  }

  // Fokus ke langkah berikutnya yang paling mungkin dibutuhkan.
  void nextTick(() => {
    if (rememberPassword.value && password.value) return;
    if (!username.value) usernameRef.value?.focus();
    else passwordRef.value?.focus();
  });
});

onBeforeUnmount(() => {
  document.removeEventListener("click", onDocumentClick);
  window.removeEventListener("keydown", onKeydown);
});

// ── Login ───────────────────────────────────────────────────────────────
async function submit() {
  error.value = "";
  normalizeUsername();

  if (!username.value.trim()) {
    error.value = "Pilih atau ketik username terlebih dahulu.";
    return;
  }
  if (!password.value) {
    error.value = "Password wajib diisi.";
    return;
  }

  loading.value = true;
  try {
    await auth.login({
      username: username.value.trim(),
      password: password.value,
    });

    // Simpan/hapus kredensial hanya setelah login benar-benar berhasil,
    // supaya password yang salah tidak pernah ikut tersimpan.
    if (rememberPassword.value) {
      const tersimpan = saveLogin({
        username: username.value.trim(),
        password: password.value,
      });
      hasSavedLogin.value = tersimpan;
      if (tersimpan) savedRemainingDays.value = SAVED_LOGIN_MAX_DAYS;
      // localStorage penuh/diblokir (mode private): jangan biarkan checkbox
      // seolah-olah aktif.
      if (!tersimpan) rememberPassword.value = false;
    } else {
      clearLogin();
      hasSavedLogin.value = false;
      savedRemainingDays.value = 0;
    }

    toast.success(`Selamat datang, ${auth.user?.nama || auth.userKode}`);
    router.replace({ name: "home" });
  } catch (e: any) {
    error.value =
      e?.response?.data?.message ||
      "Gagal masuk. Periksa username dan password.";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="login-screen">
    <header class="login-hero">
      <div class="login-brand">
        <PiccoloLogo :size="42" flat />
        <span class="brand-name">Piccolo</span>
      </div>
      <h1>Gudang lebih ringan.</h1>
      <p>Masuk untuk menghitung stok dan menyiapkan dokumen gudang.</p>
    </header>

    <form class="login-card" @submit.prevent="submit">
      <div class="label-row">
        <span class="section-title">Masuk ke gudang</span>
      </div>

      <!-- Username: pilih dari daftar user, atau ketik manual -->
      <div class="field">
        <label for="username">Username</label>
        <div ref="userBtnRef" class="user-picker">
          <div
            class="user-trigger"
            :class="{ 'is-open': userOpen, 'has-value': !!username }"
          >
            <span class="material-symbols-outlined user-trigger-icon">
              person
            </span>
            <input
              id="username"
              ref="usernameRef"
              v-model="username"
              class="user-input"
              type="text"
              autocomplete="username"
              autocapitalize="none"
              spellcheck="false"
              role="combobox"
              aria-haspopup="listbox"
              :aria-expanded="userOpen"
              :disabled="loading"
              :placeholder="
                usersLoading ? 'Memuat daftar user...' : 'Pilih username'
              "
              @click="openUser"
              @input="onUserInput"
              @keydown.down.prevent="openUser"
              @blur="normalizeUsername"
              @keydown.esc="userOpen = false"
            />
            <button
              type="button"
              class="user-chevron-btn"
              aria-label="Buka daftar user"
              :disabled="loading || usersLoading"
              @mousedown.prevent
              @click="toggleUser"
            >
              <span
                class="material-symbols-outlined user-chevron"
                :class="{ 'is-open': userOpen }"
              >
                expand_more
              </span>
            </button>
          </div>

          <Transition name="user-drop">
            <div
              v-if="userOpen"
              ref="userPanelRef"
              class="user-menu"
              role="listbox"
              aria-label="Daftar user"
            >
              <button
                v-for="(u, i) in visibleUsers"
                :key="u.kode"
                type="button"
                class="user-option"
                :class="{ 'is-active': sameKode(u.kode, username) }"
                :style="{ '--i': i }"
                role="option"
                :aria-selected="sameKode(u.kode, username)"
                @click="selectUser(u.kode)"
              >
                <span class="material-symbols-outlined user-badge">
                  account_circle
                </span>
                <span class="user-info">
                  <span class="user-name">{{ u.nama }}</span>
                  <span class="user-sub">{{ u.kode }}</span>
                </span>
                <span
                  v-if="sameKode(u.kode, username)"
                  class="material-symbols-outlined user-check"
                >
                  check_circle
                </span>
              </button>

              <div v-if="usersLoading" class="user-empty">
                <span class="spinner" /> Memuat user...
              </div>
              <div v-else-if="!visibleUsers.length" class="user-empty">
                {{
                  userQuery.trim()
                    ? "Tidak ada user yang cocok."
                    : emptyUserText
                }}
              </div>
            </div>
          </Transition>
        </div>
        <p v-if="userError" class="small field-error">{{ userError }}</p>
        <p v-else class="small muted">{{ userHint }}</p>
      </div>

      <div class="field">
        <label for="password">Password</label>
        <div class="pass-wrap">
          <span class="material-symbols-outlined pass-icon">lock</span>
          <input
            id="password"
            ref="passwordRef"
            v-model="password"
            class="input pass-input"
            :type="showPass ? 'text' : 'password'"
            autocomplete="current-password"
            :disabled="loading"
            placeholder="Masukkan password"
          />
          <button
            type="button"
            class="pass-toggle"
            :aria-label="showPass ? 'Sembunyikan password' : 'Tampilkan password'"
            tabindex="-1"
            @click="showPass = !showPass"
          >
            <span class="material-symbols-outlined">
              {{ showPass ? "visibility_off" : "visibility" }}
            </span>
          </button>
        </div>
      </div>

      <!-- Simpan password di perangkat -->
      <div class="remember-row">
        <label class="remember-check" :class="{ 'is-on': rememberPassword }">
          <input
            v-model="rememberPassword"
            type="checkbox"
            class="remember-input"
            :disabled="loading"
          />
          <span class="remember-box">
            <span class="material-symbols-outlined">check</span>
          </span>
          <span class="remember-text">
            <span class="remember-title">
              <span class="material-symbols-outlined">save</span>
              Simpan password di perangkat ini
            </span>
            <span class="remember-hint">
              <template v-if="hasSavedLogin && savedRemainingDays > 0">
                Password tersimpan, sisa {{ savedRemainingDays }} hari.
              </template>
              <template v-else>
                Berlaku {{ SAVED_LOGIN_MAX_DAYS }} hari. Jangan aktifkan di
                perangkat yang dipakai bersama.
              </template>
            </span>
          </span>
        </label>
        <button
          v-if="hasSavedLogin"
          type="button"
          class="remember-forget"
          :disabled="loading"
          @click="forgetSavedLogin"
        >
          Hapus
        </button>
      </div>

      <div v-if="error" class="alert">{{ error }}</div>

      <button class="btn btn-primary btn-block" type="submit" :disabled="loading">
        <span v-if="loading" class="spinner" />
        <span>{{ loading ? "Memproses..." : "Masuk" }}</span>
        <span v-if="!loading" class="material-symbols-outlined">
          arrow_forward
        </span>
      </button>
    </form>

    <p class="login-foot">Piccolo · versi {{ version }} · build {{ build }}</p>
  </div>
</template>

<style scoped>
.login-hero .login-brand .brand-name {
  color: #fff;
}

.login-card .btn-primary {
  margin-top: 2px;
  height: 54px;
  font-size: 14px;
}

.login-card .spinner {
  width: 16px;
  height: 16px;
  border-color: rgba(255, 255, 255, 0.35);
  border-top-color: #fff;
}

.field-error {
  color: var(--c-danger);
}

/* ── Dropdown username ──────────────────────────────────────────────── */
.user-picker {
  position: relative;
}

.user-trigger {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 50px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 14px;
  background: var(--c-surface);
  color: var(--c-text);
  text-align: left;
  font: inherit;
  cursor: text;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    background 0.18s ease;
}

.user-trigger.is-open,
.user-trigger:focus-within {
  outline: none;
  border-color: var(--brand-500);
  background: #fff;
  box-shadow: 0 0 0 4px var(--c-focus-ring);
}

.user-trigger:disabled {
  opacity: 0.6;
  cursor: default;
}

.user-trigger-icon {
  flex: 0 0 auto;
  font-size: 21px;
  color: var(--c-muted);
  transition: color 0.18s ease, transform 0.25s ease;
}

.user-trigger.has-value .user-trigger-icon {
  color: var(--brand-600);
}

.user-trigger.is-open .user-trigger-icon {
  transform: scale(1.08);
}

.user-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--c-text);
  font: inherit;
  font-weight: 600;
  outline: none;
}

.user-input::placeholder {
  font-weight: 500;
  color: var(--c-muted);
}

.user-chevron-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  margin-right: -6px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;
}

.user-chevron-btn:hover:not(:disabled) {
  background: var(--c-primary-soft-2);
  color: var(--brand-600);
}

.user-chevron-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.user-chevron {
  flex: 0 0 auto;
  font-size: 22px;
  color: var(--c-muted);
  transition: transform 0.28s cubic-bezier(0.2, 1.3, 0.36, 1);
}

.user-chevron.is-open {
  transform: rotate(180deg);
  color: var(--brand-600);
}

.user-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 30;
  max-height: 236px;
  overflow-y: auto;
  padding: 6px;
  border: var(--hairline);
  border-radius: 18px;
  background: #fff;
  box-shadow: var(--shadow-raised);
}

.user-option {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  text-align: left;
  font: inherit;
  cursor: pointer;
  animation: user-option-in 0.3s cubic-bezier(0.2, 1.3, 0.36, 1) both;
  animation-delay: calc(var(--i, 0) * 45ms);
  transition: background 0.16s ease, transform 0.16s ease;
}

.user-option:hover {
  background: var(--c-surface);
  transform: translateX(2px);
}

.user-option.is-active {
  background: var(--c-primary-soft-2);
}

.user-badge {
  flex: 0 0 auto;
  font-size: 26px;
  color: var(--c-muted);
  transition: color 0.16s ease;
}

.user-option.is-active .user-badge {
  color: var(--brand-600);
}

.user-info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.user-name {
  font-size: 13px;
  font-weight: 700;
  color: var(--c-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-option.is-active .user-name {
  color: var(--brand-700);
}

.user-sub {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--c-muted);
}

.user-check {
  flex: 0 0 auto;
  font-size: 19px;
  color: var(--brand-600);
}

.user-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px 10px;
  font-size: 12px;
  color: var(--c-muted);
  text-align: center;
}

@keyframes user-option-in {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* Animasi panel dropdown */
.user-drop-enter-active {
  transition:
    opacity 0.2s ease,
    transform 0.24s cubic-bezier(0.2, 1.3, 0.36, 1);
}
.user-drop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}
.user-drop-enter-from,
.user-drop-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.99);
}

/* ── Password ────────────────────────────────────────────────────────── */
.pass-wrap {
  position: relative;
}

.pass-icon {
  position: absolute;
  top: 50%;
  left: 14px;
  transform: translateY(-50%);
  font-size: 20px;
  color: var(--c-muted);
  pointer-events: none;
  transition: color 0.18s ease;
}

.pass-wrap:focus-within .pass-icon {
  color: var(--brand-600);
}

.pass-input {
  padding-left: 42px;
  padding-right: 48px;
}

.pass-toggle {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;
}

.pass-toggle:hover {
  background: rgba(20, 73, 242, 0.07);
  color: var(--brand-600);
}

.pass-toggle .material-symbols-outlined {
  font-size: 20px;
}

/* ── Simpan password ─────────────────────────────────────────────────── */
.remember-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-top: -2px;
}

.remember-check {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  flex: 1;
  min-width: 0;
  cursor: pointer;
  user-select: none;
}

.remember-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}

.remember-box {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  border: 1.5px solid #d5dbe6;
  border-radius: 6px;
  background: #fff;
  color: transparent;
  transition:
    background 0.18s ease,
    border-color 0.18s ease,
    color 0.18s ease,
    transform 0.18s ease,
    box-shadow 0.18s ease;
}

.remember-box .material-symbols-outlined {
  font-size: 14px;
  font-weight: 700;
}

.remember-check.is-on .remember-box {
  background: var(--brand-600);
  border-color: var(--brand-700);
  color: #fff;
  box-shadow: 0 2px 6px var(--c-fab-shadow);
}

.remember-check.is-on .remember-box:active {
  transform: scale(0.88);
}

.remember-input:focus-visible + .remember-box {
  box-shadow: 0 0 0 3px var(--c-focus-ring);
}

.remember-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.remember-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--c-text);
}

.remember-title .material-symbols-outlined {
  font-size: 15px;
  color: var(--c-muted);
  transition: color 0.18s ease;
}

.remember-check.is-on .remember-title,
.remember-check.is-on .remember-title .material-symbols-outlined {
  color: var(--brand-700);
}

.remember-hint {
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--c-muted);
}

.remember-forget {
  flex: 0 0 auto;
  padding: 3px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--brand-600);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.16s ease, opacity 0.16s ease;
}

.remember-forget:hover:not(:disabled) {
  background: var(--c-primary-soft-2);
}

.remember-forget:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: reduce) {
  .user-trigger,
  .user-chevron,
  .user-option,
  .remember-box,
  .user-trigger-icon {
    transition: none !important;
  }

  .user-option {
    animation: none !important;
  }
}
</style>
