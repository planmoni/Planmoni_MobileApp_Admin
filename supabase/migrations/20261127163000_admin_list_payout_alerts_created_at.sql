-- Include destination account created_at on payout alerts, plus newest_at for
-- the sidebar "new alerts" indicator.

CREATE OR REPLACE FUNCTION public.admin_list_payout_alerts(
  p_alert_type text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit  integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_term   text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_type   text := lower(NULLIF(btrim(COALESCE(p_alert_type, '')), ''));
  v_q      text;
  v_rows   jsonb;
  v_total  bigint;
  v_facets jsonb;
  v_newest timestamptz;
  v_tomorrow date := (CURRENT_DATE + 1);
BEGIN
  IF NOT (
    public.is_super_admin()
    OR public.has_permission('payout_plans.list')
    OR public.has_permission('payout_plans.details')
    OR public.is_admin()
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not allowed to view payout alerts';
  END IF;

  IF v_type IN ('all', '') THEN
    v_type := NULL;
  END IF;

  IF v_term IS NOT NULL THEN
    v_q := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH deposit AS (
    SELECT DISTINCT ON (user_id)
      user_id,
      source,
      account_number,
      account_name,
      bank_name
    FROM (
      SELECT
        s.user_id,
        'safehaven'::text AS source,
        s.account_number,
        s.account_name,
        'Safe Haven Microfinance Bank'::text AS bank_name,
        1 AS prio
      FROM safehaven_accounts s
      WHERE COALESCE(s.is_deleted, false) = false
        AND s.account_number IS NOT NULL
        AND s.account_number <> ''
        AND s.account_number NOT ILIKE 'PENDING_%'

      UNION ALL

      SELECT
        n.user_id,
        'nomba'::text,
        n.bank_account_number,
        COALESCE(NULLIF(btrim(n.bank_account_name), ''), NULLIF(btrim(n.account_name), '')),
        COALESCE(NULLIF(btrim(n.bank_name), ''), 'Nombank MFB'),
        2
      FROM nomba_virtual_accounts n
      WHERE n.bank_account_number IS NOT NULL
        AND n.bank_account_number <> ''
    ) x
    ORDER BY user_id, prio
  ),
  plans AS (
    SELECT
      pp.id AS plan_id,
      pp.user_id,
      pp.name AS plan_name,
      pp.status AS plan_status,
      pp.frequency,
      pp.duration,
      pp.completed_payouts,
      pp.start_date,
      pp.next_payout_date,
      pp.payout_amount,
      pp.total_amount,
      pp.created_at AS plan_created_at,
      p.first_name,
      p.last_name,
      p.email,
      COALESCE(pa.account_number, ba.account_number) AS dest_number,
      COALESCE(pa.account_name, ba.account_name) AS dest_name,
      COALESCE(pa.bank_name, ba.bank_name) AS dest_bank_name,
      COALESCE(pa.bank_code, ba.bank_code) AS dest_bank_code,
      COALESCE(pa.created_at, ba.created_at) AS dest_created_at,
      CASE WHEN pa.id IS NOT NULL THEN 'payout_accounts' ELSE 'bank_accounts' END AS dest_source,
      d.source AS deposit_source,
      d.account_number AS deposit_number,
      d.account_name AS deposit_name,
      d.bank_name AS deposit_bank_name,
      lower(regexp_replace(
        btrim(regexp_replace(COALESCE(d.account_name, ''), '^\s*planmoni\s*/\s*', '', 'i')),
        '\s+', ' ', 'g'
      )) AS deposit_name_n,
      lower(regexp_replace(btrim(COALESCE(pa.account_name, ba.account_name, '')), '\s+', ' ', 'g')) AS dest_name_n,
      lower(regexp_replace(
        btrim(COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')),
        '\s+', ' ', 'g'
      )) AS profile_name_n,
      (
        pp.frequency = 'custom'
        AND pp.duration = 1
        AND (
          pp.next_payout_date::date = v_tomorrow
          OR EXISTS (
            SELECT 1
            FROM custom_payout_dates cpd
            WHERE cpd.payout_plan_id = pp.id
              AND cpd.payout_date = v_tomorrow
          )
        )
      ) AS is_custom_tomorrow
    FROM payout_plans pp
    JOIN profiles p ON p.id = pp.user_id
    LEFT JOIN payout_accounts pa ON pa.id = pp.payout_account_id
    LEFT JOIN bank_accounts ba ON ba.id = pp.bank_account_id
    LEFT JOIN deposit d ON d.user_id = pp.user_id
    WHERE pp.status = 'active'
      AND pp.completed_payouts < pp.duration
      AND (pp.payout_account_id IS NOT NULL OR pp.bank_account_id IS NOT NULL)
  ),
  classified AS (
    SELECT
      pl.*,
      (
        pl.deposit_number IS NOT NULL
        AND pl.dest_number IS NOT NULL
        AND regexp_replace(pl.deposit_number, '\s', '', 'g')
          <> regexp_replace(pl.dest_number, '\s', '', 'g')
        AND NOT (
          COALESCE((
            SELECT bool_and(position(w IN pl.dest_name_n) > 0)
            FROM unnest(string_to_array(pl.deposit_name_n, ' ')) w
            WHERE length(w) >= 3
          ), false)
          OR COALESCE((
            SELECT bool_and(position(w IN pl.dest_name_n) > 0)
            FROM unnest(string_to_array(pl.profile_name_n, ' ')) w
            WHERE length(w) >= 3
          ), false)
          OR COALESCE((
            SELECT bool_and(position(w IN pl.deposit_name_n) > 0 OR position(w IN pl.profile_name_n) > 0)
            FROM unnest(string_to_array(pl.dest_name_n, ' ')) w
            WHERE length(w) >= 3
          ), false)
        )
      ) AS is_destination_mismatch
    FROM plans pl
  ),
  alerts AS (
    SELECT
      c.*,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN c.is_destination_mismatch THEN 'destination_mismatch' END,
        CASE WHEN c.is_custom_tomorrow THEN 'custom_one_off_tomorrow' END
      ], NULL) AS alert_types
    FROM classified c
  ),
  scoped AS (
    SELECT *
    FROM alerts a
    WHERE cardinality(a.alert_types) > 0
      AND (v_type IS NULL OR v_type = ANY (a.alert_types))
      AND (
        v_q IS NULL
        OR (COALESCE(a.first_name, '') || ' ' || COALESCE(a.last_name, '')) ILIKE v_q ESCAPE '\'
        OR a.email ILIKE v_q ESCAPE '\'
        OR a.plan_name ILIKE v_q ESCAPE '\'
        OR a.dest_number ILIKE v_q ESCAPE '\'
        OR a.dest_name ILIKE v_q ESCAPE '\'
        OR a.deposit_number ILIKE v_q ESCAPE '\'
        OR a.deposit_name ILIKE v_q ESCAPE '\'
      )
  ),
  facets AS (
    SELECT jsonb_build_array(
      jsonb_build_object(
        'alert_type', 'all',
        'count', (SELECT COUNT(*) FROM alerts)
      ),
      jsonb_build_object(
        'alert_type', 'destination_mismatch',
        'count', (SELECT COUNT(*) FROM alerts x WHERE 'destination_mismatch' = ANY (x.alert_types))
      ),
      jsonb_build_object(
        'alert_type', 'custom_one_off_tomorrow',
        'count', (SELECT COUNT(*) FROM alerts x WHERE 'custom_one_off_tomorrow' = ANY (x.alert_types))
      )
    ) AS data
  ),
  page AS (
    SELECT *
    FROM scoped
    ORDER BY
      CASE WHEN 'destination_mismatch' = ANY (alert_types) THEN 0 ELSE 1 END,
      next_payout_date ASC NULLS LAST,
      plan_created_at DESC NULLS LAST,
      plan_id
    LIMIT v_limit OFFSET v_offset
  )
  SELECT
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'alert_types', p.alert_types,
        'user_id', p.user_id,
        'user_first_name', p.first_name,
        'user_last_name', p.last_name,
        'user_email', p.email,
        'plan_id', p.plan_id,
        'plan_name', p.plan_name,
        'plan_status', p.plan_status,
        'frequency', p.frequency,
        'duration', p.duration,
        'completed_payouts', p.completed_payouts,
        'start_date', p.start_date,
        'next_payout_date', p.next_payout_date,
        'payout_amount', p.payout_amount,
        'total_amount', p.total_amount,
        'plan_created_at', p.plan_created_at,
        'destination', jsonb_build_object(
          'account_number', p.dest_number,
          'account_name', p.dest_name,
          'bank_name', p.dest_bank_name,
          'bank_code', p.dest_bank_code,
          'created_at', p.dest_created_at,
          'source', p.dest_source
        ),
        'deposit', CASE
          WHEN p.deposit_number IS NULL THEN NULL
          ELSE jsonb_build_object(
            'account_number', p.deposit_number,
            'account_name', p.deposit_name,
            'bank_name', p.deposit_bank_name,
            'source', p.deposit_source
          )
        END
      ) ORDER BY
        CASE WHEN 'destination_mismatch' = ANY (p.alert_types) THEN 0 ELSE 1 END,
        p.next_payout_date ASC NULLS LAST,
        p.plan_created_at DESC NULLS LAST,
        p.plan_id
      )
      FROM page p
    ), '[]'::jsonb),
    (SELECT COUNT(*) FROM scoped),
    (SELECT data FROM facets),
    (SELECT MAX(GREATEST(a.plan_created_at, a.dest_created_at)) FROM alerts a)
  INTO v_rows, v_total, v_facets, v_newest;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total', v_total,
    'facets', v_facets,
    'newest_at', v_newest
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_payout_alerts(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_payout_alerts(text, text, integer, integer) TO authenticated;
