# BE-StokOpname

Backend khusus **Hitung Stok / Stok Opname** untuk PWA `FE-StokOpname`.
Dipisahkan dari `BE-BSMCabang`; database MySQL tetap sama (tidak ada migrasi).

## Stack

- Node.js + Express.js
- MySQL (`mysql2/promise`, pool per database cabang)
- Auth JWT (`jsonwebtoken`), login memakai tabel `tuser` cabang
- Pencarian suara memakai 9Router (opsional, gagal dengan aman)

## Port

Default **3098** (BE-BSMCabang: 3099, FE-StokOpname: 8051).

## Setup

```bash
npm install
cp .env.example .env
# isi DB_*, JWT_SECRET (harus sama dengan BE-BSMCabang), dan 9Router
npm run dev
```

Production:

```bash
npm start
```

## Endpoint

Semua path sama dengan yang dipakai FE-StokOpname.

### Auth

| Method | Path | Keterangan |
|---|---|---|
| GET | `/api/auth/cabang` | Daftar cabang (mendukung scope mTLS `SSL_CLIENT_S_DN`) |
| POST | `/api/auth/login` | Body: `username`, `password`, `dbase` |
| GET | `/api/auth/me` | Profil dari token |

### Hitung stok

| Method | Path | Keterangan |
|---|---|---|
| GET | `/api/persediaan/hitung-stok?startDate&endDate` | Daftar dokumen |
| GET | `/api/persediaan/hitung-stok/detail/:nomor` | Rincian dokumen |
| DELETE | `/api/persediaan/hitung-stok/:nomor` | Hapus dokumen |
| GET | `/api/persediaan/hitung-stok/form/get-max-nomor?tanggal` | Pratinjau nomor |
| GET | `/api/persediaan/hitung-stok/form/gudang` | Daftar gudang |
| GET | `/api/persediaan/hitung-stok/form/search-sku?gudang&search` | Cari barang (ketik/suara) |
| GET | `/api/persediaan/hitung-stok/form/sku-batch?gudang&sku` | Batch ED |
| POST | `/api/persediaan/hitung-stok/form/voice-koreksi` | Simpan koreksi ucapan |
| GET | `/api/persediaan/hitung-stok/form/:nomor` | Muat dokumen untuk edit |
| POST | `/api/persediaan/hitung-stok/form/save` | Simpan dokumen (`isEdit` menentukan insert/update) |
| GET | `/api/health` | Cek koneksi (butuh token) |

### Pre-DO (mobile)

Pre-DO menyiapkan barang dari SO ke `tdo_hdr_tampung` / `tdo_dtl_tampung`.
Dokumen ini **tidak mengubah stok fisik**; hanya memvalidasi ketersediaan.
Satu Pre-DO nantinya dipakai untuk membuat satu DO.

| Method | Path | Keterangan |
|---|---|---|
| GET | `/api/penjualan/pre-do?startDate&endDate&search&status` | Daftar Pre-DO |
| GET | `/api/penjualan/pre-do/detail/:nomor` | Muat dokumen untuk edit |
| DELETE | `/api/penjualan/pre-do/:nomor` | Hapus (ditolak bila sudah dibuatkan DO) |
| GET | `/api/penjualan/pre-do/get-max-nomor?tanggal&isTax&nomorSO` | Pratinjau nomor |
| GET | `/api/penjualan/pre-do/gudang` | Daftar gudang |
| GET | `/api/penjualan/pre-do/locks` | Lock SO aktif (polling picker) |
| POST | `/api/penjualan/pre-do/lock` | Ambil lock SO; body `nomorSO`, `isEdit` |
| POST | `/api/penjualan/pre-do/lock/heartbeat` | Perpanjang lock; body `nomorSO` |
| POST | `/api/penjualan/pre-do/lock/release` | Lepas lock; body `nomorSO` |
| GET | `/api/penjualan/pre-do/so?search&startDate&endDate&page&perPage` | Cari SO yang belum selesai disiapkan |
| GET | `/api/penjualan/pre-do/so/:nomor?nomorPDO` | Rincian SO + sisa yang bisa disiapkan |
| GET | `/api/penjualan/pre-do/batch?sku&gudang&nomorPDO` | Stok per ED + batch dan riwayat ED/batch Pre-DO untuk saran |
| GET | `/api/penjualan/pre-do/stok?sku&expired&gudang&nomorPDO` | Stok fisik dikurangi reservasi Pre-DO lain (info) |
| POST | `/api/penjualan/pre-do/save` | Simpan dokumen (`isEdit` menentukan insert/update) |

Pemasangan:

1. Jalankan `sql/pre_do_fase1.sql` pada database cabang yang sudah InnoDB
   (kolom `tso_hdr.so_isdisiapkan`, `tso_dtl.sod_qty_disiapkan`, dan tabel
   `tdo_hdr_tampung` / `tdo_dtl_tampung`).
2. Jalankan `sql/pre_do_batch_pk.sql` supaya `dodt_idbatch` ikut primary key
   detail. Dengan begitu satu SKU boleh punya beberapa baris dengan ED sama
   tetapi batch berbeda. Tanpa SQL ini endpoint mengembalikan 503.
3. Jalankan `sql/pre_do_lock.sql` untuk tabel lock pemilihan SO. Lock aktif
   selama heartbeat belum lebih dari 2 menit; FE mengirim heartbeat tiap 30
   detik. Tanpa tabel ini endpoint mengembalikan 503.
4. Jalankan `sql/pre_do_menu.sql` untuk membuat baris `tmenu`
   `/penjualan/pre-do` dan memberi akses ke user `FINANCE`.
5. Login ulang di aplikasi mobile karena daftar menu di-cache FE.

Qty Pre-DO dibatasi sisa SO, bukan stok fisik. Stok per ED/batch hanya
ditampilkan sebagai info; pemeriksaan stok dilakukan saat DO dibuat (fase 2).
ED dan batch selalu diisi manual. Sebagai bantuan, endpoint `batch`
mengembalikan `riwayatEd` dan `riwayatBatch` dari Pre-DO lain untuk SKU +
gudang yang sama (urut frekuensi, maksimal 8). Satu SKU bisa dipecah menjadi
beberapa baris (mis. 20 → 10 + 10 dengan ED/batch berbeda).

Saat user memilih SO, SO di-lock sampai user Batal, mengganti SO, atau
menyimpan. Setelah simpan lock dilepas; SO muncul lagi kalau masih ada sisa
qty. SO yang di-lock user lain disembunyikan dari daftar dan ditolak `409`
bila tetap dipilih.

Cabang yang belum dimigrasi (`asa`/`jkt`/`krm`) mengembalikan
`503 Pre-DO belum tersedia di cabang ini`; bila baris `tmenu` belum ada,
endpoint mengembalikan `403`.

### Pre-Penerimaan (mobile, Pusat)

Pre-Penerimaan mencatat barang datang yang diperiksa checker gudang **sebelum**
admin membuat BPB. Data disimpan di `tbpb_hdr_tampung` / `tbpb_dtl_tampung`
dan **tidak** mengubah stok, tidak mengubah `tpo_dtl.pod_qty_terima`, dan tidak
menulis ke `tbpb_hdr` / `tbpb_dtl`. Menu ini hanya tersedia di database Pusat
(`bsm`); cabang lain mengembalikan `503`.

| Method | Path | Keterangan |
|---|---|---|
| GET | `/api/pembelian/pre-penerimaan?startDate&endDate&search&status` | Daftar dokumen |
| GET | `/api/pembelian/pre-penerimaan/detail/:nomor` | Muat dokumen untuk edit |
| DELETE | `/api/pembelian/pre-penerimaan/:nomor` | Hapus (ditolak bila sudah dipakai BPB) |
| GET | `/api/pembelian/pre-penerimaan/get-max-nomor?tanggal&isTax&poNomor` | Pratinjau nomor `PRI` |
| GET | `/api/pembelian/pre-penerimaan/gudang` | Daftar gudang |
| GET | `/api/pembelian/pre-penerimaan/locks` | Lock PO aktif (polling picker) |
| POST | `/api/pembelian/pre-penerimaan/lock` | Ambil lock PO; body `poNomor`, `isEdit` |
| POST | `/api/pembelian/pre-penerimaan/lock/heartbeat` | Perpanjang lock; body `poNomor` |
| POST | `/api/pembelian/pre-penerimaan/lock/release` | Lepas lock; body `poNomor` |
| GET | `/api/pembelian/pre-penerimaan/po?search&page&perPage` | Cari PO yang masih punya sisa |
| GET | `/api/pembelian/pre-penerimaan/po/:nomor?nomorPPB` | Rincian PO + sisa per SKU |
| GET | `/api/pembelian/pre-penerimaan/batch?sku&gudang&nomorPPB` | Stok per ED + batch dan riwayat ED/batch BPB + Pre-Penerimaan |
| POST | `/api/pembelian/pre-penerimaan/save` | Simpan dokumen (`isEdit` menentukan insert/update) |

Pemasangan (hanya database `bsm`):

1. Jalankan `sql/pre_penerimaan_fase1.sql` untuk membuat
   `tbpb_hdr_tampung`, `tbpb_dtl_tampung`, dan `tbpb_pre_lock`.
2. Jalankan `sql/pre_penerimaan_menu.sql` untuk membuat baris `tmenu`
   `/pembelian/pre-penerimaan` dan memberi akses ke user `super`.
3. Restart BE, deploy FE, lalu logout/login ulang sebagai `super` dengan
   cabang Pusat.

Aturan qty:

```text
sisa PO          = pod_qty - pod_qty_terima
pre-receipt lain = pre-receipt tersimpan yang belum jadi BPB
sisa tersedia    = sisa PO - pre-receipt lain
```

Saat mengubah satu dokumen, qty dokumen itu sendiri tidak dihitung sebagai
pre-receipt lain. Nomor memakai format `PRI.yymm.####` dengan seri mengikuti
BPB `RI`: pajak `0001+`, non-pajak `5001+`. Satu SKU/ED/batch boleh dipecah
per kondisi (`Baik`/`Rusak`) dan status (`Terima`/`Retur`). `pbd_register`
disimpan default `Ada` dan tidak ditampilkan di mobile.

PO yang di-lock user lain disembunyikan dari daftar dan ditolak `409` bila
tetap dipilih. Setelah simpan lock dilepas; PO muncul lagi kalau masih ada
sisa. `pbh_isclosed = 1` dan `pbh_bpb_nomor` diisi pada fase integrasi BPB.

## Catatan perilaku

- Satu baris = satu kombinasi SKU + ED; duplikat tetap beberapa baris (`hitd_nourut`).
- Tanpa ED dikirim sebagai `1899-12-30` (`expiredOrZero`).
- Barang manual memakai `sku = "0"` + `hitd_nama_manual` (kolom opsional).
- Nama penghitung memakai `hit_penghitung` (kolom opsional).
- Nomor dokumen dibuat server saat simpan: `HT.yymm.####`.
- Pre-DO memakai nomor `01-PDO.yymm.####` yang mengikuti seri pajak/non-pajak/online DO.
- Pre-Penerimaan memakai nomor `PRI.yymm.####` (pajak `0001+`, non-pajak
  `5001+`) dan tidak mengubah stok maupun qty diterima PO.
- `tso_dtl.sod_qty_disiapkan` selalu dihitung ulang dari seluruh detail Pre-DO
  saat simpan/hapus, dan `tso_hdr.so_isdisiapkan` diset 1 bila semua baris SO
  sudah terpenuhi.
- `tvoice_koreksi` dibuat otomatis saat dipakai; user DB perlu izin CREATE TABLE.
- `resolveMenuId` mencocokkan path route ke `tmenu` di database cabang, lalu
  `checkPermission` membaca `thakuser`. Path sengaja dipertahankan identik
  dengan BE-BSMCabang.
- Token memuat `database`, jadi satu service melayani semua cabang.

## Deploy

- Proses pm2 terpisah, mis. `pm2 start src/app.js --name be-stokopname`.
- nginx: arahkan `/api` hostname PWA Stok Opname ke `127.0.0.1:3098`.
- Teruskan header mTLS (`SSL_CLIENT_S_DN`) seperti pada BE-BSMCabang bila
  pembatasan cabang per sertifikat dipakai.
- `DB_CONNECTION_LIMIT` disarankan tetap kecil (5) karena BE-BSMCabang masih
  berjalan dengan pool-nya sendiri.

## Hubungan dengan BE-BSMCabang

Untuk sementara kode hitung stok ada di dua tempat:

- `BE-StokOpname` → dipakai `FE-StokOpname`.
- `BE-BSMCabang` → tetap dipakai `FE-BSMCabang` (layar Hitung Stok + cetak).

Perbaikan pada logika pencarian/simpan harus diterapkan di keduanya sampai
endpoint hitung stok di BE-BSMCabang dihentikan.
