-- Resolve payout plan destinations from payout_accounts (current) with
-- bank_accounts fallback (legacy). Admin user profile "Payout plans" cards
-- read plan.bank_account.account_number from get_user_info.

CREATE OR REPLACE FUNCTION public.get_user_info(target_user_id uuid)
RETURNS TABLE (
  id uuid,
  first_name text,
  last_name text,
  email text,
  date_joined timestamptz,
  is_admin boolean,
  available_balance numeric,
  locked_balance numeric,
  total_deposits numeric,
  total_payouts numeric,
  active_plans bigint,
  linked_bank_accounts bigint,
  last_seen_at timestamptz,
  payout_plans jsonb,
  recent_transactions jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    p.first_name,
    p.last_name,
    p.email,
    p.created_at AS date_joined,
    p.is_admin,

    COALESCE(w.available_balance, 0) AS available_balance,
    COALESCE(w.locked_balance, 0) AS locked_balance,

    (SELECT COALESCE(SUM(t.amount), 0)
     FROM transactions t
     WHERE t.user_id = p.id AND t.type = 'deposit') AS total_deposits,

    (SELECT COALESCE(SUM(t.amount), 0)
     FROM transactions t
     WHERE t.user_id = p.id AND t.type = 'payout') AS total_payouts,

    (SELECT COUNT(*)
     FROM payout_plans pp
     WHERE pp.user_id = p.id AND pp.status = 'active') AS active_plans,

    (SELECT COUNT(*)
     FROM bank_accounts ba
     WHERE ba.user_id = p.id) AS linked_bank_accounts,

    p.last_seen_at,

    (SELECT COALESCE(json_agg(json_build_object(
      'id', pp.id,
      'name', pp.name,
      'total_amount', pp.total_amount,
      'payout_amount', pp.payout_amount,
      'frequency', pp.frequency,
      'duration', pp.duration,
      'start_date', pp.start_date,
      'status', pp.status,
      'completed_payouts', pp.completed_payouts,
      'next_payout_date', pp.next_payout_date,
      'created_at', pp.created_at,
      'bank_account', CASE
        WHEN COALESCE(pa.id, ba.id) IS NOT NULL THEN json_build_object(
          'id', COALESCE(pa.id, ba.id),
          'account_name', COALESCE(pa.account_name, ba.account_name),
          'account_number', COALESCE(pa.account_number, ba.account_number),
          'bank_name', COALESCE(pa.bank_name, ba.bank_name),
          'bank_code', COALESCE(pa.bank_code, ba.bank_code)
        )
        ELSE NULL
      END,
      'payout_account', CASE
        WHEN pa.id IS NOT NULL THEN json_build_object(
          'id', pa.id,
          'account_name', pa.account_name,
          'account_number', pa.account_number,
          'bank_name', pa.bank_name,
          'bank_code', pa.bank_code
        )
        ELSE NULL
      END
    ) ORDER BY pp.created_at DESC), '[]'::json)::jsonb
     FROM payout_plans pp
     LEFT JOIN payout_accounts pa ON pa.id = pp.payout_account_id
     LEFT JOIN bank_accounts ba ON ba.id = pp.bank_account_id
     WHERE pp.user_id = p.id) AS payout_plans,

    (SELECT COALESCE(json_agg(json_build_object(
      'id', t.id,
      'type', t.type,
      'amount', t.amount,
      'status', t.status,
      'created_at', t.created_at,
      'source', t.source,
      'destination', t.destination
    ) ORDER BY t.created_at DESC), '[]'::json)::jsonb
     FROM (
       SELECT * FROM transactions t2
       WHERE t2.user_id = p.id
       ORDER BY t2.created_at DESC
       LIMIT 5
     ) t) AS recent_transactions

  FROM profiles p
  LEFT JOIN wallets w ON w.user_id = p.id
  WHERE p.id = target_user_id;
END;
$$;
