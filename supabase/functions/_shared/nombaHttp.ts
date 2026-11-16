/**
 * fetch for Nomba API calls only. When FIXIE_URL is set, requests leave through the Fixie
 * proxy so Nomba sees Fixie's static IPs. Supabase and other calls must keep using plain fetch.
 *
 * FIXIE_URL contains the proxy password: never log it.
 */

import { fixieFetch, fixieUsesProxy } from './fixieFetch.ts';

const NOMBA_IS_SANDBOX = /sandbox/i.test(Deno.env.get('NOMBA_BASE_URL') || '');
const NOMBA_TEST_USER_IDS = new Set(
  (Deno.env.get('NOMBA_TEST_USER_IDS') || '').split(',').map((id) => id.trim().toLowerCase()).filter(Boolean),
);

/**
 * Live (api.nomba.com): everyone signed in.
 * Sandbox (dedicated staging): everyone signed in by default.
 * Set NOMBA_ENFORCE_TEST_USER_IDS=true to restrict sandbox to NOMBA_TEST_USER_IDS only.
 */
export function nombaAllowsUser(userId: string | null | undefined): boolean {
  if (!userId) return false;
  if (!NOMBA_IS_SANDBOX) return true;
  const enforce = (Deno.env.get('NOMBA_ENFORCE_TEST_USER_IDS') || '').toLowerCase() === 'true';
  if (!enforce) return true;
  return NOMBA_TEST_USER_IDS.has(String(userId).toLowerCase());
}

export function nombaUsesProxy(): boolean {
  return fixieUsesProxy();
}

export function nombaFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fixieFetch(url, init);
}
