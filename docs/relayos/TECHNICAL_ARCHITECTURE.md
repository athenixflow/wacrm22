# RelayOS — Technical Architecture (repository-specific)

**Status:** Proposal. Grounded in the Phase 0 audit (`REPOSITORY_AUDIT_REPORT.md`).

## 1. Principles (confirmed against the codebase)

- **Modular monolith on the existing Next.js 16 app.** Nothing in the audit justifies services or Kubernetes.
- **Supabase stays** as Postgres + Auth + Storage + Realtime. The schema, RLS discipline and RPC conventions are sound and well-tested at the unit level.
- **Extend, don't rewrite**: WhatsApp, inbox, contacts, pipelines, API keys, outbound webhooks and MCP are reusable as-is with targeted hardening.
- **One addition of real infrastructure: a durable job runtime + a separate worker process.** It is the single biggest architectural gap (webhook, broadcasts, automations, AI and webhook delivery all run in request-bound `after()` callbacks today).

## 2. Current layering and the target

| Layer | Today (VERIFIED) | Target |
|---|---|---|
| Experience | `src/app/(auth)`, `(dashboard)`, `join`; 48 client components query Supabase directly | Same routes under `/w/[workspace]/…`; client reads stay on RLS **with explicit workspace filters**; writes with business rules move behind server services incrementally |
| API | 56 route handlers in `src/app/api/**`; `requireRole()` / `requireApiKey()` | Same, plus a uniform `withContext()` wrapper: authenticate → resolve org/workspace → permission check → service call → audit |
| Domain | Logic in `src/lib/<domain>/` (whatsapp, ai, automations, flows, contacts, inbox, pipelines, webhooks, api-keys…) | Keep `src/lib/<domain>` as the module boundary (no mass move to `src/modules`); add `src/lib/core/` for tenancy, permissions, events, jobs, audit, entitlements |
| Infra | Supabase clients in `src/lib/supabase`, three duplicated service-role factories (`lib/flows|automations|ai/admin-client.ts`) | Single `src/lib/core/db.ts` service-role factory that **requires** a tenant context argument for engine code paths |
| Providers | Meta in `src/lib/whatsapp`, AI providers in `src/lib/ai/providers` | `src/lib/providers/{ai,messaging,payments,email,calendar}` adapters behind interfaces |

Rationale for not imposing `src/modules/`: the existing `src/lib/<domain>` structure already gives clear boundaries with co-located tests; moving ~96k lines would create churn without behavioural benefit.

## 3. Request flow (target)

```
client ─► route handler ─► withContext(): session/API key ─► workspace membership ─► permission
        ─► domain service (typed ctx: {orgId, workspaceId, actor, permissions, correlationId})
        ─► Postgres (transaction) + outbox row ─► 200
worker ◄─ job queue ◄─ outbox  (retries, backoff, DLQ, idempotency key, tenant ctx re-established)
```

## 4. Durable background work

Needs (VERIFIED from code): webhook processing (`src/app/api/whatsapp/webhook/route.ts`), broadcasts (`use-broadcast-sending.ts`, `broadcast-core.ts`), automation waits (`/api/automations/cron`), flow timeouts (`/api/flows/cron`), AI auto-reply, KB reindex, outbound webhook delivery.

Recommendation depends on hosting (Decision D-01):

| Option | Fits | Pros | Cons |
|---|---|---|---|
| **A. Postgres queue (Graphile Worker or pg-boss) on Supabase + worker process on Railway/Fly/Render/Docker** | Hosting with long-running processes | No new datastore; enqueue in the **same transaction** as the inbound message (true outbox); `SKIP LOCKED` claims; easy local dev | Must run and monitor a worker; DB load grows with queue volume |
| B. Vercel Queues / Workflow | Vercel hosting | Managed, durable, no worker to run | Ties runtime to Vercel; enqueue not transactional with Supabase writes (needs outbox relay) |
| C. Redis + BullMQ | Any host with Redis | Mature, fast | New datastore to secure/back up; not transactional with Postgres |

**Recommended: A** — it keeps Supabase as the single system of record and closes the "lost after-ack work" hole by construction. Hostinger shared Node hosting (upstream's recommendation) is unlikely to run a persistent worker; confirm before choosing.

## 5. Cross-cutting foundations to add

- `audit_logs` (append-only) + `recordAudit(ctx, action, target, metadata)`.
- Typed domain events (`conversation.message_received`, `contact.created`, `deal.stage_changed`, …) emitted via the outbox; reused by automations, outbound webhooks, analytics and metering.
- Shared rate limiter backed by Postgres or Redis (replacing the in-process Map in `src/lib/rate-limit.ts`, whose call sites need no change).
- Structured logger with correlation id + redaction; Sentry for errors.
- Config validation at startup (fail fast on missing `ENCRYPTION_KEY`, etc.).
- Keyring for encryption (`key_id` prefix on ciphertext) to allow rotation.

## 6. Provider adapters

- **AI**: introduce an `AiProvider` interface (`generate`, `generateStructured`, `callTools`, `embed`, `countUsage`) and wrap the three existing providers; add Gemini first-class. See `AI_WORKFORCE_SPECIFICATION.md`.
- **Messaging**: wrap `src/lib/whatsapp/meta-api.ts` behind a channel adapter so Instagram/Messenger/email can follow the same inbox contract.
- **Payments/billing**: separate *platform billing* (RelayOS charging customers — owner-selected provider Bachs behind a billing adapter) from *merchant payments* (customers charging their customers — Stripe/Paystack/Flutterwave adapters, Phase 7).

## 7. Things to fix in the platform layer early

- `src/middleware.ts` → `src/proxy.ts` (Next 16 deprecation, build warning).
- Vitest alias `new URL().pathname` → `fileURLToPath` (breaks tests on Windows/paths with spaces).
- Add `server-only` imports to server modules (today the boundary relies on `next/headers` import errors).
