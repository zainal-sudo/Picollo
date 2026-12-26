import axios from "axios";

/**
 * Klien HTTP aplikasi opname.
 *
 * Token disimpan terpisah dari FE-BSMCabang (`opname_token`) karena origin dan
 * localStorage-nya berdiri sendiri. Perilaku 401/403 token kedaluwarsa sama:
 * dispatch `auth:expired` supaya App.vue mengakhiri sesi.
 */
let isExpiredHandled = false;

const api = axios.create({
  baseURL: "/api",
  timeout: 60_000,
  headers: { "Content-Type": "application/json" },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("opname_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const isLoginRequest = error.config?.url?.includes("/auth/login");
    const status = error.response?.status;
    const message = String(error.response?.data?.message || "");

    const isTokenExpired =
      (status === 401 || status === 403) &&
      !isLoginRequest &&
      (message.includes("expired") ||
        message.includes("Token tidak valid") ||
        message.includes("token"));

    if (isTokenExpired) {
      if (!isExpiredHandled) {
        isExpiredHandled = true;
        window.dispatchEvent(new CustomEvent("auth:expired"));
        setTimeout(() => {
          isExpiredHandled = false;
        }, 5000);
      }
      const authError = new Error("AUTH_EXPIRED") as Error & {
        isAuthExpired?: boolean;
      };
      authError.isAuthExpired = true;
      return Promise.reject(authError);
    }

    return Promise.reject(error);
  },
);

export const isAuthExpiredError = (e: unknown) =>
  (e as { isAuthExpired?: boolean })?.isAuthExpired === true;

export default api;
