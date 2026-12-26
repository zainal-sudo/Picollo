const express = require("express");
const router = express.Router();

// ── Auth ──
const authRoutes = require("./authRoutes");

// ── Persediaan: hitung stok / stok opname ──
const hitungStokRoutes = require("./persediaan/hitungStokRoutes");
const hitungStokFormRoutes = require("./persediaan/hitungStokFormRoutes");

// ── Penjualan: Pre-DO (persiapan DO dari SO) ──
const preDoRoutes = require("./penjualan/preDoRoutes");

// ── Pembelian: Pre-Penerimaan (input checker sebelum BPB) ──
const preReceiptRoutes = require("./pembelian/preReceiptRoutes");

router.use("/auth", authRoutes);

// Urutan mount disamakan dengan BE-BSMCabang supaya resolveMenuId dan
// pengecekan hak akses berperilaku sama.
router.use("/persediaan/hitung-stok", hitungStokRoutes);
router.use("/persediaan/hitung-stok/form", hitungStokFormRoutes);
router.use("/penjualan/pre-do", preDoRoutes);
router.use("/pembelian/pre-penerimaan", preReceiptRoutes);

module.exports = router;
