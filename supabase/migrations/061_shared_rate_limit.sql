-- ============================================================
-- 061_shared_rate_limit.sql — rate limiting shared across instances
--                              (RelayOS phase 0.5)
--
-- The problem
--
--   src/lib/rate-limit.ts kept its fixed-window counters in a per-
--   process Map. Any deploy with more than one instance (several
--   containers, serverless fan-out) multiplied every limit by the
--   instance count — the public API, invitation peek/redeem, sends and
--   AI spend caps were effectively unenforced.
--
-- The fix
--
--   One UNLOGGED table of fixed-window buckets and one function that
--   counts a hit atomically (INSERT … ON CONFLICT DO UPDATE takes the
--   row lock, so concurrent hits on the same key serialise correctly).
--
--   - UNLOGGED: bucket state is disposable. It is not WAL-logged (cheap
--     writes) and is emptied after a crash — at worst a window resets.
--   - Keys arrive SHA-256 hashed from the app, so raw IPs / user ids
--     are not stored.
--   - Server-only: RLS is enabled with no policies, every grant to
--     PUBLIC / anon / authenticated is revoked, and only service_role
--     may execute the function. Browsers can neither read buckets nor
--     reset their own counters.
--   - Old buckets are swept opportunistically (~1 in 1000 calls); every
--     current window is 60 s, so anything older than a day is dead.
--
--   The app falls back to per-instance limiting if this function is
--   missing or errors, so deploying the code before applying this
--   migration is safe.
--
-- Idempotent and additive. Rollback: DROP FUNCTION
-- public.rate_limit_hit(text, integer, integer); DROP TABLE
-- public.rate_limit_buckets; — the app then falls back to memory.
-- ============================================================

CREATE UNLOGGED TABLE IF NOT EXISTS public.rate_limit_buckets (
  key          text        PRIMARY KEY,
  window_start timestamptz NOT NULL,
  count        integer     NOT NULL CHECK (count > 0)
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_window_start
  ON public.rate_limit_buckets (window_start);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_buckets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.rate_limit_hit(
  p_key       text,
  p_limit     integer,
  p_window_ms integer
)
RETURNS TABLE (allowed boolean, remaining integer, reset_at timestamptz)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_now    timestamptz := clock_timestamp();
  v_window interval;
  v_start  timestamptz;
  v_count  integer;
BEGIN
  IF p_key IS NULL OR length(p_key) = 0 OR length(p_key) > 256
     OR p_limit IS NULL OR p_limit < 1
     OR p_window_ms IS NULL OR p_window_ms < 1000 OR p_window_ms > 86400000
  THEN
    RAISE EXCEPTION 'invalid rate limit arguments' USING ERRCODE = '22023';
  END IF;

  v_window := make_interval(secs => p_window_ms / 1000.0);

  -- In ON CONFLICT DO UPDATE every right-hand side sees the OLD row, so
  -- both CASEs agree on whether the stored window has expired.
  INSERT INTO public.rate_limit_buckets AS b (key, window_start, count)
  VALUES (p_key, v_now, 1)
  ON CONFLICT (key) DO UPDATE SET
    window_start = CASE WHEN b.window_start + v_window <= v_now
                        THEN v_now ELSE b.window_start END,
    count        = CASE WHEN b.window_start + v_window <= v_now
                        THEN 1 ELSE b.count + 1 END
  RETURNING b.window_start, b.count INTO v_start, v_count;

  IF random() < 0.001 THEN
    DELETE FROM public.rate_limit_buckets
    WHERE window_start < v_now - interval '1 day';
  END IF;

  RETURN QUERY
    SELECT v_count <= p_limit,
           GREATEST(p_limit - v_count, 0),
           v_start + v_window;
END;
$$;

REVOKE ALL ON FUNCTION public.rate_limit_hit(text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer)
  TO service_role;
