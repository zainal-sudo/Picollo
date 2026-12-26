const express = require("express");
const router = express.Router();
const ctrl = require("../../controllers/penjualan/preDoController");
const svc = require("../../services/penjualan/preDoService");
const { verifyToken, checkPermission } = require("../../middleware/authMiddleware");
const { resolveMenuId } = require("../../middleware/resolveMenuId");

// Satu baris tmenu dengan men_route '/penjualan/pre-do' mengunci semua
// sub-endpoint di bawah ini, karena req.baseUrl selalu '/api/penjualan/pre-do'.
router.use(verifyToken);
router.use(resolveMenuId);

/**
 * Pre-DO adalah menu baru, jadi route-nya wajib terdaftar di tmenu.
 * Middleware bersama sengaja membiarkan route yang belum terdaftar (untuk
 * /auth dan /dashboard), tetapi untuk menu ber-hak akses kita menutupnya:
 *  - menu belum dibuat          → 403 (jalankan sql/pre_do_menu.sql)
 *  - cabang belum dimigrasi     → 503 (tabel/kolom Pre-DO belum ada)
 */
async function requireMenu(req, res, next) {
  if (req.menuId) return next();

  try {
    await svc.assertReady();
  } catch (e) {
    if (e?.code === "PRE_DO_NOT_READY") {
      return res.status(503).json({
        success: false,
        code: "PRE_DO_NOT_READY",
        message: "Pre-DO belum tersedia di database ini.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Gagal memeriksa menu Pre-DO.",
    });
  }

  return res.status(403).json({ success: false, message: "Akses ditolak." });
}

router.use(requireMenu);

router.get("/get-max-nomor", checkPermission("view"), ctrl.getMaxNomor);
router.get("/gudang", checkPermission("view"), ctrl.getGudang);
router.get("/locks", checkPermission("view"), ctrl.listLocks);
router.post("/lock", checkPermission("save"), ctrl.acquireLock);
router.post("/lock/heartbeat", checkPermission("view"), ctrl.heartbeatLock);
router.post("/lock/release", checkPermission("view"), ctrl.releaseLock);
router.get("/so", checkPermission("view"), ctrl.searchSO);
router.get("/so/:nomor", checkPermission("view"), ctrl.getSO);
router.get("/batch", checkPermission("view"), ctrl.getBatch);
router.get("/stok", checkPermission("view"), ctrl.getStok);
router.get("/detail/:nomor", checkPermission("view"), ctrl.getDetail);
router.get("/", checkPermission("view"), ctrl.list);

router.post("/save", checkPermission("save"), ctrl.save);
router.delete("/:nomor", checkPermission("delete"), ctrl.remove);

module.exports = router;
