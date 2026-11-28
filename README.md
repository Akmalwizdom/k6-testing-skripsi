# Pengujian beban k6 Esensi

Pengujian membandingkan lima endpoint Laravel 11 dan NestJS + Prisma pada dataset yang sama. Desain mengikuti `k6_promt.md`: warm-up 30 detik, pengukuran 60 detik, 25/50/100 VU, dan lima run pada setiap tingkat.

| Bagian | Konfigurasi |
|---|---|
| Endpoint | Login, daftar kegiatan, registrasi peserta, scan QR, statistik |
| Model | `constant-vus`, tanpa think time |
| Fase | `warmup` 30s lalu `measure` 60s; metrik laporan hanya fase measure |
| Beban | 25, 50, 100 VU |
| Pengulangan | 5 run per endpoint, tingkat beban, dan backend |
| Metrik | Average, p50, p95, p99, max, req/s, error rate, jumlah 4xx/5xx/429/timeout |
| Output | JSON per run, `environment.json`, tabel markdown di terminal, dan `curve-data.csv` |

Matriks dasar terdiri dari 5 × 3 × 5 × 2 = **150 run**. Perkiraan awal sekitar **6 jam 15 menit**, termasuk 90 detik fase per run, cooldown 30 detik, serta asumsi 30 detik untuk reset dan startup tiap run. Runner menampilkan ulang estimasi sebelum mulai; waktu aktual bergantung pada mesin, database, dan readiness backend. Matriks opsional `laravel-indexed` menambah 75 run.

## Audit kontrak endpoint

| Skenario | Laravel | NestJS | Catatan perbandingan |
|---|---|---|---|
| Login | `POST /api/login`, email/password, public, Sanctum token | `POST /api/login`, email/password, public, JWT | 100 akun berbeda per fase (200 total); setup endpoint lain memakai akun `k6_setup` yang terpisah. |
| Daftar kegiatan | `GET /api/kegiatan`, Bearer token | `GET /api/kegiatan`, Bearer token | Request sama dan tanpa query paginasi. Laravel mengembalikan seluruh kegiatan (dengan filter role); NestJS membatasi 100 dan mengurutkan menurut tanggal, sedangkan Laravel menurut waktu pembuatan. Jumlah baris dan ukuran respons dicatat karena hasilnya tidak identik. |
| Registrasi peserta | `POST /api/peserta/daftar`, public, multipart dengan `activity_id`, `name`, `jabatan`, `instansi`, `region_id`, `nohp`, dan file `signature` | `POST /api/peserta/register/:code`, public, JSON `PublicRegisterDto` dengan kode kegiatan di URL dan signature data URL | Keduanya membuat peserta tanpa akun. Laravel dapat membuat organisasi dari nama dan memanggil pengiriman WA langsung; NestJS membutuhkan ID organisasi, memeriksa `maxDate`, menyimpan signature, lalu mengirim event WA secara fire-and-forget. Seed menetapkan kuota tidak dibatasi dan tanpa tanggal tutup. Body/efek samping tetap berbeda dan dicatat sebagai batas komparasi. |
| Scan QR | `POST /api/peserta/scan`, Bearer token, `{ qr_code }` | `POST /api/peserta/scan`, Bearer token, `{ qrCode }` | Nest DTO menerima `qrCode` atau `code`; `activityId` tidak perlu untuk QR `ESN-<activity>-<participant>`. Tiap fase menggunakan token berbeda. |
| Statistik | `GET /api/statistik`, Bearer token, query database langsung | `GET /api/statistik`, Bearer token, cache in-memory TTL 300 detik | Runner restart backend sebelum setiap run statistik. Warm-up 30 detik mengisi cache NestJS untuk fase pengukuran; Laravel tidak memakai cache aplikasi. |

### Throttler NestJS

Kode kedua backend sudah menyediakan `THROTTLE_ENABLED=false`: Laravel membatasi API hingga 60 request/menit dan NestJS melepas global guard yang membatasi login 5/menit, registrasi publik 10/menit, scan 300/menit, serta global 120/menit. Default runner menjaga limiter tetap aktif; pada profil 25–100 VU, respons 429 dapat mendominasi beberapa endpoint.

Runner menyediakan opsi eksplisit `--disable-throttle` untuk menonaktifkan limiter di kedua backend pada kondisi uji terkontrol. Opsi ini **belum disetujui untuk dipakai dalam hasil BAB IV**. Persetujuan diperlukan karena mengubah kondisi runtime, walaupun tidak mengubah source backend. Tanpa opsi itu, hasil mengukur backend dengan limiter aktif dan error rate 429 harus dilaporkan apa adanya.

## Cara menjalankan

Pastikan database yang dipakai adalah database khusus pengujian. Seed penuh menghapus/membangun ulang kegiatan, peserta, organisasi, dan akun uji.

```powershell
Set-Location "C:\Akmal\project\magang\main_project\esensi-backend"
npx ts-node "..\..\k6\seed\seed-k6.ts"
```

Satu backend, satu tingkat beban, dan satu endpoint:

```powershell
Set-Location "C:\Akmal\project\magang\k6\run"
.\run-all.ps1 -Target nestjs -Levels 25 -Repeat 1 -Endpoints login -Cooldown 0
```

Seluruh matriks dasar (runner meminta konfirmasi durasi dan reset):

```powershell
.\run-all.ps1 -Target all -Levels 25,50,100 -Repeat 5 -Cooldown 30
```

Di Linux/macOS, argumen yang sama diteruskan ke runner bersama:

```bash
./run-all.sh --target all --vus 25,50,100 --repeat 5 --cooldown 30
```

Gunakan `--yes` atau `-Yes` hanya setelah memeriksa estimasi dan memastikan database/mesin siap. Untuk pengujian NestJS dengan throttler dimatikan, minta persetujuan dahulu, lalu gunakan `--disable-throttle` atau `-DisableThrottle`.

Runner menjalankan urutan silang Laravel/NestJS per endpoint, tingkat beban, dan pengulangan; urutan backend dibalik pada run genap. Sebelum setiap run runner menghentikan proses backend lain, reset peserta transient dan semua status scan, mengatur index, memulai backend, memeriksa readiness lewat `/api/kegiatan/public`, menjalankan k6, lalu melakukan cooldown. Kegagalan reset atau readiness dicatat sebagai run tidak valid.

### Kondisi index

Default kondisi: `laravel-baseline` menghapus hingga 14 index optimasi dan `nestjs-indexed` memastikan 14 index aktif. `--condition-extra laravel-indexed` menambah kondisi Laravel dengan index yang sama. Pilihan ini dapat mengisolasi dampak index dari framework. Skrip index idempotent dan memeriksa nama index sebelum mengubahnya.

Daftar 14 index pada `db/indexes-up.sql` cocok dengan `@@index` di `schema.prisma` setelah migration `20261127195500_add_participants_deleted_scanned_index` diterapkan: 13 berada di migration awal dan satu index baru ada di migration tersebut. Runner merekam `SHOW INDEX` ekuivalen melalui `information_schema.statistics` di `results/environment.json` per kondisi.

## Data uji dan validitas

- Seed membuat 290 kegiatan, 68.000 peserta (20.000 sudah scan dan 48.000 token scan), 200 akun beban (100 per fase), dan satu akun setup terpisah.
- Kebutuhan scan terberat dihitung dari estimasi 0,235 detik/request: `ceil(100 / 0,235 × 90 × 1,25) = 47.873`; target 48.000 token mencukupi dengan margin 25%. Pool dibagi 16.000 token untuk warm-up dan 32.000 untuk measure, tidak dipakai ulang dalam fase yang sama. Jika pool habis, skrip membatalkan run dengan alasan eksplisit.
- Jalankan seed penuh sekali sebelum matriks baru. Reset per run menghapus hasil registrasi dan memulihkan `scanned_at`/`scanned_by` untuk seluruh 48.000 peserta scan.
- Daftar kegiatan memakai request identik tanpa paginasi. Skrip merekam jumlah baris dan byte respons rata-rata; perbedaan hasil akibat implementasi Laravel dan NestJS tetap perlu diperhitungkan saat membaca latensi.
- Login setup untuk endpoint terproteksi tidak memakai akun yang dibebani login. Akun `k6_setup@komdigi.com` dibuat oleh seed; akun beban tersimpan terpisah di `data/users.json`.
- `THRESHOLD_P95_MS` dan `THRESHOLD_FAIL_RATE` opsional dan default nonaktif. Bila ditetapkan, keduanya hanya berlaku pada `phase:measure`.

## Hasil dan laporan

File hasil memakai pola `results/{backend}-{endpoint}-vu{level}-run{n}.json`. Jika nama itu sudah ada, runner menambahkan timestamp. JSON mencatat matrix/run ID, backend, kondisi index/cache, VU, waktu, jumlah request, average/p50/p95/p99/max, req/s, error rate, kategori kegagalan, serta metrik respons daftar kegiatan.

```bash
node k6/report/make-table.js
```

Generator memilih matrix terbaru, menghitung median antar-run dan rentang min–maks, tabel selisih NestJS terhadap Laravel baseline, serta `results/curve-data.csv`. Run tidak valid tidak masuk median dan ditampilkan dengan alasannya. Hukum Little dihitung sebagai `req/s × average latency (detik)`; penyimpangan lebih dari 20% dari VU konfigurasi ditandai.

## Kondisi pengujian yang harus dipastikan

- Satu backend aktif pada satu waktu dan kedua backend menunjuk dataset yang sama.
- Mesin, mode daya, konfigurasi database, dataset, dan index yang dilaporkan konsisten dengan kondisi eksperimen.
- Tutup aplikasi lain yang memakai CPU/disk/network; sambungkan daya saat pengujian laptop.
- Simpan backup database uji. Runner menghentikan proses pada port 3000/8000 dan reset data peserta uji.
- `environment.json` berisi versi k6/Node/PHP/MySQL, spesifikasi mesin, mode daya, jumlah baris tabel utama, dan index aktif. Jika versi runtime atau koneksi database tidak tersedia, metadata mencatat `unavailable` atau runner gagal.

## Keterbatasan yang diketahui

- k6 dan backend berbagi CPU pada satu mesin, sehingga throughput dan latensi mencakup kompetisi sumber daya lokal.
- Model beban tertutup `constant-vus` tanpa think time sesuai proposal, bukan pola kedatangan pengguna produksi.
- Perbandingan default menggabungkan perbedaan framework dan kondisi index; opsi `laravel-indexed` membantu memisahkan pengaruh index.
- Format signature Laravel multipart dan NestJS JSON berbeda; demikian pula operasi notifikasi WA pada implementasi aslinya.
- Error 429 dengan throttler aktif adalah perilaku terukur, bukan otomatis masalah transport. Laporkan bersama konfigurasi throttler.

## TODO

- [ ] TODO-1: Tetapkan nilai KNF-01 untuk `THRESHOLD_P95_MS` dan `THRESHOLD_FAIL_RATE` bila memang ada pada proposal.
- [ ] TODO-2: Jalankan lima pengulangan pada masing-masing tingkat beban 25, 50, dan 100 VU.
- [ ] TODO-3: Minta persetujuan penggunaan `THROTTLE_ENABLED=false` untuk matriks perbandingan, atau pertahankan limiter aktif dan laporkan respons 429.
