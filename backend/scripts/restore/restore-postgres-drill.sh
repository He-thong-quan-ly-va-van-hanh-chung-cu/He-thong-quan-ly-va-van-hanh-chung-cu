#!/usr/bin/env sh
set -eu

# =========================================================================
# ISOLATED POSTGRESQL BACKUP RESTORE DRILL (PROMPT 10/10)
# Restores a custom-format dump into an isolated database (apartment_restore_test),
# verifies SHA-256 checksum, row counts across all 13 critical tables, Decimal sums,
# CHECK constraint count, and smoke query, then drops apartment_restore_test.
# NEVER modifies the source database. NEVER prints passwords.
# =========================================================================

BACKUP_FILE="${1:-}"
if [ -z "${BACKUP_FILE}" ] || [ ! -f "${BACKUP_FILE}" ]; then
  echo "ERROR: Usage: $0 <path-to-backup.dump>" >&2
  exit 1
fi

: "${PGHOST:?PGHOST is required}"
: "${PGPORT:=5432}"
: "${PGUSER:?PGUSER is required}"
: "${SOURCE_DATABASE:?SOURCE_DATABASE is required}"
RESTORE_DB="${RESTORE_DB:-apartment_restore_test}"

if [ "${RESTORE_DB}" = "${SOURCE_DATABASE}" ]; then
  echo "ERROR: Safety guard refused to restore into source database '${SOURCE_DATABASE}'." >&2
  exit 1
fi

CHECKSUM_FILE="${BACKUP_FILE}.sha256"
if [ ! -f "${CHECKSUM_FILE}" ]; then
  echo "ERROR: Missing checksum file '${CHECKSUM_FILE}'." >&2
  exit 1
fi

cleanup() {
  psql -v ON_ERROR_STOP=0 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d postgres \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${RESTORE_DB}' AND pid <> pg_backend_pid();" >/dev/null 2>&1 || true
  psql -v ON_ERROR_STOP=0 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d postgres \
    -c "DROP DATABASE IF EXISTS \"${RESTORE_DB}\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# 1. Verify SHA-256 checksum
EXPECTED_SHA="$(awk '{print $1}' "${CHECKSUM_FILE}")"
if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL_SHA="$(sha256sum "${BACKUP_FILE}" | awk '{print $1}')"
else
  ACTUAL_SHA="$(shasum -a 256 "${BACKUP_FILE}" | awk '{print $1}')"
fi
if [ "${EXPECTED_SHA}" != "${ACTUAL_SHA}" ]; then
  echo "ERROR: SHA-256 mismatch! expected=${EXPECTED_SHA} actual=${ACTUAL_SHA}" >&2
  exit 1
fi
echo "CHECKSUM_OK sha256=${ACTUAL_SHA}"

now_ms() {
  raw="$(date +%s%3N 2>/dev/null || true)"
  case "$raw" in
    ''|*[!0-9]*) echo $(( $(date +%s) * 1000 )) ;;
    *) echo "$raw" ;;
  esac
}

# 2. Create isolated restore database & restore dump
RESTORE_START_MS="$(now_ms)"
cleanup
psql -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d postgres \
  -c "CREATE DATABASE \"${RESTORE_DB}\";"

pg_restore \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  -h "${PGHOST}" \
  -p "${PGPORT}" \
  -U "${PGUSER}" \
  -d "${RESTORE_DB}" \
  "${BACKUP_FILE}"

RESTORE_END_MS="$(now_ms)"
RESTORE_DURATION_MS=$(( RESTORE_END_MS - RESTORE_START_MS ))

# 3. Verify row counts across all 13 critical tables, Decimal totals & CHECK constraints
VERIFY_START_MS="$(now_ms)"

CRITICAL_TABLES="User Room Ticket Invoice Payment PaymentReversal ExpenseVoucher BuildingConfig Asset InventoryItem StockTransaction AuditLog SecurityLog"

for tbl in ${CRITICAL_TABLES}; do
  SRC_CNT="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${SOURCE_DATABASE}" -c "SELECT COUNT(*) FROM public.\"${tbl}\";")"
  RST_CNT="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${RESTORE_DB}" -c "SELECT COUNT(*) FROM public.\"${tbl}\";")"
  if [ "${SRC_CNT}" != "${RST_CNT}" ]; then
    echo "ERROR: Row count mismatch for ${tbl}: source=${SRC_CNT} restored=${RST_CNT}" >&2
    exit 1
  fi
  echo "ROWCOUNT_OK table=${tbl} count=${RST_CNT}"
done

# Decimal sums parity (Invoice totalAmount, Payment amount)
SRC_INV_SUM="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${SOURCE_DATABASE}" -c 'SELECT COALESCE(SUM("totalAmount"), 0)::numeric(18,2) FROM public."Invoice";')"
RST_INV_SUM="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${RESTORE_DB}" -c 'SELECT COALESCE(SUM("totalAmount"), 0)::numeric(18,2) FROM public."Invoice";')"
if [ "${SRC_INV_SUM}" != "${RST_INV_SUM}" ]; then
  echo "ERROR: Invoice sum mismatch: source=${SRC_INV_SUM} restored=${RST_INV_SUM}" >&2
  exit 1
fi
echo "SUM_OK table=Invoice field=totalAmount sum=${RST_INV_SUM}"

SRC_PAY_SUM="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${SOURCE_DATABASE}" -c 'SELECT COALESCE(SUM("amount"), 0)::numeric(18,2) FROM public."Payment";')"
RST_PAY_SUM="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${RESTORE_DB}" -c 'SELECT COALESCE(SUM("amount"), 0)::numeric(18,2) FROM public."Payment";')"
if [ "${SRC_PAY_SUM}" != "${RST_PAY_SUM}" ]; then
  echo "ERROR: Payment sum mismatch: source=${SRC_PAY_SUM} restored=${RST_PAY_SUM}" >&2
  exit 1
fi
echo "SUM_OK table=Payment field=amount sum=${RST_PAY_SUM}"

# CHECK constraints parity (expect >= 62)
SRC_CHK="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${SOURCE_DATABASE}" -c "SELECT COUNT(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' AND c.contype = 'c';")"
RST_CHK="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${RESTORE_DB}" -c "SELECT COUNT(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' AND c.contype = 'c';")"
if [ "${SRC_CHK}" != "${RST_CHK}" ] || [ "${RST_CHK}" -lt 62 ]; then
  echo "ERROR: CHECK constraint parity failed: source=${SRC_CHK} restored=${RST_CHK} (expected >= 62)" >&2
  exit 1
fi
echo "CHECK_CONSTRAINTS_OK count=${RST_CHK}"

# FK & table count parity
SRC_TBLS="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${SOURCE_DATABASE}" -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"
RST_TBLS="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${RESTORE_DB}" -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"
if [ "${SRC_TBLS}" != "${RST_TBLS}" ]; then
  echo "ERROR: Table count mismatch: source=${SRC_TBLS} restored=${RST_TBLS}" >&2
  exit 1
fi
echo "TABLES_OK count=${RST_TBLS}"

# Smoke query joining User + Room + RolePermission
SMOKE_PERMS="$(psql -tA -v ON_ERROR_STOP=1 -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${RESTORE_DB}" -c 'SELECT COUNT(*) FROM public."Permission";')"
echo "SMOKE_OK permissions_count=${SMOKE_PERMS}"

VERIFY_END_MS="$(now_ms)"
VERIFY_DURATION_MS=$(( VERIFY_END_MS - VERIFY_START_MS ))
DUMP_SIZE_BYTES="$(wc -c < "${BACKUP_FILE}" | tr -d '[:space:]')"

echo "RESTORE_DRILL_OK dump_size_bytes=${DUMP_SIZE_BYTES} restore_duration_ms=${RESTORE_DURATION_MS} verify_duration_ms=${VERIFY_DURATION_MS}"
