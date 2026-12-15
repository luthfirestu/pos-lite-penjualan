# POS Lite Penjualan

POS Lite is an installable, offline-first web app. Its app shell and static
assets (including the merchant QRIS image) are cached after the first online
visit, so the app can be reopened and refreshed without a network connection.
The login session is stored on the device, and POS data is kept locally in
IndexedDB until it can sync with Supabase.

## Run locally

```sh
npm install
npm run dev
```

The service worker is generated for production builds:

```sh
npm run build
npm run preview
```

## Install on iPad

1. Deploy the production build to a site served over HTTPS.
2. Open the site in Safari while online and let it finish loading once.
3. Use **Share → Add to Home Screen**.
4. Open the installed app once while online before relying on it offline.

Offline access requires the app to have been loaded at least once on that
device. Logging in remains saved on that device; changes made offline sync
when the connection returns. QRIS payment records can be saved offline, but
the payer's banking or e-wallet app may still require internet to complete an
actual payment. Clearing Safari website data also clears the locally saved
session and app cache.

## Staging

Staging memakai project Supabase **terpisah** dari produksi, supaya fitur baru
bisa dicoba tanpa menyentuh data penjualan asli. Web staging menampilkan pita
kuning "STAGING" dan menyimpan data lokal di IndexedDB terpisah, sehingga
data uji tidak pernah terkirim ke produksi.

1. Buat project Supabase baru untuk staging.
2. Buat `.env.clone.local` (lihat `.env.example`) berisi `PROD_DB_URL` dan
   `STAGING_DB_URL` (connection string **Session pooler**).
3. Clone produksi → staging (butuh Docker Desktop yang sedang jalan):

   ```sh
   npm run db:clone-staging
   ```

   Produksi hanya dibaca. Schema `public` staging diganti salinan produksi
   dalam satu transaksi, lalu `supabase/schema.sql` dipasang ke staging.
   Jalankan ulang kapan saja untuk menyegarkan data staging.
4. Buat `.env.staging` dengan `VITE_APP_ENV=staging` dan URL/anon key project
   staging, lalu:

   ```sh
   npm run dev:staging     # http://localhost:5174
   npm run build:staging   # hasil di dist/, untuk di-deploy ke web staging
   ```

### Web staging di Vercel

Web staging = Preview deployment dari branch `staging` (Build Command tetap
`npm run build`; staging dikenali dari `VITE_APP_ENV`).

1. Vercel → Project → Settings → Environment Variables:
   - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` produksi → centang
     **Production saja**.
   - `VITE_APP_ENV=staging`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
     staging → centang **Preview saja**.

   Lakukan ini **sebelum** push branch `staging`, supaya tidak ada preview yang
   terhubung ke database produksi.
2. Push branch `staging`. URL tetapnya ada di Vercel → Deployments (format
   `<project>-git-staging-<team>.vercel.app`), atau pasang domain sendiri di
   Settings → Domains → Git Branch `staging`.
3. Preview Vercel dilindungi login Vercel secara default. Agar sales bisa
   membuka dari HP, atur Settings → Deployment Protection.

Catatan: jangan `npx cap sync` dari build staging — APK-nya memakai appId yang
sama dan akan menimpa aplikasi produksi di HP.
