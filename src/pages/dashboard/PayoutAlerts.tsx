import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  User,
} from 'lucide-react';
import { BankLogo } from '@/components/BankAccountRow';
import { useRefreshData } from '@/hooks/mutations/useRefreshData';
import {
  PAYOUT_ALERTS_PAGE_SIZE,
  usePayoutAlertsList,
} from '@/hooks/queries/usePayoutAlertsList';
import {
  ALERT_FILTERS,
  ALERT_TYPE_LABEL,
  formatAlertDate,
  formatNaira,
  userDisplayName,
  type AlertFilter,
  type PayoutAlertType,
} from '@/lib/payoutAlertsView';
import { markPayoutAlertsSeen } from '@/lib/payoutAlertsSeen';

const pill = (active: boolean) =>
  `px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all duration-200 ${
    active
      ? 'bg-gray-900 text-white shadow-sm border border-gray-900'
      : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'
  }`;

const alertBadgeClass = (type: PayoutAlertType) =>
  type === 'destination_mismatch'
    ? 'bg-amber-50 text-amber-800 border-amber-100'
    : 'bg-violet-50 text-violet-800 border-violet-100';

export default function PayoutAlerts() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [alertType, setAlertType] = useState<AlertFilter>('all');
  const [page, setPage] = useState(1);
  const refreshData = useRefreshData();

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const { data, isLoading, isFetching, error, refetch } = usePayoutAlertsList({
    search,
    alertType,
    page,
  });

  const rows = data?.rows || [];
  const total = data?.total || 0;
  const facets = data?.facets || [];
  const totalPages = Math.max(1, Math.ceil(total / PAYOUT_ALERTS_PAGE_SIZE));

  useEffect(() => {
    if (!data?.newest_at) return;
    markPayoutAlertsSeen(data.newest_at);
  }, [data?.newest_at]);

  const facetCount = (key: AlertFilter) =>
    Number(facets.find((f) => f.alert_type === key)?.count) || 0;

  const handleRefresh = () => {
    refreshData.mutate(['payout-alerts']);
    refetch();
  };

  if (error) {
    return (
      <div className="text-center py-12">
        <p className="text-error mb-4">Failed to load payout alerts</p>
        <button
          onClick={handleRefresh}
          className="px-4 py-2 bg-primary text-white rounded-xl hover:bg-primary-light transition-colors"
        >
          Try Again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Payout alerts</h1>
          <p className="text-sm text-gray-500 mt-1">
            Destination name mismatches vs deposit accounts, and 1-of-1 custom payouts due tomorrow.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={isFetching}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-soft space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by user, plan, or account number..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ALERT_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => {
                setAlertType(f.key);
                setPage(1);
              }}
              className={pill(alertType === f.key)}
            >
              {f.label}
              {!isLoading && (
                <span className={`ml-1.5 ${alertType === f.key ? 'text-white/70' : 'text-gray-400'}`}>
                  {facetCount(f.key)}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-gray-100 bg-white shadow-soft overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-3">
          <p className="text-sm text-gray-600">
            {isLoading ? 'Loading…' : `${total.toLocaleString()} alert${total === 1 ? '' : 's'}`}
          </p>
          {totalPages > 1 && (
            <p className="text-xs text-gray-500">
              Page {page} of {totalPages}
            </p>
          )}
        </div>

        {isLoading ? (
          <div className="flex justify-center items-center h-48">
            <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-accent" />
          </div>
        ) : rows.length === 0 ? (
          <div className="py-16 text-center px-6">
            <div className="w-12 h-12 rounded-2xl bg-gray-50 flex items-center justify-center mx-auto mb-3">
              <AlertTriangle className="h-5 w-5 text-gray-400" />
            </div>
            <p className="text-sm font-medium text-gray-900">No payout alerts</p>
            <p className="text-xs text-gray-500 mt-1">Nothing matches this filter right now.</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-50">
            {rows.map((row) => {
              const name = userDisplayName(row);
              return (
                <li key={row.plan_id} className="p-4 md:p-5 hover:bg-gray-50/60 transition-colors">
                  <div className="flex flex-wrap items-center gap-1.5 mb-3">
                    {row.alert_types.map((type) => (
                      <span
                        key={type}
                        className={`inline-flex items-center px-2 py-0.5 rounded-lg text-xs font-medium border ${alertBadgeClass(type)}`}
                      >
                        {ALERT_TYPE_LABEL[type]}
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-col xl:flex-row xl:items-start gap-4">
                    <div className="min-w-0 flex-1 space-y-3">
                      <div>
                        <Link
                          to={`/users/${row.user_id}`}
                          className="text-sm font-semibold text-gray-900 hover:text-primary hover:underline"
                        >
                          {row.plan_name || 'Untitled plan'}
                        </Link>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {row.frequency || '—'} · {row.completed_payouts ?? 0} of {row.duration ?? '—'} ·{' '}
                          {formatNaira(row.payout_amount)}
                          {row.next_payout_date && (
                            <>
                              {' '}
                              · next{' '}
                              {format(new Date(row.next_payout_date), 'MMM d, yyyy')}
                            </>
                          )}
                        </p>
                        <p className="text-xs text-gray-500 mt-1">
                          Plan created {formatAlertDate(row.plan_created_at)}
                          {row.destination?.created_at && (
                            <>
                              {' '}
                              · Account created {formatAlertDate(row.destination.created_at)}
                            </>
                          )}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="flex items-center gap-3 rounded-xl border border-gray-100 p-3 min-w-0">
                          {row.deposit ? (
                            <>
                              <BankLogo
                                bankName={row.deposit.bank_name}
                                className="w-9 h-9"
                                wideClassName="w-14 h-9"
                              />
                              <div className="min-w-0">
                                <p className="text-xs text-gray-500">Deposit account</p>
                                <p className="text-sm font-medium text-gray-900 truncate">
                                  {row.deposit.account_name || '—'}
                                </p>
                                <p className="text-xs text-gray-500 truncate">
                                  {row.deposit.bank_name} ·{' '}
                                  <span className="font-mono">{row.deposit.account_number}</span>
                                </p>
                              </div>
                            </>
                          ) : (
                            <p className="text-sm text-gray-500">No deposit account</p>
                          )}
                        </div>
                        <div className="flex items-center gap-3 rounded-xl border border-gray-100 p-3 min-w-0">
                          {row.destination ? (
                            <>
                              <BankLogo
                                bankName={row.destination.bank_name}
                                bankCode={row.destination.bank_code}
                                className="w-9 h-9"
                                wideClassName="w-14 h-9"
                              />
                              <div className="min-w-0">
                                <p className="text-xs text-gray-500">Payout destination</p>
                                <p className="text-sm font-medium text-gray-900 truncate">
                                  {row.destination.account_name || '—'}
                                </p>
                                <p className="text-xs text-gray-500 truncate">
                                  {row.destination.bank_name} ·{' '}
                                  <span className="font-mono">{row.destination.account_number}</span>
                                </p>
                                {row.destination.created_at && (
                                  <p className="text-xs text-gray-400 mt-1">
                                    Created {formatAlertDate(row.destination.created_at)}
                                  </p>
                                )}
                              </div>
                            </>
                          ) : (
                            <p className="text-sm text-gray-500">No destination</p>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="xl:w-52 shrink-0">
                      <p className="text-xs text-gray-500 mb-1">User</p>
                      <Link
                        to={`/users/${row.user_id}`}
                        className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline min-w-0"
                      >
                        <User className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{name}</span>
                      </Link>
                      {row.user_email && (
                        <p className="text-xs text-gray-500 mt-0.5 truncate">{row.user_email}</p>
                      )}
                      <div className="mt-3 space-y-1 text-xs text-gray-500">
                        <p>
                          <span className="text-gray-400">Plan</span>{' '}
                          {formatAlertDate(row.plan_created_at)}
                        </p>
                        <p>
                          <span className="text-gray-400">Account</span>{' '}
                          {formatAlertDate(row.destination?.created_at)}
                        </p>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between">
            <button
              type="button"
              disabled={page <= 1 || isFetching}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages || isFetching}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
