import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import {
  ChevronLeft,
  ChevronRight,
  Landmark,
  RefreshCw,
  Search,
  User,
} from 'lucide-react';
import BankAccountRow from '@/components/BankAccountRow';
import { useRefreshData } from '@/hooks/mutations/useRefreshData';
import {
  PAYOUT_ACCOUNTS_PAGE_SIZE,
  usePayoutAccountsList,
} from '@/hooks/queries/usePayoutAccountsList';
import {
  PLANS_FILTERS,
  userDisplayName,
  type PlansFilter,
} from '@/lib/payoutAccountsView';

const pill = (active: boolean) =>
  `px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all duration-200 ${
    active
      ? 'bg-gray-900 text-white shadow-sm border border-gray-900'
      : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'
  }`;

const planStatusClass = (status?: string | null) => {
  switch ((status || '').toLowerCase()) {
    case 'active':
      return 'bg-green-50 text-green-700';
    case 'paused':
      return 'bg-amber-50 text-amber-800';
    case 'completed':
      return 'bg-blue-50 text-blue-700';
    case 'cancelled':
      return 'bg-red-50 text-red-700';
    default:
      return 'bg-gray-50 text-gray-700';
  }
};

export default function PayoutAccounts() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [hasPlans, setHasPlans] = useState<PlansFilter>('all');
  const [defaultOnly, setDefaultOnly] = useState(false);
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [page, setPage] = useState(1);
  const refreshData = useRefreshData();

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const { data, isLoading, isFetching, error, refetch } = usePayoutAccountsList({
    search,
    defaultOnly,
    duplicatesOnly,
    hasPlans,
    page,
  });

  const rows = data?.rows || [];
  const total = data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / PAYOUT_ACCOUNTS_PAGE_SIZE));

  const handleRefresh = () => {
    refreshData.mutate(['payout-accounts']);
    refetch();
  };

  if (error) {
    return (
      <div className="text-center py-12">
        <p className="text-error mb-4">Failed to load payout accounts</p>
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
          <h1 className="text-2xl font-semibold text-gray-900">Payout accounts</h1>
          <p className="text-sm text-gray-500 mt-1">
            Destination bank accounts, the users who own them, and linked payout plans.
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
            placeholder="Search by user, bank, account number, or plan name..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {PLANS_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => {
                setHasPlans(f.key);
                setPage(1);
              }}
              className={pill(hasPlans === f.key)}
            >
              {f.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setDefaultOnly((v) => !v);
              setPage(1);
            }}
            className={pill(defaultOnly)}
          >
            Default only
          </button>
          <button
            type="button"
            onClick={() => {
              setDuplicatesOnly((v) => !v);
              setPage(1);
            }}
            className={pill(duplicatesOnly)}
          >
            Duplicates
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-gray-100 bg-white shadow-soft overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-3">
          <p className="text-sm text-gray-600">
            {isLoading ? 'Loading…' : `${total.toLocaleString()} account${total === 1 ? '' : 's'}`}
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
              <Landmark className="h-5 w-5 text-gray-400" />
            </div>
            <p className="text-sm font-medium text-gray-900">No payout accounts found</p>
            <p className="text-xs text-gray-500 mt-1">Try a different search or clear filters.</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-50">
            {rows.map((row) => {
              const name = userDisplayName(row);
              return (
                <li key={row.id} className="p-4 md:p-5 hover:bg-gray-50/60 transition-colors">
                  <div className="flex flex-col lg:flex-row lg:items-start gap-4">
                    <div className="min-w-0 flex-1">
                      <BankAccountRow
                        bankName={row.bank_name}
                        bankCode={row.bank_code}
                        accountNumber={row.account_number || '—'}
                        accountName={row.account_name}
                        badges={[
                          ...(row.is_default ? ['Default'] : []),
                          ...(Number(row.duplicate_count) > 1
                            ? [`${row.duplicate_count}× same number`]
                            : []),
                          `${row.plans.length} plan${row.plans.length === 1 ? '' : 's'}`,
                        ]}
                        footer={
                          row.created_at ? (
                            <span className="text-xs text-gray-500">
                              Added {format(new Date(row.created_at), 'MMM d, yyyy')}
                            </span>
                          ) : null
                        }
                      />
                    </div>

                    <div className="lg:w-56 shrink-0">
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
                    </div>

                    <div className="lg:w-72 shrink-0 min-w-0">
                      <p className="text-xs text-gray-500 mb-1.5">Plans</p>
                      {row.plans.length === 0 ? (
                        <p className="text-sm text-gray-500">No linked plans</p>
                      ) : (
                        <ul className="flex flex-wrap gap-1.5">
                          {row.plans.map((plan) => (
                            <li key={plan.id}>
                              <Link
                                to="/payout-plans"
                                state={{ search: plan.name || undefined }}
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium ${planStatusClass(plan.status)}`}
                                title={plan.status || undefined}
                              >
                                <span className="truncate max-w-[10rem]">{plan.name || 'Untitled plan'}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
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
