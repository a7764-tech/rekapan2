# Rekapan Toko

Aplikasi Next.js untuk mencatat pemasukan dan pengeluaran toko. Seluruh data
disimpan di browser yang sedang digunakan; aplikasi tidak memerlukan database,
akun server, email, penyimpanan cloud, atau environment variable.

## Menjalankan lokal

```bash
npm install
npm run dev
```

Buka `http://localhost:3000`.

Di Windows PowerShell, gunakan `npm.cmd` jika eksekusi script diblokir.

Jalankan pengujian dan build statis:

```bash
npm test
npx tsc --noEmit
npm run build
```

Build statis tersedia di folder `out/`.

## Data dan backup

- Transaksi disimpan di `localStorage` browser, bukan dikirim ke server.
- Data hanya tersedia pada browser, profil pengguna, dan domain yang sama. Data tidak disinkronkan antarperangkat atau antarbrowser.
- Membersihkan data situs/browser dapat menghapus transaksi. Unduh **Backup JSON** secara berkala dan simpan file dengan aman.
- Pemulihan menerima Backup JSON aplikasi dan format transaksi lama yang didukung.
- Transaksi lama pada key browser `rekapanToko_transaksi` dimigrasikan saat aplikasi dibuka.
- Data akun/transaksi yang tersimpan di server pada versi sebelumnya tidak dapat diambil otomatis. Sebelum mengganti deployment lama, unduh Backup JSON dari akun lama, lalu pulihkan di aplikasi baru.
- Tidak ada login atau perlindungan akun. Siapa pun yang dapat menggunakan browser/profil tersebut dapat melihat data.

## Deploy ke Vercel melalui GitHub

1. Push project ini ke repository GitHub; `package.json`, `app/`, dan `next.config.mjs` harus berada di root repository.
2. Masuk ke Vercel, pilih **Add New → Project**, lalu impor repository GitHub.
3. Pilih root directory repository dan biarkan Framework Preset **Next.js**, Build Command `next build`, serta Output Directory default. Jangan mengubah Output Directory menjadi `out`; integrasi Vercel menangani output Next.js.
4. Tidak diperlukan environment variable. Pilih **Deploy**.
5. Vercel akan membuat Preview Deployment untuk pull request dan deployment produksi untuk push ke branch produksi yang dipilih di pengaturan project.

Project menggunakan Next.js static export; tidak ada API server, database, cron, SMTP, atau kredensial deployment yang perlu disiapkan. GitHub Actions menjalankan tes, type-check, dan build pada setiap push dan pull request. Aplikasi tidak memakai login; siapa pun yang memiliki akses ke URL dapat membuka aplikasi, sementara data transaksi tersimpan di browser masing-masing.

## Fitur

- Dashboard saldo, transaksi, pencarian, dan filter.
- Rekapan bulanan dan rincian kategori.
- Ekspor CSV.
- Backup dan pemulihan JSON lokal.
