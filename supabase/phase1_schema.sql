-- ============================================================================
-- PHASE 1: USERS, MULTI-TENANT ISOLATION & CANONICAL SHARED vFOOTBALL DATA
-- Safe, additive migration: NEVER modifies or drops existing
-- public.virtual_matches (190,922 rows) or public.upcoming_matches (140 rows).
-- Run this once in Supabase SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. API KEYS (Hashed, Revocable, Mapped to Fixed Server-Side owner_id)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.api_keys (
    id TEXT PRIMARY KEY,
    owner_id UUID NOT NULL DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_api_keys_owner_id ON public.api_keys (owner_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_active_hash
    ON public.api_keys (token_hash)
    WHERE revoked_at IS NULL;

-- ----------------------------------------------------------------------------
-- 2. SHARED READ-ONLY DATA: CANONICAL MATCHES & RESULTS (vf_matches)
-- Keyed by composite fixture_key so recycled SportyBet 5-digit game_ids
-- NEVER overwrite each other across leagues or days.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vf_matches (
    fixture_key TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    event_id TEXT,
    league TEXT NOT NULL,
    match_date DATE NOT NULL,
    match_time TEXT NOT NULL,
    kickoff_at TIMESTAMPTZ,
    round_slot SMALLINT,
    round_size SMALLINT,
    home_team TEXT NOT NULL,
    away_team TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'COMPLETED',
    score TEXT,
    ht_score TEXT,
    home_goals SMALLINT,
    away_goals SMALLINT,
    ht_home_goals SMALLINT,
    ht_away_goals SMALLINT,
    has_prematch_odds BOOLEAN NOT NULL DEFAULT false,
    odds_gap_reason TEXT,
    data_source TEXT NOT NULL DEFAULT 'collector',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vf_matches_date_league
    ON public.vf_matches (match_date DESC, league, match_time);
CREATE INDEX IF NOT EXISTS idx_vf_matches_league_slot_date
    ON public.vf_matches (league, round_slot, match_date DESC);
CREATE INDEX IF NOT EXISTS idx_vf_matches_teams
    ON public.vf_matches (league, home_team, away_team, match_date DESC);
CREATE INDEX IF NOT EXISTS idx_vf_matches_kickoff
    ON public.vf_matches (kickoff_at DESC);
CREATE INDEX IF NOT EXISTS idx_vf_matches_status
    ON public.vf_matches (status, match_date DESC);

-- ----------------------------------------------------------------------------
-- 3. SHARED READ-ONLY DATA: TIMESTAMPED PRE-MATCH ODDS (vf_prematch_odds)
-- Enforces strict pre-match timing: is_prematch = (captured_at < kickoff_at).
-- Backtests MUST filter WHERE is_prematch = true AND odds_timing = 'PREMATCH'.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vf_prematch_odds (
    id BIGSERIAL PRIMARY KEY,
    fixture_key TEXT NOT NULL REFERENCES public.vf_matches(fixture_key) ON DELETE CASCADE,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    kickoff_at TIMESTAMPTZ NOT NULL,
    is_prematch BOOLEAN GENERATED ALWAYS AS (captured_at < kickoff_at) STORED,
    odds_timing TEXT NOT NULL DEFAULT 'PREMATCH'
        CHECK (odds_timing IN ('PREMATCH', 'UNTIMED_LEGACY', 'INPLAY_EXCLUDED')),
    -- Denormalized key markets for fast SQL Phase 2 fairness/calibration queries
    odd_1 NUMERIC(8, 3),
    odd_x NUMERIC(8, 3),
    odd_2 NUMERIC(8, 3),
    odd_1x NUMERIC(8, 3),
    odd_12 NUMERIC(8, 3),
    odd_x2 NUMERIC(8, 3),
    odd_over_1_5 NUMERIC(8, 3),
    odd_under_1_5 NUMERIC(8, 3),
    odd_over_2_5 NUMERIC(8, 3),
    odd_under_2_5 NUMERIC(8, 3),
    odd_home_over_1_5 NUMERIC(8, 3),
    odd_home_under_1_5 NUMERIC(8, 3),
    odd_away_over_1_5 NUMERIC(8, 3),
    odd_away_under_1_5 NUMERIC(8, 3),
    odd_gg NUMERIC(8, 3),
    odd_ng NUMERIC(8, 3),
    markets JSONB NOT NULL DEFAULT '{}'::jsonb,
    source TEXT NOT NULL DEFAULT 'collector',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (fixture_key, captured_at, source)
);

CREATE INDEX IF NOT EXISTS idx_vf_prematch_odds_fixture
    ON public.vf_prematch_odds (fixture_key, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_vf_prematch_odds_valid
    ON public.vf_prematch_odds (is_prematch, odds_timing, kickoff_at DESC);

-- ----------------------------------------------------------------------------
-- 4. PRIVATE PER-OWNER TABLES (Strictly Scoped by owner_id)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_bookings (
    id TEXT PRIMARY KEY,
    owner_id UUID NOT NULL,
    booking_code TEXT,
    share_url TEXT,
    is_paper BOOLEAN NOT NULL DEFAULT false,
    source TEXT NOT NULL DEFAULT 'chat',
    label TEXT,
    total_odds NUMERIC(10, 3) NOT NULL DEFAULT 1,
    slip_chance_pct NUMERIC(6, 2),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'WON', 'LOST', 'VOID')),
    legs_won INTEGER NOT NULL DEFAULT 0,
    legs_lost INTEGER NOT NULL DEFAULT 0,
    legs_pending INTEGER NOT NULL DEFAULT 0,
    total_legs INTEGER NOT NULL DEFAULT 0,
    net_profit_units NUMERIC(10, 3) NOT NULL DEFAULT 0,
    evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    settled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_user_bookings_owner_created
    ON public.user_bookings (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_bookings_owner_status
    ON public.user_bookings (owner_id, status);

CREATE TABLE IF NOT EXISTS public.user_patterns (
    id TEXT PRIMARY KEY,
    owner_id UUID NOT NULL,
    name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'auto'
        CHECK (source IN ('auto', 'ai', 'user')),
    conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
    pick TEXT NOT NULL,
    market TEXT NOT NULL,
    lifecycle_state TEXT NOT NULL DEFAULT 'NEW'
        CHECK (lifecycle_state IN ('NEW', 'TESTING', 'WATCHING', 'PROVEN', 'RETIRED')),
    patterns_tried_rank INTEGER,
    scores JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_patterns_owner_state
    ON public.user_patterns (owner_id, lifecycle_state);

CREATE TABLE IF NOT EXISTS public.user_picks (
    id TEXT PRIMARY KEY,
    owner_id UUID NOT NULL,
    booking_id TEXT REFERENCES public.user_bookings(id) ON DELETE CASCADE,
    pattern_id TEXT REFERENCES public.user_patterns(id) ON DELETE SET NULL,
    fixture_key TEXT NOT NULL,
    game_id TEXT,
    event_id TEXT,
    league TEXT NOT NULL,
    home_team TEXT NOT NULL,
    away_team TEXT NOT NULL,
    market TEXT NOT NULL,
    pick TEXT NOT NULL,
    odd NUMERIC(8, 3) NOT NULL DEFAULT 1,
    implied_prob_pct NUMERIC(6, 2),
    kickoff_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'WON', 'LOST', 'VOID')),
    final_score TEXT,
    ht_score TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    settled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_user_picks_owner_status
    ON public.user_picks (owner_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_picks_booking
    ON public.user_picks (booking_id);
CREATE INDEX IF NOT EXISTS idx_user_picks_fixture
    ON public.user_picks (fixture_key);

CREATE TABLE IF NOT EXISTS public.user_ideas (
    id TEXT PRIMARY KEY,
    owner_id UUID NOT NULL,
    raw_text TEXT NOT NULL,
    parsed_conditions JSONB,
    parsed_pick TEXT,
    status TEXT NOT NULL DEFAULT 'NEW'
        CHECK (status IN ('NEW', 'CONVERTED', 'REJECTED', 'ARCHIVED')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_ideas_owner
    ON public.user_ideas (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.user_rules (
    id TEXT PRIMARY KEY,
    owner_id UUID NOT NULL,
    name TEXT NOT NULL,
    rule_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_rules_owner
    ON public.user_rules (owner_id, active);

CREATE TABLE IF NOT EXISTS public.user_chats (
    id TEXT PRIMARY KEY,
    owner_id UUID NOT NULL,
    title TEXT NOT NULL DEFAULT 'New Chat',
    messages JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_chats_owner_updated
    ON public.user_chats (owner_id, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 5. SYSTEM LOCK TABLE (For Phase 4 refresh() Concurrency Lock)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.system_locks (
    lock_name TEXT PRIMARY KEY,
    locked_by TEXT NOT NULL,
    locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);

-- ----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (Strict Isolation)
-- - Shared tables (vf_matches, vf_prematch_odds): read-only for anon/authenticated,
--   writable by service_role.
-- - Private tables (api_keys, user_*): NO direct anon read/write unless
--   app.owner_id session setting matches (service_role bypasses RLS on server
--   and always filters by server-resolved owner_id).
-- ----------------------------------------------------------------------------
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vf_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vf_prematch_odds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_picks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_patterns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_ideas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_locks ENABLE ROW LEVEL SECURITY;

-- Shared read-only policies
DROP POLICY IF EXISTS "vf_matches_read_all" ON public.vf_matches;
CREATE POLICY "vf_matches_read_all"
    ON public.vf_matches FOR SELECT
    TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "vf_prematch_odds_read_all" ON public.vf_prematch_odds;
CREATE POLICY "vf_prematch_odds_read_all"
    ON public.vf_prematch_odds FOR SELECT
    TO anon, authenticated
    USING (true);

-- Private table policies (enforce owner_id match via request setting; service_role bypasses)
DROP POLICY IF EXISTS "user_bookings_owner_isolation" ON public.user_bookings;
CREATE POLICY "user_bookings_owner_isolation"
    ON public.user_bookings FOR ALL
    TO authenticated
    USING (owner_id::text = current_setting('app.owner_id', true))
    WITH CHECK (owner_id::text = current_setting('app.owner_id', true));

DROP POLICY IF EXISTS "user_picks_owner_isolation" ON public.user_picks;
CREATE POLICY "user_picks_owner_isolation"
    ON public.user_picks FOR ALL
    TO authenticated
    USING (owner_id::text = current_setting('app.owner_id', true))
    WITH CHECK (owner_id::text = current_setting('app.owner_id', true));

DROP POLICY IF EXISTS "user_patterns_owner_isolation" ON public.user_patterns;
CREATE POLICY "user_patterns_owner_isolation"
    ON public.user_patterns FOR ALL
    TO authenticated
    USING (owner_id::text = current_setting('app.owner_id', true))
    WITH CHECK (owner_id::text = current_setting('app.owner_id', true));

DROP POLICY IF EXISTS "user_ideas_owner_isolation" ON public.user_ideas;
CREATE POLICY "user_ideas_owner_isolation"
    ON public.user_ideas FOR ALL
    TO authenticated
    USING (owner_id::text = current_setting('app.owner_id', true))
    WITH CHECK (owner_id::text = current_setting('app.owner_id', true));

DROP POLICY IF EXISTS "user_rules_owner_isolation" ON public.user_rules;
CREATE POLICY "user_rules_owner_isolation"
    ON public.user_rules FOR ALL
    TO authenticated
    USING (owner_id::text = current_setting('app.owner_id', true))
    WITH CHECK (owner_id::text = current_setting('app.owner_id', true));

DROP POLICY IF EXISTS "user_chats_owner_isolation" ON public.user_chats;
CREATE POLICY "user_chats_owner_isolation"
    ON public.user_chats FOR ALL
    TO authenticated
    USING (owner_id::text = current_setting('app.owner_id', true))
    WITH CHECK (owner_id::text = current_setting('app.owner_id', true));

-- ----------------------------------------------------------------------------
-- 7. ONE-TIME IDEMPOTENT IMPORTER: public.virtual_matches -> public.vf_matches
-- Imports all 190,922+ existing rows without touching virtual_matches!
-- Normalizes DD/MM/YYYY and YYYY-MM-DD, computes goals and round_slot (1..10),
-- and explicitly labels missing pre-match odds.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.import_legacy_virtual_matches()
RETURNS TABLE(imported_matches BIGINT, imported_untimed_odds BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_matches BIGINT := 0;
    v_odds BIGINT := 0;
BEGIN
    WITH normalized AS (
        SELECT
            COALESCE(NULLIF(trim(vm.game_id), ''), 'UNKNOWN') AS raw_game_id,
            trim(vm.league) AS league,
            CASE
                WHEN trim(COALESCE(vm.match_date, '')) ~ '^\d{4}-\d{2}-\d{2}$'
                    THEN trim(vm.match_date)::date
                WHEN trim(COALESCE(vm.date, '')) ~ '^\d{4}-\d{2}-\d{2}$'
                    THEN trim(vm.date)::date
                WHEN trim(COALESCE(vm.date, '')) ~ '^\d{2}/\d{2}/\d{4}$'
                    THEN to_date(trim(vm.date), 'DD/MM/YYYY')
                ELSE NULL
            END AS norm_date,
            substring(trim(COALESCE(NULLIF(vm.match_time, ''), vm.time, '00:00')) from '^\d{2}:\d{2}') AS norm_time,
            trim(vm.home_team) AS home_team,
            trim(vm.away_team) AS away_team,
            replace(regexp_replace(trim(COALESCE(vm.score, '')), '\s+', '', 'g'), ':', '-') AS norm_score,
            CASE
                WHEN trim(COALESCE(vm.ht_score, '')) ~ '^\d+\s*[:\-]\s*\d+$'
                    THEN replace(regexp_replace(trim(vm.ht_score), '\s+', '', 'g'), ':', '-')
                ELSE NULL
            END AS norm_ht_score,
            vm.odds,
            COALESCE(NULLIF(trim(vm.source_tag), ''), 'legacy_virtual_matches') AS data_source,
            vm.created_at
        FROM public.virtual_matches vm
        WHERE vm.league IS NOT NULL
          AND vm.home_team IS NOT NULL
          AND vm.away_team IS NOT NULL
          AND trim(COALESCE(vm.score, '')) ~ '^\d+\s*[:\-]\s*\d+$'
    ),
    deduped AS (
        SELECT DISTINCT ON (lower(league), norm_date, norm_time, lower(home_team), lower(away_team))
            lower(league) || '|' || to_char(norm_date, 'YYYY-MM-DD') || '|' || norm_time || '|' || lower(home_team) || '|' || lower(away_team) AS fixture_key,
            raw_game_id,
            league,
            norm_date,
            norm_time,
            -- SportyBet vFootball times are Africa/Lagos (UTC+1)
            ((norm_date::text || ' ' || norm_time || ':00')::timestamp AT TIME ZONE 'Africa/Lagos') AS kickoff_at,
            home_team,
            away_team,
            norm_score,
            norm_ht_score,
            split_part(norm_score, '-', 1)::smallint AS home_goals,
            split_part(norm_score, '-', 2)::smallint AS away_goals,
            CASE WHEN norm_ht_score IS NOT NULL THEN split_part(norm_ht_score, '-', 1)::smallint ELSE NULL END AS ht_home_goals,
            CASE WHEN norm_ht_score IS NOT NULL THEN split_part(norm_ht_score, '-', 2)::smallint ELSE NULL END AS ht_away_goals,
            odds,
            data_source,
            created_at
        FROM normalized
        WHERE norm_date IS NOT NULL
          AND norm_time IS NOT NULL
        ORDER BY
            lower(league), norm_date, norm_time, lower(home_team), lower(away_team),
            (norm_ht_score IS NOT NULL) DESC,
            (odds IS NOT NULL) DESC,
            created_at DESC
    ),
    slotted AS (
        SELECT
            d.*,
            row_number() OVER (
                PARTITION BY d.league, d.norm_date, d.norm_time
                ORDER BY d.home_team ASC, d.raw_game_id ASC
            )::smallint AS round_slot,
            count(*) OVER (
                PARTITION BY d.league, d.norm_date, d.norm_time
            )::smallint AS round_size
        FROM deduped d
    )
    INSERT INTO public.vf_matches (
        fixture_key, game_id, league, match_date, match_time, kickoff_at,
        round_slot, round_size, home_team, away_team, status,
        score, ht_score, home_goals, away_goals, ht_home_goals, ht_away_goals,
        has_prematch_odds, odds_gap_reason, data_source
    )
    SELECT
        s.fixture_key,
        s.raw_game_id,
        s.league,
        s.norm_date,
        s.norm_time,
        s.kickoff_at,
        s.round_slot,
        s.round_size,
        s.home_team,
        s.away_team,
        'COMPLETED',
        s.norm_score,
        s.norm_ht_score,
        s.home_goals,
        s.away_goals,
        s.ht_home_goals,
        s.ht_away_goals,
        false,
        CASE
            WHEN s.odds IS NOT NULL THEN 'UNTIMED_LEGACY_ODDS_ONLY'
            ELSE 'NO_PREMATCH_ODDS'
        END,
        s.data_source
    FROM slotted s
    ON CONFLICT (fixture_key) DO UPDATE SET
        ht_score = COALESCE(public.vf_matches.ht_score, EXCLUDED.ht_score),
        ht_home_goals = COALESCE(public.vf_matches.ht_home_goals, EXCLUDED.ht_home_goals),
        ht_away_goals = COALESCE(public.vf_matches.ht_away_goals, EXCLUDED.ht_away_goals),
        round_slot = COALESCE(public.vf_matches.round_slot, EXCLUDED.round_slot),
        round_size = COALESCE(public.vf_matches.round_size, EXCLUDED.round_size),
        updated_at = now();

    GET DIAGNOSTICS v_matches = ROW_COUNT;

    -- Also preserve legacy odds snapshots clearly tagged as UNTIMED_LEGACY
    -- (captured_at = kickoff_at so is_prematch = false; never mixed with verified pre-match odds)
    INSERT INTO public.vf_prematch_odds (
        fixture_key, captured_at, kickoff_at, odds_timing,
        odd_1, odd_x, odd_2, odd_over_2_5, odd_under_2_5,
        markets, source
    )
    SELECT DISTINCT ON (m.fixture_key)
        m.fixture_key,
        m.kickoff_at,
        m.kickoff_at,
        'UNTIMED_LEGACY',
        NULLIF((vm.odds->>'home_win')::numeric, 0),
        NULLIF((vm.odds->>'draw')::numeric, 0),
        NULLIF((vm.odds->>'away_win')::numeric, 0),
        NULLIF((vm.odds->>'over')::numeric, 0),
        NULLIF((vm.odds->>'under')::numeric, 0),
        vm.odds,
        'legacy_virtual_matches'
    FROM public.vf_matches m
    JOIN public.virtual_matches vm
      ON lower(trim(vm.league)) = lower(m.league)
     AND lower(trim(vm.home_team)) = lower(m.home_team)
     AND lower(trim(vm.away_team)) = lower(m.away_team)
     AND substring(trim(COALESCE(NULLIF(vm.match_time, ''), vm.time, '')) from '^\d{2}:\d{2}') = m.match_time
     AND vm.odds IS NOT NULL
    WHERE m.kickoff_at IS NOT NULL
    ON CONFLICT (fixture_key, captured_at, source) DO NOTHING;

    GET DIAGNOSTICS v_odds = ROW_COUNT;

    RETURN QUERY SELECT v_matches, v_odds;
END;
$$;
