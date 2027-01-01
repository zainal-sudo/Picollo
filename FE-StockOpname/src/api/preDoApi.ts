import api from "@/api/axios";

/** Menu Pre-DO di backend; dipakai untuk gating kartu & rute. */
export const PRE_DO_MENU_ROUTE = "/penjualan/pre-do";

export interface PreDoSORow {
  nomor: string;
  tanggal: string;
  cusKode: string;
  customer: string;
  isTax: number;
  isEcer: number;
  isDisiapkan: number;
  sisaBaris: number;
  sisaQty: number;
}

export interface PreDoSOList {
  items: PreDoSORow[];
  total: number | null;
  page: number;
  perPage: number;
  hasNext: boolean;
}

export interface PreDoLock {
  soNomor: string;
  userKode: string;
  userName: string;
  heartbeat: string;
  ageSeconds: number;
}

export interface PreDoLockResult {
  nomorSO: string;
  userKode: string;
  userName?: string;
  expiresIn?: number;
}

export interface PreDoSOLine {
  sku: string;
  namaBarang: string;
  satuan: string;
  qty: number;
  qtyKirim: number;
  qtyDisiapkan: number;
  /** Sisa yang boleh disiapkan dokumen ini (di luar dokumen yang sedang diubah). */
  sisa: number;
  isExpired: number;
  isKonsinyasi: number;
}

export interface PreDoDocBrief {
  nomor: string;
  tanggal: string;
  gudang: string;
  isClosed: number;
  nomorDO: string;
}

export interface PreDoSO {
  nomor: string;
  tanggal: string;
  cusKode: string;
  customer: string;
  alamat: string;
  shipAddress: string;
  memo: string;
  isTax: number;
  isEcer: number;
  isClosed: number;
  isDisiapkan: number;
  hasKonsinyasi: boolean;
  detail: PreDoSOLine[];
  dokumen: PreDoDocBrief[];
}

export interface PreDoBatchRow {
  expired: string;
  idBatch: string;
  stokFisik: number;
  dipesan: number;
  /** Stok tersedia setelah reservasi Pre-DO lain. */
  stok: number;
}

export interface PreDoBatch {
  sku: string;
  namaBarang: string;
  satuan: string;
  isExpired: number;
  gudang: string;
  batch: PreDoBatchRow[];
  /** ED yang paling sering diisi di Pre-DO lain untuk SKU + gudang ini. */
  riwayatEd: { expired: string; jumlah: number }[];
  /** Batch yang paling sering diisi di Pre-DO lain untuk SKU + gudang ini. */
  riwayatBatch: { idBatch: string; jumlah: number }[];
}

export interface PreDoListRow {
  nomor: string;
  tanggal: string;
  nomorSO: string;
  cusKode: string;
  customer: string;
  gudang: string;
  gudangNama: string;
  isClosed: number;
  nomorDO: string;
  jumlahBaris: number;
  totalQty: number;
}

export interface PreDoDetailLine {
  sku: string;
  namaBarang: string;
  satuan: string;
  qty: number;
  expired: string;
  gudang: string;
  idBatch: string;
  status: number;
  isExpired: number;
  isKonsinyasi: number;
  stok: number;
  sisaSKU: number;
}

export interface PreDoDetail {
  nomor: string;
  tanggal: string;
  nomorSO: string;
  cusKode: string;
  customer: string;
  shipAddress: string;
  memo: string;
  gudang: string;
  gudangNama: string;
  gudangKonsinyasi: string;
  gudangKonsinyasiNama: string;
  isEcer: number;
  isClosed: number;
  nomorDO: string;
  locked: boolean;
  detail: PreDoDetailLine[];
}

export interface PreDoSaveDetail {
  sku: string;
  qty: number;
  satuan: string;
  expired: string;
  idBatch?: string;
  namaBarang?: string;
}

export interface PreDoSavePayload {
  isEdit: boolean;
  nomor: string;
  tanggal: string;
  nomorSO: string;
  cusKode: string;
  shipAddress: string;
  memo: string;
  gdgKode: string;
  gdgKonsinyasi?: string;
  isEcer: number;
  detail: PreDoSaveDetail[];
}

const encode = (v: string) => encodeURIComponent(v);

export const preDoApi = {
  getMaxNomor: async (
    tanggal: string,
    isTax?: number,
    nomorSO?: string,
  ): Promise<string> => {
    const params: Record<string, string> = { tanggal };
    if (isTax !== undefined) params.isTax = String(isTax);
    if (nomorSO) params.nomorSO = nomorSO;
    const { data } = await api.get("/penjualan/pre-do/get-max-nomor", {
      params,
    });
    return String(data.data?.nomor || "");
  },

  getGudang: async (
    search = "",
    konsinyasi = false,
  ): Promise<{ kode: string; nama: string }[]> => {
    const params: Record<string, string> = { search };
    if (konsinyasi) params.konsinyasi = "1";
    const { data } = await api.get("/penjualan/pre-do/gudang", {
      params,
    });
    return data.data as { kode: string; nama: string }[];
  },

  acquireLock: async (
    nomorSO: string,
    isEdit = false,
  ): Promise<PreDoLockResult> => {
    const { data } = await api.post("/penjualan/pre-do/lock", {
      nomorSO,
      isEdit,
    });
    return data.data as PreDoLockResult;
  },

  heartbeatLock: async (nomorSO: string): Promise<PreDoLockResult> => {
    const { data } = await api.post("/penjualan/pre-do/lock/heartbeat", {
      nomorSO,
    });
    return data.data as PreDoLockResult;
  },

  releaseLock: async (nomorSO: string): Promise<void> => {
    await api.post("/penjualan/pre-do/lock/release", { nomorSO });
  },

  getLocks: async (): Promise<PreDoLock[]> => {
    const { data } = await api.get("/penjualan/pre-do/locks");
    return (data.data || []).map((row: Record<string, unknown>) => ({
      soNomor: String(row.soNomor || ""),
      userKode: String(row.userKode || ""),
      userName: String(row.userName || ""),
      heartbeat: String(row.heartbeat || ""),
      ageSeconds: Number(row.ageSeconds) || 0,
    })) as PreDoLock[];
  },

  searchSO: async (params: {
    search?: string;
    page?: number;
    perPage?: number;
    startDate?: string;
    endDate?: string;
  }): Promise<PreDoSOList> => {    const { data } = await api.get("/penjualan/pre-do/so", { params });
    const body = data.data || {};
    return {
      items: (body.items || []).map((row: Record<string, unknown>) => ({
        ...row,
        nomor: String(row.nomor || ""),
        tanggal: String(row.tanggal || "").slice(0, 10),
        sisaBaris: Number(row.sisaBaris) || 0,
        sisaQty: Number(row.sisaQty) || 0,
      })),
      total: body.total === null || body.total === undefined ? null : Number(body.total),
      page: Number(body.page) || 1,
      perPage: Number(body.perPage) || 25,
      hasNext: body.hasNext === true,
    };
  },

  getSO: async (nomor: string, nomorPDO = ""): Promise<PreDoSO> => {
    const { data } = await api.get(
      `/penjualan/pre-do/so/${encode(nomor)}`,
      { params: nomorPDO ? { nomorPDO } : {} },
    );
    return data.data as PreDoSO;
  },

  getBatch: async (
    sku: string,
    gudang: string,
    nomorPDO = "",
  ): Promise<PreDoBatch> => {
    const params: Record<string, string> = { sku, gudang };
    if (nomorPDO) params.nomorPDO = nomorPDO;
    const { data } = await api.get("/penjualan/pre-do/batch", { params });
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
      riwayatEd: (body.riwayatEd || []).map((row: Record<string, unknown>) => ({
        expired: String(row.expired || "").slice(0, 10),
        jumlah: Number(row.jumlah) || 0,
      })),
      riwayatBatch: (body.riwayatBatch || []).map(
        (row: Record<string, unknown>) => ({
          idBatch: String(row.idBatch || "").slice(0, 20),
          jumlah: Number(row.jumlah) || 0,
        }),
      ),
    } as PreDoBatch;
  },

  getStok: async (
    sku: string,
    expired: string,
    gudang: string,
    nomorPDO = "",
  ): Promise<{ stokFisik: number; dipesan: number; stok: number }> => {
    const params: Record<string, string> = { sku, expired, gudang };
    if (nomorPDO) params.nomorPDO = nomorPDO;
    const { data } = await api.get("/penjualan/pre-do/stok", { params });
    return data.data;
  },

  list: async (params: {
    startDate?: string;
    endDate?: string;
    search?: string;
    status?: "all" | "open" | "closed";
  }): Promise<PreDoListRow[]> => {
    const { data } = await api.get("/penjualan/pre-do", { params });
    return (data.data || []).map((row: Record<string, unknown>) => ({
      ...row,
      nomor: String(row.nomor || ""),
      tanggal: String(row.tanggal || "").slice(0, 10),
      jumlahBaris: Number(row.jumlahBaris) || 0,
      totalQty: Number(row.totalQty) || 0,
    })) as PreDoListRow[];
  },

  getDetail: async (nomor: string): Promise<PreDoDetail> => {
    const { data } = await api.get(
      `/penjualan/pre-do/detail/${encode(nomor)}`,
    );
    return data.data as PreDoDetail;
  },

  save: async (
    payload: PreDoSavePayload,
  ): Promise<{ nomor: string; nomorSO: string }> => {
    const { data } = await api.post("/penjualan/pre-do/save", payload);
    return data.data;
  },

  remove: async (nomor: string): Promise<void> => {
    await api.delete(`/penjualan/pre-do/${encode(nomor)}`);
  },
};

/**
 * Lepas lock saat halaman ditutup/di-reload. `fetch` dengan `keepalive` dipakai
 * karena request axios biasa bisa dibatalkan browser saat unload. Token dibaca
 * langsung dari localStorage supaya header tetap terpasang.
 */
export function releasePreDoLockKeepalive(nomorSO: string): void {
  const so = String(nomorSO || "").trim();
  if (!so) return;
  const token = localStorage.getItem("opname_token");
  if (!token) return;
  void fetch("/api/penjualan/pre-do/lock/release", {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ nomorSO: so }),
  }).catch(() => {
    // Abaikan: lock akan kedaluwarsa sendiri.
  });
}
