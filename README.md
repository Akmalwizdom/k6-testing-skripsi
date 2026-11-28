# Pengujian Beban k6 — Komparasi Backend Sistem Esensi (Laravel vs NestJS)

Repositori konfigurasi dan skrip pengujian beban k6 untuk Tugas Akhir:
*"Perancangan Ulang Backend Sistem Informasi Presensi Kegiatan Berbasis Web pada Dinas Komunikasi, Informatika dan Digital Provinsi Jawa Tengah"*.

---

## 1. Tabel Hasil Pengecekan Kode (Langkah 0)

Berdasarkan analisis langsung terhadap basis kode `absensi-app-v1-production` (Laravel 11) dan `main_project` (NestJS + Prisma):

| No | Komponen Pengujian | Baseline: Laravel 11 (`absensi-app-v1-production`) | Perancangan Ulang: NestJS (`main_project`) | Implikasi pada Skrip k6 |
|---|---|---|---|---|
| **a** | **Endpoint (1) Login** | `POST /api/login`<br>Body: `{ email, password }`<br>Respons: `{ success: true, code: 200, result: { ...user, token } }` | `POST /api/login` (atau `/api/v1/login`)<br>Body: `{ email, password }`<br>Respons: `{ success: true, code: 200, result: { token, user } }` | Kedua sistem mengembalikan token pada `result.token`. Respons login Laravel **tidak memuat data kegiatan**; frontend memanggil endpoint kegiatan secara terpisah. Kompatibel dengan payload yang sama. Hashing password (`bCrypt`) membebani CPU secara realistis pada kedua sistem. |
| **b** | **Endpoint (2) Daftar Kegiatan** | `GET /api/kegiatan`<br>Otentikasi: Bearer Token (`auth:sanctum`)<br>Query: `Activity::OrderByDesc('created_at')->get()` | `GET /api/kegiatan` (atau `/api/v1/kegiatan`)<br>Otentikasi: Bearer Token (`JwtAuthGuard`)<br>Query: `findMany(take: 100, orderBy: date desc)` + single raw SQL agregasi count peserta/instansi | Bersifat *read-only* tanpa cache di kedua sistem. Tidak ada pola N+1 query. Tiap VU memakai token hasil login dari `setup()` agar tidak membebani endpoint login di setiap iterasi. Request GET identik untuk kedua backend (`/kegiatan`). |
| **c** | **Pembuatan peserta oleh admin** | `POST /api/peserta/daftar`<br>Body mengikuti kontrak Laravel legacy; publik | `POST /api/peserta`<br>Body mengikuti `CreateParticipantDto`; memerlukan autentikasi | Skrip `03-registrasi.js` mengukur jalur admin/legacy yang sudah ada. Ini bukan alur QR registrasi publik NestJS. |
| **d** | **Registrasi publik via QR kegiatan** | Tidak ada rute Laravel berbasis `codeUrl` yang setara pada checkout ini | `POST /api/peserta/register/:code`<br>Body mengikuti `PublicRegisterDto`; publik, tanpa Bearer token | Skrip `03-registrasi-publik.js` mengukur submit formulir publik setelah QR membuka `/register/:code`. Default 8 request/menit, di bawah throttle endpoint NestJS 10 request/menit. Hanya dijalankan untuk target NestJS. |
| **e** | **Endpoint scan presensi** | `POST /api/peserta/scan`<br>Otentikasi: Bearer Token | `POST /api/peserta/scan`<br>Otentikasi: Bearer Token | `04-scan.js` mengonsumsi QR peserta unik untuk menguji pencatatan kehadiran. |
| **f** | **Statistik** | `GET /api/statistik`<br>Otentikasi: Bearer Token | `GET /api/statistik`<br>Otentikasi: Bearer Token; cache in-memory | Bersifat *read-only*. |
| **g** | **Rate limiter registrasi publik** | Tidak berlaku untuk endpoint setara yang belum tersedia | `POST /api/peserta/register/:code`: 10 request/menit | Runner memasukkan skrip registrasi publik hanya pada target NestJS. Default laju 8 request/menit; konfigurasi dapat dinaikkan melalui `PUBLIC_REGISTRATION_RATE`, dengan risiko respons 429 di atas batas limiter. |

---

## 2. Struktur Direktori

```text
k6/
├── README.md                 # Panduan, hasil inspeksi kode, daftar TODO & asumsi
├── config/
│   └── env.js                # Konfigurasi BASE_URL, TARGET_SYSTEM, VUs, durasi, threshold
├── lib/
│   ├── data.js               # SharedArray untuk login accounts, scannable tokens, activities
│   └── summary.js            # Custom summary handler & output formatter (offline-ready)
├── scripts/
│   ├── 01-login.js           # Skenario 1: Login (100 VU, 60s, constant-vus)
│   ├── 02-kegiatan.js        # Skenario 2: Daftar Kegiatan (100 VU, 60s, read-only)
│   ├── 03-registrasi.js      # Skenario 3: Registrasi Peserta (data unik per iterasi)
│   ├── 03-registrasi-publik.js # Registrasi publik melalui QR kegiatan (NestJS)
│   ├── 04-scan.js            # Skenario 4: Pemindaian QR (token unik, anti-duplikasi)
│   └── 05-statistik.js       # Skenario 5: Statistik Dashboard (cold cache & opsi WARMUP)
├── seed/
│   ├── seed-k6.ts            # Skrip pembuatan dataset deterministik (290 kegiatan, 24k peserta)
│   └── reset-k6.ts           # Skrip reset dataset ke kondisi awal sebelum setiap run
├── data/
│   ├── users.json            # 100 akun user uji login
│   ├── activities.json       # Metadata kegiatan uji
│   └── scannables.json       # 4.000 QR token unscanned untuk konsumsi uji scan
├── db/
│   ├── indexes-up.sql        # Memasang 14 indeks tambahan (untuk pengujian NestJS)
│   └── indexes-down.sql      # Menghapus 14 indeks tambahan (untuk pengujian baseline Laravel)
├── run/
│   ├── run-all.ps1           # Runner otomatis; registrasi publik ikut untuk NestJS
│   └── run-all.sh            # Runner otomatis untuk Linux/macOS/Git Bash
├── results/                  # File JSON & log keluaran per run
└── report/
    └── make-table.js         # Generator Tabel 4.13 otomatis dari data hasil pengukuran aktual
```

---

## 3. Asumsi yang Diambil

1. **Dataset Simulasi**: 290 kegiatan, 24.000 peserta, 20.000 presensi awal (sudah hadir), dan 4.000 peserta belum hadir yang disiapkan untuk dikonsumsi selama pengujian scan 60 detik.
2. **Kredensial Default**: Akun superadmin `testuser_1@komdigi.com` / `password123` (atau `magang@komdigi.com` / `123123123`) digunakan untuk `setup()` skenario yang memerlukan token otorisasi petugas.
3. **Hardware Lokal**: Backend, MySQL, dan k6 berjalan pada komputer yang sama. Hanya satu backend (Laravel atau NestJS) yang aktif pada saat yang sama.
4. **Variabel Perancangan Ulang (Confounding Variable)**: Perbedaan performa merupakan efek gabungan dari perbedaan framework/arsitektur runtime dan penambahan indeks database. Sesuai batasan penelitian BAB IV, faktor ini dicatat secara eksplisit.
5. **Threshold KNF-01**: Karena belum ditetapkan pada proposal, konstanta threshold diatur `null` (dinonaktifkan) dan tidak menghentikan jalannya pengujian.

---

## 4. Daftar TODO & Pertanyaan Terbuka untuk Pengguna

- [ ] **TODO-1 (KNF-01)**: Berapa batas ambang (*threshold*) `THRESHOLD_P95_MS` (ms) dan `THRESHOLD_FAIL_RATE` (%) yang disepakati untuk kebutuhan nonfungsional KNF-01?
- [x] **TODO-2 (Jumlah Pengulangan)**: Ditetapkan 5 kali (`REPEAT=5`) konsisten dengan pengujian query DB dan Postman untuk menjaga keseragaman metodologi BAB IV.
- [x] **TODO-3 (Versi k6)**: Menggunakan binary k6 v2.4.0 pada `k6/bin/k6-v2.4.0-windows-amd64/k6.exe` (atau sistem PATH).

Skenario registrasi publik dijalankan terpisah pada target NestJS dengan laju default 8 request/menit (batas endpoint 10/menit). Atur `PUBLIC_REGISTRATION_CODE`, `PUBLIC_REGISTRATION_INSTITUTION_ID`, `PUBLIC_REGISTRATION_REGION_ID`, dan bila perlu `PUBLIC_REGISTRATION_RATE` sesuai data uji. Hasilnya disimpan sebagai `nestjs-registrasi-publik-*.json`; skenario ini tidak dimasukkan ke tabel komparasi Laravel vs NestJS karena checkout Laravel tidak memiliki endpoint publik berbasis kode kegiatan yang setara.

---

## 5. Panduan Urutan Eksekusi Pengujian

### Tahap A: Pengujian Baseline Laravel ("Before")
1. **Jalankan MySQL Lokal** dan pastikan database aktif.
2. **Hapus seluruh 14 indeks tambahan** (kembalikan ke skema baseline). File ini mengasumsikan semua indeks tambahan tersebut sedang terpasang:
   ```bash
   mysql -u root -p database_name < k6/db/indexes-down.sql
   ```
3. **Seed dataset awal** (290 kegiatan, 24k peserta):
   ```bash
   cd main_project/esensi-backend && npx ts-node ../../k6/seed/seed-k6.ts
   ```
4. **Jalankan Pengujian k6**:
   - Di Windows PowerShell (Mode Restart Isolation otomatis aktif):
     ```powershell
     cd k6\run
     .\run-all.ps1 -Target laravel -Repeat 5
     ```
   - Di Bash:
     ```bash
     cd k6/run && ./run-all.sh laravel 5 true
     ```
   *Catatan: Runner otomatis menyalakan, menguji, dan mematikan backend Laravel pada port 8000 per iterasi skenario. Jika ingin server tetap menyala manual, tambahkan opsi `-Isolate:$false`.*

---

### Tahap B: Pengujian NestJS ("After")
1. **Pasang seluruh 14 indeks tambahan** setelah tahap Laravel selesai. File ini mengasumsikan indeks tambahan sudah dihapus:
   ```bash
   mysql -u root -p database_name < k6/db/indexes-up.sql
   ```
2. **Seed ulang dataset awal**:
   ```bash
   cd main_project/esensi-backend && npx ts-node ../../k6/seed/seed-k6.ts
   ```
3. **Jalankan Pengujian k6**:
   - Di Windows PowerShell (Mode Restart Isolation otomatis aktif):
     ```powershell
     cd k6\run
     .\run-all.ps1 -Target nestjs -Repeat 5
     ```
   - Di Bash:
     ```bash
     cd k6/run && ./run-all.sh nestjs 5 true
     ```
   *Catatan: Runner otomatis menyalakan, menguji, dan mematikan backend NestJS pada port 3000 per iterasi skenario.*

---

### Tahap C: Pembuatan Tabel Laporan BAB IV
Setelah kedua pengujian selesai dijalankan, ekspor hasil ke tabel komparasi:
```bash
node k6/report/make-table.js
```

---

## 6. Tabel Format Tabel 4.13 (Siap Diisi Pengukuran Nyata)

| Endpoint | Backend | Total request | Req/s | Rata-rata (ms) | p95 (ms) | Gagal (%) | Selisih rata-rata (%) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Login** | Sebelum (Laravel) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | - |
| | Sesudah (NestJS) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[HITUNG]] |
| **Daftar kegiatan** | Sebelum (Laravel) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | - |
| | Sesudah (NestJS) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[HITUNG]] |
| **Registrasi** | Sebelum (Laravel) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | - |
| | Sesudah (NestJS) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[HITUNG]] |
| **Pemindaian QR** | Sebelum (Laravel) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | - |
| | Sesudah (NestJS) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[HITUNG]] |
| **Statistik** | Sebelum (Laravel) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | - |
| | Sesudah (NestJS, cache) | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[UKUR]] | [[HITUNG]] |

*Catatan: Kolom 'Total request' dihitung dari throughput (req/s) × durasi (60s) atau count akumulasi `http_reqs`. Rumus selisih rata-rata: `((Sesudah - Sebelum) / Sebelum) × 100%`.*
