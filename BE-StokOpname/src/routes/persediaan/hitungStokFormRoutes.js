const express = require("express");
const router = express.Router();
const ctrl = require("../../controllers/persediaan/hitungStokFormController");
const { verifyToken, checkPermission } = require("../../middleware/authMiddleware");
const { resolveMenuId } = require("../../middleware/resolveMenuId");

// Auto-resolve menuId dari path /persediaan/hitung-stok
router.use(resolveMenuId);

router.get("/get-max-nomor", verifyToken, checkPermission("view"), ctrl.getMaxNomor);
router.get("/gudang", verifyToken, checkPermission("view"), ctrl.getGudang);
router.get("/search-sku", verifyToken, checkPermission("view"), ctrl.searchSKU);
router.get("/sku-batch", verifyToken, checkPermission("view"), ctrl.getSkuBatch);
router.get(
  "/sku-batch-detail",
  verifyToken,
  checkPermission("view"),
  ctrl.getSkuBatchDetail,
);
// Koreksi pencarian suara ikut jalur pencarian, jadi cukup izin view.
router.post(
  "/voice-koreksi",
  verifyToken,
  checkPermission("view"),
  ctrl.simpanKoreksiVokal,
);
router.get("/:nomor", verifyToken, checkPermission("view"), ctrl.getDetailForm);
router.post("/save", verifyToken, checkPermission("save"), ctrl.saveData);

module.exports = router;