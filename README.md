# Sambal Joelid — WhatsApp Operations

Monorepo API dan workspace WhatsApp untuk operasional pesanan serta keluhan pelanggan. Frontend `apps/web` adalah panel WhatsApp standalone; aksesnya dipasang di domain panel terpisah dan API membatasi origin melalui `CORS_ORIGINS`.

## Jalankan lokal

1. Salin `.env.example` menjadi `.env`, lalu isi `JWT_SECRET`, password admin, dan konfigurasi WAHA/Groq yang diperlukan.
2. Jalankan `npm install`.
3. Jalankan API dengan `npm run dev:api`.
4. Jalankan panel dengan `npm run dev:web`.
5. Buka `http://localhost:5173` untuk workspace WhatsApp.

API memakai SQLite di `CUSTOMER_MODULE_DB_PATH`, dengan migration schema dan tabel operasional pesanan, keluhan, percakapan WhatsApp, menu, cabang, serta template.

## Production

- Web: deploy `apps/web` ke Vercel dengan `VITE_API_BASE_URL=https://api.example.com/api/v1`.
- API: jalankan `apps/api` di VPS sebagai service, dengan `CUSTOMER_MODULE_DB_PATH=/var/lib/sambal-joelid/customer-module.sqlite`.
- Set `CORS_ORIGINS` ke domain Vercel resmi dan gunakan HTTPS reverse proxy.
- Backup SQLite: gunakan `.backup` SQLite atau `VACUUM INTO` secara terjadwal ke storage berbeda; jangan menyalin file aktif pada mode WAL secara langsung.

Spreadsheet CSV pada `MENU_CSV_URL` adalah sumber utama menu. SQLite menyimpan salinan terakhir yang valid: sinkron dilakukan saat startup, setiap `MENU_SYNC_INTERVAL_MS` (default 300000 ms), atau lewat tombol "Sinkron sekarang" di dashboard. Kolom CSV yang didukung: `kode`, `nama`, `harga`, `stok`, `aktif`, `alias` (alias dipisahkan `|` atau koma). Menu yang hilang dari CSV dinonaktifkan; CSV rusak, kosong, atau penurunan jumlah menu > 50% tidak mengganti data lama. Edit menu dan alias hanya melalui spreadsheet, bukan dashboard. Item nonaktif atau tanpa stok tidak dapat dipesan. Deployment VPS menggunakan `ops/deploy-vps.sh`, yang melakukan backup, instalasi dependency native, test, restart service, dan health check secara berurutan.

## Bot WhatsApp

Pipeline pesan: **rules → fuzzy menu → Groq/LLM (klasifikasi intent + ekstraksi JSON) → tanya balik/handoff**. Model memahami bahasa informal/typo, mengembalikan confidence, dan hasil di bawah ambang 0,8 tidak diproses sebagai tindakan pasti. LLM tidak pernah menulis balasan pelanggan dan hanya menerima hingga 5 kandidat menu yang relevan.

- Normalisasi tunggal `apps/api/src/normalize.js` dipakai untuk semua pencocokan. Data yang disimpan/ditampilkan tetap teks asli.
- Webhook WAHA membalas `200` segera, lalu memproses lewat debounce 4 detik per nomor dan antrian global concurrency 1.
- Timeout LLM 25 detik. Bila LLM mati/timeout atau dua kali tidak paham, percakapan masuk mode handoff (`WAITING_ADMIN`) dan bot berhenti sampai admin mengaktifkan kembali.
- Media (gambar/dokumen/voice note) di-handoff ke staf, tidak dibuang diam-diam.
- Log pesan tersimpan di `wa_message_logs`; pesan gagal muncul di tab Pengaturan untuk dijadikan alias menu atau dikirim ke test set.

### Evaluasi dan pembelajaran bot

Pesan yang gagal dipahami muncul pada halaman admin **Evaluasi Bot**. Admin dapat memilih **Ajarkan** agar contoh tersimpan di database dan langsung aktif, **Arsipkan** untuk menyimpan riwayat tanpa mengajari bot, atau **Hapus** untuk membuang data permanen. Ini adalah pembelajaran terkontrol berbasis memori/alias, bukan fine-tuning model Groq. Panduan lengkap: [`docs/BOT-LEARNING.md`](docs/BOT-LEARNING.md).

Jalankan test dan evaluasi:

```bash
npm --workspace @sambal-joelid/api test
cd apps/api
node test/eval/run.js                  # rules + fuzzy, tanpa LLM
node test/eval/run.js --live           # butuh llama-server; target akurasi >=85%
```

Deployment artifacts tersedia dalam `ops/`: systemd API, systemd timer backup, Nginx proxy untuk `api.joelid.hontalk.my.id`, dan skrip backup yang aman untuk SQLite WAL. Frontend production menggunakan `https://joelid.hontalk.my.id`. Salin `.env.vps.example` ke `.env` hanya pada VPS. Konfigurasi ini tidak berlaku untuk Termux; lihat komentar `TERMUX NOTE` pada file tersebut.

## Integrasi Panel WhatsApp & FS (`sambal-joelid.vercel.app`)

Panel frontend (`apps/web`) berjalan sebagai **Workspace WhatsApp standalone** tanpa sidebar dan tanpa form login password. Panel mencakup inbox percakapan, pesanan WhatsApp, keluhan WhatsApp, dan pengaturan template. Akses API panel (`/api/v1/panel/whatsapp/*`) diamankan dengan whitelist origin via `CORS_ORIGINS` (sertakan domain panel resmi).

### Endpoint Server-to-Server untuk Tim FS
Untuk mengirim pesan / notifikasi WhatsApp dari backend Next.js/Vercel (`sambal-joelid.vercel.app`) ke server ini, gunakan header autentikasi:

- `X-Integration-Id`: nilai `FS_INTEGRATION_ID` (default: `sambal-joelid-fs`)
- `X-Integration-Key`: nilai `FS_INTEGRATION_KEY` (wajib acak & rahasia di production)

Contoh `POST`:

```js
await fetch('https://<domain-api-kamu>/api/v1/integrations/fs/messages', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Integration-Id': process.env.WA_FS_INTEGRATION_ID,
    'X-Integration-Key': process.env.WA_FS_INTEGRATION_KEY,
  },
  body: JSON.stringify({
    customerPhone: '6281234567890',
    customerName: 'Aldi',
    message: 'Halo Kak Aldi, pesanan Anda sedang diproses!',
    mode: 'AI_ACTIVE', // opsional: AI_ACTIVE | WAITING_ADMIN | ADMIN_ACTIVE
    internalNote: 'Order dari sambal-joelid.vercel.app', // opsional
  }),
});
```

Endpoint cek status koneksi WAHA untuk FS: `GET /api/v1/integrations/fs/status` (dengan header yang sama).
