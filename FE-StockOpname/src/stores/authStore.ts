import { computed, ref } from "vue";
import { defineStore } from "pinia";
import {
  authApi,
  type AuthUser,
  type LoginPayload,
} from "@/api/authApi";
import { PRE_DO_MENU_ROUTE, releasePreDoLockKeepalive } from "@/api/preDoApi";
import {
  PRE_RECEIPT_MENU_ROUTE,
  releasePreReceiptLockKeepalive,
} from "@/api/preReceiptApi";
import { useOpnameStore } from "@/stores/opnameStore";
import { usePreDoStore } from "@/stores/preDoStore";
import { usePreReceiptStore } from "@/stores/preReceiptStore";

const TOKEN_KEY = "opname_token";
const USER_KEY = "opname_user";

function readUser(): AuthUser | null {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

export const useAuthStore = defineStore("auth", () => {
  const token = ref<string | null>(localStorage.getItem(TOKEN_KEY));
  const user = ref<AuthUser | null>(readUser());

  const isAuthenticated = computed(() => !!token.value && !!user.value);
  const userKode = computed(() => user.value?.kode || "");
  const menus = computed(() => user.value?.menus || []);

  /**
   * Menu yang boleh dibuka. Login mengirim daftar thakuser beserta men_route,
   * jadi FE tidak perlu menebak MEN_ID (yang berbeda antar database).
   * Sesi lama tanpa `menus` dianggap tidak punya akses; user perlu login ulang.
   */
  function canAccess(route: string): boolean {
    const target = String(route || "").trim();
    if (!target) return false;
    return menus.value.some(
      (menu) => String(menu.men_route || "").trim() === target,
    );
  }

  const canAccessPreDo = computed(() => canAccess(PRE_DO_MENU_ROUTE));
  const canAccessPreReceipt = computed(() =>
    canAccess(PRE_RECEIPT_MENU_ROUTE),
  );

  async function login(payload: LoginPayload): Promise<void> {
    const result = await authApi.login(payload);
    token.value = result.token;
    user.value = result.user;
    localStorage.setItem(TOKEN_KEY, result.token);
    localStorage.setItem(USER_KEY, JSON.stringify(result.user));
    localStorage.removeItem("opname_dbase");
    localStorage.removeItem("opname_sumber");
  }

  /**
   * Akhiri sesi. Draft pekerjaan dibuang supaya user berikutnya di perangkat
   * yang sama tidak mewarisi data pelanggan/barang. Saat token kedaluwarsa,
   * App.vue memakai `keepDrafts` agar pekerjaan yang belum disimpan tidak hilang.
   */
  function logout(options: { keepDrafts?: boolean } = {}): void {
    if (!options.keepDrafts) {
      const preDo = usePreDoStore();
      // Lepas lock sebelum token dihapus. fetch keepalive dipakai karena
      // logout bisa langsung diikuti pindah halaman.
      if (preDo.nomorSO) releasePreDoLockKeepalive(preDo.nomorSO);
      preDo.clear();

      const preReceipt = usePreReceiptStore();
      if (preReceipt.poNomor) {
        releasePreReceiptLockKeepalive(preReceipt.poNomor);
      }
      preReceipt.clear();
      useOpnameStore().clear();
    }
    token.value = null;
    user.value = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  return {
    token,
    user,
    isAuthenticated,
    userKode,
    menus,
    canAccess,
    canAccessPreDo,
    canAccessPreReceipt,
    login,
    logout,
  };
});
