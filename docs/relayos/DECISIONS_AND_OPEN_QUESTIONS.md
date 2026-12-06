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
- **D-09 — Existing production data?** Is there a live Supabase project with customer data to migrate, or is RelayOS greenfield on this code? · Determines how much backfill rigor/staging rehearsal Phase 1 needs. · **OPEN**
- **D-10 — Platform billing provider.** · **Owner selected Bachs** for RelayOS SaaS subscription billing; Stripe is *not* the default. Billing goes behind a provider adapter; RelayOS owns plans, entitlements, metering and the billing event ledger; webhooks verified server-side with idempotency; no raw card data. Merchant payments (Phase 7) stay separate. **Verification pending:** a 2026-12-06 web search found no payment provider named "Bachs" (closest match: BACS, the UK direct-debit *scheme*). Owner to supply the provider's official site/API docs; then verify API, sandbox, recurring subscriptions, webhook authentication, retries, countries/entities, settlement currencies and cancellation/refund lifecycle before implementing. · **DECIDED (provider) / verification OPEN**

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
