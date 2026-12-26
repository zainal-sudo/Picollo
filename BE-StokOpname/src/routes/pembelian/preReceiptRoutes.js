const express = require("express");
const router = express.Router();
const ctrl = require("../../controllers/pembelian/preReceiptController");
const svc = require("../../services/pembelian/preReceiptService");
const {
  verifyToken,
  checkPermission,
} = require("../../middleware/authMiddleware");
const { resolveMenuId } = require("../../middleware/resolveMenuId");

// Satu baris tmenu dengan men_route '/pembelian/pre-penerimaan' mengunci semua
// sub-endpoint di bawah ini, karena req.baseUrl selalu
// '/api/pembelian/pre-penerimaan'.
router.use(verifyToken);
router.use(resolveMenuId);

/**
 * Pre-Penerimaan adalah menu baru, jadi route-nya wajib terdaftar di tmenu.
 *  - database bukan Pusat / tabel belum ada → 503
 *  - menu belum dibuat / user tidak diberi akses → 403
 */
async function requireMenu(req, res, next) {
  if (req.menuId) return next();

  try {
    await svc.assertReady();
  } catch (e) {
    if (e?.code === "PRE_RECEIPT_NOT_READY") {
      return res.status(503).json({
        success: false,
        code: "PRE_RECEIPT_NOT_READY",
        message: "Pre-Penerimaan belum tersedia di database ini.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Gagal memeriksa menu Pre-Penerimaan.",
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
router.get("/po", checkPermission("view"), ctrl.searchPO);
router.get("/po/:nomor", checkPermission("view"), ctrl.getPO);
router.get("/batch", checkPermission("view"), ctrl.getBatch);
router.get("/detail/:nomor", checkPermission("view"), ctrl.getDetail);
router.get("/", checkPermission("view"), ctrl.list);

router.post("/save", checkPermission("save"), ctrl.save);
router.delete("/:nomor", checkPermission("delete"), ctrl.remove);

module.exports = router;
