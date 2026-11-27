-- Admin Sessions page: list mobile/app login_sessions and clear a session
-- (marks inactive + deletes the matching auth.sessions row so the user is logged out).

CREATE OR REPLACE FUNCTION public._login_session_auth_id(p_token text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_part text;
  v_padded text;
  v_json jsonb;
  v_sid text;
BEGIN
  IF p_token IS NULL OR p_token = '' OR p_token NOT LIKE 'eyJ%' THEN
    RETURN NULL;
  END IF;

  v_part := split_part(p_token, '.', 2);
  IF v_part IS NULL OR v_part = '' THEN
    RETURN NULL;
  END IF;

  v_padded := rpad(
    translate(v_part, '-_', '+/'),
    ((length(translate(v_part, '-_', '+/')) + 3) / 4) * 4,
    '='
  );

  BEGIN
    v_json := convert_from(decode(v_padded, 'base64'), 'utf8')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;

  v_sid := NULLIF(v_json->>'session_id', '');
  IF v_sid IS NULL OR v_sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NULL;
  END IF;

  RETURN v_sid::uuid;
END;
$$;

REVOKE ALL ON FUNCTION public._login_session_auth_id(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_login_sessions(
  p_search text DEFAULT NULL,
  p_active_only boolean DEFAULT NULL,
  p_suspicious_only boolean DEFAULT NULL,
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
  v_q      text;
  v_rows   jsonb;
  v_total  bigint;
  v_facets jsonb;
BEGIN
  IF NOT (
    public.is_super_admin()
    OR public.has_permission('users.list')
    OR public.has_permission('users.details')
    OR public.is_admin()
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not allowed to view login sessions';
  END IF;

  IF v_term IS NOT NULL THEN
    v_q := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH scoped AS (
    SELECT
      ls.id,
      ls.user_id,
      ls.device_type,
      ls.device_model,
      ls.device_manufacturer,
      ls.os_name,
      ls.os_version,
      ls.browser_name,
      ls.browser_version,
      ls.ip_address,
      ls.country,
      ls.country_code,
      ls.region,
      ls.city,
      ls.timezone,
      ls.isp,
      COALESCE(ls.is_suspicious, false) AS is_suspicious,
      COALESCE(ls.is_active, false) AS is_active,
      ls.login_timestamp,
      ls.created_at,
      p.first_name AS user_first_name,
      p.last_name AS user_last_name,
      p.email AS user_email,
      public._login_session_auth_id(ls.session_id) AS auth_session_id
    FROM login_sessions ls
    LEFT JOIN profiles p ON p.id = ls.user_id
    WHERE (
        p_active_only IS NOT TRUE
        OR COALESCE(ls.is_active, false) = true
      )
      AND (
        p_suspicious_only IS NOT TRUE
        OR COALESCE(ls.is_suspicious, false) = true
      )
      AND (
        v_q IS NULL
        OR (COALESCE(p.first_name, '') || ' ' || COALESCE(p.last_name, '')) ILIKE v_q ESCAPE '\'
        OR p.email ILIKE v_q ESCAPE '\'
        OR ls.device_model ILIKE v_q ESCAPE '\'
        OR ls.device_type ILIKE v_q ESCAPE '\'
        OR ls.os_name ILIKE v_q ESCAPE '\'
        OR ls.browser_name ILIKE v_q ESCAPE '\'
        OR ls.ip_address ILIKE v_q ESCAPE '\'
        OR ls.city ILIKE v_q ESCAPE '\'
        OR ls.country ILIKE v_q ESCAPE '\'
      )
  ),
  facets AS (
    SELECT jsonb_build_array(
      jsonb_build_object('key', 'all', 'count', (SELECT COUNT(*) FROM login_sessions)),
      jsonb_build_object(
        'key', 'active',
        'count', (SELECT COUNT(*) FROM login_sessions WHERE COALESCE(is_active, false))
      ),
      jsonb_build_object(
        'key', 'suspicious',
        'count', (SELECT COUNT(*) FROM login_sessions WHERE COALESCE(is_suspicious, false))
      )
    ) AS data
  ),
  page AS (
    SELECT *
    FROM scoped
    ORDER BY login_timestamp DESC NULLS LAST, created_at DESC NULLS LAST, id
    LIMIT v_limit OFFSET v_offset
  )
  SELECT
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'user_id', p.user_id,
        'user_first_name', p.user_first_name,
        'user_last_name', p.user_last_name,
        'user_email', p.user_email,
        'device_type', p.device_type,
        'device_model', p.device_model,
        'device_manufacturer', p.device_manufacturer,
        'os_name', p.os_name,
        'os_version', p.os_version,
        'browser_name', p.browser_name,
        'browser_version', p.browser_version,
        'ip_address', p.ip_address,
        'country', p.country,
        'country_code', p.country_code,
        'region', p.region,
        'city', p.city,
        'timezone', p.timezone,
        'isp', p.isp,
        'is_suspicious', p.is_suspicious,
        'is_active', p.is_active,
        'login_timestamp', p.login_timestamp,
        'created_at', p.created_at,
        'auth_session_live', EXISTS (
          SELECT 1 FROM auth.sessions a WHERE a.id = p.auth_session_id
        )
      ) ORDER BY p.login_timestamp DESC NULLS LAST, p.created_at DESC NULLS LAST, p.id)
      FROM page p
    ), '[]'::jsonb),
    (SELECT COUNT(*) FROM scoped),
    (SELECT data FROM facets)
  INTO v_rows, v_total, v_facets;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total', v_total,
    'facets', v_facets
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_login_sessions(text, boolean, boolean, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_login_sessions(text, boolean, boolean, integer, integer)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_clear_login_session(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v login_sessions%ROWTYPE;
  v_auth_id uuid;
  v_auth_deleted boolean := false;
BEGIN
  IF NOT (
    public.is_super_admin()
    OR public.has_permission('users.details')
    OR public.is_admin()
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not allowed to clear login sessions';
  END IF;

  IF p_session_id IS NULL THEN
    RAISE EXCEPTION 'Session id is required';
  END IF;

  SELECT * INTO v FROM login_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Login session not found';
  END IF;

  v_auth_id := public._login_session_auth_id(v.session_id);

  UPDATE login_sessions
  SET is_active = false
  WHERE id = p_session_id;

  IF v_auth_id IS NOT NULL THEN
    DELETE FROM auth.sessions
    WHERE id = v_auth_id
      AND user_id = v.user_id;
    v_auth_deleted := FOUND;
  END IF;

  -- If JWT parsing failed, still force-logout by ending every auth session for this user.
  IF v_auth_id IS NULL THEN
    DELETE FROM auth.sessions WHERE user_id = v.user_id;
    v_auth_deleted := FOUND;
  END IF;

  BEGIN
    INSERT INTO public.admin_activity (user_id, kind, action, resource_type, resource_id, details)
    VALUES (
      auth.uid(),
      'access',
      'login_session.cleared',
      'user',
      v.user_id::text,
      jsonb_build_object(
        'login_session_id', v.id,
        'auth_session_id', v_auth_id,
        'auth_session_ended', v_auth_deleted
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL; -- listing must still succeed if activity table/schema differs
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v.id,
    'user_id', v.user_id,
    'auth_session_ended', v_auth_deleted
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_clear_login_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_clear_login_session(uuid) TO authenticated;
