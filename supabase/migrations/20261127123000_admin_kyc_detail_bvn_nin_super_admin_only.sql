-- Only super admins receive decrypted BVN/NIN from admin_get_kyc_detail.
-- Other KYC viewers get a placeholder so the UI can show "on file" without plaintext.

CREATE OR REPLACE FUNCTION public.admin_get_kyc_detail(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
  v_super boolean := public.is_super_admin();
BEGIN
  IF NOT (
    public.has_permission('kyc.details')
    OR public.has_permission('kyc.list')
    OR public.is_admin()
  ) THEN
    RAISE EXCEPTION 'Permission denied: KYC access required';
  END IF;

  SELECT jsonb_build_object(
    'kyc',
      to_jsonb(d) || jsonb_build_object(
        'bvn', CASE
          WHEN nullif(btrim(COALESCE(d.bvn, '')), '') IS NULL THEN NULL
          WHEN v_super THEN public.kyc_decrypt_pii(d.bvn)
          ELSE '***********'
        END,
        'nin', CASE
          WHEN nullif(btrim(COALESCE(d.nin, '')), '') IS NULL THEN NULL
          WHEN v_super THEN public.kyc_decrypt_pii(d.nin)
          ELSE '***********'
        END
      ),
    'progress', to_jsonb(k),
    'email', pr.email,
    'tier', CASE
      WHEN k.tier_3_completed THEN 3
      WHEN k.tier_2_completed THEN 2
      WHEN k.tier_1_completed THEN 1
      ELSE 0
    END,
    'reviewer_name', NULLIF(btrim(COALESCE(rv.first_name, '') || ' ' || COALESCE(rv.last_name, '')), ''),
    'bvn_reviewer_name', NULLIF(btrim(COALESCE(br.first_name, '') || ' ' || COALESCE(br.last_name, '')), '')
  )
  INTO v_result
  FROM public.kyc_data d
  LEFT JOIN public.kyc_progress k ON k.user_id = d.user_id
  LEFT JOIN public.profiles pr ON pr.id = d.user_id
  LEFT JOIN public.profiles rv ON rv.id = d.utility_bill_reviewed_by
  LEFT JOIN public.profiles br ON br.id = d.bvn_face_reviewed_by
  WHERE d.user_id = p_user_id;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_get_kyc_detail(uuid) TO authenticated;
