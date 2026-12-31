# Security Audit Report & Threat Model (Prompt 10/10)

> **Honest scope statement:** No system can be guaranteed 100% immune to all attacks. Every control below is classified strictly by verified evidence: `VERIFIED`, `CI VERIFIED`, `CONFIGURED`, `BLOCKED`, or `DEFERRED`.

## 1. Threat Model & Attack Surface Inventory

| Surface | Key Threats | Controls Implemented | Status |
|---|---|---|---|
| **Authentication & Sessions** | Forged JWT, `alg:none`, stale revoked token, brute-force, username lockout DoS | HS256-only JWT with startup secret check; mandatory `sid` + SHA-256 `tokenHash` in `UserSession`; `tokenVersion` revoke; IP + hashed identifier throttle (`DEF-13`) | `VERIFIED` |
| **Shared Rate Limit / Lockout (`DEF-13`)** | Multi-replica bypass of in-memory limits; PII leakage in Redis keys; silent fail-open under `fail-closed` | `RedisRateLimitStore` (`ioredis`) with atomic Lua `INCR`+`PEXPIRE`+`PTTL`, SHA-256 hashed keys, identifier index sets, TLS/`REDIS_PASSWORD`, strict `fail-closed` (returns HTTP `503` on pre-check/record/clear failure with zero local fallback; admin reset returns `lockoutClearStatus: 'PENDING_RETRY'` honestly when Redis clear fails) (`test:redis` **13/13 PASS**, `test:redis-policy` **13/13 PASS**, `test:client-ip` **14/14 PASS** favoring `req.ip` over proxy socket) | `VERIFIED` |
| **Financial Over-Budget Override & Expense/Budget Concurrency** | Client spoofing `allowOverBudget=true` or `committedAmount`; approving budget below committed spend; concurrent approval exceeding budget; pay/void race | `expense-approval.service.ts` & `budget-approval.service.ts` share deterministic PG advisory lock `(20260401, hashtext(fiscalYear:category))` + `Budget` `FOR UPDATE` (initial read → advisory lock → row lock → scope-drift guard → PG Decimal aggregate), enforce `budgets.approve` + `5..500`-char `overBudgetReason` + `CRITICAL` `AuditLog` (default `409` when exceeded, ignores client totals), keep Maker-Checker (`createdById` + `submittedById`), monthly-over-annual priority, and atomic `FOR UPDATE` `pay`/`void`/`approve`/`reject`/`submit` (`test:bqt`, `test:budget-approval`, Suite 18 PG16 integration) | `VERIFIED` / `CI VERIFIED` |
| **BQT Decommission & 3-Actor Lockdown (`ACTOR-3ACTOR-01`)** | Login/reuse pre-existing `BQT` JWT, creating/reactivating/overriding `BQT`, probing `/api/bqt/*`, submitter self-approving expense | `Role.BQT` returns `[]` perms, `403 ROLE_DECOMMISSIONED` on login & existing sessions; `POST /api/admin/users`, overrides & reactivation return `400`; `/api/bqt/*` tombstoned (`401` unauth, `403` legacy BQT, `410 BQT_DECOMMISSIONED` active actors); `ExpenseVoucher_submitter_checker_check` + `assertMakerChecker` block both `createdById` & `submittedById`; `ADMIN` granted only `finance.approve` | `VERIFIED` |
| **Demo Mode Lockdown (`DEF-01`/`DEF-02`)** | Production demo bypass via endpoint or `sessionStorage` | Backend fail-closed unless dev/test & `ENABLE_DEMO_MODE=true`; `web/dist` CI scan rejects `/api/auth/demo` | `CI VERIFIED` |
| **Authorization / RBAC / IDOR** | Cross-resident access, department bleed, privilege escalation, wildcard override, empty/error RBAC fail-open, unassigned Run takeover | 156 explicit permissions (zero wildcards), `REVOKE` overrides `GRANT`, **fail-closed `resolveEffectivePermissions` on empty `[]` or DB errors** (static fallback strictly for mocks lacking `findMany`), `TECHNICAL`-only active assignment for Maintenance, strict `assignedUserId === req.user.id` check + atomic `POST /runs/:id/claim`, E2E live revoke test | `VERIFIED` |
| **Database Integrity & Audit Trail** | Tampering `AuditLog`, `StockTransaction`, `SecurityLog`; negative stock; lock deadlocks; `INTERNAL_SOP` misclassified as `RESIDENTS` | Least-privilege runtime role (`REVOKE UPDATE, DELETE, TRUNCATE`), **64** PostgreSQL `CHECK` constraints (incl. `BuildingDocument_internal_sop_staff_only_check`, `BuildingDocument_ingestion_valid_check`), `SELECT ... FOR UPDATE`, atomic `SKIP LOCKED` export worker, isolated `test_cleanup_user` | `CI VERIFIED` |
| **RAG Wave 1/4 Document Security & Ingestion** | Resident leak of `INTERNAL_SOP`, cross-scope shared `MediaAsset`, silent truncation, version forks, overlapping effective windows, malicious/scanned PDFs | Enforced `INTERNAL_SOP => STAFF_ONLY` in validator/policy/controller/`media/access`/DB CHECK; `Cache-Control: private, no-store, max-age=0` on `/download` & authenticated media; cross-scope `MediaAsset` guard; anti-fork `FOR UPDATE` + unique `previousVersionId`; mandatory publish provenance (`[PLACEHOLDER]` blocked); explicit HTTP `400` above `100k`/`1k` chars; `unpdf` (MIT, 0 runtime deps, 0 prod vulns) with magic bytes/size/page/timeout guards; `RAG_INGESTION_ENABLED=false` default | `VERIFIED` |
| **OWASP HTTP Headers & Input Hardening** | Clickjacking, MIME sniffing, referrer leak, prototype pollution (`__proto__`/`constructor`/`prototype`), SSRF via `logoUrl` | `helmet` (`default-src 'none'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, prod `HSTS`), `sanitizeInputMiddleware` (JSON + raw query string -> HTTP `400`), `validateSafeLogoUrl` blocking RFC1918/loopback/link-local/metadata/IPv6-private/creds/non-HTTPS-prod (`test:owasp` 29/29 PASS) | `VERIFIED` |
| **Exports & Injection** | CSV/XLSX formula injection (`=`, `+`, `-`, `@`, tab/control prefix), XSS | Formula neutralization (`export-csv.ts`, `export-xlsx.ts`), zero `<f>` XML elements, UTF-8 BOM, AuditLog metadata without payload bytes, async RBAC recheck (`test:exports` 27/27 PASS) | `VERIFIED` |
| **Media & Cloudinary Signed Access** | Unconfirmed asset injection, expired URL reuse, orphan files, secret leakage | Whitelisted purposes, `authenticated` delivery type, live Cloudinary test (**13/13 PASS**: PNG + raw PDF upload, signed URL `200`, expired URL rejected `401`, idempotent destroy), Web dist secret scan | `VERIFIED` |
| **SMTP Email Transport** | CRLF header injection, password leak in logs | `sanitizeEmailHeaderValue` rejects `\r`/`\n`/`\0`, password redaction (`test:smtp` 9/9 PASS). Live delivery pending real SMTP credentials | `CONFIGURED` / `BLOCKED` (live) |
| **PWA Caching** | Caching sensitive API responses or signed PDFs offline | `dist/sw.js` CI guard denies `/api/`, `/socket.io/`, auth, cross-origin, PDFs; `axiosClient` blocks offline non-GET mutations | `CI VERIFIED` |

## 2. OWASP Top 10 (2021) Summary

- **A01 Broken Access Control:** `VERIFIED` — 156 RBAC perms, record-level isolation, same-status IDOR blocked, live override revoke tested in E2E & PG16 integration.
- **A02 Cryptographic Failures:** `VERIFIED` — `bcryptjs` hashing, SHA-256 `tokenHash`, SHA-256 Redis keys, HTTPS/TLS enforced in prod (`logoUrl`, HSTS, `rediss://`).
- **A03 Injection:** `VERIFIED` — Parameterized Prisma queries & `$queryRaw` (`Prisma.sql`), prototype pollution guard (400), CSV/XLSX formula neutralization, SMTP CRLF guard.
- **A04 Insecure Design:** `VERIFIED` — Maker-Checker financial flows (`createdById` + `submittedById`), independent `ADMIN` approval (`finance.approve`, thresholds preserved in `BuildingConfig.approvalThresholds`), `PAID_REPAIR` quote gate before assign/start, non-destructive `AuditLog`/`SecurityLog`/`StockTransaction`.
- **A05 Security Misconfiguration:** `VERIFIED` — Fail-fast startup checks (JWT, CORS, VietQR), hardened `helmet`, no `x-powered-by`, least-privilege DB ACLs.
- **A06 Vulnerable Components:** `VERIFIED` (with documented dev-only residual) — see Section 3.
- **A07 Identification & Auth Failures:** `VERIFIED` — `UserSession` tracking, Redis-shared lockout (`DEF-13`), password reset revokes sessions & clears lockouts.
- **A08 Software & Data Integrity Failures:** `VERIFIED` — Committed lockfiles, `npm ci`, SHA-256 backup checksums verified before restore, immutable audit trails.
- **A09 Security Logging & Monitoring Failures:** `VERIFIED` (`DEFERRED` APM) — `AuditLog` + `X-Request-Id` + secret log redaction active; external SIEM/OTel deferred.
- **A10 Server-Side Request Forgery (SSRF):** `VERIFIED` — `validateSafeLogoUrl` blocks loopback, RFC1918, `169.254.169.254`, IPv6 local/mapped, `.local`/`.internal`, embedded credentials.

## 3. Dependency & Supply Chain Audit (`npm audit`)

Remediated via `npm audit fix` (no `--force` breaking upgrades):

| Package | Before | After | Status |
|---|---|---|---|
| `web/` | 5 vulns (2 high, 3 mod) | **0 vulns** | `VERIFIED` |
| `e2e/` | 0 vulns | **0 vulns** | `VERIFIED` |
| `backend/` (`--omit=dev` prod deps) | 2 high + mod | **0 vulns** | `VERIFIED` |
| `backend/` (devDeps included) | 5 vulns (2 high, 3 mod) | **0 critical, 0 high, 2 moderate** (`minimatch@10.2.6` under dev-only `nodemon@3.1.14`) | `VERIFIED` (residual documented) |

**Residual risk:** Dev-only `nodemon@3.1.14` pulls `minimatch@10.2.6` (GHSA-g3hv-75wg-m249 / GHSA-c859-jr93-m5j4). Patching requires a breaking major jump (`minimatch` 10 → 11) and does NOT affect production runtime (`--omit=dev` has 0 vulns). Revisit when `nodemon` ships a release using `minimatch >= 11.0.8`.

## 4. Residual Risks & Follow-Ups

- **Live SMTP (`BLOCKED`):** No SMTP credentials provided in this environment; verify with `npm run test:smtp:live` once configured.
- **Mobile Native QA (`DEFERRED`):** Mobile app was retired in favor of the responsive Web Resident Portal (6 viewports verified via Playwright E2E).
- **External Penetration Test & WAF (`DEFERRED`):** Recommended prior to large-scale public internet exposure.
- **GitHub Branch Protection:** Requires repository admin rights to enforce the 7 CI jobs as required checks on `main`.
