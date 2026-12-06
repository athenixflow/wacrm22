# RelayOS — Deployment and Operations (repository-specific)

## 1. Current deployment artefacts (VERIFIED)

- `Dockerfile`: 3-stage, `node:22-alpine`, `output: "standalone"`, non-root `nextjs` user; `NEXT_PUBLIC_*` as build args, secrets at runtime.
- `docker-compose.yml`: single `app` service with healthcheck; env from `.env.local`.
- CI: `.github/workflows/ci.yml` (Node 22: `npm ci`, lint, typecheck, test, build) and `migrations.yml` (Supabase CLI 2.113.0, Postgres 17, `db reset` + `verify-schema.sql`).
- No staging/production pipeline, no cron scheduler, no worker, no monitoring, no backup docs.

## 2. Environment variable inventory (names only)

| Variable | Purpose | Req. | Exposure |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL | Required | Public (build-time) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key | Required | Public (build-time) |
| `SUPABASE_SERVICE_ROLE_KEY` | RLS-bypassing server client (webhook, engines, API keys) | Required | **Server secret** |
| `ENCRYPTION_KEY` | 32-byte hex AES-256-GCM key for tokens, AI keys, webhook secrets | Required | **Server secret** (rotation currently orphans data) |
| `META_APP_SECRET` | Webhook HMAC; comma-separated list allowed | Required | **Server secret** |
| `META_APP_ID` | Resumable upload for image-header templates | Optional | Server |
| `NEXT_PUBLIC_SITE_URL` | Canonical URL (invites, sitemap, OG) | Recommended | Public |
| `NEXT_PUBLIC_APP_LOCALE` | Build-time UI locale (en/es/ko/pt) | Optional | Public |
| `ALLOWED_INVITE_HOSTS` | Host allow-list for invite links | Optional | Server |
| `AUTOMATION_CRON_SECRET` | Protects `/api/automations/cron` and `/api/flows/cron` | Required if waits/flows used | **Server secret** |
| `WHATSAPP_TEMPLATES_DRY_RUN` | Skip Meta on template submit (dev/CI) | Optional | Server |
| `AI_REQUEST_TIMEOUT_MS`, `AI_CONTEXT_MESSAGE_LIMIT` | AI tuning | Optional | Server |
| `AI_PROVIDER_ALLOWED_PRIVATE_HOSTS` | SSRF allow-list for self-hosted LLMs | Optional | Server (operator-only) |
| `ALLOWED_DEV_ORIGINS` | Dev tunnel origins | Dev only | Server |
| `RATE_LIMIT_STORE` | `memory` forces per-instance limiting; default is the shared Postgres store (migration 061) with memory fallback | Optional | Server |
| `WACRM_API_KEY`, `WACRM_BASE_URL`, `WACRM_ENABLE_WRITES`, `WACRM_ENABLE_BROADCASTS` | MCP server package config | MCP only | Client machine |

Planned additions: `GEMINI_API_KEY` (if platform-managed), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `META_VERIFY_TOKEN`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `SENTRY_DSN`, `DATABASE_URL` (direct Postgres for the worker), encryption keyring vars. Add startup validation (zod) that fails fast.

## 3. Target environments

local (Supabase CLI) → **staging** (separate Supabase project, test WABA, billing-provider sandbox) → **production**. Never run tests against production. Migrations applied by CI to staging, then promoted with manual approval.

## 4. Runtime topology (recommended, pending D-01)

- Web: Next.js standalone container (≥2 instances once the rate limiter is shared).
- Worker: same image, different command (`node worker.js`), consumes the Postgres job queue; graceful shutdown; health endpoint.
- Scheduler: queue-native cron (replaces external pings to `/api/*/cron`).
- Supabase: Pro plan or higher for PITR backups; connection pooling for the worker.

## 5. Observability

Sentry (web + worker), structured JSON logs with correlation id and tenant ids (no message bodies), job/queue metrics (depth, age, failures, DLQ), webhook ingest latency, Meta error rates by code, AI latency/cost, uptime checks on `/api/whatsapp/health` and a new `/api/health`.

## 6. Backups & recovery

Supabase PITR; documented restore drill on staging each quarter; storage bucket backup strategy (Supabase storage is not covered by DB PITR); RPO/RTO to be set by owner.

## 7. CI/CD target

lockfile install → lint → typecheck → unit tests → **DB isolation tests (local Supabase)** → build → dependency + secret scanning (e.g. `npm audit --omit=dev`, gitleaks) → migration replay → deploy staging → smoke tests → approved production deploy.

## 8. Known local-dev issue

On Windows, or any path with spaces, `vitest.config.ts` fails to resolve `@app-messages` (`new URL(...).pathname`). Fix in Phase 0.5 with `fileURLToPath`.
