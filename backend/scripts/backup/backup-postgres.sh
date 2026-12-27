#!/usr/bin/env sh
set -eu

# =========================================================================
# POSTGRESQL CUSTOM-FORMAT BACKUP SCRIPT (PROMPT 10/10)
# Never logs or writes database passwords to stdout, stderr, or metadata.
# Usage:
#   PGHOST=127.0.0.1 PGPORT=5432 PGUSER=app_admin PGDATABASE=apartment_db \
#   PGPASSWORD='...' BACKUP_DIR=./backups ./backend/scripts/backup/backup-postgres.sh
# Or provide DATABASE_URL instead of discrete PG* variables.
# =========================================================================

if [ -n "${DATABASE_URL:-}" ] && [ -z "${PGHOST:-}" ]; then
  eval "$(node -e '
    const u = new URL(process.env.DATABASE_URL);
    const esc = (s) => String(s).replace(/'\''/g, "'\''\\'\'''\''");
    console.log("export PGHOST='\''" + esc(u.hostname) + "'\''");
    console.log("export PGPORT='\''" + esc(u.port || "5432") + "'\''");
    console.log("export PGUSER='\''" + esc(decodeURIComponent(u.username)) + "'\''");
    console.log("export PGPASSWORD='\''" + esc(decodeURIComponent(u.password)) + "'\''");
    console.log("export PGDATABASE='\''" + esc(u.pathname.replace(/^\//, "")) + "'\''");
  ')"
fi

: "${PGHOST:?PGHOST or DATABASE_URL is required}"
: "${PGPORT:=5432}"
: "${PGUSER:?PGUSER or DATABASE_URL is required}"
: "${PGDATABASE:?PGDATABASE or DATABASE_URL is required}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
INCLUDE_GLOBALS="${INCLUDE_GLOBALS:-false}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="${BACKUP_DIR}/${PGDATABASE}_${TIMESTAMP}.dump"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"
META_FILE="${BACKUP_FILE}.meta.json"
GLOBALS_FILE="${BACKUP_DIR}/globals_${TIMESTAMP}.sql"

mkdir -p "${BACKUP_DIR}"
umask 077

now_ms() {
  raw="$(date +%s%3N 2>/dev/null || true)"
  case "$raw" in
    ''|*[!0-9]*) echo $(( $(date +%s) * 1000 )) ;;
    *) echo "$raw" ;;
  esac
}

START_MS="$(now_ms)"
PG_DUMP_VERSION="$(pg_dump --version | tr '\n' ' ' | sed 's/"/\\"/g' | xargs)"

pg_dump \
  --format=custom \
  --compress=6 \
  --no-owner \
  --no-privileges \
  --file="${BACKUP_FILE}" \
  -h "${PGHOST}" \
  -p "${PGPORT}" \
  -U "${PGUSER}" \
  -d "${PGDATABASE}"

if [ "${INCLUDE_GLOBALS}" = "true" ]; then
  pg_dumpall \
    --globals-only \
    --no-role-passwords \
    -h "${PGHOST}" \
    -p "${PGPORT}" \
    -U "${PGUSER}" > "${GLOBALS_FILE}"
fi

END_MS="$(now_ms)"
DURATION_MS=$(( END_MS - START_MS ))

if command -v sha256sum >/dev/null 2>&1; then
  SHA256="$(sha256sum "${BACKUP_FILE}" | awk '{print $1}')"
else
  SHA256="$(shasum -a 256 "${BACKUP_FILE}" | awk '{print $1}')"
fi
printf '%s  %s\n' "${SHA256}" "$(basename "${BACKUP_FILE}")" > "${CHECKSUM_FILE}"

DUMP_SIZE_BYTES="$(wc -c < "${BACKUP_FILE}" | tr -d '[:space:]')"

cat > "${META_FILE}" <<EOF
{
  "timestampUtc": "${TIMESTAMP}",
  "database": "${PGDATABASE}",
  "backupFile": "$(basename "${BACKUP_FILE}")",
  "checksumFile": "$(basename "${CHECKSUM_FILE}")",
  "sha256": "${SHA256}",
  "dumpSizeBytes": ${DUMP_SIZE_BYTES},
  "backupDurationMs": ${DURATION_MS},
  "pgDumpVersion": "${PG_DUMP_VERSION}",
  "includeGlobals": ${INCLUDE_GLOBALS}
}
EOF

echo "BACKUP_OK file=${BACKUP_FILE} size_bytes=${DUMP_SIZE_BYTES} duration_ms=${DURATION_MS} sha256=${SHA256}"
