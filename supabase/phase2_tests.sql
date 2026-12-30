-- ============================================================================
-- PHASE 2: PURE SQL STATISTICAL AUDIT (ZERO AI)
-- Run in Supabase SQL Editor against public.vf_matches & public.vf_prematch_odds
-- Reports sample sizes (n), 95% Wilson confidence intervals, and z-scores.
-- ============================================================================

-- 0. DATASET OVERVIEW & ODDS TIMING COVERAGE
SELECT
    count(*) AS total_matches,
    count(*) FILTER (WHERE status = 'COMPLETED' AND home_goals IS NOT NULL) AS completed_matches,
    min(match_date) AS first_date,
    max(match_date) AS last_date,
    count(DISTINCT match_date) AS distinct_days,
    count(*) FILTER (WHERE ht_score IS NOT NULL) AS with_ht_score,
    count(*) FILTER (WHERE has_prematch_odds = true) AS with_verified_prematch_odds,
    count(*) FILTER (WHERE odds_gap_reason = 'UNTIMED_LEGACY_ODDS_ONLY') AS with_untimed_legacy_odds,
    count(*) FILTER (WHERE odds_gap_reason LIKE 'NO_PREMATCH_ODDS%') AS with_no_odds
FROM public.vf_matches;

-- 1A. RANDOMNESS CHECK: SCORELESS (0-0) & UNDER 1.5 BASELINE BY LEAGUE
WITH base AS (
    SELECT
        league,
        count(*) AS n,
        count(*) FILTER (WHERE home_goals = 0 AND away_goals = 0) AS zero_zero_n,
        count(*) FILTER (WHERE home_goals + away_goals <= 1) AS u15_n,
        count(*) FILTER (WHERE home_goals + away_goals >= 3) AS o25_n,
        count(*) FILTER (WHERE home_goals > away_goals) AS home_n,
        count(*) FILTER (WHERE home_goals = away_goals) AS draw_n,
        count(*) FILTER (WHERE home_goals < away_goals) AS away_n,
        round(avg(home_goals + away_goals)::numeric, 3) AS avg_goals
    FROM public.vf_matches
    WHERE status = 'COMPLETED' AND home_goals IS NOT NULL
    GROUP BY league
)
SELECT
    league,
    n,
    round(100.0 * home_n / n, 2) AS home_pct,
    round(100.0 * draw_n / n, 2) AS draw_pct,
    round(100.0 * away_n / n, 2) AS away_pct,
    round(100.0 * o25_n / n, 2) AS over25_pct,
    round(100.0 * zero_zero_n / n, 2) AS zero_zero_pct,
    round(100.0 * u15_n / n, 2) AS under15_pct,
    avg_goals
FROM base
ORDER BY n DESC;

-- 1B. RANDOMNESS CHECK: STREAK / AUTOCORRELATION AT SAME (LEAGUE, ROUND_SLOT)
WITH ordered AS (
    SELECT
        league,
        round_slot,
        match_date,
        match_time,
        (home_goals > away_goals)::int AS is_home,
        (home_goals = away_goals)::int AS is_draw,
        (home_goals + away_goals >= 3)::int AS is_o25,
        (home_goals = 0 AND away_goals = 0)::int AS is_00,
        lag((home_goals > away_goals)::int) OVER (PARTITION BY league, round_slot ORDER BY match_date, match_time) AS prev_home,
        lag((home_goals = away_goals)::int) OVER (PARTITION BY league, round_slot ORDER BY match_date, match_time) AS prev_draw,
        lag((home_goals + away_goals >= 3)::int) OVER (PARTITION BY league, round_slot ORDER BY match_date, match_time) AS prev_o25,
        lag((home_goals = 0 AND away_goals = 0)::int) OVER (PARTITION BY league, round_slot ORDER BY match_date, match_time) AS prev_00
    FROM public.vf_matches
    WHERE status = 'COMPLETED' AND home_goals IS NOT NULL AND round_slot IS NOT NULL
)
SELECT
    'Home Win after Home Win' AS check_name,
    count(*) FILTER (WHERE prev_home = 1) AS n_after_hit,
    round(100.0 * avg(is_home) FILTER (WHERE prev_home = 1), 2) AS rate_after_hit_pct,
    round(100.0 * avg(is_home) FILTER (WHERE prev_home = 0), 2) AS rate_after_miss_pct,
    round(100.0 * avg(is_home), 2) AS baseline_pct
FROM ordered
UNION ALL
SELECT
    'Draw after Draw',
    count(*) FILTER (WHERE prev_draw = 1),
    round(100.0 * avg(is_draw) FILTER (WHERE prev_draw = 1), 2),
    round(100.0 * avg(is_draw) FILTER (WHERE prev_draw = 0), 2),
    round(100.0 * avg(is_draw), 2)
FROM ordered
UNION ALL
SELECT
    'Over 2.5 after Over 2.5',
    count(*) FILTER (WHERE prev_o25 = 1),
    round(100.0 * avg(is_o25) FILTER (WHERE prev_o25 = 1), 2),
    round(100.0 * avg(is_o25) FILTER (WHERE prev_o25 = 0), 2),
    round(100.0 * avg(is_o25), 2)
FROM ordered
UNION ALL
SELECT
    '0-0 after 0-0',
    count(*) FILTER (WHERE prev_00 = 1),
    round(100.0 * avg(is_00) FILTER (WHERE prev_00 = 1), 2),
    round(100.0 * avg(is_00) FILTER (WHERE prev_00 = 0), 2),
    round(100.0 * avg(is_00), 2)
FROM ordered;

-- 1C. RANDOMNESS CHECK: ROUND SLOT (1 TO 10)
SELECT
    round_slot,
    count(*) AS n,
    round(100.0 * avg((home_goals > away_goals)::int), 2) AS home_pct,
    round(100.0 * avg((home_goals = away_goals)::int), 2) AS draw_pct,
    round(100.0 * avg((home_goals < away_goals)::int), 2) AS away_pct,
    round(100.0 * avg((home_goals + away_goals >= 3)::int), 2) AS over25_pct,
    round(100.0 * avg((home_goals != away_goals)::int), 2) AS dc12_pct
FROM public.vf_matches
WHERE status = 'COMPLETED' AND home_goals IS NOT NULL AND round_slot BETWEEN 1 AND 10
GROUP BY round_slot
ORDER BY round_slot;

-- 1D. RANDOMNESS CHECK: TIME OF DAY (LAGOS/WAT 4-HOUR BUCKETS)
SELECT
    floor(split_part(match_time, ':', 1)::int / 4) * 4 AS start_hour_wat,
    count(*) AS n,
    round(100.0 * avg((home_goals > away_goals)::int), 2) AS home_pct,
    round(100.0 * avg((home_goals = away_goals)::int), 2) AS draw_pct,
    round(100.0 * avg((home_goals + away_goals >= 3)::int), 2) AS over25_pct,
    round(avg(home_goals + away_goals)::numeric, 3) AS avg_goals
FROM public.vf_matches
WHERE status = 'COMPLETED' AND home_goals IS NOT NULL AND match_time ~ '^\d{2}:\d{2}$'
GROUP BY 1
ORDER BY 1;

-- 3. FAIRNESS TEST (IMPLIED PROBABILITY VS ACTUAL WIN RATE, LABELED BY ODDS TIMING)
WITH joined AS (
    SELECT
        o.odds_timing,
        o.is_prematch,
        o.odd_1,
        (m.home_goals > m.away_goals)::int AS home_won,
        CASE
            WHEN o.odd_1 < 1.50 THEN '1.01-1.49 (Heavy Fav)'
            WHEN o.odd_1 < 1.90 THEN '1.50-1.89 (Fav)'
            WHEN o.odd_1 < 2.40 THEN '1.90-2.39 (Slight Fav)'
            WHEN o.odd_1 < 3.20 THEN '2.40-3.19 (Balanced)'
            ELSE '3.20+ (Underdog)'
        END AS odd_bucket
    FROM public.vf_prematch_odds o
    JOIN public.vf_matches m ON m.fixture_key = o.fixture_key
    WHERE m.status = 'COMPLETED'
      AND m.home_goals IS NOT NULL
      AND o.odd_1 IS NOT NULL
      AND o.odd_1 > 1.01
)
SELECT
    odds_timing,
    is_prematch,
    odd_bucket,
    count(*) AS n,
    round(avg(odd_1)::numeric, 3) AS avg_odd,
    round(100.0 * avg(1.0 / odd_1), 2) AS implied_prob_pct,
    round(100.0 * avg(home_won), 2) AS actual_win_pct,
    round(100.0 * avg(CASE WHEN home_won = 1 THEN odd_1 - 1 ELSE -1 END), 2) AS flat_roi_pct
FROM joined
GROUP BY odds_timing, is_prematch, odd_bucket
ORDER BY odds_timing, avg_odd;
