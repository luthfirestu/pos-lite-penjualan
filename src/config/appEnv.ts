/**
 * Lingkungan aplikasi. Diatur lewat VITE_APP_ENV di file .env:
 * - "production" (default) → terhubung ke Supabase produksi (data asli event)
 * - "staging"              → terhubung ke Supabase staging (data uji)
 */
export type AppEnv = 'production' | 'staging';

export const APP_ENV: AppEnv =
  import.meta.env.VITE_APP_ENV === 'staging' ? 'staging' : 'production';

export const IS_STAGING = APP_ENV === 'staging';

/**
 * Nama database lokal (IndexedDB) dipisah per lingkungan supaya data &
 * antrean sync staging tidak pernah terkirim ke Supabase produksi (dan
 * sebaliknya) bila dibuka di browser/origin yang sama.
 */
export const LOCAL_DB_NAME = IS_STAGING
  ? 'LoyverseStylePosDb-staging'
  : 'LoyverseStylePosDb';
