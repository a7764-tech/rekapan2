# Rekapan Toko

Aplikasi Next.js untuk mencatat pemasukan dan pengeluaran toko, melihat rekapan bulanan, serta mengekspor transaksi ke CSV.

## Membuka aplikasi

```bash
npm.cmd install
npm.cmd run dev
```

Kemudian buka `http://localhost:3000/login`.

> Di Windows PowerShell, gunakan `npm.cmd` jika muncul pesan
> `running scripts is disabled on this system`.

1. Daftar akun baru pada tab **Daftar**.
2. Masuk dengan akun tersebut.
3. Gunakan tautan **Rekapan bulanan** untuk melihat laporan per bulan.
4. Jalankan `npm.cmd test` untuk menjalankan pengujian validasi data.

Pendaftaran langsung membuat akun dan memasukkan pengguna tanpa verifikasi email. Email
tetap diperlukan untuk pemulihan kata sandi; konfigurasi SMTP bersifat opsional dan
diperlukan hanya jika fitur pemulihan melalui email ingin digunakan.

Untuk menjalankan versi produksi:

```bash
npm.cmd run build
npm.cmd start
```

## Penyimpanan dan keamanan

- Saat `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` disediakan, akun, sesi, dan transaksi disimpan di Turso/libSQL yang persisten dan dapat diakses lintas instance Vercel.
- SQLite lokal `data/rekapan.sqlite` hanya tersedia untuk development dan tidak dienkripsi oleh aplikasi; lindungi perangkat/file dengan enkripsi disk seperti BitLocker.
- Production wajib mengatur `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN`. Aplikasi menolak berjalan tanpa konfigurasi Turso agar database SQLite lokal yang tidak terenkripsi tidak dipakai di production.
- Password disimpan menggunakan scrypt dan salt acak; password asli tidak disimpan.
- Sesi disimpan sebagai cookie HTTP-only dan token acak yang disimpan sebagai hash.
- Login dibatasi per kombinasi IP/nama pengguna (5), per nama pengguna (10), dan per IP (25) dalam 15 menit; batas IP diambil dari rantai proxy tepercaya.
- Pendaftaran langsung masuk; tersedia lupa kata sandi, reset satu kali, dan ganti kata sandi.
- Jumlah uang disimpan sebagai bilangan bulat `amount_cents` agar tidak terkena floating-point.
- Dashboard dan laporan menjumlahkan nilai dalam integer sen (BigInt), baru memformatnya untuk tampilan.
- ID transaksi dan `dibuat_pada` transaksi baru dihasilkan server; field sejenis dari request klien diabaikan.
- API transaksi memeriksa sesi dan kepemilikan data.
- CSV memberi prefix aman pada nilai yang dapat ditafsirkan sebagai formula Excel.
- Body login/akun dibatasi 16 KiB, transaksi 16 KiB, impor 2 MiB dan 10.000 transaksi; file pemulihan dibatasi 5 MiB dan 10.000 transaksi.
- Header CSP memakai nonce per request untuk skrip Next.js; atribut style inline diizinkan agar meter kekuatan kata sandi tetap berfungsi.
- Penghapusan transaksi, impor migrasi, pemulihan, dan autentikasi dicatat di audit log. Aplikasi langsung mencoba menyalin event ke bucket AWS S3 dengan Object Lock dan SSE-KMS; antrean lokal yang gagal dicoba ulang setiap hari oleh Vercel Cron. Selama `pendingAuditEvents` belum nol, event tersebut masih hanya berada di database dan belum menjadi bukti eksternal. Salinan S3 yang sudah terkunci lebih tahan manipulasi daripada catatan di database, tetapi tidak melindungi dari kompromi akun AWS/IAM yang memiliki hak bypass atau dari pemalsuan oleh aplikasi yang sudah dikuasai.
- Pemilik dapat menelusuri event miliknya melalui dashboard dan `GET /api/audit`. Event autentikasi di database dibersihkan setelah berusia 365 hari; salinan eksternal mengikuti `ARCHIVE_RETENTION_DAYS` dan kebijakan S3.

Untuk backup mandiri, gunakan **Backup JSON** di dashboard. File backup hanya berisi transaksi akun yang sedang masuk (bukan akun, password, atau sesi); pemulihan mengganti seluruh transaksi akun itu. Simpan file dengan aman, karena berisi data keuangan.

SMTP digunakan untuk mengirim tautan pemulihan kata sandi. Endpoint pemulihan mempertahankan respons generik untuk mencegah enumerasi akun.

Vercel Cron membuat backup logis database setiap hari pukul 03:00 UTC dan menyimpannya sebagai JSON gzip di S3 Object Lock dengan SSE-KMS. Arsip mencakup profil akun, hash/salt password, transaksi, dan audit log; sesi, rate limit, serta token verifikasi/reset sementara tidak disertakan. Batasi akses arsip karena hash password tetap sensitif. Backup database Turso/point-in-time recovery tetap disarankan sebagai lapisan tambahan.

Export JSON data server tersedia di `GET /api/admin/backup` dan wajib memakai `Authorization: Bearer <SERVER_BACKUP_TOKEN>`. Atur `SERVER_BACKUP_TOKEN` ke nilai acak minimal 32 karakter di environment server; buat, simpan, dan rotasi token seperti kredensial admin. Contoh pembuatan token:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Export manual `GET /api/admin/backup` tetap mencakup profil akun tanpa `password_hash`/`password_salt`; sesi, percobaan login, serta token sementara juga tidak disertakan. Export ini tidak dapat memulihkan kredensial. Export menggunakan snapshot baca konsisten dan streaming, dibatasi maksimal 250.000 baris.

Jalankan `npm.cmd run restore:drill` secara berkala dengan `RESTORE_TARGET_URL` dan `RESTORE_TARGET_AUTH_TOKEN` menunjuk ke database Turso staging yang kosong, `RESTORE_TARGET_CONFIRMATION=restore-to-empty-staging`, serta kredensial IAM read-only `RESTORE_AWS_ACCESS_KEY_ID`/`RESTORE_AWS_SECRET_ACCESS_KEY` yang memiliki akses `GetObject` dan KMS decrypt. Skrip mengambil backup S3 terbaru, memulihkan akun/transaksi/audit, dan memeriksa jumlah baris; skrip menolak target yang sama dengan `TURSO_DATABASE_URL` dan tidak menimpa target yang sudah berisi data. Arsip dibatasi maksimal 250.000 baris; bila restore gagal di tengah jalan, hapus dan buat ulang database staging kosong sebelum mencoba ulang. Setelahnya, arahkan aplikasi staging ke database itu dan uji login serta data transaksi secara manual. Hanya setelah pemeriksaan tersebut, catat `RESTORE_DRILL_AT` sebagai waktu ISO di environment Vercel. Endpoint `GET /api/admin/deployment-check` menandai drill yang belum diattestasi atau lebih lama dari 90 hari.

Endpoint pemeriksaan deployment yang sama memeriksa koneksi database, Object Lock/versioning S3, backup terbaru (maksimal 36 jam), backlog ekspor audit, SMTP jika dikonfigurasi, dan rantai proxy pada request yang sedang berjalan. Pemeriksaan SMTP hanya menguji koneksi dan autentikasi server—bukan pengiriman email ke inbox. Uji email nyata di staging. Pemeriksaan proxy juga tidak dapat memastikan proxy menghapus `X-Forwarded-For` kiriman klien; verifikasi konfigurasi proxy Vercel dan uji request dari luar.

Rate limiting memakai nilai `X-Forwarded-For` dari proxy tepercaya. Atur `TRUSTED_PROXY_HOPS` sesuai jumlah hop proxy yang menambahkan alamat di ujung kanan header. Pastikan proxy menghapus header kiriman klien sebelum menambahkan alamatnya sendiri; bila tidak, alamat IP tidak dapat dipercaya.

Rate-limit kedaluwarsa dibersihkan otomatis. Event autentikasi disimpan selama 365 hari; catatan impor, pemulihan, dan penghapusan transaksi tidak kedaluwarsa otomatis.

Pengujian integrasi API menjalankan Next.js dengan database lokal sementara dan mencakup pendaftaran serta sesi langsung, autentikasi, transaksi, isolasi kepemilikan, impor data lama, audit log, dan backup.

## Migrasi data lama

Data browser lama pada key `rekapanToko_transaksi` atau `rekapanToko_transaksi:<username>` akan dipindahkan ke database saat pengguna berhasil masuk. Perlu dibuat akun baru di versi server; akun lama berbasis localStorage tidak dapat dipulihkan secara otomatis karena password lama tidak pernah dikirim ke server.

Data SQLite lama hanya menjadi cadangan dan tidak dipindahkan otomatis tanpa pemetaan skema sumber.

## Deploy ke Vercel dengan Turso

1. Buat database Turso dan token akses database (`turso db create rekapan-prod`, `turso db show rekapan-prod`, `turso db tokens create rekapan-prod`).
2. Buat bucket AWS S3 general-purpose dengan Object Lock aktif saat pembuatan; pastikan versioning aktif. Buat KMS key dan role IAM khusus aplikasi. Role aplikasi perlu `s3:PutObject`, `s3:PutObjectRetention`, `s3:GetBucketObjectLockConfiguration`, `s3:GetBucketVersioning`, `s3:ListBucket` terbatas ke prefix yang dipakai, dan KMS `GenerateDataKey`/`Decrypt` untuk multipart upload; jangan berikan `s3:DeleteObject`, `s3:DeleteObjectVersion`, atau `s3:BypassGovernanceRetention`. Siapkan role IAM read-only terpisah untuk restore drill dengan `s3:GetObject`, `s3:ListBucket`, dan KMS decrypt. Pisahkan akses administrator bucket dari kedua role.
3. Isi environment Vercel Production: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `TRUSTED_PROXY_HOPS` sesuai rantai proxy, `SERVER_BACKUP_TOKEN`, `CRON_SECRET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `ARCHIVE_S3_BUCKET`, dan `ARCHIVE_S3_KMS_KEY_ID`. `SMTP_*` opsional dan hanya diperlukan untuk pemulihan kata sandi melalui email. `ARCHIVE_RETENTION_DAYS` default 365 dan `ARCHIVE_OBJECT_LOCK_MODE` default `GOVERNANCE`. Sesuaikan permission IAM/KMS dan aturan retensi bucket dengan nilai yang dipilih.
4. Deploy aplikasi. Skema tabel dibuat/migrasi otomatis saat API database pertama kali dipanggil. Jika konfigurasi production belum lengkap atau database tidak dapat dijangkau, endpoint autentikasi dan transaksi mengembalikan pesan JSON yang meminta pemeriksaan environment dan log deployment; aplikasi tidak memakai SQLite sementara sebagai fallback di production. `vercel.json` menjadwalkan retry audit harian pada 04:00 UTC dan backup harian pada 03:00 UTC. Jadwal harian kompatibel dengan batas Vercel Hobby; Pro/Enterprise dapat mengubah retry audit ke interval lebih sering. Fungsi backup meminta maksimum 300 detik; pastikan batas durasi paket Vercel mencukupi.
5. Setelah deploy, panggil `GET /api/admin/deployment-check` dengan `Authorization: Bearer <SERVER_BACKUP_TOKEN>`. Cek bahwa database, S3, backup terbaru, SMTP, proxy, dan antrean audit berstatus siap. Backup pertama baru muncul setelah jadwal berjalan.
6. Buat database staging kosong dan jalankan restore drill. Uji login/data lewat aplikasi staging, lalu set `RESTORE_DRILL_AT` di Vercel. Ulangi setidaknya setiap 90 hari; status timestamp adalah attestasi operator, bukan bukti otomatis.
7. Untuk memindahkan database SQLite lokal lama, ikuti [panduan migrasi Turso](https://docs.turso.tech/cloud/migrate-to-turso.md) sebelum melayani trafik produksi; jangan arahkan produksi ke file `data/` lokal.

Mode Object Lock default adalah Governance 365 hari. Mode Governance dapat di-bypass oleh principal yang diberi izin khusus, jadi batasi role dan akun AWS yang dapat mengubah kebijakan. Mode Compliance hanya boleh dipilih bila konsekuensi retensi yang tidak dapat dipersingkat telah disetujui. File SQLite development tidak dienkripsi pada level aplikasi; gunakan enkripsi disk untuk melindungi data lokal.

Setelah mengunggah project ke GitHub, impor repository tersebut di Vercel. Jika repository
berisi folder pembungkus `rekapan keuangan/`, pilih folder itu sebagai **Root Directory**.
Jika isi project (`package.json`, `app`, dan `next.config.mjs`) berada langsung di root
repository, biarkan **Root Directory** kosong. `.gitignore` mengecualikan dependency,
hasil build, database lokal, dan file environment; jangan unggah rahasia atau `.env.local`
ke GitHub.

Pengaturan yang digunakan:

- Framework preset: **Next.js**
- Build command: `npm run build`
- Install command: `npm install`
- Output directory: biarkan default

Peringatan `npm warn Unknown env config "cache-dir"` adalah peringatan konfigurasi npm,
bukan error aplikasi. Jika deployment tetap gagal, lihat baris log berwarna merah setelah
peringatan tersebut.

## Fitur

- Dashboard saldo, riwayat transaksi, pencarian, filter, dan ekspor CSV.
- Rekapan bulanan dengan rincian kategori dan transaksi.
- Sistem daftar, masuk, keluar, dan sesi cookie.
- Logout semua perangkat untuk mencabut seluruh sesi akun di database persisten.
- Backup dan pemulihan JSON per akun.
- Impor best-effort data browser lama setelah masuk.
