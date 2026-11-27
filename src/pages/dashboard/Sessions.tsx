import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { format, formatDistanceToNow } from 'date-fns';
import {
  ChevronLeft,
  ChevronRight,
  LogOut,
  MapPin,
  Monitor,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Tablet,
  User,
} from 'lucide-react';
import ClearSessionDialog from '@/components/ClearSessionDialog';
import { useRefreshData } from '@/hooks/mutations/useRefreshData';
import {
  LOGIN_SESSIONS_PAGE_SIZE,
  useLoginSessionsList,
} from '@/hooks/queries/useLoginSessions';
import { usePermissions } from '@/contexts/PermissionsContext';
import {
  SESSION_FILTERS,
  sessionDeviceLabel,
  sessionLocationLabel,
  sessionUserName,
  type LoginSessionRow,
  type SessionsFilter,
} from '@/lib/loginSessionsView';

const pill = (active: boolean) =>
  `px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all duration-200 ${
    active
      ? 'bg-gray-900 text-white shadow-sm border border-gray-900'
      : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'
  }`;

function DeviceIcon({ row }: { row: LoginSessionRow }) {
  const t = (row.device_type || '').toLowerCase();
  const os = (row.os_name || '').toLowerCase();
  if (t.includes('tablet') || os.includes('ipad')) {
    return <Tablet className="h-4 w-4 text-gray-600" />;
  }
  if (
    t.includes('mobile') ||
    t.includes('phone') ||
    os.includes('android') ||
    os.includes('ios') ||
    os.includes('iphone')
  ) {
    return <Smartphone className="h-4 w-4 text-gray-600" />;
  }
  return <Monitor className="h-4 w-4 text-gray-600" />;
}

export default function Sessions() {
  const { hasPermission, isSuperAdmin } = usePermissions();
  const canClear = isSuperAdmin || hasPermission('users', 'details');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<SessionsFilter>('active');
  const [page, setPage] = useState(1);
  const [clearTarget, setClearTarget] = useState<LoginSessionRow | null>(null);
  const refreshData = useRefreshData();

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const { data, isLoading, isFetching, error, refetch } = useLoginSessionsList({
    search,
    filter,
    page,
  });

  const rows = data?.rows || [];
  const total = data?.total || 0;
  const facets = data?.facets || [];
  const totalPages = Math.max(1, Math.ceil(total / LOGIN_SESSIONS_PAGE_SIZE));

  const facetCount = (key: SessionsFilter) =>
    Number(facets.find((f) => f.key === key)?.count) || 0;

  const handleRefresh = () => {
    refreshData.mutate(['login-sessions']);
    refetch();
  };

  if (error) {
    return (
      <div className="text-center py-12">
        <p className="text-error mb-4">Failed to load login sessions</p>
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
          <h1 className="text-2xl font-semibold text-gray-900">Sessions</h1>
          <p className="text-sm text-gray-500 mt-1">
            App login sessions across devices. Clear a session to sign the user out.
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
            placeholder="Search by user, device, IP, or location..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {SESSION_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => {
                setFilter(f.key);
                setPage(1);
              }}
              className={pill(filter === f.key)}
            >
              {f.label}
              {!isLoading && (
                <span className={`ml-1.5 ${filter === f.key ? 'text-white/70' : 'text-gray-400'}`}>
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
            {isLoading ? 'Loading…' : `${total.toLocaleString()} session${total === 1 ? '' : 's'}`}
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
              <Monitor className="h-5 w-5 text-gray-400" />
            </div>
            <p className="text-sm font-medium text-gray-900">No sessions found</p>
            <p className="text-xs text-gray-500 mt-1">Try a different search or filter.</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-50">
            {rows.map((row) => {
              const name = sessionUserName(row);
              const loggedInAt = row.login_timestamp || row.created_at;
              return (
                <li key={row.id} className="p-4 md:p-5 hover:bg-gray-50/60 transition-colors">
                  <div className="flex flex-col lg:flex-row lg:items-start gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-gray-50 border border-gray-100 flex items-center justify-center flex-shrink-0">
                          <DeviceIcon row={row} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-gray-900">
                              {sessionDeviceLabel(row)}
                            </p>
                            {row.is_active ? (
                              <span className="px-2 py-0.5 rounded-lg text-xs font-medium bg-green-50 text-green-700 border border-green-100">
                                Active
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-lg text-xs font-medium bg-gray-50 text-gray-600 border border-gray-100">
                                Cleared
                              </span>
                            )}
                            {row.auth_session_live && (
                              <span className="px-2 py-0.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 border border-blue-100">
                                Auth live
                              </span>
                            )}
                            {row.is_suspicious && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-medium bg-red-50 text-red-700 border border-red-100">
                                <ShieldAlert className="h-3 w-3" />
                                Suspicious
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-500 mt-1">
                            {[row.os_name, row.os_version].filter(Boolean).join(' ')}
                            {row.browser_name
                              ? ` · ${[row.browser_name, row.browser_version].filter(Boolean).join(' ')}`
                              : ''}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5" />
                              {sessionLocationLabel(row)}
                            </span>
                            {row.ip_address && (
                              <span className="font-mono">{row.ip_address}</span>
                            )}
                            {row.isp && <span>{row.isp}</span>}
                          </div>
                          {loggedInAt && (
                            <p className="text-xs text-gray-400 mt-2">
                              Logged in {format(new Date(loggedInAt), 'MMM d, yyyy · h:mm a')} (
                              {formatDistanceToNow(new Date(loggedInAt), { addSuffix: true })})
                            </p>
                          )}
                        </div>
                      </div>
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

                    {canClear && row.is_active && (
                      <div className="lg:self-center">
                        <button
                          type="button"
                          onClick={() => setClearTarget(row)}
                          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-red-200 bg-white text-sm font-medium text-red-700 hover:bg-red-50"
                        >
                          <LogOut className="h-4 w-4" />
                          Clear session
                        </button>
                      </div>
                    )}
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

      <ClearSessionDialog
        session={clearTarget}
        open={!!clearTarget}
        onClose={() => setClearTarget(null)}
      />
    </div>
  );
}
