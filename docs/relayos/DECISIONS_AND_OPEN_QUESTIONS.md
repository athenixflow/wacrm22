# RelayOS — Decisions and Open Questions

Format: **ID — question** · recommendation · status.

## Owner decisions required before Phase 1

- **D-00 — Where is the fork?** · `https://github.com/athenixflow/wacrm22.git` (base `main@97f74e0`, identical to the audited ZIP). Work happens on branch `relayos/phase-0.5`. · **DECIDED 2026-12-06**
- **Phase 0.5 approval** · Approved by owner 2026-12-06. · **DECIDED**
- **D-01 — Hosting and worker runtime.** · Railway (or Fly/Render/Docker VPS) for the web app **plus** a worker process, with a Postgres-backed queue (Graphile Worker or pg-boss) on Supabase. Vercel + Vercel Queues/Workflow is a viable alternative if you prefer fully managed. Hostinger shared Node (upstream's recommendation) is not suitable for a persistent worker. · **OPEN**
- **D-02 — Map existing `accounts` to workspaces (keep `account_id` columns).** · Recommended; avoids touching every table/query. Rename to `workspace_id` later only if desired. · **OPEN**
- **D-03 — Active-workspace context: URL segment (`/w/[slug]/…`) vs cookie.** · URL segment. · **OPEN**
- **D-04 — Pricing model** (per seat, per workspace, per conversation, AI credits?) · Needed to design entitlements and the usage ledger in Phase 2. Suggest: plan tiers by workspaces/seats/channels + metered AI and broadcast messages. · **OPEN**
- **D-05 — Gemini keys: platform-managed vs bring-your-own.** · Platform key by default (metered, billable); BYO for enterprise. Keep OpenAI/Anthropic adapters as optional. · **OPEN**
- **D-06 — Meta onboarding.** Will RelayOS apply as a Meta Tech Provider to use Embedded Signup? Is the business verified? · Start immediately; it gates Phase 3 and launch. · **OPEN**
- **D-07 — Backward compatibility with upstream identifiers** (`wacrm_live_` keys, `X-Wacrm-Signature`, `wacrm-mcp`). Are there existing users/data/integrations on this codebase? · If none: rename cleanly. If some: dual support for one deprecation window. · **OPEN**
- **D-08 — API keys when the creator is removed.** · Revoke automatically and notify admins. · **OPEN**
- **D-09 — Existing production data?** · **Owner, 2026-12-06: not yet confirmed — treat the database as potentially live.** No migrations, resets, destructive operations or backfills against it until the owner confirms. Configuration inspection (read-only): the repo is linked to no Supabase project and has no `.env.local`; the `SUPABASE_ACCESS_TOKEN` in the developer's Windows environment is **invalid/expired** (management API returned "Invalid access token"), so no project could be identified. To close: identify the app's Supabase project, whether it holds customer data, and create a separate staging project. · **OPEN (blocks applying 061/062 anywhere but CI)**
- **D-10 — Platform billing provider.** · **Owner: Bachs** (https://bachs.io, https://docs.bachs.io); Stripe is not the default. Verified from official docs 2026-12-06 — see `BILLING_PROVIDER_VERIFICATION.md`. Suitable for USD card subscriptions via hosted checkout. Open with Bachs: non-USD subscriptions, documented usage billing, tax, merchant country/entity eligibility. · **DECIDED (provider) / Phase 2 prerequisites OPEN**

## Owner decisions recorded 2026-12-06

- **Branch pushing:** authorised to feature branches on `athenixflow/wacrm22` (never `main`, no force-push, no secrets, checks must pass). Work is on `relayos/phase-0.5`; CI runs on `relayos/**` pushes.
- **Encrypted-column permissions redesign → Phase 1A**, with organisation/workspace permissions. Phase 0.5 obligation: review current exposure and fix any confirmed exploitable secret exposure (see `SECURITY_AND_PRIVACY.md` §2a).
- **Error monitoring: Sentry** for Next.js and the worker, separate development/staging/production environments, sensitive data redacted — implemented in phase 0.5.

## Decisions made in this audit (proposed, reversible)

- Keep Next.js 16 / React 19 / Supabase / Tailwind stack; no framework migration.
- Keep `src/lib/<domain>` structure instead of moving to `src/modules/`.
- Merge the two automation engines onto one versioned runtime (Phase 6) rather than extending both.
- Durable job runtime is a prerequisite for AI Workforce, broadcasts and the workflow engine.
- Existing WhatsApp integration is extended, not replaced.

## Questions to challenge in the brief

- The spec lists Instagram/Messenger as launch candidates; Meta app review for these adds lead time. Recommend WhatsApp + email at launch, Meta DMs post-launch.
- "Monthly Successful Business Outcomes" needs a concrete event taxonomy before analytics work; propose defining it in Phase 2 alongside the usage ledger so both share one event pipeline.
- The 4 UI locales (en/es/ko/pt) are build-time only (`NEXT_PUBLIC_APP_LOCALE`). A global SaaS needs per-user locale at runtime — small but real work, suggested for Phase 1A/10.
