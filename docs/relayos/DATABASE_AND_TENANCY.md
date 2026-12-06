# RelayOS — Database and Multi-Tenancy

**Status:** Proposal for owner approval. Nothing here has been migrated.

## 1. Current model (VERIFIED)

```
auth.users 1──1 profiles (account_id, account_role)  ──►  accounts (owner_user_id UNIQUE)
                                                         ▲
   every domain table: account_id NOT NULL ─────────────┘   (+ legacy user_id = "agent who owns row")
```

- 36 public tables. Parent tables with `account_id`: contacts, tags, custom_fields, contact_notes, conversations, whatsapp_config, message_templates, pipelines, deals, broadcasts, automations, automation_logs, automation_pending_executions, flows, flow_runs (mig 017) plus later api_keys, webhook_endpoints, notifications, member_presence, ai_configs, ai_knowledge_documents, ai_knowledge_chunks, ai_usage_log, quick_replies, pending_message_statuses.
- Child tables scoped through their parent in RLS: contact_tags, contact_custom_values, messages, pipeline_stages, broadcast_recipients, automation_steps, flow_nodes, flow_run_events, message_reactions.
- Membership = **one row in `profiles`** → one account per user (mig 017 "locked design decision — single membership"; enforced by `redeem_invitation`, mig 047).
- RLS: `is_account_member(account_id, min_role)` SECURITY DEFINER over `profiles` (mig 017). Viewer reads, agent writes operational data, admin writes settings-class tables.
- Storage: buckets `avatars`, `flow-media`, `chat-media` (+ inbound mirror); paths prefixed `account-<uuid>/`; `chat-media` and `flow-media` are **public buckets** (mig 016/023/039).

## 2. Target hierarchy

Platform → **Organisation** (billing/legal boundary) → **Workspace** (operational boundary) → resources. Users may hold memberships in many organisations and workspaces.

## 3. Key recommendation: an existing `account` becomes a **workspace**

The audit shows `account_id` already behaves exactly like a workspace key: it scopes every operational row, every RLS policy, storage paths, API keys and the WhatsApp number. Introducing a new `workspace_id` column on 25+ tables would touch every query (≈27 service-role files, 48 browser files, 56 routes) for no semantic gain.

**Proposed mapping**

| Existing | Target | Notes |
|---|---|---|
| `accounts` row | **workspace** | Keep table name `accounts` and column `account_id` for now; expose `workspaces` as a view or rename in a late, mechanical phase (Decision D-02). |
| — | `organisations` (new) | Backfill **one organisation per existing account**, owner = `accounts.owner_user_id`. `accounts.organisation_id` added nullable → backfilled → NOT NULL. |
| `profiles.account_id/account_role` | `workspace_members(workspace_id, user_id, role)` + `organisation_members(organisation_id, user_id, role)` (new) | Backfill from profiles. `profiles.account_id` kept as **"last active workspace"** during transition, then deprecated. |
| `account_invitations` | workspace invitations (+ new organisation invitations) | Remove single-membership restrictions in `redeem_invitation` (no more "sign up with a different email"). |
| `account_role_enum` | role defaults + permission grants | Keep enum as the default role set; add `permissions`/`role_permissions` for granular capabilities. |

Organisation-owned (new): subscriptions, plans/entitlements, usage ledger, billing profile, org settings, org-level audit.

## 4. RLS consequences

`is_account_member(target, min_role)` changes **only its body**: read `workspace_members` (and org-admin inheritance) instead of `profiles`. Because RLS checks "is the caller a member of *this row's* workspace", existing policies keep working with multiple memberships — no policy needs rewriting.

What *does* break: browser queries that list rows **without an `account_id` filter** and rely on RLS to restrict them (e.g. `src/app/(dashboard)/contacts/page.tsx`, `src/components/inbox/conversation-list.tsx`, `message-thread.tsx`, `pipeline-settings.tsx`). With two memberships they would return both workspaces' rows. **Every such query must gain an explicit active-workspace filter before multi-membership is switched on.** Realtime channel filters need the same audit.

Active workspace resolution: URL-scoped routes (`/w/[workspaceSlug]/…`) are recommended over a cookie, because they make the context explicit, bookmarkable and safe across multiple tabs (Decision D-03). Server side: `getCurrentAccount()` becomes `getWorkspaceContext(workspaceId)` validating membership from `workspace_members`.

## 5. Migration sequence (Phase 1, additive, each step reversible or forward-recoverable)

1. Create `organisations`, `organisation_members`, `workspace_members`, `audit_logs` (empty).
2. Backfill orgs (1 per account) + memberships from `profiles` in one transaction per batch; verify counts.
3. Add `accounts.organisation_id` nullable → backfill → `NOT NULL` + FK.
4. Replace `is_account_member` body to read `workspace_members`; keep signature. Dual-write membership RPCs (`set_member_role`, `remove_account_member`, `transfer_account_ownership`, `redeem_invitation`) to profiles **and** member tables.
5. App: introduce workspace context + explicit filters on all client queries (feature-flagged); add workspace switcher.
6. Enable multi-membership in `redeem_invitation` only after step 5 passes isolation tests.
7. Later: stop writing `profiles.account_id/account_role`; drop after a defined transition window (removal criteria: zero reads in code, isolation tests green for one release).

Never delete or rewrite existing migrations. New files continue numbering from `061_`.

## 6. Integrity hardening (same phase)

- Composite FKs or validation triggers so a row cannot reference another workspace's parent: `deals(contact_id, stage_id, pipeline_id, conversation_id)`, `contact_tags.tag_id`, `conversations.contact_id`, `broadcast_recipients.contact_id`, flow/automation references. Approach: add `UNIQUE(id, account_id)` on parents, then `FOREIGN KEY (x_id, account_id)` NOT VALID → `VALIDATE` after checking existing data.
- Make `chat-media`/`flow-media` private and serve via signed URLs (Meta can fetch short-lived signed URLs for outbound media).
- Scope template/broadcast-recipient webhook updates by account.
- Restrict ciphertext columns (`ai_configs.api_key`, `whatsapp_config.access_token`, `api_keys.key_hash`) from non-admin SELECT via column grants or views.

## 7. Required tests (new harness — currently ABSENT)

A **pgTAP or Vitest-against-local-Supabase** suite run in the existing `migrations.yml` job, with ≥2 organisations × ≥2 workspaces × each role:
cross-org read/write denied; cross-workspace denied unless member; revocation immediate; invitation cannot grant owner/escalate; profile privilege columns immutable; cross-tenant FK insert rejected; storage object cross-tenant fetch denied; service-role engine paths keep tenant context (job payload carries workspace id); API key cannot exceed scopes/workspace.

## 8. Usage ledger and data lifecycle (Phase 2+)

Append-only `usage_events(organisation_id, workspace_id, feature, quantity, unit, provider_cost, occurred_at, idempotency_key UNIQUE, metadata)`; rebuildable aggregates. Export/deletion must cover embeddings (`ai_knowledge_chunks`), mirrored media, logs and integration copies.
