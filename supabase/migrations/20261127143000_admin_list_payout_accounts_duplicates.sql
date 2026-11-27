-- Add duplicates filter: accounts whose account_number appears on more than one payout_accounts row.

CREATE OR REPLACE FUNCTION public.admin_list_payout_accounts(
  p_search text DEFAULT NULL,
  p_default_only boolean DEFAULT NULL,
  p_has_plans text DEFAULT NULL,
  p_duplicates_only boolean DEFAULT NULL,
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
  v_plans  text := lower(NULLIF(btrim(COALESCE(p_has_plans, '')), ''));
  v_q      text;
  v_rows   jsonb;
  v_total  bigint;
BEGIN
  IF NOT (
    public.is_super_admin()
    OR public.has_permission('payout_plans.list')
    OR public.has_permission('payout_plans.details')
    OR public.is_admin()
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not allowed to view payout accounts';
  END IF;

  IF v_plans IN ('all', '') THEN
    v_plans := NULL;
  END IF;

  IF v_term IS NOT NULL THEN
    v_q := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH scoped AS (
    SELECT
      pa.id,
      pa.user_id,
      pa.account_name,
      pa.account_number,
      pa.bank_name,
      pa.bank_code,
      pa.is_default,
      pa.created_at,
      pa.updated_at,
      pr.email AS user_email,
      pr.first_name AS user_first_name,
      pr.last_name AS user_last_name,
      CASE
        WHEN nullif(btrim(COALESCE(pa.account_number, '')), '') IS NULL THEN 1
        ELSE (
          SELECT count(*)::int
          FROM payout_accounts pa_dup
          WHERE btrim(pa_dup.account_number) = btrim(pa.account_number)
        )
      END AS duplicate_count,
      COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pp.id,
            'name', pp.name,
            'status', pp.status
          )
          ORDER BY
            CASE lower(COALESCE(pp.status, ''))
              WHEN 'active' THEN 0
              WHEN 'paused' THEN 1
              WHEN 'completed' THEN 2
              ELSE 3
            END,
            pp.created_at DESC NULLS LAST
        )
        FROM payout_plans pp
        WHERE pp.payout_account_id = pa.id
      ), '[]'::jsonb) AS plans
    FROM payout_accounts pa
    LEFT JOIN profiles pr ON pr.id = pa.user_id
    WHERE (p_default_only IS NULL OR pa.is_default = p_default_only)
      AND (
        COALESCE(p_duplicates_only, false) = false
        OR (
          nullif(btrim(COALESCE(pa.account_number, '')), '') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM payout_accounts pa2
            WHERE pa2.id <> pa.id
              AND btrim(pa2.account_number) = btrim(pa.account_number)
          )
        )
      )
      AND (
        v_q IS NULL
        OR pa.account_number ILIKE v_q ESCAPE '\'
        OR pa.account_name ILIKE v_q ESCAPE '\'
        OR pa.bank_name ILIKE v_q ESCAPE '\'
        OR pr.email ILIKE v_q ESCAPE '\'
        OR (COALESCE(pr.first_name, '') || ' ' || COALESCE(pr.last_name, '')) ILIKE v_q ESCAPE '\'
        OR EXISTS (
          SELECT 1
          FROM payout_plans pp2
          WHERE pp2.payout_account_id = pa.id
            AND pp2.name ILIKE v_q ESCAPE '\'
        )
      )
  ),
  filtered AS (
    SELECT *
    FROM scoped
    WHERE v_plans IS NULL
      OR (v_plans = 'with' AND jsonb_array_length(plans) > 0)
      OR (v_plans = 'without' AND jsonb_array_length(plans) = 0)
  )
  SELECT
    COALESCE((
      SELECT jsonb_agg(to_jsonb(f) ORDER BY
        CASE WHEN COALESCE(p_duplicates_only, false) THEN btrim(COALESCE(f.account_number, '')) ELSE '' END,
        f.created_at DESC NULLS LAST
      )
      FROM (
        SELECT *
        FROM filtered
        ORDER BY
          CASE WHEN COALESCE(p_duplicates_only, false) THEN btrim(COALESCE(account_number, '')) ELSE '' END,
          created_at DESC NULLS LAST
        LIMIT v_limit OFFSET v_offset
      ) f
    ), '[]'::jsonb),
    (SELECT count(*) FROM filtered)
  INTO v_rows, v_total;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total', COALESCE(v_total, 0)
  );
END;
$$;

-- Drop previous 5-arg overload so callers don't hit the old signature.
DROP FUNCTION IF EXISTS public.admin_list_payout_accounts(text, boolean, text, integer, integer);

GRANT EXECUTE ON FUNCTION public.admin_list_payout_accounts(text, boolean, text, boolean, integer, integer)
  TO authenticated;
