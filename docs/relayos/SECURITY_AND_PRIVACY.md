# RelayOS — Security and Privacy (repository-specific)

## 1. Existing controls worth preserving (VERIFIED)

- RLS on every public table; membership helper `is_account_member` (mig 017); privilege-column triggers on `profiles`/`accounts` (mig 034/047/055, fixes GHSA-fg5p-2qc3-jmxr); SECURITY DEFINER RPCs with row locks and `REVOKE … FROM PUBLIC` (mig 044 hardened internal definers).
- AES-256-GCM for provider tokens, AI keys and webhook secrets.
- Meta webhook HMAC with constant-time compare, multi-secret, fail-closed, body cap.
- Hashed API keys and invitation tokens; invitation peek/redeem rate-limited.
- SSRF classifier for outbound URLs (`src/lib/webhooks/ssrf.ts`) with manual redirects.
- Security headers (HSTS, frame DENY, nosniff, permissions policy); `Cache-Control: no-store` on `/api/*`.
- Service-role key server-only; `NEXT_PUBLIC_*` limited to URL/anon key/site URL/locale.
- Unknown errors collapsed to generic 500 (`toErrorResponse`).

## 2. Findings (severity → fix)

| ID | Finding | Evidence | Severity | Fix |
|---|---|---|---|---|
| S1 | Customer media in **public** buckets | mig 023/039 `chat-media public=TRUE`; mig 016 `flow-media` | High | **Fixed in phase 0.5 (code) — migration 062 pending owner D-09:** authenticated `/api/storage` proxy + signed URLs for Meta/API; stored URLs converted at the edge (no backfill). `avatars` intentionally stays public |
| S2 | Non-durable webhook processing; one bad tenant token aborts batch | `webhook/route.ts:282, :399` | High | try/catch per entry now; outbox + worker in Phase 1/6 |
| S3 | No DB-level isolation tests | mig 034 header | High | **Fixed in phase 0.5:** pgTAP suite (30 assertions) in CI against real Supabase |
| S17 | No explicit table grants — app depends on platform default privileges that new Supabase projects (from 2026-05-30) no longer apply | all migrations; found by the S3 suite | High (availability) | **Fixed:** migration 063 grants derived from RLS policies; anon gets none |
| S4 | Browser queries rely on RLS-only scoping (breaks with multi-membership) | e.g. `contacts/page.tsx`, `conversation-list.tsx` | High (latent) | Explicit workspace filters before enabling multi-membership |
| S5 | No consent/opt-out handling for broadcasts | no matches in src/migrations | High (compliance) | Consent records, STOP handling, suppression lists (Phase 3/8) |
| S6 | Non-tenant-scoped status updates (templates, broadcast recipients) | `template-webhook.ts:170`; `broadcast-recipient-webhook.ts` | Medium | Add account filter |
| S7 | No cross-tenant FK constraints; engine ids unchecked | mig 001/017; `automations/engine.ts create_deal` | Medium | Composite FKs + service validation |
| S8 | In-memory rate limiting | `src/lib/rate-limit.ts:49` | Medium | Shared store |
| S9 | Ciphertext/hash readable by all members | `ai_configs_select`, `whatsapp_config_select`, `api_keys_select` | **Low** (re-assessed in phase 0.5: only AES-256-GCM ciphertext under a server-only key, and non-replayable SHA-256 key hashes) | Column grants/views — **deferred to Phase 1A**: ~12 server routes read `access_token` with the caller's RLS session (agents sending), so the reads must move to service-role services first |
| S6 | ~~Template / broadcast-recipient status updates not tenant-scoped~~ | — | **Fixed in phase 0.5** | — |
| S2a | ~~One undecryptable token aborts the whole webhook batch~~ | — | **Fixed in phase 0.5** (durability itself still Phase 1B) | — |
| S10 | Single encryption key, no rotation | `encryption.ts` | Medium | Keyring with key ids; rotation job |
| S11 | Outbound DNS-rebinding window; any port | `ssrf.ts`, `deliver.ts`, `openai-compatible.ts` | Medium | Resolve once and pin IP (custom agent/dispatcher); port allowlist |
| S12 | Automation webhook header secrets in plaintext `step_config` | `automation_steps.step_config` | Medium | Encrypted connection references |
| S13 | No audit log; no error monitoring; `console` logs may contain PII | — | Medium | `audit_logs`, Sentry, redacting logger |
| S14 | CSP report-only with `unsafe-inline`/`unsafe-eval` | `next.config.ts` | Low | **Phase 0.5:** production drops `unsafe-eval`, adds `object-src 'none'`, reports collected at `/api/csp-report` → `csp.violation` logs. Remaining: nonce-based CSP (requires dynamic rendering) and switching to enforce — Phase 10 |
| S15 | MCP allows `http://` base URL | `mcp-server/src/config.ts` | Low | https except localhost |
| S16 | Keys survive member removal | `api_keys.created_by ON DELETE SET NULL` | Low | Policy decision D-08 |

## 2a. Secret-exposure review (phase 0.5, 2026-12-06)

| Exposure | Who could exploit it | Verdict | Action |
|---|---|---|---|
| Customer media in public buckets (`chat-media`, `flow-media`) | **Anyone holding a URL, unauthenticated** | **Exploitable** | Fixed: authenticated `/api/storage` proxy plus account-scoped signed URLs (signing refuses other accounts' objects); migration 062 makes the buckets private and is applied after deploy once D-09 is confirmed |
| Encrypted tokens/keys readable by all members (`whatsapp_config`, `ai_configs`, `webhook_endpoints.secret`) | Members of the same account | Not exploitable: AES-256-GCM ciphertext, key server-only | Column-permission redesign in Phase 1A (owner decision) |
| `api_keys.key_hash` readable by viewers | Members of the same account | Not exploitable (SHA-256 of 256-bit random keys) | Phase 1A |
| Webhook destination URLs readable by viewers (`automation_steps.step_config.url`, `webhook_endpoints.url`); Zapier/Make-style URLs act as credentials | **Viewers in the same account** | Low: intra-tenant only, requires an authenticated member | Phase 1A: restrict to `agent+`/`admin` with the permission model. Custom webhook *headers* (plaintext in `step_config`) cannot be set from the UI, only via the API |
| Invite tokens in telemetry (paths like `/join/<token>`) | Anyone with log/Sentry access | Fixed preventively | URL templating in logs, CSP reports and Sentry |

## 3. Requirements for new work

Every new route: zod validation, `withContext` authorization, workspace-scoped queries, audit on security-relevant actions. Every job: carries workspace id + correlation id + idempotency key; re-establishes context. Every outbound call: timeout, SSRF check for user-supplied URLs, redaction in logs. AI: secrets never in prompts; retrieved/customer content treated as untrusted; tool calls authorised server-side; high-impact tools gated by approval.

## 4. Privacy readiness

Data inventory (contacts, messages, media, embeddings, logs); retention settings per workspace; export (contacts, conversations, deals) and deletion including derived data (chunks/embeddings, mirrored media, usage logs); DPA/sub-processor list (Supabase, Meta, Google Gemini, hosting, Sentry). No compliance claims (GDPR, SOC 2, etc.) until formally assessed.

## 5. Security test plan (to add)

Cross-tenant read/write (DB + API + storage + realtime); role escalation; revoked membership/API key; webhook bad signature + replay; duplicate payment events (Phase 7); prompt-injection attempts to trigger ungranted tools; SSRF (private IPs, redirects, rebinding); rate-limit across two instances.
