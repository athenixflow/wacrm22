-- ============================================================
-- 063_explicit_table_grants.sql — make API-role table privileges
--                                  explicit (RelayOS phase 0.5)
--
-- The problem
--
--   No migration grants table privileges to the API roles: the app
--   relied on Supabase's default privileges, which granted SELECT /
--   INSERT / UPDATE / DELETE on every new `public` table to anon,
--   authenticated and service_role. Supabase removed that default for
--   projects created from 2026-05-30 (changelog #45329, "tables not
--   exposed to Data and GraphQL API automatically"), and the current
--   CLI's local stack behaves the same. On such a database:
--     - every browser / session query fails with "permission denied"
--       before RLS is even evaluated (the whole UI breaks);
--     - the service role cannot read or write tables either (webhook,
--       engines, public API break).
--   Found by the pgTAP tenant-isolation suite in CI: a database built
--   from these migrations alone denied `authenticated` on contacts.
--
-- The fix
--
--   - service_role: full DML on all public tables (it is server-only
--     and bypasses RLS by design).
--   - authenticated: exactly the commands that some permissive RLS
--     policy allows on each table, derived from pg_policies at apply
--     time. Tables with no client policy (pending_message_statuses,
--     rate_limit_buckets, automation_pending_executions, …) get nothing.
--     RLS still decides which ROWS; grants only open the door the
--     policies already describe.
--   - notifications keeps its column-level UPDATE (read_at) from
--     migration 027; table-wide UPDATE is not granted.
--   - anon: nothing. No client path reads tables without a session.
--
-- On projects that still have the old default grants this migration
-- changes nothing (GRANT is additive and idempotent). It never revokes.
--
-- Going forward: every migration that creates a table must grant the
-- privileges its policies need (see CLAUDE.md). verify-schema.sql
-- asserts the result.
-- ============================================================

GRANT USAGE ON SCHEMA public TO authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role, authenticated;

DO $$
DECLARE
  r       record;
  v_privs text[];
BEGIN
  FOR r IN
    SELECT p.tablename, array_agg(DISTINCT p.cmd) AS cmds
    FROM pg_policies p
    JOIN pg_class c ON c.relname = p.tablename
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = p.schemaname
    WHERE p.schemaname = 'public'
      AND p.permissive = 'PERMISSIVE'
      AND p.roles && ARRAY['public', 'authenticated']::name[]
      AND c.relkind = 'r'
      AND c.relrowsecurity
    GROUP BY p.tablename
  LOOP
    v_privs := ARRAY[]::text[];
    IF 'ALL' = ANY (r.cmds) OR 'SELECT' = ANY (r.cmds) THEN
      v_privs := array_append(v_privs, 'SELECT');
    END IF;
    IF 'ALL' = ANY (r.cmds) OR 'INSERT' = ANY (r.cmds) THEN
      v_privs := array_append(v_privs, 'INSERT');
    END IF;
    -- notifications: column-level UPDATE (read_at) only — see below.
    IF ('ALL' = ANY (r.cmds) OR 'UPDATE' = ANY (r.cmds)) AND r.tablename <> 'notifications' THEN
      v_privs := array_append(v_privs, 'UPDATE');
    END IF;
    IF 'ALL' = ANY (r.cmds) OR 'DELETE' = ANY (r.cmds) THEN
      v_privs := array_append(v_privs, 'DELETE');
    END IF;

    IF array_length(v_privs, 1) > 0 THEN
      EXECUTE format(
        'GRANT %s ON public.%I TO authenticated',
        array_to_string(v_privs, ', '),
        r.tablename
      );
    END IF;
  END LOOP;
END $$;

GRANT UPDATE (read_at) ON public.notifications TO authenticated;
