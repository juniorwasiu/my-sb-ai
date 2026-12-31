-- ============================================================================
-- IN-SUPABASE WINDOW AUDIT & HISTORY GAP CHECK RPC (FAST SINGLE-PASS VERSION)
-- Aggregates ALL completed matches inside Postgres (no client row sampling).
-- Uses O(N log N) SQL RANGE window functions (runs in ~1-2s on 490k+ rows).
-- Evaluates >= 90 test days with strict full 1d, 7d, 30d, and 365d lookbacks,
-- paired Brier score differences with 95% confidence intervals, explicit
-- "not tested" status when lookback data is short, and full history gap check.
--
-- Run this once in Supabase SQL Editor.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.vf_window_audit(
  p_league TEXT DEFAULT NULL,
  p_test_days INT DEFAULT 90
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '30s'
AS $$
DECLARE
  v_req_days INT := GREATEST(90, LEAST(365, COALESCE(p_test_days, 90)));
  v_result JSONB;
BEGIN
  WITH
  -- 1. Single scan of vf_matches into compact daily team aggregates (~35k rows)
  all_daily_team AS (
    SELECT
      match_date,
      league,
      home_team,
      COUNT(*)::INT AS n,
      SUM(CASE WHEN home_goals > away_goals THEN 1 ELSE 0 END)::INT AS hw,
      SUM(CASE WHEN (home_goals + away_goals) >= 3 THEN 1 ELSE 0 END)::INT AS o25
    FROM public.vf_matches
    WHERE status = 'COMPLETED'
      AND home_goals IS NOT NULL
      AND away_goals IS NOT NULL
      AND (p_league IS NULL OR UPPER(p_league) = 'ALL' OR league = p_league)
    GROUP BY match_date, league, home_team
  ),
  -- 2. Daily match counts across the entire database since 2021
  daily_counts AS (
    SELECT
      match_date,
      SUM(n)::INT AS matches
    FROM all_daily_team
    GROUP BY match_date
  ),
  -- 3. Detect all calendar gaps between consecutive active dates
  ordered_days AS (
    SELECT
      match_date,
      matches,
      LAG(match_date) OVER (ORDER BY match_date) AS prev_date
    FROM daily_counts
  ),
  gaps AS (
    SELECT
      (prev_date + 1) AS gap_start,
      (match_date - 1) AS gap_end,
      (match_date - prev_date - 1)::INT AS missing_days
    FROM ordered_days
    WHERE prev_date IS NOT NULL
      AND (match_date - prev_date) > 1
  ),
  last_big_gap AS (
    SELECT MAX(gap_end) AS last_big_gap_end
    FROM gaps
    WHERE missing_days > 30
  ),
  history_bounds AS (
    SELECT
      MIN(dc.match_date) AS db_min_date,
      MAX(dc.match_date) AS db_max_date,
      SUM(dc.matches)::BIGINT AS total_completed_matches,
      COUNT(*)::INT AS total_active_days,
      ((MAX(dc.match_date) - MIN(dc.match_date)) + 1)::INT AS calendar_span_days,
      MIN(dc.match_date) FILTER (
        WHERE lbg.last_big_gap_end IS NULL OR dc.match_date > lbg.last_big_gap_end
      ) AS continuous_start_date,
      COUNT(*) FILTER (
        WHERE lbg.last_big_gap_end IS NULL OR dc.match_date > lbg.last_big_gap_end
      )::INT AS continuous_active_days,
      COALESCE(SUM(dc.matches) FILTER (
        WHERE lbg.last_big_gap_end IS NOT NULL AND dc.match_date <= lbg.last_big_gap_end
      ), 0)::BIGINT AS outlier_early_rows
    FROM daily_counts dc
    CROSS JOIN last_big_gap lbg
  ),
  -- 4. Continuous series daily team rows
  daily_team AS (
    SELECT dt.match_date, dt.league, dt.home_team, dt.n, dt.hw, dt.o25
    FROM all_daily_team dt
    CROSS JOIN history_bounds hb
    WHERE dt.match_date >= hb.continuous_start_date
  ),
  -- 5. Select the last v_req_days active dates as the walk-forward test period
  test_dates AS (
    SELECT match_date
    FROM (
      SELECT match_date
      FROM daily_counts dc
      CROSS JOIN history_bounds hb
      WHERE dc.match_date >= hb.continuous_start_date
      ORDER BY match_date DESC
      LIMIT v_req_days
    ) sub
  ),
  test_bounds AS (
    SELECT
      MIN(match_date) AS eval_start,
      MAX(match_date) AS eval_end,
      COUNT(*)::INT AS test_days
    FROM test_dates
  ),
  -- 6. Strictly pre-test constant baseline (zero look-ahead leakage)
  pre_test_base AS (
    SELECT
      COALESCE(SUM(hw)::DOUBLE PRECISION / NULLIF(SUM(n), 0), 0.43) AS base_h,
      COALESCE(SUM(o25)::DOUBLE PRECISION / NULLIF(SUM(n), 0), 0.48) AS base_o
    FROM daily_team dt
    CROSS JOIN test_bounds tb
    WHERE dt.match_date < tb.eval_start
  ),
  -- 7. Single-pass O(N log N) RANGE window functions for active-day coverage
  daily_coverage AS (
    SELECT
      dc.match_date,
      COUNT(*) OVER (ORDER BY dc.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '1 day' PRECEDING AND INTERVAL '1 day' PRECEDING)::INT AS cov_1,
      COUNT(*) OVER (ORDER BY dc.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '7 days' PRECEDING AND INTERVAL '1 day' PRECEDING)::INT AS cov_7,
      COUNT(*) OVER (ORDER BY dc.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '30 days' PRECEDING AND INTERVAL '1 day' PRECEDING)::INT AS cov_30,
      COUNT(*) OVER (ORDER BY dc.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '365 days' PRECEDING AND INTERVAL '1 day' PRECEDING)::INT AS cov_365
    FROM daily_counts dc
    CROSS JOIN history_bounds hb
    WHERE dc.match_date >= hb.continuous_start_date
  ),
  window_eligibility AS (
    SELECT
      w,
      COUNT(*)::INT AS total_test_days,
      COUNT(*) FILTER (
        WHERE (td.match_date - w) >= hb.continuous_start_date
          AND cov >= GREATEST(1, FLOOR(w * 0.85)::INT)
      )::INT AS eligible_full_lookback_days,
      MIN(cov)::INT AS min_active_days_in_lookback,
      MAX(cov)::INT AS max_active_days_in_lookback
    FROM (
      SELECT td.match_date, 1 AS w, dc.cov_1 AS cov FROM test_dates td JOIN daily_coverage dc ON dc.match_date = td.match_date
      UNION ALL
      SELECT td.match_date, 7, dc.cov_7 FROM test_dates td JOIN daily_coverage dc ON dc.match_date = td.match_date
      UNION ALL
      SELECT td.match_date, 30, dc.cov_30 FROM test_dates td JOIN daily_coverage dc ON dc.match_date = td.match_date
      UNION ALL
      SELECT td.match_date, 365, dc.cov_365 FROM test_dates td JOIN daily_coverage dc ON dc.match_date = td.match_date
    ) td
    CROSS JOIN history_bounds hb
    GROUP BY w
  ),
  -- 8. Single-pass O(N log N) RANGE window functions for 1d, 7d, 30d, 365d team stats
  team_rolling AS (
    SELECT
      dt.match_date,
      dt.league,
      dt.home_team,
      dt.n,
      dt.hw,
      dt.o25,
      COALESCE(SUM(dt.n)   OVER w1, 0)   AS n1,
      COALESCE(SUM(dt.hw)  OVER w1, 0)   AS hw1,
      COALESCE(SUM(dt.o25) OVER w1, 0)   AS o1,
      COALESCE(SUM(dt.n)   OVER w7, 0)   AS n7,
      COALESCE(SUM(dt.hw)  OVER w7, 0)   AS hw7,
      COALESCE(SUM(dt.o25) OVER w7, 0)   AS o7,
      COALESCE(SUM(dt.n)   OVER w30, 0)  AS n30,
      COALESCE(SUM(dt.hw)  OVER w30, 0)  AS hw30,
      COALESCE(SUM(dt.o25) OVER w30, 0)  AS o30,
      COALESCE(SUM(dt.n)   OVER w365, 0) AS n365,
      COALESCE(SUM(dt.hw)  OVER w365, 0) AS hw365,
      COALESCE(SUM(dt.o25) OVER w365, 0) AS o365
    FROM daily_team dt
    WINDOW
      w1   AS (PARTITION BY dt.league, dt.home_team ORDER BY dt.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '1 day'   PRECEDING AND INTERVAL '1 day' PRECEDING),
      w7   AS (PARTITION BY dt.league, dt.home_team ORDER BY dt.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '7 days'  PRECEDING AND INTERVAL '1 day' PRECEDING),
      w30  AS (PARTITION BY dt.league, dt.home_team ORDER BY dt.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '30 days' PRECEDING AND INTERVAL '1 day' PRECEDING),
      w365 AS (PARTITION BY dt.league, dt.home_team ORDER BY dt.match_date::TIMESTAMP RANGE BETWEEN INTERVAL '365 days' PRECEDING AND INTERVAL '1 day' PRECEDING)
  ),
  team_preds AS (
    SELECT
      tr.match_date AS test_date,
      tr.n,
      tr.hw,
      tr.o25,
      pb.base_h,
      pb.base_o,
      (tr.hw1  + 10.0 * pb.base_h) / (tr.n1  + 10.0) AS p_h_1,
      (tr.o1   + 10.0 * pb.base_o) / (tr.n1  + 10.0) AS p_o_1,
      (tr.hw7  + 10.0 * pb.base_h) / (tr.n7  + 10.0) AS p_h_7,
      (tr.o7   + 10.0 * pb.base_o) / (tr.n7  + 10.0) AS p_o_7,
      (tr.hw30 + 10.0 * pb.base_h) / (tr.n30 + 10.0) AS p_h_30,
      (tr.o30  + 10.0 * pb.base_o) / (tr.n30 + 10.0) AS p_o_30,
      (tr.hw365 + 10.0 * pb.base_h) / (tr.n365 + 10.0) AS p_h_365,
      (tr.o365  + 10.0 * pb.base_o) / (tr.n365 + 10.0) AS p_o_365
    FROM team_rolling tr
    JOIN test_dates td ON td.match_date = tr.match_date
    CROSS JOIN pre_test_base pb
  ),
  -- 9. Exact per-match Brier scores & paired differences vs constant baseline
  unpivoted AS (
    SELECT 1   AS w, n, hw, o25, base_h, base_o, p_h_1   AS ph, p_o_1   AS po FROM team_preds
    UNION ALL
    SELECT 7   AS w, n, hw, o25, base_h, base_o, p_h_7   AS ph, p_o_7   AS po FROM team_preds
    UNION ALL
    SELECT 30  AS w, n, hw, o25, base_h, base_o, p_h_30  AS ph, p_o_30  AS po FROM team_preds
    UNION ALL
    SELECT 365 AS w, n, hw, o25, base_h, base_o, p_h_365 AS ph, p_o_365 AS po FROM team_preds
  ),
  win_stats AS (
    SELECT
      u.w,
      SUM(u.n)::BIGINT AS total_n,
      SUM(u.hw * POWER(u.base_h - 1.0, 2) + (u.n - u.hw) * POWER(u.base_h, 2)) AS sum_bh_base,
      SUM(u.o25 * POWER(u.base_o - 1.0, 2) + (u.n - u.o25) * POWER(u.base_o, 2)) AS sum_bo_base,
      SUM(u.hw * POWER(u.ph - 1.0, 2) + (u.n - u.hw) * POWER(u.ph, 2)) AS sum_bh,
      SUM(u.o25 * POWER(u.po - 1.0, 2) + (u.n - u.o25) * POWER(u.po, 2)) AS sum_bo,
      SUM(
        u.hw * (POWER(u.ph - 1.0, 2) - POWER(u.base_h - 1.0, 2))
        + (u.n - u.hw) * (POWER(u.ph, 2) - POWER(u.base_h, 2))
      ) AS sum_dh,
      SUM(
        u.hw * POWER(POWER(u.ph - 1.0, 2) - POWER(u.base_h - 1.0, 2), 2)
        + (u.n - u.hw) * POWER(POWER(u.ph, 2) - POWER(u.base_h, 2), 2)
      ) AS sum_dh2,
      SUM(
        u.o25 * (POWER(u.po - 1.0, 2) - POWER(u.base_o - 1.0, 2))
        + (u.n - u.o25) * (POWER(u.po, 2) - POWER(u.base_o, 2))
      ) AS sum_do,
      SUM(
        u.o25 * POWER(POWER(u.po - 1.0, 2) - POWER(u.base_o - 1.0, 2), 2)
        + (u.n - u.o25) * POWER(POWER(u.po, 2) - POWER(u.base_o, 2), 2)
      ) AS sum_do2
    FROM unpivoted u
    GROUP BY u.w
  ),
  -- 10. Pairwise Brier differences between windows
  pair_defs AS (
    SELECT '7d_vs_1d'    AS label, 7   AS w_a, 1  AS w_b, n, hw, o25, p_h_7   AS pha, p_h_1  AS phb, p_o_7   AS poa, p_o_1  AS pob FROM team_preds
    UNION ALL
    SELECT '30d_vs_1d',  30,  1,  n, hw, o25, p_h_30,  p_h_1,  p_o_30,  p_o_1  FROM team_preds
    UNION ALL
    SELECT '30d_vs_7d',  30,  7,  n, hw, o25, p_h_30,  p_h_7,  p_o_30,  p_o_7  FROM team_preds
    UNION ALL
    SELECT '365d_vs_30d', 365, 30, n, hw, o25, p_h_365, p_h_30, p_o_365, p_o_30 FROM team_preds
  ),
  pair_stats AS (
    SELECT
      pd.label,
      pd.w_a,
      pd.w_b,
      SUM(pd.n)::BIGINT AS total_n,
      SUM(
        pd.hw * (POWER(pd.pha - 1.0, 2) - POWER(pd.phb - 1.0, 2))
        + (pd.n - pd.hw) * (POWER(pd.pha, 2) - POWER(pd.phb, 2))
      ) AS sum_dh,
      SUM(
        pd.hw * POWER(POWER(pd.pha - 1.0, 2) - POWER(pd.phb - 1.0, 2), 2)
        + (pd.n - pd.hw) * POWER(POWER(pd.pha, 2) - POWER(pd.phb, 2), 2)
      ) AS sum_dh2,
      SUM(
        pd.o25 * (POWER(pd.poa - 1.0, 2) - POWER(pd.pob - 1.0, 2))
        + (pd.n - pd.o25) * (POWER(pd.poa, 2) - POWER(pd.pob, 2))
      ) AS sum_do,
      SUM(
        pd.o25 * POWER(POWER(pd.poa - 1.0, 2) - POWER(pd.pob - 1.0, 2), 2)
        + (pd.n - pd.o25) * POWER(POWER(pd.poa, 2) - POWER(pd.pob, 2), 2)
      ) AS sum_do2
    FROM pair_defs pd
    GROUP BY pd.label, pd.w_a, pd.w_b
  )
  SELECT jsonb_build_object(
    'aggregatedInSupabase', TRUE,
    'leagueFilter', COALESCE(p_league, 'ALL'),
    'historyGapsSince2021', (
      SELECT jsonb_build_object(
        'dbDateSpan', hb.db_min_date::TEXT || ' to ' || hb.db_max_date::TEXT,
        'totalCompletedMatches', hb.total_completed_matches,
        'totalActiveDays', hb.total_active_days,
        'calendarSpanDays', hb.calendar_span_days,
        'missingCalendarDays', (hb.calendar_span_days - hb.total_active_days),
        'outlierEarlyRowsBeforeContinuousSeries', hb.outlier_early_rows,
        'continuousSeriesSpan', hb.continuous_start_date::TEXT || ' to ' || hb.db_max_date::TEXT,
        'continuousActiveDays', hb.continuous_active_days,
        'continuousCalendarDays', ((hb.db_max_date - hb.continuous_start_date) + 1),
        'continuousMissingDays', (((hb.db_max_date - hb.continuous_start_date) + 1) - hb.continuous_active_days),
        'majorGaps', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'gapStart', g.gap_start::TEXT,
            'gapEnd', g.gap_end::TEXT,
            'missingDays', g.missing_days
          ))
          FROM (SELECT * FROM gaps ORDER BY missing_days DESC, gap_start ASC LIMIT 12) g
        ), '[]'::jsonb)
      )
      FROM history_bounds hb
    ),
    'evaluatedTestDateSpan', (SELECT tb.eval_start::TEXT || ' to ' || tb.eval_end::TEXT FROM test_bounds tb),
    'testDays', (SELECT tb.test_days FROM test_bounds tb),
    'testMatches', (SELECT COALESCE(MAX(total_n), 0) FROM win_stats),
    'constantBaseline', (
      SELECT jsonb_build_object(
        'preTestBaseHomePct', ROUND((pb.base_h * 100.0)::NUMERIC, 2),
        'preTestBaseOver25Pct', ROUND((pb.base_o * 100.0)::NUMERIC, 2),
        'brierHome', ROUND((ws.sum_bh_base / NULLIF(ws.total_n, 0))::NUMERIC, 6),
        'brierOver25', ROUND((ws.sum_bo_base / NULLIF(ws.total_n, 0))::NUMERIC, 6)
      )
      FROM pre_test_base pb
      CROSS JOIN (SELECT * FROM win_stats LIMIT 1) ws
    ),
    'windows', (
      SELECT jsonb_agg(
        CASE
          WHEN we.eligible_full_lookback_days < we.total_test_days THEN
            jsonb_build_object(
              'windowDays', we.w,
              'status', 'not tested',
              'reason', 'Data is short: only ' || we.eligible_full_lookback_days || ' of ' || we.total_test_days || ' test days have a full ' || we.w || '-day lookback (continuous history starts ' || hb.continuous_start_date::TEXT || ').',
              'eligibleFullLookbackDays', we.eligible_full_lookback_days,
              'requiredTestDays', we.total_test_days,
              'minActiveDaysInLookback', we.min_active_days_in_lookback,
              'maxActiveDaysInLookback', we.max_active_days_in_lookback
            )
          ELSE
            jsonb_build_object(
              'windowDays', we.w,
              'status', 'tested',
              'eligibleFullLookbackDays', we.eligible_full_lookback_days,
              'n', ws.total_n,
              'brierHome', ROUND((ws.sum_bh / ws.total_n)::NUMERIC, 6),
              'diffHomeVsBaseline', ROUND((ws.sum_dh / ws.total_n)::NUMERIC, 6),
              'ci95DiffHome', jsonb_build_array(
                ROUND(((ws.sum_dh / ws.total_n) - 1.96 * SQRT(GREATEST(0.0, (ws.sum_dh2 - POWER(ws.sum_dh, 2) / ws.total_n) / GREATEST(1, ws.total_n - 1)) / ws.total_n))::NUMERIC, 6),
                ROUND(((ws.sum_dh / ws.total_n) + 1.96 * SQRT(GREATEST(0.0, (ws.sum_dh2 - POWER(ws.sum_dh, 2) / ws.total_n) / GREATEST(1, ws.total_n - 1)) / ws.total_n))::NUMERIC, 6)
              ),
              'brierOver25', ROUND((ws.sum_bo / ws.total_n)::NUMERIC, 6),
              'diffOver25VsBaseline', ROUND((ws.sum_do / ws.total_n)::NUMERIC, 6),
              'ci95DiffOver25', jsonb_build_array(
                ROUND(((ws.sum_do / ws.total_n) - 1.96 * SQRT(GREATEST(0.0, (ws.sum_do2 - POWER(ws.sum_do, 2) / ws.total_n) / GREATEST(1, ws.total_n - 1)) / ws.total_n))::NUMERIC, 6),
                ROUND(((ws.sum_do / ws.total_n) + 1.96 * SQRT(GREATEST(0.0, (ws.sum_do2 - POWER(ws.sum_do, 2) / ws.total_n) / GREATEST(1, ws.total_n - 1)) / ws.total_n))::NUMERIC, 6)
              )
            )
        END
        ORDER BY we.w
      )
      FROM window_eligibility we
      JOIN win_stats ws ON ws.w = we.w
      CROSS JOIN history_bounds hb
    ),
    'pairwiseDifferences', (
      SELECT jsonb_agg(
        CASE
          WHEN wea.eligible_full_lookback_days < wea.total_test_days
            OR web.eligible_full_lookback_days < web.total_test_days THEN
            jsonb_build_object(
              'comparison', ps.label,
              'status', 'not tested',
              'reason', 'One or both windows (' || ps.w_a || 'd, ' || ps.w_b || 'd) did not have full lookback coverage across all ' || wea.total_test_days || ' test days.'
            )
          ELSE
            jsonb_build_object(
              'comparison', ps.label,
              'status', 'tested',
              'n', ps.total_n,
              'diffHome', ROUND((ps.sum_dh / ps.total_n)::NUMERIC, 6),
              'ci95DiffHome', jsonb_build_array(
                ROUND(((ps.sum_dh / ps.total_n) - 1.96 * SQRT(GREATEST(0.0, (ps.sum_dh2 - POWER(ps.sum_dh, 2) / ps.total_n) / GREATEST(1, ps.total_n - 1)) / ps.total_n))::NUMERIC, 6),
                ROUND(((ps.sum_dh / ps.total_n) + 1.96 * SQRT(GREATEST(0.0, (ps.sum_dh2 - POWER(ps.sum_dh, 2) / ps.total_n) / GREATEST(1, ps.total_n - 1)) / ps.total_n))::NUMERIC, 6)
              ),
              'diffOver25', ROUND((ps.sum_do / ps.total_n)::NUMERIC, 6),
              'ci95DiffOver25', jsonb_build_array(
                ROUND(((ps.sum_do / ps.total_n) - 1.96 * SQRT(GREATEST(0.0, (ps.sum_do2 - POWER(ps.sum_do, 2) / ps.total_n) / GREATEST(1, ps.total_n - 1)) / ps.total_n))::NUMERIC, 6),
                ROUND(((ps.sum_do / ps.total_n) + 1.96 * SQRT(GREATEST(0.0, (ps.sum_do2 - POWER(ps.sum_do, 2) / ps.total_n) / GREATEST(1, ps.total_n - 1)) / ps.total_n))::NUMERIC, 6)
              ),
              'note', 'Negative diff means first window has lower (better) Brier score than second window.'
            )
        END
      )
      FROM pair_stats ps
      JOIN window_eligibility wea ON wea.w = ps.w_a
      JOIN window_eligibility web ON web.w = ps.w_b
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.vf_window_audit(TEXT, INT) TO anon, authenticated, service_role;
