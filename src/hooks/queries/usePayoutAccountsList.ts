import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type {
  PayoutAccountRow,
  PayoutAccountsPage,
  PlansFilter,
} from '@/lib/payoutAccountsView';

export const PAYOUT_ACCOUNTS_PAGE_SIZE = 25;

export type PayoutAccountsListParams = {
  search: string;
  defaultOnly: boolean;
  duplicatesOnly: boolean;
  hasPlans: PlansFilter;
  page: number;
  pageSize?: number;
};

const fetchPayoutAccounts = async (p: PayoutAccountsListParams): Promise<PayoutAccountsPage> => {
  const pageSize = p.pageSize ?? PAYOUT_ACCOUNTS_PAGE_SIZE;
  const { data, error } = await supabase.rpc('admin_list_payout_accounts', {
    p_search: p.search.trim() || null,
    p_default_only: p.defaultOnly ? true : null,
    p_has_plans: p.hasPlans === 'all' ? null : p.hasPlans,
    p_duplicates_only: p.duplicatesOnly ? true : null,
    p_limit: pageSize,
    p_offset: (Math.max(p.page, 1) - 1) * pageSize,
  });

  if (error) throw new Error(error.message);

  const result = (data || {}) as Partial<PayoutAccountsPage>;
  const rows = (result.rows || []).map((row) => ({
    ...row,
    plans: Array.isArray(row.plans) ? row.plans : [],
  })) as PayoutAccountRow[];

  return {
    rows,
    total: Number(result.total) || 0,
  };
};

export const usePayoutAccountsList = (params: PayoutAccountsListParams) =>
  useQuery({
    queryKey: ['payout-accounts', 'list', params],
    queryFn: () => fetchPayoutAccounts(params),
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });
