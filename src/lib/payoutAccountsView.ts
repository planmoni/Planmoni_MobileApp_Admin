export type PayoutAccountPlanRef = {
  id: string;
  name: string | null;
  status: string | null;
};

export type PayoutAccountRow = {
  id: string;
  user_id: string;
  account_name: string | null;
  account_number: string | null;
  bank_name: string | null;
  bank_code: string | null;
  is_default: boolean | null;
  created_at: string | null;
  updated_at: string | null;
  user_email: string | null;
  user_first_name: string | null;
  user_last_name: string | null;
  duplicate_count?: number | null;
  plans: PayoutAccountPlanRef[];
};

export type PayoutAccountsPage = {
  rows: PayoutAccountRow[];
  total: number;
};

export type PlansFilter = 'all' | 'with' | 'without';

export const PLANS_FILTERS: { key: PlansFilter; label: string }[] = [
  { key: 'all', label: 'All accounts' },
  { key: 'with', label: 'With plans' },
  { key: 'without', label: 'No plans' },
];

export function userDisplayName(row: PayoutAccountRow): string {
  const name = [row.user_first_name, row.user_last_name].filter(Boolean).join(' ').trim();
  return name || row.user_email || 'Unknown user';
}
