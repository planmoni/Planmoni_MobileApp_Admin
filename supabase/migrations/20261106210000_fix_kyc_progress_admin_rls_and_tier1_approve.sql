-- Profile / Users pages read kyc_progress via PostgREST. The admin SELECT policy
-- used is_user_admin(), which only checks profiles.is_admin and misses role-based
-- admins — so manually approved Tier 1 users looked "Unverified" on the profile.
-- Align with is_admin() (roles + profiles flag), same idea as kyc_data.
--
-- Also: Tier 1 BVN face approve is a manual face match, so set id_face_verified.

DROP POLICY IF EXISTS "Admins can view all kyc progress" ON public.kyc_progress;

CREATE POLICY "Admins can view all kyc progress"
  ON public.kyc_progress
  FOR SELECT
  TO authenticated
  USING (public.is_admin() OR public.has_permission('kyc.list'));

CREATE OR REPLACE FUNCTION public.admin_review_tier1_bvn(
  p_user_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_admin_id uuid := auth.uid();
  v_kyc public.kyc_data%ROWTYPE;
  v_progress public.kyc_progress%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_new_tier integer;
  v_new_status text;
  v_selfie text;
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid decision: %', p_decision;
  END IF;

  IF p_decision = 'approve' THEN
    IF NOT (public.has_permission('kyc.approve') OR public.is_admin()) THEN
      RAISE EXCEPTION 'Permission denied: kyc.approve required';
    END IF;
  ELSE
    IF NOT (public.has_permission('kyc.reject') OR public.is_admin()) THEN
      RAISE EXCEPTION 'Permission denied: kyc.reject required';
    END IF;
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'A rejection reason is required';
    END IF;
  END IF;

  SELECT * INTO v_kyc FROM public.kyc_data WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No KYC record found for this user';
  END IF;

  IF v_kyc.bvn_face_review_status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'No pending Tier 1 BVN face review for this user (status: %)',
      COALESCE(v_kyc.bvn_face_review_status, 'not submitted');
  END IF;

  SELECT * INTO v_progress FROM public.kyc_progress WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No KYC progress found for this user';
  END IF;

  PERFORM set_config('app.kyc_review', 'on', true);

  IF p_decision = 'approve' THEN
    IF NULLIF(btrim(COALESCE(v_kyc.bvn, '')), '') IS NULL THEN
      RAISE EXCEPTION 'User has no BVN on file';
    END IF;

    v_selfie := NULLIF(btrim(COALESCE(v_kyc.bvn_face_review_selfie_url, v_kyc.selfie_url, '')), '');
    IF v_selfie IS NULL THEN
      RAISE EXCEPTION 'No selfie on file for this review';
    END IF;

    IF COALESCE(v_progress.personal_info_completed, false) IS NOT TRUE
       OR COALESCE(v_progress.liveness_test_completed, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'User must complete personal info and liveness before Tier 1 can be approved';
    END IF;

    v_new_status := 'approved';

    UPDATE public.kyc_data
    SET bvn_face_review_status = 'approved',
        bvn_face_reviewed_by = v_admin_id,
        bvn_face_reviewed_at = now(),
        bvn_face_rejection_reason = NULL,
        bvn_face_review_note = NULL
    WHERE user_id = p_user_id;

    -- Manual face review stands in for the automated ID/face match.
    UPDATE public.kyc_progress
    SET bvn_verified = true,
        id_face_verified = true,
        current_step = 'review',
        updated_at = now()
    WHERE user_id = p_user_id;

    v_new_tier := public.update_user_kyc_tier(p_user_id);

    BEGIN
      PERFORM net.http_post(
        url := rtrim(public.get_internal_supabase_url(), '/') || '/functions/v1/create-nomba-virtual-account',
        headers := public.get_internal_supabase_auth_headers()
          || jsonb_build_object(
            'x-internal-user-id', p_user_id::text,
            -- must match create-nomba-virtual-account internal worker allowlist
            'x-internal-job', 'process-kyc-bvn'
          ),
        body := jsonb_build_object('create', true, 'userId', p_user_id)
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'admin_review_tier1_bvn Nomba kick failed for %: %', p_user_id, SQLERRM;
    END;

    BEGIN
      PERFORM public.notify_kyc_tier_decision(
        p_user_id,
        'kyc_tier_approved',
        'Identity check approved',
        'Your Tier 1 identity verification was approved after manual review. You can use your Planmoni deposit account.',
        1,
        jsonb_build_object('manual_review', true, 'provider', 'bvn')
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'notify_kyc_tier_decision failed on tier1 approve: %', SQLERRM;
    END;
  ELSE
    v_new_status := 'rejected';

    UPDATE public.kyc_data
    SET bvn_face_review_status = 'rejected',
        bvn_face_reviewed_by = v_admin_id,
        bvn_face_reviewed_at = now(),
        bvn_face_rejection_reason = v_reason,
        bvn_face_review_note = v_reason
    WHERE user_id = p_user_id;

    v_new_tier := public.calculate_user_kyc_tier(p_user_id);

    BEGIN
      PERFORM public.notify_kyc_tier_decision(
        p_user_id,
        'kyc_tier_rejected',
        'Identity review unsuccessful',
        v_reason,
        1,
        jsonb_build_object('manual_review', true, 'provider', 'bvn')
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'notify_kyc_tier_decision failed on tier1 reject: %', SQLERRM;
    END;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, resource_type, resource_id, old_values, new_values)
  VALUES (
    v_admin_id,
    CASE WHEN p_decision = 'approve' THEN 'kyc.tier1.bvn_face.approved' ELSE 'kyc.tier1.bvn_face.rejected' END,
    'kyc_data',
    p_user_id::text,
    jsonb_build_object('bvn_face_review_status', v_kyc.bvn_face_review_status),
    jsonb_build_object('bvn_face_review_status', v_new_status, 'reason', v_reason, 'resulting_tier', v_new_tier)
  );

  BEGIN
    PERFORM public.create_kyc_audit_log(
      p_user_id := p_user_id,
      p_operation_type := CASE WHEN p_decision = 'approve' THEN 'bvn_verified' ELSE 'document_rejected' END,
      p_verification_type := 'bvn',
      p_verification_provider := 'manual',
      p_status := CASE WHEN p_decision = 'approve' THEN 'success' ELSE 'rejected' END,
      p_result_message := COALESCE(v_reason, 'Tier 1 BVN face review approved by admin'),
      p_metadata := jsonb_build_object('reviewed_by', v_admin_id, 'resulting_tier', v_new_tier, 'manual_review', true)
    );
  EXCEPTION WHEN others THEN
    RAISE WARNING 'create_kyc_audit_log failed for tier1 bvn review: %', SQLERRM;
  END;

  PERFORM set_config('app.kyc_review', 'off', true);

  RETURN jsonb_build_object(
    'user_id', p_user_id,
    'decision', p_decision,
    'review_status', v_new_status,
    'tier', v_new_tier
  );
END;
$function$;

-- Already-approved manual reviews should show ID face match as done on the profile.
UPDATE public.kyc_progress k
SET id_face_verified = true,
    updated_at = now()
FROM public.kyc_data d
WHERE d.user_id = k.user_id
  AND d.bvn_face_review_status = 'approved'
  AND COALESCE(k.bvn_verified, false) = true
  AND COALESCE(k.id_face_verified, false) = false;
