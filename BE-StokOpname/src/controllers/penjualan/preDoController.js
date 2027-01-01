const svc = require("../../services/penjualan/preDoService");

// Terjemahkan error database menjadi pesan yang bisa dibaca operator.
// Cabang yang belum dimigrasi (08/88/99) akan kena 1146/1054; jangan
// dibiarkan tampil sebagai 500 mentah.
function kirimError(res, e, fallback = 400) {
  const kode = String(e?.code || "");
  const errno = Number(e?.errno) || 0;

  if (
    kode === "PRE_DO_NOT_READY" ||
    kode === "ER_NO_SUCH_TABLE" ||
    kode === "ER_BAD_FIELD_ERROR" ||
    errno === 1146 ||
    errno === 1054
  ) {
    return res.status(503).json({
      success: false,
      code: "PRE_DO_NOT_READY",
      message: "Pre-DO belum tersedia di database ini.",
    });
  }

  const status = Number(e?.status) || fallback;
  const payload = { success: false, message: e.message };
  if (
    e?.code === "PRE_DO_LOCKED" ||
    e?.code === "PRE_DO_LOCK_LOST" ||
    e?.code === "PRE_DO_SO_DONE" ||
    e?.code === "PRE_DO_LOCK_RETRY"
  ) {
    payload.code = e.code;
  }
  if (e?.lockedBy) payload.lockedBy = e.lockedBy;
  if (e?.lockedByName) payload.lockedByName = e.lockedByName;
  return res.status(status).json(payload);
}

const getMaxNomor = async (req, res) => {
  try {
    const { tanggal, isTax, nomorSO } = req.query;
    if (!tanggal) {
      return res
        .status(400)
        .json({ success: false, message: "tanggal wajib." });
    }
    const nomor = await svc.getMaxNomor(
      tanggal,
      isTax === undefined || isTax === "" ? undefined : Number(isTax),
      req.user?.cabang || "01",
      nomorSO || "",
    );
    res.json({ success: true, data: { nomor } });
  } catch (e) {
    kirimError(res, e);
  }
};

const getGudang = async (req, res) => {
  try {
    const konsinyasi =
      req.query.konsinyasi === "1" || req.query.konsinyasi === "true";
    const data = await svc.getGudang(req.query.search || "", konsinyasi);
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const searchSO = async (req, res) => {
  try {
    const data = await svc.searchSO({
      search: req.query.search || "",
      page: req.query.page,
      perPage: req.query.perPage,
      startDate: req.query.startDate || "",
      endDate: req.query.endDate || "",
      userKode: req.user?.kode || "",
    });
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const acquireLock = async (req, res) => {
  try {
    const data = await svc.acquireLock(
      req.body?.nomorSO,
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
    const data = await svc.heartbeatLock(req.body?.nomorSO, req.user);
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e, 409);
  }
};

const releaseLock = async (req, res) => {
  try {
    const data = await svc.releaseLock(req.body?.nomorSO, req.user);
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

const getSO = async (req, res) => {
  try {
    const data = await svc.getSO(
      decodeURIComponent(req.params.nomor),
      req.query.nomorPDO || "",
    );
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e, 404);
  }
};

const getBatch = async (req, res) => {
  try {
    const { sku, gudang, nomorPDO } = req.query;
    if (!sku || !gudang) {
      return res
        .status(400)
        .json({ success: false, message: "sku dan gudang wajib." });
    }
    const data = await svc.getBatch(sku, gudang, nomorPDO || "");
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const getStok = async (req, res) => {
  try {
    const { sku, expired, gudang, nomorPDO } = req.query;
    if (!sku || !gudang) {
      return res
        .status(400)
        .json({ success: false, message: "sku dan gudang wajib." });
    }
    const data = await svc.getStok(
      sku,
      expired || "",
      gudang,
      nomorPDO || "",
    );
    res.json({ success: true, data });
  } catch (e) {
    kirimError(res, e);
  }
};

const list = async (req, res) => {
  try {
    const data = await svc.listPreDO({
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
    const data = await svc.getDetailForm(decodeURIComponent(req.params.nomor));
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
        ? "Pre-DO berhasil diperbarui."
        : "Pre-DO berhasil disimpan.",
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
    res.json({ success: true, data, message: "Pre-DO berhasil dihapus." });
  } catch (e) {
    kirimError(res, e);
  }
};

module.exports = {
  getMaxNomor,
  getGudang,
  searchSO,
  acquireLock,
  heartbeatLock,
  releaseLock,
  listLocks,
  getSO,
  getBatch,
  getStok,
  list,
  getDetail,
  save,
  remove,
};
