import api from "@/api/axios";

/** Baris yang dikirim ke endpoint simpan. */
export interface HitungStokDetailPayload {
  sku: string;
  qty: number;
  satuan: string;
  expired: string;
  /** ID/nomor batch fisik; opsional dan disimpan apa adanya (maks. 20). */
  idBatch?: string;
  namaBarang?: string;
  /** Baris manual: nama diketik operator, kode sistem tidak dipakai. */
  manual?: boolean;
}

/** Payload simpan; bentuknya sama dengan yang dipakai FE desktop. */
export interface HitungStokFormPayload {
  isEdit: boolean;
  nomor: string;
  tanggal: string;
  gudang: string;
  lokasi: string;
  /** Nama yang menghitung; kolomnya opsional di server. */
  penghitung: string;
  detail: HitungStokDetailPayload[];
}

/** Dokumen tersimpan yang dimuat untuk diubah dari HP. */
export interface HitungStokFormDetail {
  nomor: string;
  tanggal: string;
  gudang: string;
  lokasi: string;
  penghitung: string;
  detail: HitungStokDetailPayload[];
}

/** Tebakan kata untuk ucapan yang salah dengar, selalu dari nama barang nyata. */
export interface VoiceTebakan {
  sumber: "ai" | "lokal" | "koreksi" | "alternatif";
  frase: string;
  yakin?: number;
  /** Tebakan AI yang didukung sedikit barang, jadi hanya saran. */
  ragu?: boolean;
  alternatif?: string[];
}

export interface HitungStokSkuOption {
  sku: string;
  namaBarang: string;
  satuan: string;
  /** Baris manual yang namanya diketik operator, bukan hasil pencarian. */
  manual?: boolean;
  /** Baris hasil terdekat dari skor nama barang, bukan kecocokan persis. */
  mirip?: boolean;
  /** Ejaan yang dipakai server saat kata kunci diterjemahkan, mis. "apron n3". */
  dibaca?: string;
  /** Kata yang dianggap dari ucapan suara; ada di semua baris satu pencarian. */
  tebakan?: VoiceTebakan;
  /** Barang yang hanya layak jadi chip "Mungkin maksud", bukan hasil pencarian. */
  saran?: boolean;
  /**
   * Stok sistem di gudang yang sedang dihitung. Hanya dikirim untuk sumber
   * Entri; sumber lain tidak menerima properti ini.
   */
  stok?: number;
}

/** Satu batch (barang + expired) beserta mutasi dan saldo sistemnya. */
export interface HitungStokBatchRincian {
  /** Tanggal expired; "1899-12-30" berarti bucket tanpa expired. */
  expired: string;
  masuk: number;
  keluar: number;
  saldo: number;
}

export const hitungStokFormApi = {
  getMaxNomor: async (tanggal: string): Promise<string> => {
    const { data } = await api.get(
      "/persediaan/hitung-stok/form/get-max-nomor",
      { params: { tanggal } },
    );
    return data.data.nomor;
  },

  getGudang: async (): Promise<{ kode: string; nama: string }[]> => {
    const { data } = await api.get("/persediaan/hitung-stok/form/gudang");
    return data.data;
  },

  searchSKU: async (
    gudang: string,
    search: string,
    opsi?: { sumber?: "suara"; alternatif?: string[] },
  ): Promise<HitungStokSkuOption[]> => {
    const params: Record<string, string> = { gudang, search };
    if (opsi?.sumber) params.sumber = opsi.sumber;
    if (opsi?.alternatif?.length) params.alternatif = opsi.alternatif.join("|");
    const { data } = await api.get(
      "/persediaan/hitung-stok/form/search-sku",
      { params },
    );
    return (data.data as HitungStokSkuOption[]).map((row) => ({
      ...row,
      sku: String(row.sku),
    }));
  },

  /** Simpan barang yang dipilih operator setelah pencarian suara memakai tebakan. */
  simpanKoreksiVokal: async (payload: {
    ucapan: string;
    sku: string;
    nama?: string;
  }): Promise<void> => {
    await api.post("/persediaan/hitung-stok/form/voice-koreksi", payload);
  },

  /** Tanggal expired yang sudah terdaftar untuk satu SKU di gudang aktif. */
  skuBatch: async (gudang: string, sku: string): Promise<string[]> => {
    const { data } = await api.get(
      "/persediaan/hitung-stok/form/sku-batch",
      { params: { gudang, sku } },
    );
    return data.data as string[];
  },

  /**
   * Saldo sistem per batch untuk satu SKU. Hanya untuk sumber Entri; dipakai
   * popup yang terbuka saat angka stok di kartu pencarian diketuk.
   */
  skuBatchDetail: async (
    gudang: string,
    sku: string,
  ): Promise<HitungStokBatchRincian[]> => {
    const { data } = await api.get(
      "/persediaan/hitung-stok/form/sku-batch-detail",
      { params: { gudang, sku } },
    );
    return (data.data as HitungStokBatchRincian[]).map((row) => ({
      expired: String(row.expired),
      masuk: Number(row.masuk) || 0,
      keluar: Number(row.keluar) || 0,
      saldo: Number(row.saldo) || 0,
    }));
  },

  save: async (payload: HitungStokFormPayload): Promise<{ nomor: string }> => {
    const { data } = await api.post(
      "/persediaan/hitung-stok/form/save",
      payload,
    );
    return data.data;
  },

  /** Dokumen tersimpan beserta detailnya, dipakai saat mengubah dari HP. */
  getDetailForm: async (nomor: string): Promise<HitungStokFormDetail> => {
    const { data } = await api.get(
      `/persediaan/hitung-stok/form/${encodeURIComponent(nomor)}`,
    );
    const head = data.data || {};
    const detail = Array.isArray(head.detail) ? head.detail : [];
    return {
      nomor: String(head.nomor || nomor),
      tanggal: String(head.tanggal || "").slice(0, 10),
      gudang: String(head.gudang || ""),
      lokasi: String(head.lokasi || ""),
      penghitung: String(head.penghitung || ""),
      detail: detail.map((row: Record<string, unknown>) => ({
        sku: String(row.sku ?? ""),
        qty: Number(row.qty) || 0,
        satuan: String(row.satuan || ""),
        expired: String(row.expired || ""),
        idBatch: String(row.idBatch || "").trim().slice(0, 20),
        namaBarang: String(row.namaBarang || ""),
        manual: row.manual === true,
      })),
    };
  },
};
