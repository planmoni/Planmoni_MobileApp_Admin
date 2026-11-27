export type PayoutAlertType = 'destination_mismatch' | 'custom_one_off_tomorrow';
export type AlertFilter = 'all' | PayoutAlertType;

export type PayoutAlertAccount = {
  account_number: string | null;
  account_name: string | null;
  bank_name: string | null;
  bank_code?: string | null;
  created_at?: string | null;
  source: string | null;
};

export type PayoutAlertRow = {
  alert_types: PayoutAlertType[];
  user_id: string;
  user_first_name: string | null;
  user_last_name: string | null;
  user_email: string | null;
  plan_id: string;
  plan_name: string | null;
  plan_status: string | null;
  frequency: string | null;
  duration: number | null;
  completed_payouts: number | null;
  start_date: string | null;
  next_payout_date: string | null;
  payout_amount: number | null;
  total_amount: number | null;
  plan_created_at: string | null;
  destination: PayoutAlertAccount | null;
  deposit: PayoutAlertAccount | null;
};

export type PayoutAlertFacet = {
  alert_type: AlertFilter;
  count: number;
};

export type PayoutAlertsPage = {
  rows: PayoutAlertRow[];
  total: number;
  facets: PayoutAlertFacet[];
  newest_at: string | null;
};

export function formatAlertDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const ALERT_FILTERS: { key: AlertFilter; label: string }[] = [
  { key: 'all', label: 'All alerts' },
  { key: 'destination_mismatch', label: 'Name mismatch' },
  { key: 'custom_one_off_tomorrow', label: '1 of 1 tomorrow' },
];

export const ALERT_TYPE_LABEL: Record<PayoutAlertType, string> = {
  destination_mismatch: 'Name mismatch',
  custom_one_off_tomorrow: '1 of 1 tomorrow',
};

export function userDisplayName(row: PayoutAlertRow): string {
  const name = [row.user_first_name, row.user_last_name].filter(Boolean).join(' ').trim();
  return name || row.user_email || 'Unknown user';
}

export function formatNaira(amount: number | null | undefined): string {
  if (amount == null || Number.isNaN(Number(amount))) return '—';
  return `₦${Number(amount).toLocaleString()}`;
}
