-- Keep marketing email campaigns from stalling mid-send:
-- 1) Cron HTTP timeout must cover the awaited worker (~50s).
-- 2) Reclaim abandoned "sending" rows after 90s (was 5 minutes).
-- 3) Clear overdue next_send_at so a recovered worker can claim immediately.

CREATE OR REPLACE FUNCTION public.marketing_claim_next_batch(p_campaign_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.marketing_campaigns%ROWTYPE;
  v_open bigint;
  v_recipients jsonb;
BEGIN
  SELECT * INTO v_c FROM public.marketing_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND OR v_c.status <> 'sending' OR NOT v_c.queue_enabled THEN
    RETURN jsonb_build_object('state', 'inactive');
  END IF;

  -- A worker that died mid-send leaves recipients in 'sending': put them back quickly.
  UPDATE public.campaign_recipients
  SET status = 'pending', updated_at = now()
  WHERE campaign_id = p_campaign_id
    AND status = 'sending'
    AND updated_at < now() - interval '90 seconds';

  IF v_c.next_send_at IS NOT NULL AND v_c.next_send_at > now() THEN
    RETURN jsonb_build_object(
      'state', 'wait',
      'wait_ms', ceil(extract(epoch FROM (v_c.next_send_at - now())) * 1000)
    );
  END IF;

  WITH picked AS (
    SELECT id
    FROM public.campaign_recipients
    WHERE campaign_id = p_campaign_id AND status = 'pending'
    ORDER BY created_at, id
    LIMIT v_c.batch_size
    FOR UPDATE SKIP LOCKED
  ),
  upd AS (
    UPDATE public.campaign_recipients r
    SET status = 'sending', attempts = r.attempts + 1, updated_at = now()
    FROM picked
    WHERE r.id = picked.id
    RETURNING r.id, r.user_id, r.email
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'user_id', user_id, 'email', email)), '[]'::jsonb)
  INTO v_recipients
  FROM upd;

  IF jsonb_array_length(v_recipients) = 0 THEN
    SELECT count(*) INTO v_open
    FROM public.campaign_recipients
    WHERE campaign_id = p_campaign_id AND status IN ('pending', 'sending');

    IF v_open = 0 THEN
      PERFORM public.marketing_recount(p_campaign_id);
      UPDATE public.marketing_campaigns
      SET status = 'sent', sent_at = COALESCE(sent_at, now()), next_send_at = NULL, updated_at = now()
      WHERE id = p_campaign_id;
      RETURN jsonb_build_object('state', 'done');
    END IF;

    -- Remaining rows are mid-flight in another worker
    RETURN jsonb_build_object('state', 'wait', 'wait_ms', 5000);
  END IF;

  UPDATE public.marketing_campaigns
  SET next_send_at = now() + make_interval(secs => send_delay_seconds), updated_at = now()
  WHERE id = p_campaign_id;

  RETURN jsonb_build_object('state', 'send', 'recipients', v_recipients);
END;
$$;

CREATE OR REPLACE FUNCTION public.marketing_queue_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_url text;
  v_headers jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.marketing_campaigns c
    WHERE c.status = 'sending' AND c.queue_enabled
      AND EXISTS (
        SELECT 1 FROM public.campaign_recipients r
        WHERE r.campaign_id = c.id AND r.status IN ('pending', 'sending')
      )
  ) THEN
    RETURN;
  END IF;

  IF to_regprocedure('public.get_internal_supabase_url()') IS NULL
     OR to_regprocedure('public.get_internal_supabase_auth_headers()') IS NULL THEN
    RAISE WARNING 'marketing_queue_tick: get_internal_supabase_url() / get_internal_supabase_auth_headers() are missing, cannot wake the email worker';
    RETURN;
  END IF;

  EXECUTE 'SELECT public.get_internal_supabase_url()' INTO v_url;
  EXECUTE 'SELECT public.get_internal_supabase_auth_headers()' INTO v_headers;

  -- Must exceed the edge worker budget (~50s) so the awaited process_queue can finish a batch.
  PERFORM net.http_post(
    url := v_url || '/functions/v1/marketing-campaigns',
    headers := v_headers,
    body := jsonb_build_object('action', 'process_queue'),
    timeout_milliseconds := 55000
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.marketing_claim_next_batch(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.marketing_queue_tick() TO service_role;

-- Resume the stuck campaign immediately (pending rows are already there).
UPDATE public.marketing_campaigns
SET next_send_at = NULL, updated_at = now()
WHERE id = 'bee479f3-3d5c-4213-a805-34d09a6ad38c'
  AND status = 'sending'
  AND queue_enabled;
