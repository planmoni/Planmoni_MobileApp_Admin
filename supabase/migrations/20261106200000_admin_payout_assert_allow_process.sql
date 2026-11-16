-- Admins who can process due payouts need the same installment actions
-- (retry / mark completed / refund) that Payout Events already offers.
-- Those RPCs go through _admin_payout_assert, which previously required
-- payout_plans.manage only.

CREATE OR REPLACE FUNCTION public._admin_payout_assert()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (
    public.is_super_admin()
    OR public.has_permission('payout_plans.manage')
    OR public.has_permission('payouts.process')
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not allowed to manage payouts';
  END IF;
  PERFORM public._admin_mfa_assert();
END;
$function$;
