# RelayOS — Phase 1 Plan (prepared, NOT started)

**Status:** Preparation only. No Phase 1 code or migrations exist. Implementation starts only after the owner explicitly approves Phase 1 and answers the gating decisions in §1.

Phase 1 has two tracks that can run in parallel:
- **1A — SaaS foundation:** organisations, workspaces, multiple memberships, permissions, audit log.
- **1B — Durable jobs:** a Postgres queue, a worker, and a transactional outbox for webhooks.

## 1. Gating decisions (owner)

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| D-01 | Hosting for web + **persistent worker** | Railway (or Fly/Render/Docker VPS) for web + worker; queue in Supabase Postgres (Graphile Worker or pg-boss). Hostinger shared Node can't run a worker | 1B |
| D-02 | Existing `accounts` become **workspaces**; keep `account_id` columns | Yes | 1A |
| D-03 | Active workspace in the URL (`/w/[slug]/…`) | Yes | 1A UI |
| D-07 | Backward compatibility for `wacrm_live_` keys, `X-Wacrm-Signature`, `wacrm-mcp` | Depends on existing users; a clean rebrand if none | Rebrand |
| D-08 | Revoke a removed member's API keys | Yes, and notify admins | 1A |
| D-09 | Production data status + staging project | See `SUPABASE_ENVIRONMENTS.md` | Any migration beyond CI |

## 2. Track 1A — SaaS foundation

**Data model (new migrations from 064; additive, idempotent, explicit GRANTs per CLAUDE.md, pgTAP cases for each)**
1. `064_organisations`: `organisations`, `organisation_members(organisation_id, user_id, role)`; `accounts.organisation_id` nullable.
2. `065_workspace_members`: `workspace_members(account_id → accounts, user_id, role account_role_enum, status)`, UNIQUE(account_id, user_id).
3. `066_backfill_orgs_members`: one organisation per account (owner = `accounts.owner_user_id`); workspace and organisation memberships from `profiles`; count checks inside the migration that abort on mismatch.
4. `067_org_not_null`: `accounts.organisation_id` set NOT NULL + FK (after verifying the backfill).
5. `068_membership_helper`: `is_account_member()` **body** reads `workspace_members` (same signature, so every existing policy keeps working); organisation admins inherit workspace access.
6. `069_member_rpcs_v2`: `set_member_role`, `remove_account_member`, `transfer_account_ownership`, `redeem_invitation` **dual-write** to `profiles` and `workspace_members`; `redeem_invitation` allows multiple memberships (behind a feature flag until step 10).
7. `070_audit_logs`: append-only `audit_logs` (no UPDATE/DELETE grants) + `record_audit()` definer RPC.
8. `071_permissions`: capability table + role defaults (`contacts.write`, `campaigns.send`, `members.manage`, `billing.manage`, …) and a `has_permission()` helper.
9. `072_secret_columns` (owner decision): column-level SELECT revokes on `access_token`, `verify_token`, `api_key`, `embeddings_api_key`, `key_hash`, after the ~16 reads listed in `IMPLEMENTATION_ROADMAP.md` move to service-role services; plus agent+ for webhook URLs; plus revoking `anon` table privileges on legacy projects.

**Application**

10. `getWorkspaceContext(workspaceId)` replaces `getCurrentAccount()` and validates membership from `workspace_members`. `withContext()` route wrapper: authenticate → workspace → permission → service → audit.
11. **Explicit workspace filter on every client query.** The 48 browser files are the highest-risk step: today several queries rely on RLS alone and would merge workspaces once multiple memberships exist. A lint rule and a checklist cover every `.from(...)`.
12. `/w/[slug]/…` routes, workspace switcher, invitations UI for organisations/workspaces, members page per workspace.
13. Realtime channel filters scoped to the active workspace.
14. Turn on multiple memberships (feature flag) only after the isolation suite covers step 11.
15. Stop writing `profiles.account_id/account_role`; remove them after one release with zero reads.

**Tests:** extend `supabase/tests/` to two organisations × two workspaces × all roles: switching, revocation taking effect immediately, invitation scope, `has_permission`, an audit row per privileged action. Add browser-level tests that a user in two workspaces sees only the active one, on every screen.

**Acceptance:**
- Existing single-account users see no change (snapshot comparison).
- A user in two workspaces sees only the active one in UI, API and realtime.
- Every privileged action is audited.
- The full CI suite and the pgTAP suite pass.

## 3. Track 1B — Durable jobs (needs D-01)

1. `073_job_queue`: queue schema (library-managed or own `jobs` table with `FOR UPDATE SKIP LOCKED`), fields for idempotency key, attempts, backoff and dead letter; server-only grants.
2. Worker entry point (`src/worker/index.ts`): `initWorkerSentry()` first, graceful shutdown, health endpoint, per-workspace concurrency caps.
3. **Transactional outbox for the WhatsApp webhook:** the webhook stores the inbound message *and* its job in one transaction, then returns 200. Flows, automations, AI reply and outbound webhooks move from `after()` to jobs. This closes the "lost after acknowledgement" gap.
4. Move broadcast sending (now browser-paced), automation waits and flow timeouts (now external cron pings), and outbound webhook delivery (single attempt today) onto jobs with retries and dead letter.
5. A job health view for operators.

**Acceptance:**
- Killing the worker mid-run loses no inbound work and sends no duplicates (idempotency keys).
- Webhook acknowledgement in under 1 s at p95.
- Broadcasts survive the browser being closed.
- Dead-lettered jobs are visible with diagnostics.

## 4. Estimates and sequencing

1A ≈ 4–6 engineer-weeks; 1B ≈ 2–4 (see `IMPLEMENTATION_ROADMAP.md`). Suggested order: start 1A steps 1–9 (schema, behind flags, no behaviour change); then 1B once D-01 is decided; 1A step 11 needs careful review and should not be rushed.

## 5. Risks

| Risk | Mitigation |
|---|---|
| Missed client query merges workspaces | Lint rule + per-file checklist + isolation tests before enabling multiple memberships |
| Backfill mismatch on live data | Count assertions in the migration; rehearsal on a staging copy (anonymised) first |
| Dual-write drift (profiles vs members) | Single RPC path; nightly consistency check during the transition |
| Worker hosting not ready | 1B blocked on D-01; 1A proceeds independently |
| Phase 0.5 migrations not yet applied to production | 1A migrations assume 061–063; production rollout per `MIGRATION_PLAN_PHASE_0_5.md` comes first |
