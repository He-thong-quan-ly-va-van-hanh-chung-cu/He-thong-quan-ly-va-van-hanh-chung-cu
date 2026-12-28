# Release Readiness Report (Prompt 10/10 — Final)

> **Scope:** Final consolidated quality assessment across Prompts 1–10 for the single-building Apartment Management & Operations System on branch `Hiếu` (`origin/main` remains untouched at `e1a47a41a2e047310fd292256913807c53ee5841`).

## 1. Honest Subsystem Status Matrix

| Subsystem | Classification | Evidence |
|---|---|---|
| **Auth, Sessions, RBAC (156 perms)** | `VERIFIED` | Unit + PG16 integration + Playwright E2E live revoke (`11/11`) |
| **Redis Shared Store (`DEF-13`) & Fail Policy** | `VERIFIED` | `test:redis` **13/13 PASS** (incl. `failKey`/`lockKey`/`idxKey` cleanup) + `test:redis-policy` **13/13 PASS** (`fail-closed` returns 503 with zero fallback; honest admin reset `PENDING_RETRY`) |
| **Reverse Proxy Client IP (`getClientIp`)** | `VERIFIED` | `test:client-ip` **14/14 PASS** (prefers Express `req.ip`, normalizes `::ffff:`, ignores spoofed `X-Forwarded-For` when untrusted, isolates clients behind proxy, synced with `AuditLog`) |
| **Expense/Budget Over-Budget RBAC, Annual/Monthly Sync, Thresholds, Unbudgeted Policy, IANA Timezone & Legacy Category Normalization** | `VERIFIED` | Unified `resolveApprovalThreshold` (rejects `0` on write; legacy `0` stays `Decimal(0)`), fail-closed default unbudgeted policy (Finance & BQT parity, opt-in `allowUnbudgetedExpenses: true` + `budgets.approve` + `unbudgetedReason` + `CRITICAL` audit), IANA wall-clock `defaultDateForPeriod`, safe conflict-aborting migration `20261231100000_normalize_finance_categories` + canonical runtime queries; covered by `test:finance`, `test:bqt`, `test:budget-approval`, Suite 18/18 & Suite 19/19 PG16 |
| **Tickets (Type A/B Quotes) & Emergency SOS/Fire** | `VERIFIED` | Suite 10 PG16 + Playwright E2E `03-tickets-emergency` |
| **Billing Core, Utility Meters, Maker-Checker & BQT** | `VERIFIED` | Suites 11, 16 PG16 + Playwright E2E `04-finance-bqt` |
| **Apartments, Residents, Households, Vehicles, Docs** | `VERIFIED` | Suite 12 PG16 + Playwright E2E `02-resident-lifecycle` (household move-out occupancy sync) |
| **Assets, PM, Inventory, Vendors, Contracts** | `VERIFIED` | Suite 13 PG16 + Playwright E2E `05-assets-operations` (concurrent atomic decrement) |
| **Operations, Shifts, Checklists, Visitors, SecurityLog** | `VERIFIED` | Suites 14–15 PG16 + Playwright E2E `05-assets-operations` |
| **Notifications Server Read State & Single Socket.IO** | `VERIFIED` | Suite 15–16 PG16 (>5k mark-all) + Playwright E2E `06-notifications-media` |
| **Reporting Center & Async Export Worker** | `VERIFIED` | `test:reports` 20/20, `test:exports` 27/27, Suite 17 PG16 perf (5k inv/10k pay/5k tkt in 19ms/57ms/11ms, `EXPLAIN` 5.4ms), Suite 16 dual-worker `SKIP LOCKED` |
| **OWASP Hardening (`helmet`, Proto Pollution, SSRF)** | `VERIFIED` | `test:owasp` **29/29 PASS** + CI `security-audit` job |
| **Dependency Audit (`npm audit`)** | `VERIFIED` | `web` **0**, `e2e` **0**, `backend --omit=dev` **0** (2 mod dev-only `minimatch`/`nodemon` documented) |
| **Playwright E2E (8 actors, 6 viewports)** | `VERIFIED` | **11/11 PASS** locally (`35.6s`, Chromium) + CI `e2e` job |
| **PostgreSQL 16 Backup & Restore Drill (Non-Empty)** | `VERIFIED` | Real PG16.16 drill (`332,226` bytes, 54 tables, 62 CHECKs, 153 FKs, 104 UNIQUEs, 16/16 non-empty tables, `Invoice=2350000.00`, `Payment=1750000.00`, `PaymentReversal=250000.00`, `REQUIRE_NON_EMPTY=true`) + CI `backup-restore-drill` job |
| **Cloudinary Live Signed Upload & Access** | `VERIFIED` | `test:media:live` **13/13 PASS** (PNG + raw PDF, signed URL `200`, expired URL `401`, idempotent destroy) |
| **SMTP Live Email Delivery** | `BLOCKED` / `CONFIGURED` | `test:smtp` **9/9 PASS** (unit/mocked); `test:smtp:live` honestly reports `BLOCKED` (no live SMTP creds in environment) |
| **External APM / SIEM / Object-Lock Offsite Backup** | `DEFERRED` | Documented in [`DEPLOYMENT_RUNBOOK.md`](../operations/DEPLOYMENT_RUNBOOK.md) & [`BACKUP_RESTORE_RUNBOOK.md`](../operations/BACKUP_RESTORE_RUNBOOK.md) |
| **GitHub Branch Protection on `main`** | `DEFERRED` | Requires GitHub repository admin privileges |

## 2. CI Quality Gates (`.github/workflows/ci.yml`)

7 automated jobs run on push & PR:
1. `whitespace` — `git diff --check`, LF check on `*.sh`, secret & frontend Cloudinary scan.
2. `backend` — Node 24, `prisma validate` + `generate`, `tsc`, `build`, 29 unit suites (`npm test`), PG16 shadow diff, ACL assertions (62 CHECKs, 54 tables, append-only `AuditLog`/`StockTransaction`/`SecurityLog`), 17 PG16 integration suites, Redis 7 `test:redis`.
3. `dataset` — 10 dataset suites + in-memory validation.
4. `web` — `tsc`, 18 web unit/contract suites, `vite build`, dist secret/PWA-denylist/no-demo-bypass scan.
5. `security-audit` — `npm audit --audit-level=high` (`backend`, `web`, `e2e`), `--omit=dev --audit-level=moderate` (`backend`), `--audit-level=moderate` (`web`, `e2e`), `test:owasp`.
6. `backup-restore-drill` — isolated PG16 deploy + `backup-postgres.sh` + `restore-postgres-drill.sh`.
7. `e2e` — isolated PG16 + Redis 7 + Backend + Web preview + Playwright Chromium (`11` journeys, failure-only artifacts).

## 3. Go / No-Go Decision

- **Staging / Pilot Release:** **GO** (all technical, security, E2E, backup/restore, and Cloudinary checks verified).
- **Full Production Go-Live:** **CONDITIONAL GO** — complete these 3 operator actions before opening to residents:
  1. Provision real `SMTP_*` credentials and pass `npm run test:smtp:live` (currently `BLOCKED`).
  2. Configure production secrets (`JWT_SECRET`, `CORS_ALLOWED_ORIGINS`, `BQL_BANK_*`, `REDIS_URL` with TLS, encrypted offsite PG16 backups).
  3. Enable branch protection requiring all 7 CI jobs before merging `Hiếu` → `main`.
