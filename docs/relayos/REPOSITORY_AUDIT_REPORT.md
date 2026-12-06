# RelayOS — Phase 0 Repository Audit Report

**Status:** Draft for owner review. No production code, schema or configuration was changed during this audit.
**Audit date:** 2026-12-06
**Audited tree:** `wacrm22-main/` (a ZIP export — **not a git checkout**; see §1)
**Upstream:** WACRM `0.8.x` by Arnas Donauskas, MIT licence (`LICENSE`, `package.json`)

Status legend used throughout: **VERIFIED** (read in code/migrations, or observed running) · **PARTIAL** · **ABSENT** · **UNCERTAIN** (needs runtime credentials, a live database, or an owner decision).

---

## 1. Repository integrity

| Item | Finding | Status |
|---|---|---|
| Fork vs upstream | Audit ran on a ZIP export (`wacrm22-main`, no `.git`). Fork confirmed afterwards: `https://github.com/athenixflow/wacrm22.git`, `main` at `97f74e0` ("Merge pull request #776 …"). A recursive diff (ignoring CRLF line endings) found the ZIP **identical** to that commit apart from the audit's own additions. `package.json` still points at `github.com/ArnasDon/wacrm`. | VERIFIED (resolved D-00) |
| Licence | MIT, copyright Arnas Donauskas. Notice must be preserved in any redistribution. | VERIFIED |
| Package manager | npm (`packageManager: npm@10.9.9`), `package-lock.json` present, Node `>=22.12.0`. | VERIFIED |
| CI | `.github/workflows/ci.yml` (lint → typecheck → test → build on Node 22); `migrations.yml` replays every migration on a clean Supabase CLI Postgres 17 and runs `supabase/ci/verify-schema.sql`. | VERIFIED |
| Deployment | `Dockerfile` (standalone output, non-root user), `docker-compose.yml`, upstream README recommends Hostinger managed Node (with referral links). No Vercel/Railway config. | VERIFIED |
| Upstream branding | README, `package.json`, MCP package (`wacrm-mcp`), API key prefix `wacrm_live_`, webhook header `X-Wacrm-Signature`, Hostinger referral links. | VERIFIED — rebrand needed; key/header prefixes need a compatibility decision (Q-07). |

## 2. Build baseline (run locally, 2026-12-06, Windows 10, Node 24.22.1, npm 11.19.1)

Placeholder env identical to CI (`NEXT_PUBLIC_SUPABASE_URL=https://ci.example.supabase.co`, dummy anon key, zero `ENCRYPTION_KEY`, dummy `META_APP_SECRET`). No real credentials were used.

| Check | Command | Result |
|---|---|---|
| Install | `npm ci --no-audit --no-fund` | ✅ exit 0. npm 11 warned that install scripts for `@parcel/watcher`, `@swc/core`, `unrs-resolver` were not approved (did not affect later steps). |
| Lint | `npx eslint` | ✅ exit 0 — **0 errors, 40 warnings** (e.g. unused var in `src/middleware.ts:16`). |
| Typecheck | `npx tsc --noEmit` | ✅ exit 0. |
| Tests | `npx vitest run` | ⚠️ **64 of 160 files failed to load** on this machine; all 964 tests that loaded passed. Root cause: `vitest.config.ts` builds the `@app-messages` alias with `new URL(...).pathname`, which on Windows yields `/C:/.../Business%20CRM/...` (leading slash + URL-encoded space). **Environment defect, not a code defect.** Re-run with an identical config using `fileURLToPath(...)` (temporary file, deleted afterwards): **160/160 files, 1,728/1,728 tests passed.** |
| Build | `npx next build` | ✅ exit 0. Warning: *"The `middleware` file convention is deprecated. Please use `proxy` instead"* (`src/middleware.ts`). |

Pre-existing issues to fix early (small, safe): the Windows-unsafe Vitest alias; the `middleware → proxy` rename (Next 16.3.8); lint warnings.

## 3. Stack (verified from `package.json`)

Next.js **16.3.8** (App Router, Turbopack, `output: "standalone"`), React **19.2.4**, TypeScript **6** (`strict: true`), Tailwind **4**, shadcn/ui on `@base-ui/react`, `@supabase/ssr` 0.12 + `@supabase/supabase-js` 2.119, `next-intl` 4 (en/es/ko/pt, build-time locale), `@xyflow/react` (flow builder), `recharts`/Tremor (charts), Vitest **5**. Separate package `mcp-server/` (stdio MCP server, `@modelcontextprotocol/sdk`).

Scale: ~95.8k lines of TS/TSX under `src/`, 56 API route handlers, 21 pages, 160 test files, 58 SQL migrations (7.4k lines; numbers 050 and 056 are unused gaps — harmless).

**Absent from the stack:** queue/worker, Redis, error monitoring (Sentry), product analytics, structured logging, billing/payments, email sending (beyond Supabase Auth emails), Gemini.

## 4. Architecture as built

```
Browser ──(Supabase JS, RLS)────────────────────────────► Postgres   (48 client files query tables directly)
Browser ──► Next route handlers (src/app/api/**) ──► SSR client (RLS as user)   ─► Postgres
                                                 └─► service-role client (bypasses RLS) ─► Postgres
Meta ──► /api/whatsapp/webhook ──200──► after(): process inline (flows → automations → AI reply → outbound webhooks)
External cron ──► /api/automations/cron, /api/flows/cron   (nothing in repo schedules these)
API clients / MCP ──► /api/v1/** (API key → service-role client, manual account_id filters)
```

Key patterns (VERIFIED):
- **Tenant context:** `getCurrentAccount()` / `requireRole(min)` in `src/lib/auth/account.ts` resolve `profiles.account_id` + `account_role` from the session. API-key path: `requireApiKey()` in `src/lib/auth/api-context.ts`.
- **Roles:** flat ordinal `owner > admin > agent > viewer` mirrored in TS (`src/lib/auth/roles.ts`) and SQL (`is_account_member()`, migration 017). No granular permissions.
- **Service-role usage:** 27 files (webhook, automation/flow engines, AI auto-reply, API-key path, several dashboard routes). Each must filter by `account_id` manually.
- **Client-side data access:** 48 files import the browser Supabase client; several list queries apply **no `account_id` filter** and rely entirely on RLS (e.g. `src/app/(dashboard)/contacts/page.tsx`, `src/components/inbox/conversation-list.tsx`, `src/components/inbox/message-thread.tsx`, `src/components/pipelines/pipeline-settings.tsx`). Safe today because a user belongs to exactly one account; **unsafe the moment a user can belong to several workspaces** (data would merge across workspaces in the UI).

## 5. Domain-by-domain findings

### 5.1 Identity, tenancy and permissions

| Aspect | Evidence | Status |
|---|---|---|
| Tenant unit | `accounts` table (mig 017). Every parent table carries `account_id NOT NULL` + index (mig 017 lines 176–309). | VERIFIED |
| Membership | **Single membership**: `profiles.account_id` + `profiles.account_role` (mig 017). `redeem_invitation` refuses users already in a shared account or whose personal account has data (mig 047 `redeem_invitation`). | VERIFIED — **core conflict** with RelayOS multi-org/multi-workspace and agency use-cases. |
| RLS helper | `is_account_member(account_id, min_role)` SECURITY DEFINER, reads `profiles` (mig 017). Used by essentially every policy. | VERIFIED |
| Privilege-column guard | `enforce_profile_privilege_columns` trigger blocks `authenticated` from changing `account_id`/`account_role` (mig 034, extended to INSERT in 055) — fixes advisory GHSA-fg5p-2qc3-jmxr. | VERIFIED |
| Member RPCs | `set_member_role`, `remove_account_member`, `transfer_account_ownership`, `redeem_invitation` — SECURITY DEFINER, row-locked, role-checked (mig 047). | VERIFIED |
| Invitations | Link-based, SHA-256 token hash, expiry, role ≠ owner (mig 017/019). | VERIFIED |
| Organisations / workspaces | — | **ABSENT** |
| Granular permissions (`contacts.write`, …) | — | **ABSENT** |
| Platform staff / admin | `profiles.role` legacy column, unused. | **ABSENT** |
| Audit log | Only domain-specific logs (automation_logs, flow_run_events, ai_usage_log). | **ABSENT** |
| MFA | Not configured in repo (Supabase Auth dashboard setting). | UNCERTAIN |
| DB-level tenant isolation tests | Mig 034 header: *"no automated SQL test harness exists in this repo"*. All tests mock Supabase. | **ABSENT** — highest-priority test gap. |
| Cross-tenant FK guard | No composite `(id, account_id)` FKs. Only the conversation assignee is membership-checked (mig 055 `enforce_conversation_assignee_membership`). E.g. `deals.contact_id`, `deals.stage_id`, `contact_tags.tag_id` can reference another tenant's UUID if a code path lets it through; automation `create_deal` does not verify pipeline/stage ownership. | **PARTIAL** — medium risk (UUIDs unguessable, but defence-in-depth missing). |

### 5.2 WhatsApp channel (detail in `INTEGRATIONS_AND_MCP.md`)

Strengths (VERIFIED): HMAC-SHA256 webhook verification over the raw body with multiple app secrets and constant-time compare (`src/lib/whatsapp/webhook-signature.ts`); 4 MB body cap; inbound dedup on `(conversation_id, message_id)` (mig 037); forward-only status machine with early-status parking (`pending_message_statuses`, mig 054); BSUID/username senders (mig 040); conversation/contact dedup (mig 022, 036); template sync/submit; interactive messages; reactions; media mirroring; broadcast leases/resume (mig 037/038); 36 test files.

Gaps and risks:
- **Onboarding is manual token paste**; no Meta Embedded Signup (`src/app/api/whatsapp/config/route.ts`). Incompatible with "platform operator owns one Meta app, customers connect their own WABA". **ABSENT**
- **One number per account** (`whatsapp_config_account_id_key UNIQUE(account_id)`, mig 017; `.single()` lookups everywhere). **ABSENT** multi-number.
- **Webhook processing is not durable**: 200 is returned, then work runs in `after()` with `maxDuration = 60` (`src/app/api/whatsapp/webhook/route.ts:282`). Failures are only logged; Meta will not retry; because inbound dedup has already stored the message, any lost automation/flow/AI work is unrecoverable. **High.**
- `decrypt(config.access_token)` at `webhook/route.ts:399` has no try/catch — one tenant with an undecryptable token aborts the rest of that delivery batch. **High** in multi-tenant.
- **`chat-media` bucket is public** (`public = TRUE`, mig 023/039). Mig 043's SELECT policy does not protect `/object/public/…` URLs. Customer documents and mirrored inbound media are reachable by anyone holding the URL; no signed URLs anywhere. **High (privacy).**
- Template status webhook updates `message_templates` by `meta_template_id` only, with no account scope (`src/lib/whatsapp/template-webhook.ts:170`); broadcast-recipient status updates match by wamid only. **Medium.**
- No 24-hour-window check, no fetch timeouts on Meta calls (`src/lib/whatsapp/meta-api.ts`), no 429/5xx retry, no token-expiry detection or automatic disconnect, DELETE does not unsubscribe the app. **Medium.**
- **Broadcasts are paced by the browser tab** (`src/hooks/use-broadcast-sending.ts`, batches of 10 to `/api/whatsapp/broadcast`); v1 API sends up to 1,000 recipients sequentially within 60 s. No Meta tier awareness, **no opt-in/opt-out/consent handling.** **High** (reliability + compliance).
- Webhook GET verify handshake decrypts every tenant's verify token (`webhook/route.ts:176-203`) — O(tenants) and meaningless with one operator app.
- Instagram / Messenger / email / Telegram channels: **ABSENT.**

### 5.3 CRM and sales

VERIFIED: contacts (tags, custom fields, notes, CSV import, phone dedup mig 022), conversations (assignment, status, unread, notes, quick replies mig 035), pipelines/stages/deals with Kanban (mig 001/002), default currency (mig 021), notifications (mig 027), presence (mig 024), dashboard overview RPC (mig 059).
**ABSENT:** companies/organisations-as-customers, tasks/activities, lifecycle stages, unified customer timeline, deal activity history, export.

### 5.4 AI (detail in `AI_WORKFORCE_SPECIFICATION.md`)

VERIFIED: BYO-key AI reply assistant — providers `openai`, `anthropic`, `openai_compatible` selected by a `switch` in `src/lib/ai/generate.ts`; AES-256-GCM encrypted keys; SSRF guard for custom base URLs; knowledge base with paragraph chunking, OpenAI `text-embedding-3-small` (1536-d pgvector, HNSW) + FTS hybrid retrieval filtered by `account_id`; auto-reply with per-conversation cap, atomic slot claim (`claim_ai_reply_slot`), handoff via `[[HANDOFF]]` sentinel; token usage log (mig 033).
**ABSENT:** Gemini, multiple agents, versioning, tool/function calling, structured output, streaming, approvals, execution traces, memory governance, cost accounting, durable execution.
Risks: any member can read encrypted key ciphertext (`ai_configs_select`, mig 029); embeddings hard-wired to OpenAI/1536-d; any active keyword automation silences auto-reply account-wide (`src/lib/ai/auto-reply.ts:75`); no KB size limits; HNSW post-filter recall for small tenants (UNCERTAIN).

### 5.5 Automation (detail in `AUTOMATION_ENGINE_SPECIFICATION.md`)

Two engines: **Automations** (trigger → step tree, mig 006) and **Flows** (conversational node graph, mig 010, marked beta). Both run inline in the webhook `after()`; waits are rows drained by externally scheduled cron routes (secret compared with `timingSafeEqual`). No retries, backoff, dead-letter, per-step idempotency, versioning, or per-tenant fairness. Edits mutate live definitions; automation step replacement is non-transactional (`src/lib/automations/steps-tree.ts`). Dead features: `time_based`, `conversation_assigned` triggers; flow `manual` trigger; `http_fetch` node. No arbitrary code execution (VERIFIED). `send_webhook` has SSRF protection but stores header secrets in plaintext `step_config`.

### 5.6 Public API, outbound webhooks, MCP (detail in `API_AND_DEVELOPER_PLATFORM.md`)

VERIFIED solid foundation: hashed, scoped, expiring, revocable API keys (mig 026); every `/api/v1` route filters by the key's account (no IDOR found across 14 handlers); consistent error envelope; keyset pagination; Stripe-style signed outbound webhooks with constant-time verify; SSRF guard at delivery; stdio MCP server that calls the REST API with read-only default.
Gaps: in-memory rate limiter (`src/lib/rate-limit.ts:49` — ineffective across instances); single-attempt webhook delivery with no log/retry/DLQ; no idempotency keys; no OpenAPI; no hosted/OAuth MCP; viewers can read `key_hash`; keys survive their creator's removal.

### 5.7 Billing, commerce, marketing consent, bookings, analytics, admin

All **ABSENT** except the dashboard overview analytics (mig 059) and broadcast delivery metrics.

### 5.8 Security & operations

| Area | Finding | Status |
|---|---|---|
| Secrets in client | Only `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY/SITE_URL/APP_LOCALE` are public; service-role key server-only. | VERIFIED |
| Encryption | Single `ENCRYPTION_KEY` (AES-256-GCM, legacy CBC decrypt) for WhatsApp tokens, AI keys and webhook secrets; no key versioning/rotation. | PARTIAL |
| Headers | HSTS, nosniff, frame DENY, referrer, permissions policy enforced; CSP **report-only** with `unsafe-inline`/`unsafe-eval` (`next.config.ts`). | PARTIAL |
| Rate limiting | In-process Map. | PARTIAL (single-instance only) |
| Logging | `console.*` only; no correlation IDs, no PII redaction policy, no error monitoring. | ABSENT |
| Backups / restore | Delegated to Supabase plan; nothing documented in repo. | UNCERTAIN |
| Dependency scanning | `dependabot.yml` present; `overrides` pin patched transitive deps. No secret scanning / SAST in CI. | PARTIAL |
| Cron scheduling | Nothing in repo schedules `/api/*/cron`. | ABSENT |

## 6. Prioritised risk register

| # | Risk | Severity | Phase to fix |
|---|---|---|---|
| R1 | Single-membership tenancy (`profiles.account_id`) blocks orgs/workspaces/agencies; client queries rely on RLS-only scoping | **Critical (architectural)** | 1 |
| R2 | Public `chat-media` bucket exposes customer media | **High** | 1 (quick fix) |
| R3 | Non-durable webhook processing → silent permanent loss of automation/flow/AI work | **High** | 1 (outbox) / 6 |
| R4 | Webhook `decrypt` without try/catch aborts other tenants' events | **High** | 1 (quick fix) |
| R5 | Browser-driven broadcasts; no consent/opt-out | **High** | 3 / 8 |
| R6 | Manual WhatsApp token onboarding incompatible with operator-owned Meta app | **High (launch blocker)** | 3 |
| R7 | No DB-level tenant isolation test harness | **High** | 1 |
| R8 | In-memory rate limiting | Medium | 1–2 |
| R9 | Non-tenant-scoped template / broadcast-recipient status updates | Medium | 1 (quick fix) |
| R10 | No cross-tenant FK constraints; automation `create_deal`/assign ids unchecked | Medium | 1 |
| R11 | Live-mutable workflows, no retries/idempotency, duplicate sends on requeue | Medium | 6 |
| R12 | Single encryption key, no rotation; members can read ciphertext columns | Medium | 2 |
| R13 | No observability / audit log | Medium | 1–2 (foundation) |
| R14 | CSP report-only with unsafe-inline/eval | Low | 10 |

## 7. What should NOT be changed until approved

- Any migration that alters `accounts`, `profiles`, RLS helpers or tenant columns.
- Renaming `account_id` columns (see recommendation: keep them, reinterpret as workspace).
- Replacing the WhatsApp integration (recommendation: extend it).
- Removing either automation engine before a unified runtime reaches parity.
- Changing the API key prefix or webhook header names (breaks existing integrations).
- Selecting a queue technology before the hosting decision (Q-01).

See `IMPLEMENTATION_ROADMAP.md` for the phased plan and `DECISIONS_AND_OPEN_QUESTIONS.md` for owner decisions.
