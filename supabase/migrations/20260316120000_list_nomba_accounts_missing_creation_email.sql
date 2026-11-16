-- Helper for notify-deposit-account drain / backfill.
CREATE OR REPLACE FUNCTION public.list_nomba_accounts_missing_creation_email(p_limit integer DEFAULT 40)
RETURNS TABLE (
  user_id uuid,
  bank_account_number text,
  bank_name text,
  bank_account_name text,
  account_name text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    n.user_id,
    n.bank_account_number,
    n.bank_name,
    n.bank_account_name,
    n.account_name
  FROM nomba_virtual_accounts n
  WHERE n.status = 'active'
    AND coalesce(n.bank_account_number, '') <> ''
    AND NOT EXISTS (
      SELECT 1
      FROM account_creation_emails e
      WHERE e.user_id = n.user_id
        AND e.account_number = n.bank_account_number
        AND e.email_sent = true
    )
  ORDER BY n.updated_at ASC NULLS LAST
  LIMIT GREATEST(1, LEAST(coalesce(p_limit, 40), 100));
$$;

REVOKE ALL ON FUNCTION public.list_nomba_accounts_missing_creation_email(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_nomba_accounts_missing_creation_email(integer) TO service_role;
