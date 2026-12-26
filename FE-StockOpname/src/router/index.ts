import { createRouter, createWebHistory } from "vue-router";
import { useAuthStore } from "@/stores/authStore";

/**
 * Rute aplikasi.
 *
 * Beranda memilih pekerjaan: Hitung Stok, Pre-DO, atau Pre-Penerimaan. Menu
 * Pre-DO/Pre-Penerimaan hanya tersedia bila user punya hak akses pada menu
 * backend masing-masing; daftar menu dikirim saat login dan disimpan bersama
 * sesi.
 */
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: "/login",
      name: "login",
      component: () => import("@/views/LoginView.vue"),
      meta: { title: "Masuk", requiresAuth: false },
    },
    {
      path: "/",
      name: "home",
      component: () => import("@/views/HomeView.vue"),
      meta: { title: "Beranda", requiresAuth: true },
    },
    {
      path: "/hitung-stok",
      name: "list",
      component: () => import("@/views/OpnameListView.vue"),
      meta: { title: "Hitung Stok", requiresAuth: true },
    },
    {
      path: "/hitung-stok/new",
      name: "form",
      component: () => import("@/views/OpnameFormView.vue"),
      meta: { title: "Hitung Stok Baru", requiresAuth: true },
    },
    {
      path: "/hitung-stok/entry",
      name: "entry",
      component: () => import("@/views/ItemEntryView.vue"),
      meta: { title: "Input Barang", requiresAuth: true },
    },
    {
      path: "/pre-do",
      name: "pre-do",
      component: () => import("@/views/preDo/PreDoListView.vue"),
      meta: { title: "Pre-DO", requiresAuth: true, requiresPreDo: true },
    },
    {
      path: "/pre-do/so",
      name: "pre-do-so",
      component: () => import("@/views/preDo/PreDoSOPickerView.vue"),
      meta: { title: "Pilih SO", requiresAuth: true, requiresPreDo: true },
    },
    {
      path: "/pre-do/new",
      name: "pre-do-form",
      component: () => import("@/views/preDo/PreDoFormView.vue"),
      meta: { title: "Pre-DO Baru", requiresAuth: true, requiresPreDo: true },
    },
    {
      path: "/pre-do/entry",
      name: "pre-do-entry",
      component: () => import("@/views/preDo/PreDoEntryView.vue"),
      meta: { title: "Input Pre-DO", requiresAuth: true, requiresPreDo: true },
    },
    {
      path: "/pre-penerimaan",
      name: "pre-penerimaan",
      component: () => import("@/views/preReceipt/PreReceiptListView.vue"),
      meta: {
        title: "Pre-Penerimaan",
        requiresAuth: true,
        requiresPreReceipt: true,
      },
    },
    {
      path: "/pre-penerimaan/po",
      name: "pre-penerimaan-po",
      component: () =>
        import("@/views/preReceipt/PreReceiptPOPickerView.vue"),
      meta: {
        title: "Pilih PO",
        requiresAuth: true,
        requiresPreReceipt: true,
      },
    },
    {
      path: "/pre-penerimaan/new",
      name: "pre-penerimaan-form",
      component: () => import("@/views/preReceipt/PreReceiptFormView.vue"),
      meta: {
        title: "Pre-Penerimaan Baru",
        requiresAuth: true,
        requiresPreReceipt: true,
      },
    },
    {
      path: "/pre-penerimaan/entry",
      name: "pre-penerimaan-entry",
      component: () => import("@/views/preReceipt/PreReceiptEntryView.vue"),
      meta: {
        title: "Input Pre-Penerimaan",
        requiresAuth: true,
        requiresPreReceipt: true,
      },
    },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

router.beforeEach((to) => {
  const auth = useAuthStore();
  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return { name: "login", query: { redirect: to.fullPath } };
  }
  if (to.name === "login" && auth.isAuthenticated) {
    return { name: "home" };
  }
  if (to.meta.requiresPreDo && !auth.canAccessPreDo) {
    return { name: "home" };
  }
  if (to.meta.requiresPreReceipt && !auth.canAccessPreReceipt) {
    return { name: "home" };
  }
  const title = (to.meta.title as string) || "";
  document.title = title ? `${title} · Piccolo` : "Piccolo";
  return true;
});

export default router;
