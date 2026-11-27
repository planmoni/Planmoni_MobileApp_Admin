import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type {
  AlertFilter,
  PayoutAlertFacet,
  PayoutAlertRow,
  PayoutAlertType,
  PayoutAlertsPage,
} from '@/lib/payoutAlertsView';

export const PAYOUT_ALERTS_PAGE_SIZE = 25;

export type PayoutAlertsListParams = {
  search: string;
  alertType: AlertFilter;
  page: number;
  pageSize?: number;
};

const asAlertTypes = (value: unknown): PayoutAlertType[] => {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (t): t is PayoutAlertType => t === 'destination_mismatch' || t === 'custom_one_off_tomorrow'
  );
};

const fetchPayoutAlerts = async (p: PayoutAlertsListParams): Promise<PayoutAlertsPage> => {
  const pageSize = p.pageSize ?? PAYOUT_ALERTS_PAGE_SIZE;
  const { data, error } = await supabase.rpc('admin_list_payout_alerts', {
    p_alert_type: p.alertType === 'all' ? null : p.alertType,
    p_search: p.search.trim() || null,
    p_limit: pageSize,
    p_offset: (Math.max(p.page, 1) - 1) * pageSize,
  });

  if (error) throw new Error(error.message);

  const result = (data || {}) as Partial<PayoutAlertsPage>;
  const rows = (result.rows || []).map((row) => ({
    ...row,
    alert_types: asAlertTypes(row.alert_types),
  })) as PayoutAlertRow[];

  const facets = (Array.isArray(result.facets) ? result.facets : [])
    .filter(
      (f) =>
        f?.alert_type === 'all' ||
        f?.alert_type === 'destination_mismatch' ||
        f?.alert_type === 'custom_one_off_tomorrow'
    )
    .map((f) => ({
      alert_type: f.alert_type,
      count: Number(f.count) || 0,
    })) as PayoutAlertFacet[];

  return {
    rows,
    total: Number(result.total) || 0,
    facets,
    newest_at: result.newest_at ?? null,
  };
};

export const usePayoutAlertsList = (params: PayoutAlertsListParams) =>
  useQuery({
    queryKey: ['payout-alerts', 'list', params],
    queryFn: () => fetchPayoutAlerts(params),
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

/** Lightweight poll for the sidebar "new alerts" red indicator. */
export const usePayoutAlertsIndicator = (enabled = true) =>
  useQuery({
    queryKey: ['payout-alerts', 'indicator'],
    enabled,
    queryFn: () =>
      fetchPayoutAlerts({
        search: '',
        alertType: 'all',
        page: 1,
        pageSize: 1,
      }),
    staleTime: 60 * 1000,
    refetchInterval: 60 * 1000,
  });
