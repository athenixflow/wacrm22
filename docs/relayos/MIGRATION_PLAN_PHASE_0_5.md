# RelayOS — Phase 0.5 Migration Plan (061, 062, 063)

**Status:** All three are written, idempotent, and verified by CI on every push (clean replay of 001–063 on Supabase Postgres 17, `verify-schema.sql` assertions, and 30 pgTAP tenant-isolation tests). 061 and 063 were also exercised on a local PostgreSQL 17. **None has been applied to any hosted project. Nothing is applied until the owner approves the target environment and this plan.**

## Summary

| | 061 shared rate limit | 062 private customer media | 063 explicit table grants |
|---|---|---|---|
| Changes | New UNLOGGED table `rate_limit_buckets` and function `rate_limit_hit()`, server-only | `storage.buckets.public = false` for `chat-media`, `flow-media` | GRANTs to `service_role` (full DML) and `authenticated` (per RLS policy) |
| Data changed | None | None (no rows rewritten) | None |
| When to apply | Any time, before or after the release | **Only after the release is live** | Any time, before or after the release |
| Needed by the release? | No (falls back to per-instance limits) | No (release works public or private) | Only on projects created after 2026-05-30 |
| Rollback | Drop function and table; app falls back | `public = true` (restores the exposure) | **Forward-fix only.** Do not blanket-revoke |
| Risk | Low | Medium (media display/send if applied out of order) | Low on existing projects; essential on new ones |

## 061_shared_rate_limit.sql

**What it changes**
- `public.rate_limit_buckets(key text PK, window_start timestamptz, count int > 0)`, **UNLOGGED**, indexed on `window_start`.
- RLS is enabled with no policies. All privileges are revoked from `PUBLIC`, `anon` and `authenticated`, and `service_role` gets explicit DML.
- `public.rate_limit_hit(p_key, p_limit, p_window_ms)`: one atomic `INSERT … ON CONFLICT DO UPDATE` per hit, returning `(allowed, remaining, reset_at)`. It validates its arguments (SQLSTATE 22023 on bad input) and sweeps rows older than a day on about 1 in 1000 calls. It is `SECURITY INVOKER` and executable only by `service_role`.

**Dependencies:** only the Supabase roles. No other table or migration. The app calls it from `src/lib/rate-limit.ts` with SHA-256-hashed keys.

**Compatibility**
- Older releases ignore it.
- The new release uses it when the service-role client is configured. Until it exists, the release logs `rate_limit.shared_store_unavailable` (at most once a minute) and keeps per-instance limiting. Applying it before or after the deploy therefore makes no functional difference, beyond limits becoming shared.
- Cost: one small write per rate-limited request.
- UNLOGGED means the contents are not in WAL, PITR backups or read replicas, and are emptied after a crash. At worst a window resets, which is acceptable for this data.

**Rollback:** `DROP FUNCTION public.rate_limit_hit(text, integer, integer); DROP TABLE public.rate_limit_buckets;`. The app falls back to memory automatically. Nothing is lost.

**Verification:** `verify-schema.sql` §061 checks the function exists, that client roles can't execute it or read the buckets, and that it actually enforces a limit of 1.

## 062_private_customer_media.sql

**What it changes:** `UPDATE storage.buckets SET public = FALSE WHERE id IN ('chat-media','flow-media')`. Nothing else. The RLS read policies from migration 043 already exist. `avatars` stays public on purpose.

**Dependencies**
- Buckets created by 016, 023 and 039, plus the Supabase `storage` schema.
- **Application dependency:** the phase 0.5 release must be live, because it is the release that loads media through `/api/storage/...` and signs links for Meta and the API.

**Compatibility**
- **Older releases break after 062.** They embed public URLs directly, so inbox images, audio and documents fail to load, and links sent to Meta fail to fetch. Hence "release first, then 062".
- The new release works with the buckets public *or* private, so the order "deploy, smoke-test, apply 062" is safe.
- Stored URLs are not rewritten and need no backfill; every consumer converts them at the edge.
- External impact:
  - Public-API clients that cached old public media URLs must re-fetch the message to get a signed URL.
  - Messages already delivered by Meta are unaffected, because Meta downloaded the media at send time.
  - Outbound webhooks carry no media URLs.
- Hazard: 016, 023 and 039 *upsert* `public = TRUE`, so re-running any of them by hand after 062 silently re-exposes media. Re-apply 062 afterwards. `verify-schema.sql` §062 catches this.

**Rollback:** `UPDATE storage.buckets SET public = TRUE WHERE id IN ('chat-media','flow-media');`. It's instant and the app keeps working, but it **re-opens the unauthenticated exposure**. Use it only as an emergency switch if media breaks, then fix forward.

**Verification:** `verify-schema.sql` §062 asserts both buckets are private, and the pgTAP suite asserts it too. Manual smoke test after applying: open an image, a voice note and a document in the inbox; send an image to a test number; send a template with an image header; open a media URL in a private window without signing in (it must fail).

## 063_explicit_table_grants.sql

**What it changes**
- `GRANT USAGE ON SCHEMA public TO authenticated, service_role`.
- `service_role`: full DML on all public tables, plus sequence usage.
- `authenticated`: for each RLS-enabled public table, exactly the commands that some **permissive** policy for `public`/`authenticated` allows. This is derived from `pg_policies` at apply time; `FOR ALL` grants all four commands.
- Excluded on purpose:
  - table-wide UPDATE on `notifications`, which keeps the column-only `UPDATE(read_at)` from 027;
  - tables with no client policy (`pending_message_statuses`, `rate_limit_buckets`, `automation_pending_executions` and others);
  - restrictive-only policies, and policies for other roles.
- `anon`: nothing.
- It never revokes anything.

**Why:** Supabase projects created from 2026-05-30 no longer grant table privileges to the API roles by default (changelog #45329). The migrations relied on those defaults, so on a new project every signed-in query and every service-role query was denied. CI's pgTAP suite found this.

**Dependencies:** must run **after every migration that defines policies**, because it reads `pg_policies` when applied (001–062 in a normal replay). It doesn't depend on 061 or 062 specifically, and the order relative to them doesn't matter. Future migrations must grant their own tables' privileges; this is documented in CLAUDE.md, and 063 isn't re-run.

**Compatibility**
- **Existing projects** (created before 2026-05-30, with the old defaults): effectively a no-op. The grants already exist, often more broadly.
  - Note: on such projects `anon` keeps its old default table privileges (RLS still blocks it). The fresh-database tests assert `anon` is *denied*; on an old project anon is instead *filtered to zero rows*.
  - Tightening anon on existing projects is a Phase 1A item, after confirming no anon path needs table access.
- **New projects** (staging, new production): **required**. Without it the app doesn't work.

**Rollback:** **no generic rollback. Treat as forward-only.**
- A blanket `REVOKE` would also remove the *pre-existing default* grants on older projects and break the app.
- If a specific grant turns out wrong, fix it with a targeted `REVOKE`/`GRANT` in a new migration.

**Verification:** `verify-schema.sql` §063 checks that `authenticated` and `service_role` can access core tables, that server-only tables aren't readable by `authenticated`, and that `notifications` UPDATE is limited to `read_at`. The pgTAP suite exercises the grants with real sessions.

## Note on `verify-schema.sql`

It asserts the end state of **all** migrations, so it also fails on production between "061 and 063 applied" and "062 applied", at the private-bucket check. That failure is expected at that stage. Run it in full after step 6 below.

## Proposed rollout (awaiting owner approval of the target environments)

**Staging (new project)** — see `SUPABASE_ENVIRONMENTS.md` §2.
1. `db push --dry-run`, then `db push`: 001–063, including 062, because staging runs the new release from day one.
2. Run `verify-schema.sql` (should pass in full).
3. Deploy the release to staging; run the media smoke tests and the Sentry check.

**Production (existing project; only once D-09 is answered)**
1. Confirm a recent backup/PITR point. Take a manual backup if your plan has no PITR.
   **Establish how migrations were applied so far.** Upstream WACRM tells self-hosters to paste each SQL file into the dashboard SQL editor. In that case the project has **no `supabase_migrations.schema_migrations` history**, and `supabase db push` would try to apply *all* 63 migrations (they're idempotent, but 017's backfill and the RLS rewrites would run again). Check with `select version from supabase_migrations.schema_migrations order by 1 desc limit 5;` (read-only). **Do not use `db push` on production unless that history exists and its `--dry-run` lists only 061/062/063.**
   **Confirm the schema is at upstream 060** (the release assumes 001–060). For example, the 059/060 objects must exist (`select to_regprocedure('public.dashboard_overview(integer,text)')` returns non-null). If earlier migrations are missing, stop: that becomes a separate catch-up plan.
2. Apply **063** and **061**, in any order, at any time, **one file at a time**: either paste each file into the SQL editor, or `npx supabase@2.113.0 db query --linked --file supabase/migrations/063_explicit_table_grants.sql` (then 061). If the project *does* have a migration history, record them with `npx supabase@2.113.0 migration repair --linked --status applied 061 063`, so a later push doesn't re-run them.
3. Deploy the phase 0.5 release.
4. Smoke-test with buckets still public: inbox media, sending an image, a template image header, the public-API messages listing.
5. Apply **062** the same way (single file; `migration repair … applied 062` if there is a history table).
6. Repeat the smoke tests, plus "media URL without signing in must fail". Run `verify-schema.sql` in full.
7. If media breaks after step 5: run the 062 rollback switch, investigate, fix forward.

Nobody, including me, applies anything to a hosted project without your explicit go-ahead for that environment.
