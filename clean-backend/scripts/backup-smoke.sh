#!/usr/bin/env bash
# Smoke test de backup/restore (DB-26): pg_dump → restauración en BD temporal
# → comparación de conteos de tablas → limpieza.
# Requiere PGHOST/PGPORT/PGUSER/PGDATABASE en el entorno o en .env.
# Uso: pnpm run db:backup-smoke
set -euo pipefail

DB="${PGDATABASE:-clean}"
TMP_DB="${DB}_restore_smoke"
DUMP_FILE="$(mktemp /tmp/opencode/clean-backup-XXXXXX.dump)"
trap 'rm -f "$DUMP_FILE"' EXIT

echo "[backup] volcando $DB → $DUMP_FILE"
pg_dump -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${PGUSER:-postgres}" \
  -d "$DB" -Fc -f "$DUMP_FILE"

echo "[backup] restaurando en $TMP_DB"
psql -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${PGUSER:-postgres}" \
  -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $TMP_DB;" \
  -c "CREATE DATABASE $TMP_DB;"
pg_restore -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${PGUSER:-postgres}" \
  -d "$TMP_DB" --no-owner "$DUMP_FILE"

echo "[backup] comparando conteos"
count_tables() {
  psql -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${PGUSER:-postgres}" \
    -d "$1" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"
}
ORIG="$(count_tables "$DB")"
RESTORED="$(count_tables "$TMP_DB")"
if [ "$ORIG" != "$RESTORED" ]; then
  echo "[backup] FALLO: tablas originales=$ORIG restauradas=$RESTORED" >&2
  exit 1
fi

psql -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${PGUSER:-postgres}" \
  -d postgres -c "DROP DATABASE IF EXISTS $TMP_DB;" >/dev/null

echo "[backup] OK: $ORIG tablas restauradas correctamente"
