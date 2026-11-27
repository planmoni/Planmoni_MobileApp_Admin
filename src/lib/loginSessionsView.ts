export type LoginSessionRow = {
  id: string;
  user_id: string;
  user_first_name: string | null;
  user_last_name: string | null;
  user_email: string | null;
  device_type: string | null;
  device_model: string | null;
  device_manufacturer: string | null;
  os_name: string | null;
  os_version: string | null;
  browser_name: string | null;
  browser_version: string | null;
  ip_address: string | null;
  country: string | null;
  country_code: string | null;
  region: string | null;
  city: string | null;
  timezone: string | null;
  isp: string | null;
  is_suspicious: boolean;
  is_active: boolean;
  login_timestamp: string | null;
  created_at: string | null;
  auth_session_live: boolean;
};

export type LoginSessionFacet = {
  key: 'all' | 'active' | 'suspicious';
  count: number;
};

export type LoginSessionsPage = {
  rows: LoginSessionRow[];
  total: number;
  facets: LoginSessionFacet[];
};

export type SessionsFilter = 'all' | 'active' | 'suspicious';

export const SESSION_FILTERS: { key: SessionsFilter; label: string }[] = [
  { key: 'all', label: 'All sessions' },
  { key: 'active', label: 'Active' },
  { key: 'suspicious', label: 'Suspicious' },
];

export function sessionUserName(row: LoginSessionRow): string {
  const name = [row.user_first_name, row.user_last_name].filter(Boolean).join(' ').trim();
  return name || row.user_email || 'Unknown user';
}

export function sessionDeviceLabel(row: LoginSessionRow): string {
  const parts = [
    row.device_manufacturer,
    row.device_model,
    row.device_type,
  ].filter(Boolean);
  if (parts.length) return parts.join(' ');
  if (row.browser_name) {
    return [row.browser_name, row.os_name].filter(Boolean).join(' on ');
  }
  return row.os_name || 'Unknown device';
}

export function sessionLocationLabel(row: LoginSessionRow): string {
  const parts = [row.city, row.region, row.country].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Unknown location';
}
