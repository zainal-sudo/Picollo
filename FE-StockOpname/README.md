# Piccolo (FE-StokOpname)

PWA gudang mobile-first **Piccolo**. Awalnya hanya untuk Hitung Stok, sekarang
juga menangani **Pre-DO**, **Pre-Mutasi Out**, dan **Pre-Penerimaan**.
Dipakai di HP Android oleh petugas gudang: cari barang lewat suara atau ketik,
isi qty, lalu simpan sebagai dokumen resmi di server.

Nama folder dan nama paket backend tidak berubah supaya workspace, remote git,
dan konfigurasi server tetap jalan. Merek yang tampil di aplikasi adalah
**Piccolo**. Token warna lama `--c-*` di `src/assets/mobile.css` sekarang
menjadi alias palet Piccolo, jadi scoped style di view tetap memakai token itu.

Data langsung masuk ke database cabang yang sama dengan FE-BSMCabang, jadi
dokumen yang dibuat di sini langsung terlihat di menu **Persediaan → Hitung
Stok** versi desktop.

Menu **Pre-DO** menyiapkan barang dari SO sebelum DO dibuat. Pre-DO hanya
mencatat rencana penyiapan (tidak mengubah stok fisik); qty dibatasi sisa SO,
sedangkan stok per ED/batch hanya ditampilkan sebagai info. Dokumen terkunci
setelah dibuatkan DO. Satu SKU bisa dipecah menjadi beberapa baris dengan ED
dan/atau batch berbeda (mis. qty 20 → 10 + 10). Menu ini muncul hanya untuk
user yang diberi akses di `thakuser`. Saat SO dipilih, SO di-lock sementara
supaya tidak dikerjakan dua user sekaligus; daftar SO user lain ikut
menyembunyikannya tanpa perlu refresh.

Menu **Pre-Penerimaan** mencatat barang datang yang diperiksa checker gudang
sebelum admin membuat BPB. Pre-Penerimaan hanya menyimpan input checker
(qty, ED, batch, kondisi Baik/Rusak, status Terima/Retur) dan **tidak**
mengubah stok maupun qty diterima PO; perubahan resmi terjadi saat BPB dibuat.
Qty dibatasi sisa PO dikurangi pre-receipt lain yang belum jadi BPB. Satu
SKU/ED/batch bisa dipecah per kondisi/status. Menu ini tersedia di Pusat
(`bsm`, user `super`) dan `krm` (user `FINANCE`). Saat PO dipilih, PO
di-lock sementara supaya tidak dikerjakan dua checker sekaligus; daftar PO
user lain ikut menyembunyikannya tanpa perlu refresh.

Menu **Pre-Mutasi Out** menyiapkan barang di gudang asal sebelum admin membuat
Mutasi Cabang Out. Satu dokumen berisi satu cabang tujuan. Di **Pusat** (`bsm`)
barisnya boleh diambil dari banyak Permintaan Barang (PB) cabang tujuan
sekaligus ditambah barang manual; di **cabang** hanya detail manual.
Pre-Mutasi Out hanya menyimpan rencana (qty, ED, batch); stok, qty diterima PB,
dan tabel mutasi out desktop **tidak** berubah. Qty baris PB dibatasi sisa PB
dikurangi Pre-Mutasi Out lain di database asal yang sama yang belum jadi
mutasi out; baris manual tidak dibatasi stok (stok hanya info). Dokumen
terkunci setelah dipakai mutasi out. Menu ini muncul hanya untuk user yang
diberi akses di `thakuser` (Pusat `super`, cabang/`krm` `FINANCE`). `krm`
tidak punya modul Mutasi Cabang Out, jadi di sana hanya baris manual yang
tersedia dan `krm` tidak muncul sebagai cabang tujuan.

## Tampilan

Semua halaman memakai satu sistem desain di `src/assets/mobile.css`: header
gradien, kartu lembut, pil status, skeleton saat memuat, bottom sheet, dan
navigasi bawah di Beranda. Komponen bersama: `PiccoloLogo`, `IconBadge`,
`StatusPill`, `SkeletonList`, `MobileLayout`, `AppModal`, dan `MicButton`.
Token lama `--c-*` tetap ada sebagai alias, jadi scoped style per view tidak
perlu diubah saat palet diganti.

## Ringkasan fitur

- Login dengan pilih cabang (Solo/Pusat/...), token disimpan terpisah dari FE desktop.
- Daftar dokumen hitung stok per periode + rincian barang per dokumen.
- Buat dokumen baru: tanggal, gudang, lokasi (teks bebas + saran dari riwayat).
- Input barang: pencarian nama/kode, bisa lewat mikrofon (Web Speech API, `id-ID`).
- Hasil pencarian tampil **satu baris per kode barang**: kode, nama, dan satuan.
  Stok tidak ditampilkan, dan ED diisi di sheet lewat chip batch, date picker, atau suara.
- Pencarian (suara dan ketikan) diberi skor ke nama barang dan SKU di database,
  jadi `entri` atau `m3` tetap menemukan N3. Baris yang bukan kecocokan persis
  diberi tanda **Hasil terdekat**.
- Mik `id-ID` kadang menulis kata Inggris: `earloop` terbaca `I love`, `airlux`,
  `sherlock`, `air loop`, atau `air lop`. Server memetakan salah dengar ini lewat
  kamus kecil dan hasil suara selalu menampilkan catatan `Didengar "..."`,
  ditambah `dicari sebagai "..."` bila diterjemahkan.
- Transkrip yang terpisah dua kata juga dicoba sebagai satu kata: `ear loop`
  dan `air loop` dibaca `earloop`, sedangkan `airloop` tetap dicari apa adanya
  supaya barang AIRLOOP tidak hilang. Penggabungan hanya untuk kata huruf, jadi
  `n 3` tetap ditangani sebagai kode.
- Angka dan satuan yang diucapkan terpisah disatukan sebelum dicari: `10 mili`,
  `sepuluh mili`, dan `ten mili` dibaca `10ml`, sehingga cocok ke nama `... 10ML`.
  Kata sambung yang salah dengar seperti `wit` (`with`) dilewati saat tidak cocok,
  supaya sisa kalimat tetap menemukan barang.
- Kalau ejaan asli hanya cocok lewat potongan kata, rangka konsonan, atau kata
  umum seperti `biru`, server menebak maksud ucapan memakai AI 9Router dengan
  cadangan penilaian lokal. Semua alternatif browser ikut dikirim dalam satu
  permintaan. Tebakan hanya memilih kata dari nama barang yang benar-benar ada,
  lalu ditampilkan sebagai `dianggap "earloop" (AI)`. Ketikan manual tidak
  memanggil AI, dan ejaan yang sudah cocok utuh tidak pernah ditebak ulang.
- Tebakan AI yang keyakinannya rendah atau hanya didukung sedikit barang diberi
  label `(perkiraan AI)` dan diletakkan di bawah hasil harfiah. Kalau tebakan
  utama tidak dipakai satu barang pun, tebakan dibuang dan diganti tebakan lokal.
- Saran `Mungkin juga` tampil sebagai chip yang bisa diketuk; mengetuknya
  mengisi kolom pencarian dengan ejaan saran itu dan mencarinya sebagai
  pencarian biasa. Di layar sempit jejak koreksi muncul di atas daftar hasil,
  jadi nama yang diketik tidak tertutup.
- Memilih baris yang tidak cocok harfiah dengan ucapan akan mengingat pasangan
  ucapan dan SKU itu. Pencarian berikutnya langsung menampilkan
  `Diingat sebagai "..."` tanpa memanggil AI lagi.
- Transkrip yang tidak berisi huruf/angka (mesin suara kadang hanya menulis `-`)
  tidak dipakai: yang dicari adalah alternatif browser yang masih terbaca, atau
  ucapan terakhir sebelum hasil kosong. Pencarian yang sedang tampil tidak ikut
  dihapus.
- Nama barang yang terdiri dari dua kata dicocokkan juga sebagai satu rangka
  bunyi, jadi `DECA FIX` tetap ditemukan dari ucapan yang ditulis mesin suara
  sebagai `DKvx`. Pencocokan bunyi tidak lagi dimatikan oleh satu alternatif
  lain yang kebetulan cocok potongan kata.
- Ucapan yang tidak menemukan barang tetap diingat sekitar 90 detik. Kalau
  operator lalu mengetik nama barangnya dan memilih baris, pasangan ucapan dan
  SKU itu disimpan sebagai koreksi, sehingga ucapan yang sama langsung benar
  pada pencarian berikutnya.
- Satu mic di sheet barang mengisi **qty dan ED** sekaligus; contoh ucapan:
  | Ucapan | Hasil |
  |---|---|
  | `dua belas` | qty 12 |
  | `expired 25 2 2026` | ED 25/02/2026 |
  | `exp 26-02-2026 qty 5` | qty 5 + ED 26/02/2026 |
  | `dua belas expired dua lima februari dua ribu dua puluh enam` | qty 12 + ED 25/02/2026 |
  | `expired 27 februari 2001` | ED 27/02/2001 |
  | `expired februari 2026` | ED 28/02/2026 (akhir bulan) |
  | `exp 4 2027` | ED 30/04/2027 (akhir bulan) |
  | `expired 2 2026 dua belas` | qty 12 + ED 28/02/2026 (akhir bulan) |
- Bila bulan dan tahun disebut tanpa tanggal, ED diisi ke hari terakhir bulan itu (28, 29, 30, atau 31 sesuai kalender). Tahun tetap wajib disebut.
- ED bisa diisi dari chip batch yang sudah terdaftar, date picker, atau suara. ED di luar daftar batch diizinkan. Barang tanpa ED disimpan sebagai tanggal nol `1899-12-30`.
- Barang yang sama tidak ditambah diam-diam; kode dengan satu baris di draft dibuka dalam mode ubah. Kode dengan beberapa ED membuka baris baru, jadi ED harus dipilih lewat chip atau date picker.
- Kombinasi SKU + ED yang sudah ada di baris lain ditolak supaya tidak dobel.
- Draft disimpan di `sessionStorage`, jadi aman saat layar mati / browser reload.
- Bisa dipasang ke layar utama (manifest + service worker).

## Stack

- Vue 3 + TypeScript + Vite
- Pinia, Vue Router, Axios, vue-toastification
- CSS mobile kustom (tanpa Vuetify) dengan token warna BSM `#3B5998`
- Font Plus Jakarta Sans dan Material Symbols **di-host sendiri** di `public/fonts`, tidak bergantung pada Google Fonts saat runtime

### Menambah ikon baru

Font ikon yang di-host hanya berisi ikon yang dipakai (subset ±17 KB). Kalau
menambah nama ikon baru di template, buat ulang subsetnya lalu ganti
`public/fonts/material-symbols-outlined.woff2`:

```
https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&icon_names=<daftar terurut abjad>&display=block
```

Ambil URL `.woff2` dari CSS tersebut. Ikon yang sudah ada: `add`, `add_box`,
`arrow_back`, `arrow_forward`, `assignment`, `backspace`, `calendar_month`,
`check`, `check_circle`, `chevron_right`, `close`, `delete`, `edit`,
`graphic_eq`, `history`, `home`, `install_mobile`, `inventory`, `inventory_2`,
`local_shipping`, `lock`, `logout`, `mic`, `move_to_inbox`, `move_up`,
`outbox`, `person`, `play_arrow`, `qr_code_scanner`, `receipt_long`, `refresh`,
`save`, `schedule`, `search`, `search_off`, `tune`, `warehouse`.

## Menjalankan

```bash
npm install
npm run dev        # http://localhost:8051
npm run dev:https  # HTTPS self-signed, untuk tes mikrofon dari HP
```

`vite.config.ts` mem-proxy `/api` ke `http://localhost:3096`, jadi backend
harus jalan lebih dulu (`BE-StokOpname`).

### Menelusuri salah dengar

Setel `VOICE_DEBUG=1` di `.env` backend lalu jalankan ulang server. Setiap
pencarian dari mikrofon akan menulis satu baris `[voice]` di console BE berisi
ucapan, alternatif browser, tebakan yang dipakai, dan jumlah hasil. Biarkan
kosong saat dipakai sehari-hari. Permintaan suara pertama setelah server
dinyalakan lebih lambat karena daftar nama barang sedang dimuat.

### Tes suara di HP

Chrome hanya mengizinkan mikrofon di secure context:

- `http://localhost` → boleh.
- `http://192.168.x.x` → **diblokir**. Pakai `npm run dev:https` lalu buka
  `https://192.168.x.x:8051` dan terima peringatan sertifikat.

## Build & deploy

```bash
npm run type-check
npm run build      # hasil di dist/
```

Sajikan `dist/` sebagai situs statis. Router memakai history mode, jadi server
harus mengarahkan semua path ke `index.html`. Aplikasi mengasumsikan dirilis di
root domain (`/`); kalau ditaruh di subfolder, `BASE_URL` dan `start_url` pada
manifest perlu disesuaikan.

## Catatan perilaku data

- **Nomor dokumen dibuat server** saat simpan (`isEdit: false`), nomor yang
  tampil di layar hanya pratinjau dari `get-max-nomor`.
- Baris disimpan satu per kombinasi SKU + expired, sama seperti aturan
  `hitungStokFormService`.
- ED bisa diisi dari batch, diketik, atau diucapkan. Nilai di luar daftar batch
  tetap disimpan.
- Barang tanpa ED dikirim sebagai `1899-12-30`, konvensi tanggal nol yang sudah
  dipakai backend (`expiredOrZero`). Di layar tetap tampil `-`.
- Qty disimpan sebagai bilangan bulat (dibulatkan ke bawah).

Catatan Pre-DO:

- Baris Pre-DO disimpan per kombinasi SKU + gudang + ED + batch, sehingga satu
  SKU bisa dipecah menjadi beberapa baris (mis. 20 → 10 + 10) dengan ED dan/atau
  batch berbeda.
- Qty dibatasi sisa SO, bukan stok. Stok per ED/batch hanya ditampilkan sebagai
  info; validasi stok dilakukan saat DO dibuat.
- ED dan batch selalu diisi manual. Chip saran diambil dari riwayat Pre-DO
  lain untuk SKU + gudang yang sama: chip ED dan chip batch terpisah, urut
  paling sering dipakai. Tidak ada pengisian otomatis dari stok.
- ED kosong dikirim sebagai `1899-12-30` (Tanpa ED); batch maksimal 20 karakter.
  Stok per ED/batch hanya ditampilkan sebagai info.
- Baris dengan SKU + ED + batch yang sama digabung otomatis.

Catatan Pre-Mutasi Out:

- Hanya user Pusat (`bsm`) yang melihat tombol **Dari Permintaan**. Di cabang
  tombolnya tidak ada dan hanya tersedia **Tambah Detail Manual**; backend
  juga menolak permintaan/PB dari database cabang.
- Satu dokumen = satu cabang tujuan. Cabang tujuan tidak bisa diubah saat
  mengubah dokumen karena baris PB terikat ke PB cabang tersebut.
- Baris disimpan per kombinasi SKU + ED + batch + nomor PB, jadi barang yang
  sama dari PB berbeda tetap menjadi baris terpisah. Baris manual memakai
  `pbNomor` kosong.
- Qty baris PB dibatasi sisa PB (`pbd_qty - pbd_qtyterima`) dikurangi
  Pre-Mutasi Out lain di database asal yang sama yang belum jadi mutasi out.
  Qty baris manual tidak dibatasi stok; stok gudang asal hanya info.
- ED dan batch diisi manual lewat bottom sheet; chip saran diambil dari
  riwayat mutasi out + Pre-Mutasi Out lain untuk SKU + gudang yang sama.
- Nomor `<cbg>-PMTC.yymm.####` dibuat server saat simpan. Perubahan tanggal
  tidak boleh berpindah bulan/tahun karena prefiks nomor ikut bulan.
- Draft disimpan di `sessionStorage` supaya tidak hilang saat layar mati.
  Tidak ada lock: dua checker boleh mengerjakan PB yang sama.

## Struktur

```
src/
  api/          axios + endpoint auth, browse, form hitung stok
  components/   MobileLayout, AppModal, MicButton
  composables/  useSpeech (Web Speech), useVoiceNumber, useVoiceEntry, useInstallPrompt
  stores/       authStore, opnameStore (draft)
  views/        Login, daftar, header dokumen, input barang
  utils/        tanggal, riwayat lokasi
public/         manifest.webmanifest, sw.js, ikon, font
```
