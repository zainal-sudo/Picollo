import api from "@/api/axios";

/** Menu Pre-Penerimaan di backend; dipakai untuk gating kartu & rute. */
export const PRE_RECEIPT_MENU_ROUTE = "/pembelian/pre-penerimaan";

export interface PreReceiptPORow {
  nomor: string;
  tanggal: string;
  supKode: string;
  supplier: string;
  isTax: number;
  jumlahBaris: number;
  sisaQty: number;
}

export interface PreReceiptPOList {
  items: PreReceiptPORow[];
  total: number | null;
  page: number;
  perPage: number;
  hasNext: boolean;
}

export interface PreReceiptLock {
  poNomor: string;
  userKode: string;
  userName: string;
  heartbeat: string;
  ageSeconds: number;
}

export interface PreReceiptLockResult {
  poNomor: string;
  userKode: string;
  userName?: string;
  expiresIn?: number;
  heartbeatSeconds?: number;
}

export interface PreReceiptPOLine {
  sku: string;
  namaBarang: string;
  satuan: string;
  qty: number;
  qtyTerima: number;
  /** Pre-receipt lain yang belum jadi BPB. */
  pending: number;
  /** Sisa yang boleh diterima dokumen ini (di luar dokumen yang sedang diubah). */
  sisa: number;
  isExpired: number;
}

export interface PreReceiptDocBrief {
  nomor: string;
  tanggal: string;
  gudang: string;
  isClosed: number;
  nomorBPB: string;
  totalQty: number;
}

export interface PreReceiptPO {
  nomor: string;
  tanggal: string;
  supKode: string;
  supplier: string;
  alamat: string;
  memo: string;
  isTax: number;
  isClosed: number;
  detail: PreReceiptPOLine[];
  dokumen: PreReceiptDocBrief[];
}

export interface PreReceiptBatchRow {
  expired: string;
  idBatch: string;
  stokFisik: number;
  dipesan: number;
  /** Stok tercatat setelah reservasi Pre-Penerimaan lain. */
  stok: number;
}

export interface PreReceiptBatch {
  sku: string;
  namaBarang: string;
  satuan: string;
  isExpired: number;
  gudang: string;
  batch: PreReceiptBatchRow[];
  /** ED yang sering dipakai di BPB + Pre-Penerimaan untuk SKU + gudang ini. */
  riwayatEd: { expired: string; jumlah: number }[];
  /** Batch yang sering dipakai di BPB + Pre-Penerimaan untuk SKU + gudang ini. */
  riwayatBatch: { idBatch: string; jumlah: number }[];
}

export interface PreReceiptListRow {
  nomor: string;
  tanggal: string;
  poNomor: string;
  supKode: string;
  supplier: string;
  gudang: string;
  gudangNama: string;
  isClosed: number;
  nomorBPB: string;
  jumlahBaris: number;
  totalQty: number;
}

export interface PreReceiptDetailLine {
  sku: string;
  namaBarang: string;
  satuan: string;
  qty: number;
  expired: string;
  idBatch: string;
  kondisi: string;
  status2: string;
  status: number;
  isExpired: number;
}

export interface PreReceiptDetail {
  nomor: string;
  tanggal: string;
  poNomor: string;
  supKode: string;
  supplier: string;
  memo: string;
  gudang: string;
  gudangNama: string;
  isTax: number;
  isClosed: number;
  nomorBPB: string;
  locked: boolean;
  detail: PreReceiptDetailLine[];
}

export interface PreReceiptSaveDetail {
  sku: string;
  qty: number;
  satuan: string;
  expired: string;
  idBatch?: string;
  kondisi: string;
  status2: string;
  namaBarang?: string;
}

export interface PreReceiptSavePayload {
  isEdit: boolean;
  nomor: string;
  tanggal: string;
  poNomor: string;
  memo: string;
  gdgKode: string;
  detail: PreReceiptSaveDetail[];
}

const encode = (v: string) => encodeURIComponent(v);

export const preReceiptApi = {
  getMaxNomor: async (
    tanggal: string,
    isTax?: number,
    poNomor?: string,
  ): Promise<string> => {
    const params: Record<string, string> = { tanggal };
    if (isTax !== undefined) params.isTax = String(isTax);
    if (poNomor) params.poNomor = poNomor;
    const { data } = await api.get(
      "/pembelian/pre-penerimaan/get-max-nomor",
      { params },
    );
    return String(data.data?.nomor || "");
  },

  getGudang: async (
    search = "",
  ): Promise<{ kode: string; nama: string }[]> => {
    const { data } = await api.get("/pembelian/pre-penerimaan/gudang", {
      params: { search },
    });
    return data.data as { kode: string; nama: string }[];
  },

  acquireLock: async (
    poNomor: string,
    isEdit = false,
  ): Promise<PreReceiptLockResult> => {
    const { data } = await api.post("/pembelian/pre-penerimaan/lock", {
      poNomor,
      isEdit,
    });
    return data.data as PreReceiptLockResult;
  },

  heartbeatLock: async (poNomor: string): Promise<PreReceiptLockResult> => {
    const { data } = await api.post(
      "/pembelian/pre-penerimaan/lock/heartbeat",
      { poNomor },
    );
    return data.data as PreReceiptLockResult;
  },

  releaseLock: async (poNomor: string): Promise<void> => {
    await api.post("/pembelian/pre-penerimaan/lock/release", { poNomor });
  },

  getLocks: async (): Promise<PreReceiptLock[]> => {
    const { data } = await api.get("/pembelian/pre-penerimaan/locks");
    return (data.data || []).map((row: Record<string, unknown>) => ({
      poNomor: String(row.poNomor || ""),
      userKode: String(row.userKode || ""),
      userName: String(row.userName || ""),
      heartbeat: String(row.heartbeat || ""),
      ageSeconds: Number(row.ageSeconds) || 0,
    })) as PreReceiptLock[];
  },

  searchPO: async (params: {
    search?: string;
    page?: number;
    perPage?: number;
  }): Promise<PreReceiptPOList> => {
    const { data } = await api.get("/pembelian/pre-penerimaan/po", {
      params,
    });
    const body = data.data || {};
    return {
      items: (body.items || []).map((row: Record<string, unknown>) => ({
        ...row,
        nomor: String(row.nomor || ""),
        tanggal: String(row.tanggal || "").slice(0, 10),
        supplier: String(row.supplier || ""),
        jumlahBaris: Number(row.jumlahBaris) || 0,
        sisaQty: Number(row.sisaQty) || 0,
      })),
      total:
        body.total === null || body.total === undefined
          ? null
          : Number(body.total),
      page: Number(body.page) || 1,
      perPage: Number(body.perPage) || 25,
      hasNext: body.hasNext === true,
    };
  },

  getPO: async (nomor: string, nomorPPB = ""): Promise<PreReceiptPO> => {
    const { data } = await api.get(
      `/pembelian/pre-penerimaan/po/${encode(nomor)}`,
      { params: nomorPPB ? { nomorPPB } : {} },
    );
    return data.data as PreReceiptPO;
  },

  getBatch: async (
    sku: string,
    gudang: string,
    nomorPPB = "",
  ): Promise<PreReceiptBatch> => {
    const params: Record<string, string> = { sku, gudang };
    if (nomorPPB) params.nomorPPB = nomorPPB;
    const { data } = await api.get("/pembelian/pre-penerimaan/batch", {
      params,
    });
    const body = data.data || {};
    return {
      ...body,
      sku: String(body.sku || sku),
      batch: (body.batch || []).map((row: Record<string, unknown>) => ({
        expired: String(row.expired || "").slice(0, 10),
        idBatch: String(row.idBatch || ""),
        stokFisik: Number(row.stokFisik) || 0,
        dipesan: Number(row.dipesan) || 0,
        stok: Number(row.stok) || 0,
      })),
      riwayatEd: (body.riwayatEd || []).map(
        (row: Record<string, unknown>) => ({
          expired: String(row.expired || "").slice(0, 10),
          jumlah: Number(row.jumlah) || 0,
        }),
      ),
      riwayatBatch: (body.riwayatBatch || []).map(
        (row: Record<string, unknown>) => ({
          idBatch: String(row.idBatch || "").slice(0, 20),
          jumlah: Number(row.jumlah) || 0,
        }),
      ),
    } as PreReceiptBatch;
  },

  list: async (params: {
    startDate?: string;
    endDate?: string;
    search?: string;
    status?: "all" | "open" | "closed";
  }): Promise<PreReceiptListRow[]> => {
    const { data } = await api.get("/pembelian/pre-penerimaan", { params });
    return (data.data || []).map((row: Record<string, unknown>) => ({
      ...row,
      nomor: String(row.nomor || ""),
      tanggal: String(row.tanggal || "").slice(0, 10),
      jumlahBaris: Number(row.jumlahBaris) || 0,
      totalQty: Number(row.totalQty) || 0,
    })) as PreReceiptListRow[];
  },

  getDetail: async (nomor: string): Promise<PreReceiptDetail> => {
    const { data } = await api.get(
      `/pembelian/pre-penerimaan/detail/${encode(nomor)}`,
    );
    return data.data as PreReceiptDetail;
  },

  save: async (
    payload: PreReceiptSavePayload,
  ): Promise<{ nomor: string; poNomor: string }> => {
    const { data } = await api.post(
      "/pembelian/pre-penerimaan/save",
      payload,
    );
    return data.data;
  },

  remove: async (nomor: string): Promise<void> => {
    await api.delete(`/pembelian/pre-penerimaan/${encode(nomor)}`);
  },
};

/**
 * Lepas lock saat halaman ditutup/di-reload. `fetch` dengan `keepalive` dipakai
 * karena request axios biasa bisa dibatalkan browser saat unload. Token dibaca
 * langsung dari localStorage supaya header tetap terpasang.
 */
export function releasePreReceiptLockKeepalive(poNomor: string): void {
  const po = String(poNomor || "").trim();
  if (!po) return;
  const token = localStorage.getItem("opname_token");
  if (!token) return;
  void fetch("/api/pembelian/pre-penerimaan/lock/release", {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ poNomor: po }),
  }).catch(() => {
    // Abaikan: lock akan kedaluwarsa sendiri.
  });
}
