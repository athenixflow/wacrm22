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
| `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` | Sentry ingest DSN (server / browser; same value) — monitoring disabled when unset | Recommended (prod warns if missing) | Server / public |
| `SENTRY_ENVIRONMENT` / `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | `development` \| `staging` \| `production` | Recommended | Server / public |
| `SENTRY_TRACES_SAMPLE_RATE` / `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | Tracing sample rate 0..1 (default 0 = errors only) | Optional | Server / public |
| `SENTRY_RELEASE` | Release name on events (e.g. git SHA) | Optional | Server |
| `SENTRY_ORG` / `SENTRY_PROJECT` / `SENTRY_AUTH_TOKEN` | Build-time source-map upload (all three required) | Optional, CI only | **Build secret** (token) |
| `RATE_LIMIT_STORE` | `memory` forces per-instance limiting; default is the shared Postgres store (migration 061) with memory fallback | Optional | Server |
| `WACRM_API_KEY`, `WACRM_BASE_URL`, `WACRM_ENABLE_WRITES`, `WACRM_ENABLE_BROADCASTS` | MCP server package config | MCP only | Client machine |

Planned additions: `GEMINI_API_KEY` (if platform-managed), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `META_VERIFY_TOKEN`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `SENTRY_DSN`, `DATABASE_URL` (direct Postgres for the worker), encryption keyring vars. Add startup validation (zod) that fails fast.

## 3. Target environments

local (Supabase CLI) → **staging** (separate Supabase project, test WABA, billing-provider sandbox) → **production**. Never run tests against production. Migrations applied by CI to staging, then promoted with manual approval.

## 3a. New Supabase projects (staging / production)

Projects created on or after 2026-05-30 do not grant table privileges to the API roles. Apply **all** migrations including `063_explicit_table_grants.sql` before pointing an app at a new project, and run `supabase/ci/verify-schema.sql` afterwards. Apply `062_private_customer_media.sql` only after the release that supports private media is deployed.

## 4. Runtime topology (recommended, pending D-01)

- Web: Next.js standalone container (≥2 instances once the rate limiter is shared).
- Worker: same image, different command (`node worker.js`), consumes the Postgres job queue; graceful shutdown; health endpoint.
- Scheduler: queue-native cron (replaces external pings to `/api/*/cron`).
- Supabase: Pro plan or higher for PITR backups; connection pooling for the worker.

## 5a. Error monitoring — Sentry (owner decision 2026-12-06)

Exact variables and where to set them: **`SENTRY_SETUP.md`**. Staging/production Supabase setup: **`SUPABASE_ENVIRONMENTS.md`**. Applying 061–063: **`MIGRATION_PLAN_PHASE_0_5.md`**.

**Wiring (phase 0.5):** `@sentry/nextjs` for the web app — `src/sentry.server.config.ts` / `src/sentry.edge.config.ts` (loaded by `src/instrumentation.ts`), `src/instrumentation-client.ts` (browser), `src/app/global-error.tsx`, and `onRequestError` → `Sentry.captureRequestError`. Errors that are caught and logged (`log.error(..., { error })`, e.g. webhook processing failures) are forwarded through the structured logger's error reporter. The background worker (Phase 1B) calls `initWorkerSentry()` from `src/lib/observability/sentry-worker.ts` (`@sentry/node`, identical options and scrubbing).

**Environments:** one Sentry project is enough; set `SENTRY_ENVIRONMENT` / `NEXT_PUBLIC_SENTRY_ENVIRONMENT` to `development`, `staging` or `production` per deployment (defaults: `production` for production builds, else `development` — staging must be set explicitly). Use separate alert rules per environment.

**Privacy:** all options live in `src/lib/observability/sentry-options.ts`. `dataCollection` disables user info, cookies, bodies, query strings, response headers, DB query data, queue args, AI/MCP/GraphQL payloads and stack-frame locals; request headers are an allow-list; `beforeSend`/`beforeBreadcrumb` strip URL queries, reduce users to an opaque id and redact sensitive keys. No Session Replay. Verified end to end against a stand-in ingest server: 7 planted secrets (auth header, cookie, query token, message text, phone, app secret, webhook signature) — none present in the event.

**Owner setup checklist:** create the Sentry organisation/project → set `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` (same DSN) and the two environment variables on each deployment → optionally `SENTRY_TRACES_SAMPLE_RATE` → for readable stack traces, set `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` in the build pipeline only (source maps are uploaded and then deleted from the build output). Review Sentry's own data-scrubbing settings and data region (EU/US) for your privacy obligations.

## 5. Observability

Sentry (web + worker), structured JSON logs with correlation id and tenant ids (no message bodies), job/queue metrics (depth, age, failures, DLQ), webhook ingest latency, Meta error rates by code, AI latency/cost, uptime checks on `/api/whatsapp/health` and a new `/api/health`.

## 6. Backups & recovery

Supabase PITR; documented restore drill on staging each quarter; storage bucket backup strategy (Supabase storage is not covered by DB PITR); RPO/RTO to be set by owner.

## 7. CI/CD target

lockfile install → lint → typecheck → unit tests → **DB isolation tests (local Supabase)** → build → dependency + secret scanning (e.g. `npm audit --omit=dev`, gitleaks) → migration replay → deploy staging → smoke tests → approved production deploy.

## 8. Known local-dev issue

On Windows, or any path with spaces, `vitest.config.ts` fails to resolve `@app-messages` (`new URL(...).pathname`). Fix in Phase 0.5 with `fileURLToPath`.
