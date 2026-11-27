const STORAGE_KEY = 'payout_alerts_last_seen_at';

export function getPayoutAlertsLastSeenAt(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function markPayoutAlertsSeen(atIso?: string | null): void {
  try {
    localStorage.setItem(STORAGE_KEY, atIso || new Date().toISOString());
  } catch {
    // ignore quota / private mode
  }
}

/** True when there is at least one alert newer than the last time the page was opened. */
export function hasUnseenPayoutAlerts(
  newestAt: string | null | undefined,
  total: number
): boolean {
  if (!newestAt || total <= 0) return false;
  const lastSeen = getPayoutAlertsLastSeenAt();
  if (!lastSeen) return true;
  return new Date(newestAt).getTime() > new Date(lastSeen).getTime();
}
