import api from "@/api/axios";

/** Satu dokumen hitung stok seperti yang dipakai layar daftar. */
export interface HitungStokRow {
  Nomor: string;
  Tanggal: string;
  Gudang: string;
  Lokasi: string;
}

/** Satu baris rincian dokumen (hasil expand di FE desktop). */
export interface HitungStokDetailRow {
  Nomor: string;
  Kode: string;
  Nama: string;
  Jumlah: number;
  Satuan: string;
  Expired: string;
  IdBatch: string;
}

export const hitungStokApi = {
  getBrowse: async (
    startDate: string,
    endDate: string,
  ): Promise<HitungStokRow[]> => {
    const { data } = await api.get<{ success: boolean; data: HitungStokRow[] }>(
      "/persediaan/hitung-stok",
      { params: { startDate, endDate } },
    );
    return data.data;
  },

  getDetail: async (nomor: string): Promise<HitungStokDetailRow[]> => {
    const { data } = await api.get<{
      success: boolean;
      data: HitungStokDetailRow[];
    }>(`/persediaan/hitung-stok/detail/${encodeURIComponent(nomor)}`);
    return data.data;
  },
};
