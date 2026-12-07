# Dashboard admin Joelid

## Ekspor Excel
Dashboard membuat workbook sederhana langsung di browser tanpa template eksternal. Workbook memiliki empat sheet: **Ringkasan**, **Pesanan**, **Rincian Item**, dan **Keluhan**. Setiap tabel memakai satu baris per entitas, header yang dapat difilter, kolom yang tetap terlihat saat digulir, label status berbahasa Indonesia, tanggal WIB, serta nilai rupiah numerik. Sheet Ringkasan menjelaskan arti dan dasar perhitungan setiap metrik.

Jumlah item terjual hanya menghitung item dari pesanan berstatus selesai. Sheet Rincian Item tetap menyertakan item dari seluruh status agar laporan bisa diaudit terhadap daftar pesanan.

## Tema
Tema Terang/Gelap/Sistem berlaku pada ruang admin dan disimpan di `localStorage` sebagai `admin-theme`. Halaman pelanggan tidak terpengaruh. Pilihan sistem mengikuti preferensi OS.

## Definisi dan batas dashboard
Semua tanggal memakai WIB. Nilai pesanan selesai adalah total pesanan berstatus COMPLETED menurut tanggal pesanan dibuat; bukan penerimaan pembayaran. Filter sumber hanya memuat Website/WhatsApp. Data langsung di luar sistem tidak disimpulkan.

Tren tahunan ditampilkan sebagai grafik garis. Bulan berjalan ditandai sebagai data yang belum lengkap dan bulan mendatang tidak diplot sebagai nilai nol.

## Forecast eksperimental
API menyusun kalender harian dan menguji perkiraan jumlah pesanan dengan rolling holdout terhadap baseline rata-rata tujuh hari. Metode awal adalah nilai hari yang sama minggu lalu. Perkiraan tujuh hari hanya tampil bila riwayat yang diketahui lengkap minimal 12 minggu, pesanan cukup sering (24 hari aktif dari 84), dan galat historis mengungguli baseline. Jika pemeriksaan gagal, UI menjelaskan sebabnya. Rentang adalah galat historis empiris sederhana, bukan jaminan statistik.

`dashboard_tracking_start` mencatat sejak kapan dashboard mulai mengamati database. Hari kosong sebelum tanggal ini tidak dianggap nol: forecast dinonaktifkan sampai cakupan data cukup. Ini tidak melatih model machine-learning; baseline dihitung otomatis dari data. Fitur ini hanya perkiraan kanal order tercatat, bukan seluruh penjualan restoran.
