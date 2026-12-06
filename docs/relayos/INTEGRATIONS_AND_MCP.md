# RelayOS — Integrations and MCP (repository-specific)

Two separate concerns: **(A)** development MCP tools for Claude Code; **(B)** customer-facing integrations. This document covers B plus the RelayOS MCP server; A is at the end.

## 1. WhatsApp Cloud API — current state (VERIFIED unless noted)

| Area | Implementation | Assessment |
|---|---|---|
| Connect | Manual paste of `phone_number_id`, `waba_id`, access token, verify token, optional PIN (`src/app/api/whatsapp/config/route.ts`); verifies number, checks WABA pairing, registers, subscribes app — all with the tenant's token | Works for self-hosting; **not** for an operator-owned Meta app. Needs **Embedded Signup** (code exchange → business token) and Meta Tech Provider onboarding. |
| Credential storage | `whatsapp_config.access_token`/`verify_token` AES-256-GCM (`src/lib/whatsapp/encryption.ts`), single `ENCRYPTION_KEY`, legacy CBC upgrade-on-read | Good primitive; add key ids + rotation; restrict ciphertext SELECT to admins. |
| Webhook POST | Raw body ≤4 MB, HMAC-SHA256 vs one or many `META_APP_SECRET`s, constant-time, fail-closed (`webhook-signature.ts`, `webhook-body.ts`) | Strong. Keep. |
| Webhook GET | Decrypts every tenant's verify token until a match (`webhook/route.ts:176-203`) | Replace with one platform verify token (env) once Embedded Signup is used. |
| Routing | By `metadata.phone_number_id` (globally UNIQUE, mig 013); templates by `waba_id` | Good. Template status update not account-scoped (`template-webhook.ts:170`) — fix. |
| Idempotency | Inbound upsert on `(conversation_id, message_id)` (mig 037); status forward-only; early statuses parked (mig 054) | Good. |
| Durability | 200 then `after()`; errors only logged | **Gap** — move to transactional outbox + worker. Wrap per-tenant `decrypt` in try/catch now (`webhook/route.ts:399`). |
| Numbers per workspace | `UNIQUE(account_id)` (mig 017); `.single()` everywhere | Plan multi-number (channel_connections table) in Phase 3. |
| Sending | Text/media/interactive/template; variant retry on "recipient not allowed" | Add 24 h window check, Meta error mapping on sends, fetch timeouts, 429/5xx backoff. |
| Broadcasts | Browser-paced batches; resume route `after()` ≤1,000; v1 API sequential ≤1,000 in 60 s | Move to worker with Meta-tier-aware throttling; add consent/opt-out. |
| Media | Public `chat-media` bucket, links sent to Meta | Make private; signed short-lived URLs for Meta and the UI. |
| Token lifecycle | No expiry detection on sends, no refresh, no auto-disconnect, DELETE doesn't unsubscribe | Add health job: `debug_token`, error 190 → mark disconnected + notify; unsubscribe on disconnect. |
| Graph API version | Pinned `v21.0` (`meta-api.ts:17`) | Make configurable; verify current supported versions before launch. |
| Tests | 36 lib test files + webhook route (46 cases) | Strong; untested: broadcast route, resume, react, verify-registration, GET handshake. |

**Launch prerequisites outside the code (owner):** RelayOS Meta Business verification, Meta App with WhatsApp product, Tech Provider / Solution Partner status for Embedded Signup, app review for required permissions, privacy policy/terms URLs, production webhook URL. Lead time is weeks — start early (Decision D-06).

## 2. Integration framework (to build)

```
integration_providers (code registry): key, version, capabilities, auth_method, scopes, rate limits
integration_connections (workspace_id, provider, status, scopes_granted, credential_ref, expires_at,
                         sync_cursor, health, last_success_at, connected_by)
integration_credentials (encrypted, key_id)       -- never sent to browser or model
integration_sync_runs / integration_events (logs, retries, idempotency)
```

WhatsApp becomes the first `integration_connections` provider (wrapping, not replacing, `whatsapp_config`). Common lifecycle: connect (OAuth state/PKCE or credential) → verify → configure mapping → sync/webhook → monitor → disconnect (revoke + cleanup).

## 3. Integration priority (recommendation)

Launch: WhatsApp (harden), Gemini, Bachs (platform subscriptions, owner-selected; verification pending), Gmail/Google Workspace email channel, Google Calendar (bookings), outbound webhooks + REST + MCP.
Next: Instagram/Messenger (needs Meta review), Paystack/Flutterwave (merchant payments for African markets), Shopify/WooCommerce, Slack, Zapier/Make/n8n (via webhooks + API first), Telegram, Microsoft 365.

## 4. RelayOS MCP server

Today (VERIFIED): `mcp-server/` npm package `wacrm-mcp`, **stdio only**, authenticates with a static API key, calls `/api/v1`; tools: whoami, list/get contacts, list/get conversations, list_messages, get_broadcast (read); send_message, create/update_contact (write, behind `WACRM_ENABLE_WRITES`); send_broadcast (behind `WACRM_ENABLE_BROADCASTS`). Accepts `http://` base URL (should require https except localhost). No tests.

Target: keep the stdio package (rebranded) for local use **and** add a hosted Streamable-HTTP MCP endpoint inside the app (`/api/mcp`) with OAuth 2.1 (dynamic client registration per current MCP auth spec — verify at implementation), workspace-scoped tokens, same scopes and services as REST, audit per tool call, read-only default. No raw database tools.

## 5. Development MCP for Claude Code (category A)

Useful, least-privilege: GitHub (repo access to the fork), Supabase (**staging project only**, never production service-role), Context7 (docs), Playwright (E2E). Add Sentry later with read-only token. Verify provenance before installing; none are installed by this audit.
