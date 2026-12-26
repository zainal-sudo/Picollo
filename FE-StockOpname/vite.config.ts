import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { fileURLToPath, URL } from "node:url";
import pkg from "./package.json";

/**
 * Dev server PWA stok opname.
 *
 * - Port 8051 supaya bisa jalan berdampingan dengan FE-BSMCabang (8090).
 * - Proxy /api ke BE-StokOpname (3098), jadi tidak ada konfigurasi CORS.
 * - `npm run dev:https` menyalakan sertifikat self-signed: mikrofon browser
 *   hanya aktif di secure context, dan tes di HP lewat LAN butuh HTTPS.
 */

// Stempel build (WIB) supaya bisa dipastikan build mana yang terbuka di HP
// tanpa menebak dari cache browser.
const sekarang = new Date(Date.now() + 7 * 60 * 60 * 1000);
const dua = (angka: number) => String(angka).padStart(2, "0");
const build = `${dua(sekarang.getUTCDate())}-${dua(sekarang.getUTCMonth() + 1)} ${dua(
  sekarang.getUTCHours()
)}.${dua(sekarang.getUTCMinutes())}`;

export default defineConfig({
  plugins: [vue(), ...(process.env.HTTPS ? [basicSsl()] : [])],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: true,
    port: 8051,
    proxy: {
      "/api": {
		// Bisa diarahkan saat dev lewat VITE_API_TARGET, mis. port 3098.
        target: process.env.VITE_API_TARGET || "http://localhost:3096",
        changeOrigin: true,
        timeout: 300_000,
        proxyTimeout: 300_000,
      },
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(build),
  },
});
