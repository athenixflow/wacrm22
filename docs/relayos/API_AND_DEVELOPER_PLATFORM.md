# RelayOS — API and Developer Platform (repository-specific)

## 1. Current state (VERIFIED)

**API keys** (mig 026; `src/lib/api-keys/*`): `wacrm_live_` + base64url(32 random bytes); unsalted SHA-256 (fine for full-entropy keys); shown once; 7 exact-match scopes (`messages:send|read`, `contacts:read|write`, `conversations:read`, `broadcasts:send`, `webhooks:manage`); optional expiry ≤365 d; soft revoke; `last_used_at`; admin-only creation; account-scoped.

**Auth path** (`src/lib/auth/api-context.ts requireApiKey`): hash → lookup via service role → per-key rate limit → scope check → returns service-role client + `accountId`. All 14 `/api/v1` handlers filter by `ctx.accountId` — **no IDOR found**.

**Conventions** (`src/lib/api/v1/respond.ts`, `pagination.ts`): `{data}` / `{error:{code,message}}`; foreign ids → 404; keyset cursor on `(created_at,id)` validated before use; limit ≤100.

**Outbound webhooks** (mig 028; `src/lib/webhooks/*`): events `message.received`, `message.status_updated`, `conversation.created`; `X-Wacrm-Signature: t=…,v1=HMAC-SHA256(secret, "t.body")`; secret `whsec_…` encrypted at rest; SSRF check at delivery (comprehensive IP classes, manual redirects); single attempt, 5 s timeout, in `after()`; auto-disable after 15 consecutive failures.

**MCP**: see `INTEGRATIONS_AND_MCP.md §4`.

**Docs**: `docs/public-api.md`, `docs/mcp.md`. No OpenAPI.

## 2. Gaps and fixes

| Gap | Fix | Phase |
|---|---|---|
| Rate limit in process memory | Shared limiter (Postgres/Redis); add pre-auth per-IP limit | 1–2 |
| Keys scoped to account only | Workspace-scoped keys (account = workspace, so mostly naming) + org-level keys for admin APIs; `test`/`live` environments; optional IP allowlist | 9 |
| Coarse scopes; `broadcasts:read` missing | Resource:action scopes mirroring the permission model (`deals:write`, `broadcasts:read`, …); key scopes capped by creator's permissions at creation | 9 |
| Keys survive creator removal | Policy decision (D-08): revoke or re-own on member removal; show creator in UI | 1 |
| Viewers can read `key_hash` | Column grant / view excluding `key_hash` | 1 |
| No idempotency keys | `Idempotency-Key` header for POST `/messages`, `/broadcasts`, `/contacts`; store response 24 h | 9 |
| Webhooks: no retries/log/DLQ, no rotation, DNS-rebinding window, any port | Delivery jobs with exponential backoff (e.g. 8 attempts / 24 h), `webhook_deliveries` log, manual replay, secret rotation with dual-signing window, IP pinning at connect time, port allowlist (443/8443) | 9 (delivery infra in 6) |
| Contradictory delivery-guarantee docs | Document at-least-once + `id` dedup | 9 |
| No OpenAPI | Generate OpenAPI 3.1 from route schemas (introduce zod validation per route); publish docs | 9 |
| No API usage metering/audit | Emit usage events per request class; audit write calls | 2 / 9 |

## 3. Compatibility

Existing `wacrm_live_` keys and `X-Wacrm-Signature` must keep working through a deprecation window if any external consumer exists (D-07). Recommended: accept both prefixes; send both headers during transition; new keys use `relay_live_`.

## 4. Principles going forward

Public `/api/v1` and MCP call the **same domain services** the dashboard uses; no parallel authorization; every handler: validate (zod) → authorize (scope + permission) → service → audit → envelope.
