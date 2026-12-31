# Production Deployment Runbook

Target architecture: single medium-scale apartment building (`Node.js 24 LTS`, `PostgreSQL 16`, `Redis 7`, static `Vite` SPA behind TLS reverse proxy, `Cloudinary` signed media).

## 1. Pre-Deployment Checklist

- Confirm all 7 GitHub Actions CI jobs pass on the release commit (`whitespace`, `backend`, `dataset`, `web`, `security-audit`, `backup-restore-drill`, `e2e`).
- Confirm no tracked `.env`, private keys, or DB dumps exist in Git.
- Verify fresh PostgreSQL backup and `.sha256` checksum (see [`BACKUP_RESTORE_RUNBOOK.md`](./BACKUP_RESTORE_RUNBOOK.md)).
- Provision secret-managed environment variables (never store plaintext secrets in repo):

| Variable | Required in Production | Notes |
|---|---|---|
| `NODE_ENV` | YES | Must be `production` (enables HSTS, disables demo mode, requires HTTPS `logoUrl`, fail-closed VietQR) |
| `PORT` | YES | e.g. `5000` behind reverse proxy |
| `TRUST_PROXY` | YES | Set exact proxy hop count (e.g. `1`) or trusted subnet CIDR (e.g. `loopback`, `10.0.0.0/8`) when behind Nginx/Cloudflare/ALB. **Do NOT use `TRUST_PROXY=true` unconditionally** unless proxy chain is strictly controlled; backend logs a startup warning in production if `true`. `getClientIp()` prefers Express `req.ip` (honoring `trust proxy`), normalizes `::ffff:` IPv4-mapped IPv6, and never reads `X-Forwarded-For` directly. |
| `DATABASE_URL` | YES | Least-privilege runtime DB user (NO superuser; revoke `UPDATE, DELETE, TRUNCATE` on `AuditLog`, `StockTransaction`, `SecurityLog`, and ALL on `_prisma_migrations`) |
| `JWT_SECRET` | YES | >= 32 random chars (startup fails fast otherwise) |
| `CORS_ALLOWED_ORIGINS` | YES | Explicit comma-separated HTTPS origins (no `*`) |
| `ENABLE_DEMO_MODE` | NO | Always keep `false` (ignored/blocked in production) |
| `BQL_BANK_ID`, `BQL_ACCOUNT_NO`, `BQL_ACCOUNT_NAME` | YES | Fail-closed `503` if omitted in production |
| `ALLOW_DEMO_VIETQR` | NO | Always keep `false` (ignored in production) |
| `REDIS_URL` | YES (multi-instance) | `rediss://...` with `REDIS_PASSWORD` and `REDIS_FAILURE_POLICY=fail-closed`. Under `fail-closed`, login returns HTTP `503` (zero in-memory fallback) if Redis fails during pre-check, failure recording, or post-login clear; admin password reset returns `lockoutClearStatus: "PENDING_RETRY"` if Redis clear fails. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | YES (if media used) | Signed uploads only; never expose secret to Web |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | OPTIONAL | Status `CONFIGURED` / `BLOCKED` until live credentials are provisioned |
| `RAG_INGESTION_ENABLED` | NO | Feature flag for RAG Wave 1/4 document text extraction foundation (`false` default). |
| `RAG_INDEXING_ENABLED` | NO | Feature flag for RAG Wave 2/4 chunking, local embeddings & indexing (`false` default). Keep `false` until `pgvector` and local model cache are provisioned. |
| `RAG_RETRIEVAL_ENABLED` | NO | Feature flag for `POST /api/assistant/retrieve` (`false` default). Returns `503` when disabled. |
| `RAG_EMBEDDING_MODEL` | NO | Local Hugging Face model ID (default `Xenova/multilingual-e5-small`, 384-dim, quantized `q8`). |
| `RAG_EMBEDDING_CACHE_DIR` | NO | Transformers.js `FileCache` directory for downloaded model artifacts (default `./.rag-model-cache`, excluded from Git). |
| `RAG_EMBEDDING_LOCAL_MODEL_PATH` | NO | Optional distinct Transformers.js `env.localModelPath` directory for pre-placed raw local models (defaults to `<RAG_EMBEDDING_CACHE_DIR>/__local_models__` so it never collides with `cacheDir`). |
| `RAG_RETRIEVAL_TIMEOUT_MS` | NO | Per-query PostgreSQL `statement_timeout` for hybrid retrieval (default `5000`, clamped `500–30000`). |
| `RAG_MIN_VECTOR_SIMILARITY` | NO | Optional cosine similarity floor after HNSW scan (default `0.15`, range `0–1`). |
| `VITE_API_URL` (build-time Web) | YES | HTTPS backend origin (e.g. `https://api.building.example.com`) |

## 2. Release & Rollout Sequence

1. **Pre-migration check for legacy duplicate finance categories on the production database (mandatory before `20261231100000_normalize_finance_categories`):**
   ```sql
   SELECT
     "fiscalYear",
     "period",
     translate(
       btrim(
         regexp_replace(
           normalize("category", NFC),
           E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
           ' ',
           'g'
         ),
         ' '
       ),
       'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
       'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
     ) AS canonical_category,
     COUNT(*) AS row_count,
     array_agg("id" ORDER BY "id") AS budget_ids
   FROM "Budget"
   GROUP BY
     "fiscalYear",
     "period",
     translate(
       btrim(
         regexp_replace(
           normalize("category", NFC),
           E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
           ' ',
           'g'
         ),
         ' '
       ),
       'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
       'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
     )
   HAVING COUNT(*) > 1;
   ```
   **Canonical Category & Encoding Contract:**
   - Requires PostgreSQL **13+** with **UTF-8** database encoding (uses core Unicode `normalize(..., NFC)`).
   - Uses **neither** POSIX `[[:space:]]` **nor** locale-dependent `upper()`: collapses an explicit 25-codepoint whitespace set (`U+0009`–`U+000D`, `U+0020`, `U+00A0`, `U+1680`, `U+2000`–`U+200A`, `U+2028`, `U+2029`, `U+202F`, `U+205F`, `U+3000`, `U+FEFF`), applies `btrim(..., ' ')`, and maps a fixed 93-character lowercase→uppercase table (`a–z` + Vietnamese NFC vowels + `đ`/`Đ`). Deterministic across `C`, `POSIX`, `C.UTF-8`, `en_US.utf8`, `vi_VN.utf8`, `tr_TR.utf8`, and ICU.
   - Supported finance category charset on write APIs: ASCII (`A–Z`, `0–9`, space, `_ - / . & ( )`) and Vietnamese NFC letters (`À–Ỵ`, `Đ`). Special Unicode case-folding characters (`ß`, `ı`, `İ`) are rejected at the API boundary so Node.js and PostgreSQL never silently diverge.
   - Migration `20261231100000_normalize_finance_categories` **aborts safely** (`FINANCE_CATEGORY_NORMALIZATION_CONFLICT`) before any `UPDATE` without modifying, merging, or deleting any rows if duplicates exist (reports exact total conflict count, displays first 10 samples). Resolve conflicts manually with Finance/BQT before re-running `prisma migrate deploy`. Production database migration has **not** been executed from this repository.

2. **Finance policy configuration check (`BuildingConfig.approvalThresholds`):**
   - Numeric thresholds (`expenseAdminMax`, `requireBqtAbove`, `invoiceBqtAbove`, `adjustmentBqtAbove`, `reversalBqtAbove`) must be strictly `> 0`; use `null` + `confirmDisableThresholds: true` to remove a key. Any legacy DB value `0` stays enforced as `Decimal(0)` across both submit routing and Maker-Checker.
   - **Default unbudgeted expense policy is FAIL-CLOSED.** Expenses without an `APPROVED` monthly/annual budget return HTTP `409` unless either:
     - `unbudgetedAllowedCategories` explicitly exempts the category (exact match, no wildcard `*`, logs `EXEMPT_BY_POLICY`), or
     - `allowUnbudgetedExpenses: true` opt-in is enabled AND the approver sends `allowUnbudgeted: true`, holds `budgets.approve`, and provides `unbudgetedReason` (5–500 chars, logs `CRITICAL` `AuditLog` with `budgetState: 'NO_APPROVED_BUDGET'`). `allowOverBudget: true` never bypasses unbudgeted checks.

3. **Apply DB migrations (admin DB role):**
   ```sh
   cd backend
   npx prisma migrate deploy --schema=src/database/schema.prisma
   npx prisma migrate status --schema=src/database/schema.prisma
   ```
4. **Enforce least-privilege ACLs** on runtime DB role (`AuditLog`, `StockTransaction`, `SecurityLog`, `_prisma_migrations`).
5. **Build & start Backend:**
   ```sh
   cd backend
   npm ci --omit=dev
   npm run prisma:generate
   npm run build
   node dist/main.js
   ```
6. **Build & deploy Web Portal:**
   ```sh
   cd web
   npm ci
   VITE_API_URL="https://api.your-domain" npm run build
   ```
   Serve `web/dist/` over HTTPS with SPA fallback to `index.html`, `Cache-Control: no-cache` on `index.html` and `sw.js`, and immutable caching on hashed `assets/*`.
7. **Verify health & readiness:**
   - `GET /health` → HTTP `200`
   - `GET /ready` → HTTP `200` with `{"status":"ready","database":"connected","redis":"connected"}` (when `REDIS_URL` configured)
8. **Schedule operational jobs** per [`SCHEDULED_JOBS.md`](./SCHEDULED_JOBS.md) (including `job:export-worker`, `job:expired-records-cleanup`, `job:media-cleanup`, `job:maintenance`, `job:contract-reminders`).

## 3. Rollback Procedure

1. Roll back application container/build artifact to the previous release tag (migrations are strictly additive).
2. Restart backend and confirm `/ready` returns `200`.
3. Only restore PostgreSQL from backup if data corruption occurred — follow [`BACKUP_RESTORE_RUNBOOK.md`](./BACKUP_RESTORE_RUNBOOK.md) (isolated restore test first!).

## 4. RAG Wave 2 Prerequisite (`pgvector` & Offline Model Cache)

- **PostgreSQL extension:** Migration `20270108000000_rag_wave2_pgvector_document_chunks` requires `pgvector` installed on PostgreSQL 16 (test/CI uses `pgvector/pgvector:pg16`).
- **Offline model provisioning (never in CI unit tests, never committed to Git):**
  ```sh
  cd backend
  npm run rag:download-model   # downloads Xenova/multilingual-e5-small (~118 MB, q8) into RAG_EMBEDDING_CACHE_DIR & runs strict offline check (exits non-zero if cache not ready)
  npm run rag:check-model      # verifies strictly offline inference (allowRemoteModels=false, local_files_only=true), 384 finite dims, and exact tokenizer <= 512 tokens
  ```
- **Model isolation & token limits:**
  - Hybrid vector search filters strictly by `c."embeddingModel" = provider.modelName` so vectors from different models are never compared.
  - Indexing uses the configured model tokenizer (`AutoTokenizer`, `EXACT_MODEL_TOKENIZER`) when available offline and enforces `<= 512` tokens across the complete embedding input (`passage: <heading>\n<content>`). When only `MockEmbeddingProvider` / fallback is active, `tokenCountMode` reports `ESTIMATED_HEURISTIC` explicitly.
  - Indexing re-checks the locked document's content hash and source type before committing; if mutated mid-indexing, it returns `STALE_SOURCE` (HTTP `409 STALE_SOURCE_RETRYABLE`) and preserves publish non-rollback.
- **Graceful FTS fallback:** Runtime strictly enforces `allowRemoteModels = false` and `local_files_only = true`. If the local model cache is missing or embedding fails:
  - Indexing stores chunks with PostgreSQL `tsvector` and marks `indexingStatus = 'PARTIAL'` (document publishing NEVER rolls back).
  - Retrieval falls back to PostgreSQL Full-Text Search (`mode: 'KEYWORD_FALLBACK'`, `fallbackReason: 'EMBEDDING_UNAVAILABLE'`).
- **Feature flags:** Keep `RAG_INGESTION_ENABLED`, `RAG_INDEXING_ENABLED`, and `RAG_RETRIEVAL_ENABLED` set to `false` until documents are formally approved/published in PostgreSQL.

## 5. Known Deferred Operational Items

- **Live SMTP verification:** `BLOCKED` until real SMTP credentials are supplied (`npm run test:smtp:live`).
- **Centralized observability/APM (OTel, Sentry, Prometheus):** `DEFERRED` post-Prompt 10; structured `X-Request-Id` logging is active.
- **GitHub Branch Protection:** Configure required checks on `main` manually via repository admin settings.
