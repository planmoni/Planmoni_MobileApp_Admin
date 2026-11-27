import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { usePermissions } from '@/contexts/PermissionsContext';

function maskId(value: string): string {
  return '•'.repeat(Math.min(Math.max(value.length, 8), 11));
}

/**
 * BVN / NIN field: hidden by default. Super admins get an eye toggle to reveal.
 */
export function SensitiveIdField({
  label,
  value,
  empty = '-',
}: {
  label: string;
  value?: string | null;
  empty?: string;
}) {
  const { isSuperAdmin } = usePermissions();
  const [revealed, setRevealed] = useState(false);
  const trimmed = value?.trim() || '';
  const hasValue = trimmed.length > 0;
  const showPlain = isSuperAdmin && revealed && hasValue;

  return (
    <div className="min-w-0">
      <p className="text-xs text-gray-500">{label}</p>
      <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
        <p className="text-sm font-medium text-gray-900 font-mono tabular-nums break-all">
          {hasValue ? (showPlain ? trimmed : maskId(trimmed)) : empty}
        </p>
        {isSuperAdmin && hasValue && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            className="shrink-0 p-1 rounded-md text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition-colors"
            aria-label={showPlain ? `Hide ${label}` : `Show ${label}`}
            title={showPlain ? `Hide ${label}` : `Show ${label}`}
          >
            {showPlain ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
    </div>
  );
}
