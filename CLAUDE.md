@AGENTS.md

# RelayOS (fork of WACRM, MIT)

Multi-tenant AI business platform evolving from the WACRM WhatsApp CRM. **Read `docs/relayos/` before substantial work** — start with `REPOSITORY_AUDIT_REPORT.md`, `IMPLEMENTATION_ROADMAP.md`, `DECISIONS_AND_OPEN_QUESTIONS.md`.

## Current phase
Phase 0 (audit) complete. **Phase 0.5 (Stabilise) approved 2026-12-06** — work on branch `relayos/phase-0.5`; scope in `IMPLEMENTATION_ROADMAP.md`. **Phase 1 not approved yet.** Do not start work beyond the approved phase without explicit owner approval. Push / open PRs only when the owner asks.

## Commands
- `npm ci` · `npm run dev` · `npm run lint` · `npm run typecheck` · `npm test` · `npm run build`
- Build/test need placeholder env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `ENCRYPTION_KEY` (64 hex), `META_APP_SECRET` (see `.github/workflows/ci.yml`).
- Known: on Windows / paths with spaces, `vitest.config.ts`'s `@app-messages` alias fails (use `fileURLToPath`) — fix pending.

## Architecture pointers
- Next.js 16 App Router (`src/app`), domain logic in `src/lib/<domain>/` with co-located `*.test.ts`.
- Tenant key is `account_id` (an account = future **workspace**). Server context: `getCurrentAccount()` / `requireRole()` (`src/lib/auth/account.ts`); API keys: `requireApiKey()` (`src/lib/auth/api-context.ts`).
- RLS helper `is_account_member(account_id, min_role)` (migration 017). Roles: owner > admin > agent > viewer (`src/lib/auth/roles.ts`).
- Service-role clients (`supabaseAdmin`) bypass RLS — every query on them MUST filter by `account_id`.
- WhatsApp: `src/lib/whatsapp/`, webhook `src/app/api/whatsapp/webhook/route.ts`. AI: `src/lib/ai/`. Engines: `src/lib/automations/`, `src/lib/flows/`.

## Safety rules
- Never edit or delete existing files in `supabase/migrations/`; add new numbered migrations (next: `064_`). Migrations must be idempotent and additive.
- Every migration that creates a table must also GRANT the privileges its RLS policies need (`authenticated`) and full DML to `service_role` — new Supabase projects no longer grant them by default (see migration 063).
- DB tenant-isolation tests live in `supabase/tests/` (pgTAP, run in CI via `supabase test db --local`; never `--linked`). Add cases when adding tenant tables or policies.
- Never weaken RLS, privilege-column triggers, or webhook signature checks.
- Never commit `.env*` or secrets; never log tokens, keys or message bodies.
- Don't rename `account_id`, API key prefix `wacrm_live_` or `X-Wacrm-Signature` without an approved compatibility plan.
- New multi-membership work: every client-side query must filter by the active workspace explicitly — never rely on RLS alone.
- Gemini is the primary AI provider; add it behind the provider interface, never call it from the browser.
- Preserve the MIT licence notice.
- Don't claim a check passed unless you ran it.
