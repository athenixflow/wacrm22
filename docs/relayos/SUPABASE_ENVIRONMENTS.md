# RelayOS — Supabase Environments (D-09 investigation and staging setup)

## 1. Which Supabase project does RelayOS use today? (investigated 2026-12-06)

Read-only inspection. No credentials were printed, used against a database, or copied anywhere.

| Location checked | Result |
|---|---|
| Repository working tree, all 325 branches (`git grep`) | **No real project reference.** Only placeholders (`your-project`, `ci.example`, `x`, `test`, `proj`, `abcd1234`).supabase.co |
| `supabase/config.toml` | `project_id = "wacrm"`, the local CLI label (not a hosted project ref). No `supabase/.temp/` link directory, so the CLI was never linked to a project |
| `.env*` files (clone and audited ZIP) | None. Only `.env.local.example`, which holds placeholders |
| GitHub fork `athenixflow/wacrm22` | No Actions secrets or variables, no environments, no deployments, no repository webhooks, no commit statuses from deploy integrations |
| This PC's Supabase CLI state (`~/.supabase`) | Only CLI telemetry and trace files from today's runs. No stored login, no linked project |
| This PC's environment variables (names only) | `SUPABASE_DB_PASSWORD`, `SUPABASE_SMTP_PASSWORD`, `SUPABASE_ACCESS_TOKEN` are set. **None identifies a project.** The access token is **invalid or expired** (the management API answered "Invalid access token") |

**Conclusion:** the project reference cannot be established from the repository or deployment configuration, so it cannot be determined whether it holds live customer data. The DB-password and SMTP-password variables suggest a hosted project exists. It is configured outside this repository: in the Supabase dashboard, and in whatever host runs the app (if any).

**Owner action to close D-09** (read-only, takes about 5 minutes):
1. Sign in to https://supabase.com/dashboard and note each project's **reference id** (Settings → General) and region.
2. For the project the app uses, check Table Editor row counts in `contacts`, `conversations`, `messages`, `accounts`, and look at Authentication → Users. Any real customer or user rows mean **live data**.
3. Check your hosting dashboard (Hostinger, Vercel, Railway, …) for the deployed app's `NEXT_PUBLIC_SUPABASE_URL`. Its subdomain is the project ref.
4. Tell me the ref and the answer to "live data: yes/no". If the stale `SUPABASE_ACCESS_TOKEN` on this PC isn't used for anything, remove it (Windows → Environment Variables).

Until then the database is treated as **live**: no migrations, resets, backfills or test runs against it.

## 2. Creating and connecting a separate staging project

Staging must never share a database, keys, encryption key or WhatsApp number with production.

**A. Create the project (owner, dashboard)**
1. Dashboard → New project → name `relayos-staging`, same organisation and **same region** as production, a strong DB password kept in your password manager.
2. Settings → Infrastructure: confirm the Postgres major version matches `supabase/config.toml` (`major_version = 17`).
3. Projects created after 2026-05-30 do **not** grant API roles access to tables by default. Migration 063 handles that, so nothing needs changing in the dashboard.

**B. Auth configuration (dashboard)**
4. Authentication → URL Configuration: Site URL = the staging app URL; redirect URLs = staging URL plus `http://localhost:3000/**`. See `docs/auth-emails.md`.
5. Authentication → SMTP: a staging sender (or Supabase's built-in sender for low volume).

**C. Apply the schema (local or CI, never against production)**
6. From the repository, with the staging DB password available:
   ```bash
   npx supabase@2.113.0 link --project-ref <STAGING_REF>       # prompts for the DB password
   npx supabase@2.113.0 db push --dry-run                      # lists what WOULD be applied — check ref + list
   npx supabase@2.113.0 db push                                # applies 001 … 063 in order
   npx supabase@2.113.0 db query --linked --file supabase/ci/verify-schema.sql
   ```
   `db push` shows the list of migrations before applying them. Check that the ref printed is the **staging** ref.
   - Migration 062 (private media) is fine on staging from day one, because staging runs the new release.
   - The pgTAP isolation suite (`supabase/tests`) stays CI-only: never `supabase test db --linked`.
7. Unlink afterwards (`npx supabase unlink`), so a later command can't hit the wrong project.

**D. Connect a staging deployment (hosting environment variables)**
8. Set these in the staging host's environment settings, never in the repository:

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<STAGING_REF>.supabase.co` (build-time) |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | staging anon/publishable key (build-time) |
   | `SUPABASE_SERVICE_ROLE_KEY` | staging service-role key (**secret**) |
   | `ENCRYPTION_KEY` | a **new** 64-hex key, never the production one (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
   | `META_APP_SECRET` | staging/test Meta app secret |
   | `AUTOMATION_CRON_SECRET` | new random value |
   | `NEXT_PUBLIC_SITE_URL` | staging URL |
   | `SENTRY_*` | see `SENTRY_SETUP.md`, with `SENTRY_ENVIRONMENT=staging` |

9. WhatsApp: connect a **test number / test WABA** with the Meta webhook pointing at the staging URL. Never reuse the production number.

**E. Local development against staging (optional)**
10. Put the same variables in `.env.local` (git-ignored). Prefer the local Supabase stack (`npx supabase start`, which needs Docker) for day-to-day work.

**F. Later (Phase 1B / CI/CD)**
11. A GitHub Environment `staging` with protected secrets (`SUPABASE_ACCESS_TOKEN`, `STAGING_DB_PASSWORD`, `STAGING_PROJECT_REF`) and a manual-approval workflow that runs `supabase db push` to staging. Production gets its own environment with required reviewers.
