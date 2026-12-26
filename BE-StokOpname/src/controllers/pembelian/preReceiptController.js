const svc = require("../../services/pembelian/preReceiptService");

// Terjemahkan error database menjadi pesan yang bisa dibaca operator.
// Database cabang yang belum disiapkan akan kena 1146/1054 atau guard
// PRE_RECEIPT_NOT_READY; jangan dibiarkan tampil sebagai 500 mentah.
function kirimError(res, e, fallback = 400) {
  const kode = String(e?.code || "");
  const errno = Number(e?.errno) || 0;

  if (
    kode === "PRE_RECEIPT_NOT_READY" ||
    kode === "ER_NO_SUCH_TABLE" ||
    kode === "ER_BAD_FIELD_ERROR" ||
    errno === 1146 ||
    errno === 1054
  ) {
    return res.status(503).json({
      success: false,
      code: "PRE_RECEIPT_NOT_READY",
      message: "Pre-Penerimaan hanya tersedia di Pusat.",
    });
  }

  const status = Number(e?.status) || fallback;
  const payload = { success: false, message: e.message };
  if (
    kode === "PRE_RECEIPT_LOCKED" ||
    kode === "PRE_RECEIPT_LOCK_LOST" ||
    kode === "PRE_RECEIPT_PO_DONE" ||
    kode === "PRE_RECEIPT_LOCK_RETRY"
  ) {
    payload.code = kode;
  }
  if (e?.lockedBy) payload.lockedBy = e.lockedBy;
  if (e?.lockedByName) payload.lockedByName = e.lockedByName;
  return res.status(status).json(payload);
}

const getMaxNomor = async (req, res) => {
  try {
    const { tanggal, isTax, poNomor } = req.query;
    if (!tanggal) {
      return res
        .status(400)
        .json({ success: false, message: "tanggal wajib." });
    }
    const nomor = await svc.getMaxNomor(
      tanggal,
      isTax === undefined || isTax === "" ? undefined : Number(isTax),
      poNomor || "",
    );
    res.json({ success: true, data: { nomor } });
  } catch (e) {
    kirimError(res, e);
  }
};

const getGudang = async (req, res) => {
  try {
    const data = await svc.getGudang(req.query.search || "");
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const acquireLock = async (req, res) => {
  try {
    const data = await svc.acquireLock(
      req.body?.poNomor,
      req.user,
      Boolean(req.body?.isEdit),
    );
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e, 409);
  }
};

const heartbeatLock = async (req, res) => {
  try {
    const data = await svc.heartbeatLock(req.body?.poNomor, req.user);
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e, 409);
  }
};

const releaseLock = async (req, res) => {
  try {
    const data = await svc.releaseLock(req.body?.poNomor, req.user);
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const listLocks = async (req, res) => {
  try {
    const data = await svc.listLocks();
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const searchPO = async (req, res) => {
  try {
    const data = await svc.searchPO({
      search: req.query.search || "",
      page: req.query.page,
      perPage: req.query.perPage,
      userKode: req.user?.kode || "",
    });
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const getPO = async (req, res) => {
  try {
    const data = await svc.getPO(
      decodeURIComponent(req.params.nomor),
      req.query.nomorPPB || "",
    );
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e, 404);
  }
};

const getBatch = async (req, res) => {
  try {
    const { sku, gudang, nomorPPB } = req.query;
    if (!sku || !gudang) {
      return res
        .status(400)
        .json({ success: false, message: "sku dan gudang wajib." });
    }
    const data = await svc.getBatch(sku, gudang, nomorPPB || "");
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const list = async (req, res) => {
  try {
    const data = await svc.listPreReceipt({
      startDate: req.query.startDate || "",
      endDate: req.query.endDate || "",
      search: req.query.search || "",
      status: req.query.status || "all",
    });
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const getDetail = async (req, res) => {
  try {
    const data = await svc.getDetailForm(
      decodeURIComponent(req.params.nomor),
    );
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e, 404);
  }
};

const save = async (req, res) => {
  try {
    const data = await svc.saveData(req.body, req.user);
    res.json({
      success: true,
      data,
      message: req.body?.isEdit
        ? "Pre-Penerimaan berhasil diperbarui."
        : "Pre-Penerimaan berhasil disimpan.",
    });
  } catch (e) {
    kirimError(res, e);
  }
};

const remove = async (req, res) => {
  try {
    const data = await svc.deleteData(
      decodeURIComponent(req.params.nomor),
      req.user,
    );
    res.json({
      success: true,
      data,
      message: "Pre-Penerimaan berhasil dihapus.",
    });
  } catch (e) {
    kirimError(res, e);
  }
};

module.exports = {
  getMaxNomor,
  getGudang,
  acquireLock,
  heartbeatLock,
  releaseLock,
  listLocks,
  searchPO,
  getPO,
  getBatch,
  list,
  getDetail,
  save,
  remove,
};
