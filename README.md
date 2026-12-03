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
