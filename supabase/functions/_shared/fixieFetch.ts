/**
 * Outbound fetch through Fixie when FIXIE_URL is set.
 * Use only for provider APIs that require a static egress IP (Nomba, Paystack, etc.).
 * Never log FIXIE_URL — it contains the proxy password.
 */

const FIXIE_URL = (Deno.env.get('FIXIE_URL') || '').trim();

let proxyClient: Deno.HttpClient | null = null;

function client(): Deno.HttpClient | undefined {
  if (!FIXIE_URL) return undefined;
  if (proxyClient) return proxyClient;
  if (typeof Deno.createHttpClient !== 'function') {
    throw new Error('FIXIE_URL is set but this runtime has no Deno.createHttpClient');
  }
  proxyClient = Deno.createHttpClient({ proxy: { url: new URL(FIXIE_URL).toString() } });
  return proxyClient;
}

export function fixieUsesProxy(): boolean {
  return Boolean(FIXIE_URL);
}

export function fixieFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const httpClient = client();
  return fetch(url, httpClient ? ({ ...init, client: httpClient } as RequestInit) : init);
}
