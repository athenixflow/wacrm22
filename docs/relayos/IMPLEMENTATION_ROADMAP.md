# RelayOS — Implementation Roadmap (post-audit)

Estimates are **engineer-weeks for one senior full-stack engineer working with AI assistance**, as planning ranges, not commitments. Add 20–30 % for review, QA and owner feedback cycles. Parallel engineers shorten calendar time only where phases are independent.

## Changes to the original phase order (and why)

1. **New Phase 0.5 — Stabilise & secure the fork.** Several high-severity findings (public media bucket, webhook batch abort, unscoped status updates) are small fixes and should not wait for the tenancy rebuild.
2. **Durable jobs move from Phase 6 to Phase 1B.** Webhooks, broadcasts, AI auto-reply and outbound webhooks all depend on it; building AI Workforce (Phase 4–5) on `after()` would repeat today's data-loss risk.
3. **Commerce (7) and Marketing/Bookings (8) are post-MVP**, per the PRD's own MVP list. Broadcast consent/opt-out is pulled into Phase 3 because it is a compliance prerequisite for any WhatsApp marketing.

## Phases

| Phase | Scope | Depends on | Est. (eng-wks) | Key risks |
|---|---|---|---|---|
| **0.5 Stabilise** | Real git fork + branch protection; Vitest Windows alias fix; `middleware→proxy`; rebrand (keep MIT notice); private media buckets + signed URLs; per-entry try/catch in webhook; account-scope template/broadcast-recipient status updates; restrict ciphertext/hash columns; **DB isolation test harness** (local Supabase in CI); shared rate limiter; Sentry + structured logger; `.env` validation | Owner: fork URL, Supabase staging project | 2–3 | Signed-URL migration of existing message `media_url`s |
| **1A SaaS foundation (tenancy)** | organisations, organisation/workspace members, account→workspace mapping, backfill, `is_account_member` re-pointed, multi-membership invitations, workspace switcher + URL-scoped routes, explicit workspace filters in all 48 client files, permission model (role defaults + capabilities), `audit_logs`, platform-staff flag, composite FKs | 0.5 | 4–6 | Missed client query → cross-workspace UI leak (mitigated by harness + checklist + flag) |
| **1B Durable jobs** | Postgres job queue + worker process, transactional outbox from webhook, idempotency keys, retries/backoff/DLQ, cron replacement (scheduled jobs), job health view; move webhook post-processing, AI auto-reply, outbound webhook delivery onto it | 0.5; hosting decision D-01 | 2–4 | Hosting must support a persistent worker |
| **2 Billing & entitlements** | Plans, subscriptions via the owner-selected provider (Bachs, behind an adapter; verification pending) at org level, entitlements service enforced server-side, `usage_events` ledger + aggregates, trials/upgrade/downgrade, limit UX | 1A, 1B | 3–5 | Pricing model undecided (D-04) |
| **3 Communication & CRM** | Meta Embedded Signup + platform verify token, channel_connections with multi-number, token health job, 24 h window + error mapping + timeouts, worker-based broadcasts with tier-aware throttling, consent/opt-out/suppression, companies, tasks/activities, customer timeline, lifecycle stages, export | 1A, 1B; Meta Tech Provider approval (D-06) | 6–9 | Meta review lead time |
| **4 Gemini & AI foundation** | `AiProvider` interface, Gemini adapter (chat, structured, embeddings), agent registry + immutable versions (migrate `ai_configs`), platform key + metering into usage ledger, playground on versions | 1B, 2 | 3–5 | Embedding dimension migration/reindex |
| **5 Knowledge, memory, tools, approvals** | File ingestion with limits, per-agent KB scoping, tool registry with risk classes + server-side authorization, approval queue UI, execution traces, memory governance, eval suites | 4 | 4–6 | Prompt-injection hardening |
| **6 Unified workflow runtime** | Versioned workflows, merge automations + flows onto the job runtime, approval/AI/delay nodes, run monitoring, replay, migration of existing definitions with shadow mode | 1B, 5 (AI nodes) | 6–8 | Behavioural parity for existing customers |
| — **MVP launch gate** — | Phase 10 subset: platform admin essentials, backups/restore test, monitoring/alerts, privacy export/delete, legal pages, load test | 0.5–6 | 3–4 | — |
| 7 Commerce & payments | Catalogue, orders, inventory, payment links; Stripe/Paystack/Flutterwave merchant adapters; verified webhooks; reconciliation; refunds | 1B, 2, 3 | 6–8 | Merchant eligibility per market |
| 8 Marketing, bookings, analytics | Campaigns & segmentation on consent model, bookings + Google Calendar, central metric definitions & reports | 3, 6 | 6–10 | Calendar sync edge cases |
| 9 Developer platform | Workspace keys, granular scopes, idempotency keys, webhook delivery log/retries/rotation, OpenAPI, hosted OAuth MCP, Zapier/Make/n8n | 1A, 1B | 4–6 | MCP auth spec churn |
| 10 Enterprise & launch hardening | Feature flags, support tooling, nonce CSP, MFA enforcement for admins, perf & accessibility passes, docs | all | 4–6 | — |

**Totals:** MVP (0.5 → 6 + launch gate) ≈ **33–50 engineer-weeks**; full roadmap ≈ **53–80 engineer-weeks**.

## Acceptance criteria per phase (summary)

- **0.5**: all CI checks green on Windows and Linux; media objects unreachable via public URL; isolation harness runs ≥10 cross-tenant cases in CI.
- **1A**: user in 2 orgs × 2 workspaces sees only the active workspace in every screen, API and realtime channel; revocation immediate; existing single-account users unaffected (snapshot comparison); all 1,728 existing tests + new isolation suite pass.
- **1B**: kill worker mid-processing → no lost and no duplicated outbound messages; webhook ack < 1 s at p95; DLQ visible with diagnostics.
- **2**: entitlement checks enforced server-side (API returns 402/403 with code); usage ledger idempotent under duplicate events; billing-provider webhooks verified server-side + replay-safe.
- **3**: Embedded Signup end-to-end on a test WABA; opted-out contact never receives marketing template; broadcast survives closing the browser.
- **4–5**: agent tool call outside grants is refused and audited; approval-required tool waits for human decision; usage/cost attributed per org/workspace/agent.
- **6**: definition edit doesn't affect running runs; replay never re-sends confirmed steps.

## Phase 0.5 progress (branch `relayos/phase-0.5`)

| Item | Status |
|---|---|
| Fork cloned, verified identical to audited ZIP, working branch | ✅ Done |
| Vitest `@app-messages` alias (Windows/space-in-path) | ✅ Done — 160/160 files load on Windows |
| `middleware` → `proxy` (Next 16) + drop deprecated Edge runtime on `/icon` | ✅ Done — build has no warnings |
| Webhook: per-change / per-message isolation; undecryptable token no longer aborts the batch | ✅ Done (+4 tests, proven to fail on old code) |
| Template status/quality webhooks scoped to the WABA's accounts | ✅ Done (+4 tests) |
| Broadcast-recipient status scoped via `broadcasts!inner(account_id)` | ✅ Done (+3 tests) |
| Restrict ciphertext / `key_hash` columns from non-admins | ⏸ **Proposed deferral to Phase 1A — owner decision requested.** Restricting the columns requires every read of `access_token` / `verify_token` / `api_key` / `embeddings_api_key` made under a caller's session to move to service-role reads first. Inventory (2026-12-06): routes `whatsapp/config` (GET + POST), `whatsapp/config/verify-registration`, `whatsapp/health`, `whatsapp/media/[mediaId]`, `whatsapp/react`, `whatsapp/broadcast`, `whatsapp/templates/{submit,sync,[id]×2}`, `ai/test`, `ai/config`; shared functions fed a session client: `loadAiConfig` (ai/draft, ai/playground), `loadEmbeddingsKey` (3 knowledge routes), `sendMessageToConversation` (whatsapp/send), `createBroadcast`/`deliverBroadcast`; plus the browser settings form (`components/settings/whatsapp-config.tsx` selects `*` — needs a `has_verify_token` column). ≈16 code paths incl. the core send path and ~12 test files. Exposure is AES-256-GCM ciphertext (key server-only) and non-replayable key hashes → Low. Phase 1A moves these reads behind server services anyway; doing it there avoids doing it twice. |
| Private media buckets + signed URLs | ✅ Code done; migration 062 written and CI-replayed — **apply only after deploying this release and after D-09 is confirmed**. No backfill needed: stored URLs are converted at display (authenticated `/api/storage` proxy) and at send (signed URLs in `meta-api.ts`, template sample fetch, `/api/v1` listings) |
| DB tenant-isolation test harness | ✅ Done — `supabase/tests/tenant_isolation.test.sql` (pgTAP, 30 assertions acting as real `authenticated`/`anon` sessions) runs in CI on every migration change; **passing on real Supabase**. It immediately found the missing-grants defect fixed by migration 063 |
| Explicit API-role grants (migration 063) | ✅ Done — new Supabase projects (from 2026-05-30) no longer grant table privileges by default; without 063 a new staging/production project would deny every query. Grants derived from RLS policies; verified on PostgreSQL 17 and in CI |
| Shared rate limiter | ✅ Done — Postgres-backed (`rate_limit_hit`, migration 061), host-independent; memory fallback. Migration verified on PostgreSQL 17 (19 checks incl. concurrency); full Supabase replay pending CI |
| Structured logger + env validation | ✅ Done — JSON logs with correlation ids + key-based redaction (webhook adopted first); startup config check refuses to start a misconfigured production server (verified with `next start`) |
| Error monitoring (Sentry) | ✅ Done — `@sentry/nextjs` (server, edge, browser, global error page, request errors, logger-forwarded caught errors) + worker initialiser (`@sentry/node`) ready for 1B; dev/staging/production environments; strict scrubbing verified end to end. Owner: create project + set DSN env vars |
| Security headers / CSP review | ✅ Done — prod drops `unsafe-eval`, `object-src 'none'`, violation reports collected at `/api/csp-report`; enforcement + nonces stay Phase 10 |
| Rebrand | ⏳ Waiting on D-07 |

## Phase 1 proposal (for approval after this audit)

Detailed, ready-to-start breakdown (not started): **`PHASE_1_PLAN.md`**.

Start with **0.5** (2–3 weeks), then **1A and 1B in parallel tracks** if two engineers are available, otherwise 1A then 1B. Detailed task breakdown will be produced at the start of each phase per the delivery protocol.
