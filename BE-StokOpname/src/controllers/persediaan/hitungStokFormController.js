const svc = require("../../services/persediaan/hitungStokFormService");
const authService = require("../../services/authService");
const voiceKoreksi = require("../../services/persediaan/voiceKoreksiService");

const getMaxNomor = async (req, res) => {
  try {
    const { tanggal } = req.query;
    if (!tanggal) {
      return res.status(400).json({ success: false, message: "tanggal wajib." });
    }
    const nomor = await svc.getMaxNomor(tanggal);
    res.json({ success: true, data: { nomor } });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

const getGudang = async (req, res) => {
  try {
    const data = await svc.getGudang();
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

const searchSKU = async (req, res) => {
  try {
    const { gudang, search, sumber, alternatif } = req.query;
    if (!gudang) {
      return res.status(400).json({ success: false, message: "gudang wajib." });
    }
    // Skor kecocokan nama selalu dijalankan server, jadi suara dan ketikan
    // manual memakai urutan hasil yang sama. Tebakan AI hanya aktif saat FE
    // menandai pencarian berasal dari mikrofon.
    const data = await svc.searchSKU(gudang, search || "", {
      sumber: sumber === "suara" ? "suara" : "ketik",
      cabang: req.user?.cabang || "",
      alternatif: String(alternatif || "")
        .split("|")
        .map((teks) => teks.trim())
        .filter(Boolean),
      // Stok sistem hanya untuk user Finance; user lain tetap menerima
      // daftar barang tanpa stok.
      stok: authService.isUserFinance(req.user),
    });
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

const simpanKoreksiVokal = async (req, res) => {
  try {
    const { ucapan, sku, nama } = req.body || {};
    if (!ucapan || !sku) {
      return res
        .status(400)
        .json({ success: false, message: "ucapan dan sku wajib." });
    }
    const tersimpan = await voiceKoreksi.catat({
      cabang: req.user?.cabang || "",
      ucapan,
      sku,
      nama,
    });
    res.json({ success: true, data: { tersimpan } });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

const getSkuBatch = async (req, res) => {
  try {
    const { gudang, sku } = req.query;
    if (!gudang || !sku) {
      return res
        .status(400)
        .json({ success: false, message: "gudang dan sku wajib." });
    }
    const data = await svc.daftarExpiredSKU(gudang, sku);
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

const getSkuBatchDetail = async (req, res) => {
  try {
    const { gudang, sku } = req.query;
    if (!gudang || !sku) {
      return res
        .status(400)
        .json({ success: false, message: "gudang dan sku wajib." });
    }
    // Rincian saldo per batch hanya untuk user Finance.
    if (!authService.isUserFinance(req.user)) {
      return res.status(403).json({
        success: false,
        message: "Rincian batch hanya tersedia untuk user Finance.",
      });
    }
    const data = await svc.rincianBatchSKU(gudang, sku);
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

const getDetailForm = async (req, res) => {
  try {
    const data = await svc.getDetailForm(decodeURIComponent(req.params.nomor));
    res.json({ success: true, data });
  } catch (e) {
    res.status(404).json({ success: false, message: e.message });
  }
};

const saveData = async (req, res) => {
  try {
    const data = await svc.saveData(req.body, req.user);
    res.json({ success: true, data, message: "Hitung stok berhasil disimpan." });
  } catch (e) {
    res.status(400).json({ success: false, message: e.message });
  }
};

module.exports = {
  getMaxNomor,
  getGudang,
  searchSKU,
  getSkuBatch,
  getSkuBatchDetail,
  simpanKoreksiVokal,
  getDetailForm,
  saveData,
};