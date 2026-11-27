import { format, formatDistanceToNow } from 'date-fns';
import { LogOut, MapPin, Monitor, Smartphone, Tablet, X } from 'lucide-react';
import { useToast } from '@/contexts/ToastContext';
import { useClearLoginSession } from '@/hooks/queries/useLoginSessions';
import {
  sessionDeviceLabel,
  sessionLocationLabel,
  sessionUserName,
  type LoginSessionRow,
} from '@/lib/loginSessionsView';

type ClearSessionDialogProps = {
  session: LoginSessionRow | null;
  open: boolean;
  onClose: () => void;
};

function DeviceIcon({ row }: { row: LoginSessionRow }) {
  const t = (row.device_type || '').toLowerCase();
  const os = (row.os_name || '').toLowerCase();
  if (t.includes('tablet') || os.includes('ipad')) {
    return <Tablet className="h-5 w-5 text-white" />;
  }
  if (
    t.includes('mobile') ||
    t.includes('phone') ||
    os.includes('android') ||
    os.includes('ios') ||
    os.includes('iphone')
  ) {
    return <Smartphone className="h-5 w-5 text-white" />;
  }
  return <Monitor className="h-5 w-5 text-white" />;
}

export default function ClearSessionDialog({ session, open, onClose }: ClearSessionDialogProps) {
  const { showToast } = useToast();
  const clearSession = useClearLoginSession();

  if (!open || !session) return null;

  const name = sessionUserName(session);
  const loggedInAt = session.login_timestamp || session.created_at;
  const pending = clearSession.isPending;

  const close = () => {
    if (pending) return;
    onClose();
  };

  const confirm = async () => {
    try {
      await clearSession.mutateAsync(session.id);
      showToast('Session cleared — user logged out', 'success');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to clear session', 'error');
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="clear-session-title"
        className="bg-white rounded-3xl max-w-md w-full shadow-2xl"
      >
        <div className="p-6 md:p-8">
          <div className="flex items-start justify-between mb-4">
            <div className="w-12 h-12 rounded-2xl bg-gray-900 flex items-center justify-center shadow-lg">
              <LogOut className="h-6 w-6 text-white" />
            </div>
            <button
              type="button"
              onClick={close}
              disabled={pending}
              className="p-2 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <h2 id="clear-session-title" className="text-xl font-semibold text-gray-900 mb-2">
            Clear session
          </h2>
          <p className="text-sm text-gray-600 mb-4">
            {name} will be signed out on this device and must log in again. Other devices stay signed in.
          </p>

          <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-gray-900 flex items-center justify-center flex-shrink-0">
                <DeviceIcon row={session} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900 truncate">
                  {sessionDeviceLabel(session)}
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {[session.os_name, session.os_version].filter(Boolean).join(' ') || 'Unknown OS'}
                  {session.browser_name
                    ? ` · ${[session.browser_name, session.browser_version].filter(Boolean).join(' ')}`
                    : ''}
                </p>
              </div>
            </div>

            <div className="border-t border-gray-200 pt-3 space-y-1.5 text-sm text-gray-700">
              <p>
                <span className="text-gray-500">User: </span>
                {name}
                {session.user_email ? ` · ${session.user_email}` : ''}
              </p>
              <p className="flex items-start gap-1.5">
                <MapPin className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-gray-400" />
                <span>
                  {sessionLocationLabel(session)}
                  {session.ip_address ? ` · ${session.ip_address}` : ''}
                </span>
              </p>
              {loggedInAt && (
                <p>
                  <span className="text-gray-500">Logged in: </span>
                  {format(new Date(loggedInAt), 'MMM d, yyyy · h:mm a')} (
                  {formatDistanceToNow(new Date(loggedInAt), { addSuffix: true })})
                </p>
              )}
            </div>
          </div>

          <div className="flex gap-3 mt-6">
            <button
              type="button"
              onClick={close}
              disabled={pending}
              className="flex-1 px-4 py-3 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition-all font-medium disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm}
              disabled={pending}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-error text-white rounded-xl hover:bg-red-600 transition-all font-medium disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {pending ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-white" />
                  <span>Clearing…</span>
                </>
              ) : (
                <>
                  <LogOut className="h-4 w-4" />
                  <span>Clear session</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
