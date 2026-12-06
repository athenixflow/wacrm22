-- ============================================================
-- Tenant isolation at the database layer (RelayOS phase 0.5).
--
-- Runs in CI against a throwaway local Supabase (migrations.yml:
-- `supabase test db --local`). NEVER run with --linked.
--
-- Acts as real signed-in users the way PostgREST does — `SET ROLE
-- authenticated` plus `request.jwt.claims` — and tries to cross tenant
-- boundaries. Everything runs in one transaction that is rolled back.
--
-- Cast:
--   A  — owner of account A (created by the signup trigger)
--   B  — owner of account B
--   V  — viewer in account A
-- ============================================================
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path = public, extensions;

SELECT plan(30);

-- ---------- fixtures (as postgres; RLS bypassed) ----------
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role)
VALUES
  ('aaaaaaaa-0000-4000-8000-00000000000a', 'owner-a@test.local', '{"full_name":"Owner A"}', 'authenticated', 'authenticated'),
  ('bbbbbbbb-0000-4000-8000-00000000000b', 'owner-b@test.local', '{"full_name":"Owner B"}', 'authenticated', 'authenticated'),
  ('cccccccc-0000-4000-8000-00000000000c', 'viewer-a@test.local', '{"full_name":"Viewer A"}', 'authenticated', 'authenticated');

-- Ids the assertions need, readable while acting as any role.
-- A real (not TEMP) table in a scratch schema: client roles can be
-- granted access to it reliably. Rolled back with everything else.
CREATE SCHEMA tenant_test;
CREATE TABLE tenant_test.ids (k text PRIMARY KEY, v uuid NOT NULL);
GRANT USAGE ON SCHEMA tenant_test TO authenticated, anon;
GRANT SELECT ON tenant_test.ids TO authenticated, anon;

INSERT INTO tenant_test.ids
SELECT 'acct_a', account_id FROM profiles WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'
UNION ALL
SELECT 'acct_b', account_id FROM profiles WHERE user_id = 'bbbbbbbb-0000-4000-8000-00000000000b';

SELECT isnt((SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), NULL, 'signup trigger created account A');
SELECT isnt((SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), (SELECT v FROM tenant_test.ids WHERE k = 'acct_b'),
  'A and B are separate accounts');

-- V joins account A as a viewer (as the invitation RPC would).
UPDATE profiles SET account_id = (SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), account_role = 'viewer'
WHERE user_id = 'cccccccc-0000-4000-8000-00000000000c';

-- Tenant data for both accounts.
INSERT INTO contacts (id, user_id, account_id, phone, name) VALUES
  ('a0000000-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-00000000000a', (SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), '15550000001', 'Contact A'),
  ('b0000000-0000-4000-8000-0000000000c1', 'bbbbbbbb-0000-4000-8000-00000000000b', (SELECT v FROM tenant_test.ids WHERE k = 'acct_b'), '15550000002', 'Contact B');
INSERT INTO conversations (id, user_id, account_id, contact_id) VALUES
  ('a0000000-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-00000000000a', (SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), 'a0000000-0000-4000-8000-0000000000c1'),
  ('b0000000-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-4000-8000-00000000000b', (SELECT v FROM tenant_test.ids WHERE k = 'acct_b'), 'b0000000-0000-4000-8000-0000000000c1');
INSERT INTO messages (conversation_id, sender_type, content_text) VALUES
  ('a0000000-0000-4000-8000-0000000000d1', 'customer', 'hello from A'),
  ('b0000000-0000-4000-8000-0000000000d1', 'customer', 'secret from B');
INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token) VALUES
  ('bbbbbbbb-0000-4000-8000-00000000000b', (SELECT v FROM tenant_test.ids WHERE k = 'acct_b'), 'pn-b-isolation-test', 'ciphertext-b');

-- ============================================================
-- Acting as A (owner of account A)
-- ============================================================
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-0000-4000-8000-00000000000a","role":"authenticated"}', true);

SELECT is((SELECT count(*)::int FROM contacts), 1, 'A sees exactly one contact');
SELECT is((SELECT name FROM contacts), 'Contact A', '... and it is their own');
SELECT is((SELECT count(*)::int FROM contacts WHERE id = 'b0000000-0000-4000-8000-0000000000c1'), 0,
  'A cannot read B''s contact even by id');
SELECT is((SELECT count(*)::int FROM conversations WHERE account_id = (SELECT v FROM tenant_test.ids WHERE k = 'acct_b')), 0,
  'A cannot read B''s conversations');
SELECT is((SELECT count(*)::int FROM messages WHERE content_text = 'secret from B'), 0,
  'A cannot read B''s messages');
SELECT is((SELECT count(*)::int FROM whatsapp_config), 0, 'A cannot read B''s WhatsApp config');
SELECT is((SELECT count(*)::int FROM accounts WHERE id = (SELECT v FROM tenant_test.ids WHERE k = 'acct_b')), 0,
  'A cannot read account B');
SELECT is((SELECT count(*)::int FROM profiles WHERE user_id = 'bbbbbbbb-0000-4000-8000-00000000000b'), 0,
  'A cannot read B''s profile');

SELECT throws_ok(
  $$INSERT INTO contacts (user_id, account_id, phone) VALUES
    ('aaaaaaaa-0000-4000-8000-00000000000a', (SELECT v FROM tenant_test.ids WHERE k = 'acct_b'), '15550000099')$$,
  '42501', NULL, 'A cannot create a contact in account B');
SELECT throws_ok(
  $$INSERT INTO messages (conversation_id, sender_type, content_text) VALUES
    ('b0000000-0000-4000-8000-0000000000d1', 'agent', 'injected')$$,
  '42501', NULL, 'A cannot post a message into B''s conversation');

UPDATE contacts SET name = 'hijacked' WHERE id = 'b0000000-0000-4000-8000-0000000000c1';
DELETE FROM contacts WHERE id = 'b0000000-0000-4000-8000-0000000000c1';

SELECT throws_ok(
  $$UPDATE profiles SET account_id = (SELECT v FROM tenant_test.ids WHERE k = 'acct_b')
    WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'$$,
  '42501', NULL, 'A cannot move themselves into account B');
SELECT throws_ok(
  $$SELECT * FROM rate_limit_hit('isolation-test', 1, 60000)$$,
  '42501', NULL, 'A cannot call the server-only rate limiter');
SELECT throws_ok(
  $$SELECT * FROM rate_limit_buckets$$,
  '42501', NULL, 'A cannot read rate-limit buckets');
SELECT lives_ok(
  $$INSERT INTO contacts (user_id, account_id, phone) VALUES
    ('aaaaaaaa-0000-4000-8000-00000000000a', (SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), '15550000003')$$,
  'A can still create contacts in their own account');

-- ============================================================
-- Acting as V (viewer in account A)
-- ============================================================
SELECT set_config('request.jwt.claims',
  '{"sub":"cccccccc-0000-4000-8000-00000000000c","role":"authenticated"}', true);

SELECT is((SELECT count(*)::int FROM contacts WHERE account_id = (SELECT v FROM tenant_test.ids WHERE k = 'acct_a')), 2,
  'viewer can read their account''s contacts');
SELECT is((SELECT count(*)::int FROM contacts WHERE account_id = (SELECT v FROM tenant_test.ids WHERE k = 'acct_b')), 0,
  'viewer cannot read another account''s contacts');
SELECT throws_ok(
  $$INSERT INTO contacts (user_id, account_id, phone) VALUES
    ('cccccccc-0000-4000-8000-00000000000c', (SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), '15550000004')$$,
  '42501', NULL, 'viewer cannot create contacts');
SELECT throws_ok(
  $$UPDATE profiles SET account_role = 'owner' WHERE user_id = 'cccccccc-0000-4000-8000-00000000000c'$$,
  '42501', NULL, 'viewer cannot promote themselves');
SELECT throws_ok(
  $$SELECT set_member_role('cccccccc-0000-4000-8000-00000000000c', 'admin')$$,
  '42501', NULL, 'viewer cannot use the member-role RPC');

-- ============================================================
-- Anonymous (no session)
-- ============================================================
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
-- anon holds no table privileges at all (migration 063), so reads are
-- refused outright rather than filtered to zero rows by RLS.
SELECT throws_ok($$SELECT count(*) FROM contacts$$, '42501', NULL, 'anon cannot read contacts');
SELECT throws_ok($$SELECT count(*) FROM messages$$, '42501', NULL, 'anon cannot read messages');
SELECT throws_ok($$SELECT count(*) FROM accounts$$, '42501', NULL, 'anon cannot read accounts');

-- ============================================================
-- Back to postgres: verify the attempted writes changed nothing.
-- ============================================================
RESET ROLE;
SELECT is((SELECT name FROM contacts WHERE id = 'b0000000-0000-4000-8000-0000000000c1'), 'Contact B',
  'A''s UPDATE of B''s contact affected nothing');
SELECT is((SELECT count(*)::int FROM messages WHERE content_text = 'injected'), 0,
  'no message was injected into B''s conversation');
SELECT is((SELECT account_role::text FROM profiles WHERE user_id = 'cccccccc-0000-4000-8000-00000000000c'), 'viewer',
  'viewer is still a viewer');
SELECT is((SELECT account_id FROM profiles WHERE user_id = 'aaaaaaaa-0000-4000-8000-00000000000a'),
  (SELECT v FROM tenant_test.ids WHERE k = 'acct_a'), 'A is still in account A');
SELECT is((SELECT count(*)::int FROM contacts WHERE account_id = (SELECT v FROM tenant_test.ids WHERE k = 'acct_b')), 1,
  'A''s DELETE of B''s contact affected nothing');

-- Storage: customer media buckets are private (migration 062).
SELECT is((SELECT count(*)::int FROM storage.buckets WHERE id IN ('chat-media', 'flow-media') AND public), 0,
  'chat-media and flow-media are private buckets');

SELECT * FROM finish();
ROLLBACK;
