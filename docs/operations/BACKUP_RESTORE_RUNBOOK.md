# PostgreSQL Backup & Restore Runbook

This runbook defines repeatable, zero-credential-leak backup and isolated restore drill procedures for the Apartment Management & Operations System (`PostgreSQL 16`).

## 1. Scripts

Both scripts are POSIX `sh`-compatible and enforced LF line endings via `.gitattributes`:

- [`backend/scripts/backup/backup-postgres.sh`](../../backend/scripts/backup/backup-postgres.sh) — runs `pg_dump --format=custom --compress=6 --no-owner --no-privileges`, optional `pg_dumpall --globals-only --no-role-passwords`, generates SHA-256 checksum (`.sha256`), and writes non-sensitive metadata JSON (`.meta.json`).
- [`backend/scripts/restore/restore-postgres-drill.sh`](../../backend/scripts/restore/restore-postgres-drill.sh) — verifies SHA-256 checksum, creates an **isolated** database (`apartment_restore_test`, refusing to overwrite `SOURCE_DATABASE`), restores with `pg_restore`, compares row counts across 13 critical tables, checks Decimal sums (`Invoice.totalAmount`, `Payment.amount`), verifies `CHECK` constraints (`>= 62`), table count parity, and `Permission` smoke count, then drops `apartment_restore_test` via `trap cleanup EXIT`.

> **Security rule:** Never print `PGPASSWORD` or `DATABASE_URL` in CI logs, terminal output, or metadata files. Never commit `*.dump`, `*.backup`, or `backups/` (ignored by `.gitignore`).

## 2. Standard Commands

### Create a backup

```sh
PGHOST=127.0.0.1 \
PGPORT=5432 \
PGUSER=app_admin \
PGDATABASE=apartment_db \
PGPASSWORD="<from-secret-manager>" \
BACKUP_DIR=./backups \
INCLUDE_GLOBALS=false \
sh backend/scripts/backup/backup-postgres.sh
```

Alternatively pass `DATABASE_URL` without discrete `PG*` variables.

### Run an isolated restore drill

```sh
PGHOST=127.0.0.1 \
PGPORT=5432 \
PGUSER=app_admin \
PGPASSWORD="<from-secret-manager>" \
SOURCE_DATABASE=apartment_db \
RESTORE_DB=apartment_restore_test \
sh backend/scripts/restore/restore-postgres-drill.sh ./backups/<file>.dump
```

When running against Dockerized PostgreSQL 16, execute both scripts **inside** the matching `postgres:16-alpine` container (`docker cp` + `docker exec`) to guarantee exact `pg_dump`/`pg_restore` major version parity.

## 3. Verified Non-Empty Drill Evidence (Final Logic Hardening)

Executed against isolated Docker `postgres:16-alpine` (`pg_dump (PostgreSQL) 16.16`, all 13 Prisma migrations applied, synthetic operational fixtures seeded via [`backend/scripts/backup/seed-backup-drill.mjs`](../../backend/scripts/backup/seed-backup-drill.mjs), `REQUIRE_NON_EMPTY=true`):

| Metric | Measured Value | Status |
|---|---|---|
| Dump format | Custom (`-Fc -Z 6 --no-owner --no-privileges`) | VERIFIED |
| Dump size | `332,226` bytes (~324 KiB) | VERIFIED |
| SHA-256 verification | Match (`651b60ef...5588a937e` verified before restore) | VERIFIED |
| Base tables parity | `54` tables (53 Prisma models + `_prisma_migrations`) | VERIFIED |
| Constraints & indexes parity | `62` CHECKs, `153` FKs, `104` UNIQUE indexes | VERIFIED |
| Smoke queries | `Permission=156`, `Invoice JOIN Room JOIN InvoiceLineItem=4` | VERIFIED |
| Critical tables non-empty parity (16/16) | `User=3`, `Room=2`, `Invoice=2`, `InvoiceLineItem=4`, `Payment=2`, `PaymentReversal=1`, `ExpenseVoucher=1`, `Ticket=2`, `EmergencyAlert=1`, `AuditLog=2`, `Asset=1`, `InventoryItem=1`, `StockTransaction=1`, `Notification=2`, `MediaAsset=1`, `SecurityLog=1` | VERIFIED |
| Non-zero Decimal sum parity | `Invoice.totalAmount=2350000.00`, `Payment.amount=1750000.00`, `PaymentReversal.amount=250000.00` | VERIFIED |
| Cleanup | `apartment_restore_test` dropped; temp dumps deleted | VERIFIED |
| Guard | Fails if ANY of the 16 critical tables has `count=0` or financial sum is `0.00` when `REQUIRE_NON_EMPTY=true` | VERIFIED |

## 4. Recommended RPO / RTO (Medium Single-Building Production)

| Objective | Recommended Target | Operational Mechanism |
|---|---|---|
| **RPO** (data loss tolerance) | `<= 24 hours` (nightly logical dump); `<= 15 minutes` if WAL archiving / managed PITR enabled | Nightly encrypted `pg_dump -Fc` + optional managed PostgreSQL PITR |
| **RTO** (service recovery time) | `<= 60 minutes` | Pre-provisioned PG16 host, tested `restore-postgres-drill.sh`, `prisma migrate status`, app restart |

## 5. Encryption, Retention & Offsite Policy

- **Encryption at rest:** Encrypt backup archives with `age` or `gpg`/KMS envelope encryption before leaving the database host. Store decryption keys separately from backup storage.
- **Offsite storage:** Replicate encrypted backups to an immutable/versioned S3-compatible bucket (Object Lock / WORM recommended for financial audit compliance).
- **Retention:** Daily (`14` days), Weekly (`8` weeks), Monthly (`12` months); retain financial/audit exports according to building HOA accounting policy.
- **Media backups:** Cloudinary hosts uploaded files independently; reconcile orphaned records via `npm run job:media-cleanup` (see [`SCHEDULED_JOBS.md`](./SCHEDULED_JOBS.md)).

## 6. Pre-Restore Production Safety Checklist

1. Freeze write traffic (maintenance mode or stop API workers/cron jobs).
2. Capture a fresh safety dump of the current state (even if corrupted) for forensic investigation.
3. Verify `.sha256` checksum and confirm dump age matches the intended recovery point.
4. Restore first into an **isolated** database (`apartment_restore_test`), verify row counts, Decimal sums, `CHECK` constraints, and `SELECT COUNT(*) FROM "Permission"`.
5. Re-apply least-privilege ACL revocations on `_prisma_migrations`, `AuditLog`, `StockTransaction`, and `SecurityLog`.
6. Verify `/health` and `/ready` return `200`, smoke test login/ticket/invoice views, then reopen traffic and record an incident postmortem.

## 7. Automated CI Gate

GitHub Actions job `backup-restore-drill` (`.github/workflows/ci.yml`) runs both scripts on an ephemeral isolated PostgreSQL 16 container on every push and pull request targeting `main` or feature branches.
