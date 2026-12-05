# Dashboard admin

Dashboard mengadaptasi susunan Corbel di `dashboard.md` menggunakan data operasional Sambal Joelid. Komponen berada di `apps/web/src/components/ui/corbel-sales-dashboard.tsx`, dengan CSS terisolasi di folder yang sama. Folder `components/ui` menjadi tempat komponen antarmuka reusable; halaman lama tetap menggunakan JSX.

Frontend menggunakan TypeScript untuk komponen baru, Motion untuk transisi, serta integrasi Tailwind melalui Vite tanpa Preflight agar reset CSS tidak mengubah halaman lama. Komponen ini tidak memerlukan komponen shadcn tambahan.

## Definisi angka

- `GET /api/v1/admin/dashboard?month=2026-12&source=ALL` memerlukan autentikasi admin. Sumber: `ALL`, `WEB`, `WHATSAPP`.
- Periode mengikuti tanggal pembuatan pesanan/keluhan dalam WIB (UTC+7).
- Nilai pesanan aktif: status NEW, CONFIRMED, PROCESSING.
- Nilai pesanan selesai: total pesanan COMPLETED, bukan penerimaan pembayaran.
- Item terjual: kuantitas item dari pesanan COMPLETED.
- Persentase selesai: pesanan COMPLETED dibagi seluruh pesanan periode tersebut, termasuk yang dibatalkan.
- Grafik menampilkan seluruh bulan pada tahun terpilih. Kartu, heatmap, dan sumber pesanan mengikuti bulan terpilih. Ekspor CSV menyertakan kedua cakupan tersebut.
- Tidak ada data dummy, estimasi kunjungan, atau forecast.

## Pembaruan data

Saat API dijalankan ulang, migrasi `joelid_menu_34_v1` menerapkan 34 menu dan harga resmi sekali saja. Nama yang cocok mempertahankan ID dan stok; menu di luar daftar dinonaktifkan. Snapshot pesanan lama dan perubahan admin setelah migrasi tetap disimpan.

CSV tidak lagi diimpor otomatis saat startup biasa; impor eksplisit melalui layanan katalog masih tersedia. Pastikan sumber CSV berisi daftar terbaru sebelum melakukan impor manual.

Kolom `last_activity_at` memuat waktu pesan terakhir untuk tampilan WhatsApp. Migrasi mengambil riwayat pesan lama, lalu trigger memperbaruinya setiap pesan masuk/keluar tersimpan. Jam sesi bot tetap menggunakan kolom lama.

## Verifikasi

```sh
npm test
npm run build
npx tsc -p apps/web/tsconfig.json
```
