#!/usr/bin/env bash
# Clone database Supabase PRODUKSI -> Supabase STAGING (schema public + data).
#
# - Produksi hanya DIBACA (pg_dump). Script ini tidak pernah menulis ke produksi.
# - Isi schema public di STAGING dihapus lalu diganti salinan dari produksi,
#   dalam satu transaksi (kalau gagal di tengah, staging tidak berubah).
# - Setelah itu supabase/schema.sql dijalankan ke STAGING supaya perubahan
#   schema terbaru (mis. tabel pos_users) ikut terpasang. Lewati dengan --no-schema.
#
# Butuh Docker (pg_dump/psql dijalankan dari image postgres, tidak perlu install).
#
# Kredensial dibaca dari .env.clone.local (tidak ikut git):
#   PROD_DB_URL=postgresql://postgres.<ref-prod>:<password>@<host-pooler>:5432/postgres
#   STAGING_DB_URL=postgresql://postgres.<ref-staging>:<password>@<host-pooler>:5432/postgres
# Ambil dari Supabase Dashboard > Connect > "Session pooler".
#
# Pemakaian:
#   npm run db:clone-staging            # minta konfirmasi
#   npm run db:clone-staging -- --yes   # tanpa konfirmasi
#   npm run db:clone-staging -- --no-schema

set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE="${CLONE_ENV_FILE:-.env.clone.local}"
ASSUME_YES=0
APPLY_SCHEMA=1
for arg in "$@"; do
  case "$arg" in
    --yes|-y) ASSUME_YES=1 ;;
    --no-schema) APPLY_SCHEMA=0 ;;
    *) echo "Argumen tidak dikenal: $arg" >&2; exit 1 ;;
  esac
done

die() { echo "ERROR: $*" >&2; exit 1; }

read_var() {
  # Baca KEY=VALUE tanpa `source`, supaya karakter khusus di password aman.
  local key="$1" line value
  line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)"
  value="${line#*=}"
  value="${value%$'\r'}"
  value="${value#\"}"; value="${value%\"}"
  value="${value#\'}"; value="${value%\'}"
  printf '%s' "$value"
}

project_ref() {
  # Pooler: postgres.<ref>:pw@...   Direct: ...@db.<ref>.supabase.co
  local url="$1" ref
  ref="$(printf '%s' "$url" | sed -nE 's#^[a-z]+://postgres\.([a-z0-9]+):.*#\1#p')"
  if [ -z "$ref" ]; then
    ref="$(printf '%s' "$url" | sed -nE 's#.*@db\.([a-z0-9]+)\.supabase\.co.*#\1#p')"
  fi
  printf '%s' "$ref"
}

[ -f "$ENV_FILE" ] || die "File $ENV_FILE belum ada. Lihat bagian Staging di README."
command -v docker >/dev/null || die "Docker tidak ditemukan."
docker info >/dev/null 2>&1 || die "Docker belum jalan. Buka Docker Desktop dulu."

PROD_DB_URL="$(read_var PROD_DB_URL)"
STAGING_DB_URL="$(read_var STAGING_DB_URL)"
[ -n "$PROD_DB_URL" ] || die "PROD_DB_URL kosong di $ENV_FILE"
[ -n "$STAGING_DB_URL" ] || die "STAGING_DB_URL kosong di $ENV_FILE"
[ "$PROD_DB_URL" != "$STAGING_DB_URL" ] || die "PROD_DB_URL dan STAGING_DB_URL sama!"

PROD_REF="$(project_ref "$PROD_DB_URL")"
STAGING_REF="$(project_ref "$STAGING_DB_URL")"
[ -n "$PROD_REF" ] || die "Tidak bisa membaca project ref dari PROD_DB_URL."
[ -n "$STAGING_REF" ] || die "Tidak bisa membaca project ref dari STAGING_DB_URL."
[ "$PROD_REF" != "$STAGING_REF" ] || die "Project produksi dan staging sama ($PROD_REF). Dibatalkan."

pg() {
  # Jalankan postgres client di container tanpa stdin (supaya tidak menelan
  # input keyboard, mis. jawaban konfirmasi).
  docker run --rm "$PG_IMAGE" "$@" < /dev/null
}

pg_stdin() {
  # Sama seperti pg, tapi meneruskan stdin (untuk restore file SQL).
  docker run --rm -i "$PG_IMAGE" "$@"
}

echo "Memeriksa versi Postgres produksi..."
PROD_MAJOR="$(docker run --rm postgres:17-alpine \
  psql "$PROD_DB_URL" -tA -c 'show server_version_num' < /dev/null | tr -d '[:space:]')"
PROD_MAJOR="${PROD_MAJOR:0:2}"
case "$PROD_MAJOR" in ''|*[!0-9]*) die "Gagal konek ke produksi." ;; esac
PG_IMAGE="postgres:${PROD_MAJOR}-alpine"

echo
echo "  SUMBER  (hanya dibaca) : produksi ${PROD_REF}  (Postgres ${PROD_MAJOR})"
echo "  TUJUAN  (ditimpa)      : staging  ${STAGING_REF}"
echo "  Schema terbaru         : $([ "$APPLY_SCHEMA" = 1 ] && echo 'dipasang (supabase/schema.sql)' || echo 'dilewati')"
echo
if [ "$ASSUME_YES" != 1 ]; then
  read -r -p "Semua tabel di schema public STAGING akan diganti. Ketik STAGING untuk lanjut: " answer || answer=""
  [ "$answer" = "STAGING" ] || die "Dibatalkan."
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT   # dump berisi data asli: selalu dihapus.

echo "1/3 Dump produksi..."
pg pg_dump "$PROD_DB_URL" --schema=public --no-owner --quote-all-identifiers \
  > "$TMP_DIR/dump.sql"

# Baris yang tidak boleh dijalankan ulang di project Supabase lain.
sed -E -i \
  -e '/^CREATE SCHEMA "?public"?;/d' \
  -e '/^COMMENT ON SCHEMA "?public"?/d' \
  -e '/^SET transaction_timeout/d' \
  -e '/^ALTER DEFAULT PRIVILEGES/d' \
  "$TMP_DIR/dump.sql"

cat > "$TMP_DIR/restore.sql" <<'SQL'
-- Kosongkan schema public staging (kecuali objek milik extension).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS name, c.relkind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP %s IF EXISTS %s CASCADE',
      CASE r.relkind
        WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW'
        WHEN 'S' THEN 'SEQUENCE' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END,
      r.name);
  END LOOP;

  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP ROUTINE IF EXISTS %s CASCADE', r.sig);
  END LOOP;

  FOR r IN
    SELECT t.oid::regtype AS name
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'c')
      AND (t.typtype <> 'c' OR (SELECT relkind FROM pg_class WHERE oid = t.typrelid) = 'c')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP TYPE IF EXISTS %s CASCADE', r.name);
  END LOOP;
END $$;
SQL
cat "$TMP_DIR/dump.sql" >> "$TMP_DIR/restore.sql"
if [ "$APPLY_SCHEMA" = 1 ]; then
  { echo; echo "SET search_path = public;"; cat supabase/schema.sql; } >> "$TMP_DIR/restore.sql"
fi

echo "2/3 Restore ke staging (satu transaksi)..."
pg_stdin psql "$STAGING_DB_URL" -q -v ON_ERROR_STOP=1 --single-transaction \
  < "$TMP_DIR/restore.sql" > /dev/null

echo "3/3 Verifikasi jumlah baris..."
COUNT_SQL="SELECT string_agg(format('%s=%s', table_name,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text),
  E'\n' ORDER BY table_name)
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';"
pg psql "$PROD_DB_URL" -tA -c "$COUNT_SQL" > "$TMP_DIR/prod.txt"
pg psql "$STAGING_DB_URL" -tA -c "$COUNT_SQL" > "$TMP_DIR/staging.txt"

printf '\n%-22s %10s %10s\n' "TABEL" "PRODUKSI" "STAGING"
mismatch=0
while IFS='=' read -r table prod_count; do
  [ -n "$table" ] || continue
  staging_count="$(grep -E "^${table}=" "$TMP_DIR/staging.txt" | cut -d= -f2 | tr -d '\r')"
  prod_count="${prod_count%$'\r'}"
  mark=""
  if [ "$prod_count" != "$staging_count" ]; then mark="  <-- beda"; mismatch=1; fi
  printf '%-22s %10s %10s%s\n' "$table" "$prod_count" "${staging_count:--}" "$mark"
done < "$TMP_DIR/prod.txt"
echo
[ "$mismatch" = 0 ] && echo "Selesai: staging = salinan produksi." \
  || echo "Selesai, tapi ada jumlah baris yang berbeda (cek di atas)."
