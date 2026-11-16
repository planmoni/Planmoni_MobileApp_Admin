/**
 * Send (or backfill) deposit-account emails for Nomba NUBANs.
 *
 * Auth: service role Bearer only.
 *
 * POST {} or { userId } — email one user if they have an active Nomba account.
 * POST { drain: true, limit?: number } — email up to `limit` (default 40) users
 *   who have an active Nomba account and no successful account_creation_emails row.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { sendDepositAccountEmail } from '../_shared/email/accountCreationEmail.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const LOG = '[notify-deposit-account]';

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return json(500, { error: 'Service temporarily unavailable' });
  }

  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const isServiceRole = (() => {
    if (!token) return false;
    if (token === serviceKey) return true;
    try {
      const payloadPart = token.split('.')[1];
      if (!payloadPart) return false;
      const padded = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
      const pad = '='.repeat((4 - (padded.length % 4)) % 4);
      const claims = JSON.parse(atob(padded + pad));
      return claims?.role === 'service_role';
    } catch {
      return false;
    }
  })();
  if (!isServiceRole) {
    return json(401, { error: 'Unauthorized' });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let userId: string | null = null;
  let drain = false;
  let limit = 40;
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.userId) userId = String(body.userId);
    if (body?.user_id) userId = String(body.user_id);
    drain = body?.drain === true;
    if (typeof body?.limit === 'number' && body.limit > 0) {
      limit = Math.min(Math.floor(body.limit), 100);
    }
  } catch {
    // empty body is fine
  }

  const sendForRow = async (row: {
    user_id: string;
    bank_account_number: string;
    bank_name: string | null;
    bank_account_name: string | null;
    account_name: string | null;
  }) => {
    const result = await sendDepositAccountEmail(admin, {
      userId: row.user_id,
      accountNumber: row.bank_account_number,
      accountName: row.bank_account_name || row.account_name || '',
      bankName: row.bank_name || 'Nombank MFB',
    });
    return { userId: row.user_id, ...result };
  };

  if (userId) {
    const { data: row, error } = await admin
      .from('nomba_virtual_accounts')
      .select('user_id, bank_account_number, bank_name, bank_account_name, account_name, status')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      console.error(LOG, 'lookup_failed', error.message);
      return json(500, { error: 'Lookup failed' });
    }
    if (!row || row.status !== 'active' || !row.bank_account_number) {
      return json(200, { success: false, skipped: true, reason: 'no_active_nomba' });
    }
    const result = await sendForRow(row);
    return json(200, { success: result.sent, ...result });
  }

  if (!drain) {
    return json(400, { error: 'Provide userId or drain: true' });
  }

  // Active Nomba rows with no successful account_creation_emails match.
  const { data: candidates, error: listError } = await admin.rpc(
    'list_nomba_accounts_missing_creation_email',
    { p_limit: limit },
  );

  let rows: Array<{
    user_id: string;
    bank_account_number: string;
    bank_name: string | null;
    bank_account_name: string | null;
    account_name: string | null;
  }> = [];

  if (listError) {
    // Fallback without RPC (migration may not be applied yet).
    console.warn(LOG, 'rpc_missing_fallback', listError.message);
    const { data: fallback, error: fbError } = await admin
      .from('nomba_virtual_accounts')
      .select('user_id, bank_account_number, bank_name, bank_account_name, account_name')
      .eq('status', 'active')
      .not('bank_account_number', 'is', null)
      .limit(limit);
    if (fbError) {
      console.error(LOG, 'fallback_list_failed', fbError.message);
      return json(500, { error: 'Could not list accounts' });
    }
    const filtered = [];
    for (const row of fallback || []) {
      if (!row.bank_account_number) continue;
      const { data: sent } = await admin
        .from('account_creation_emails')
        .select('id')
        .eq('user_id', row.user_id)
        .eq('account_number', row.bank_account_number)
        .eq('email_sent', true)
        .limit(1)
        .maybeSingle();
      if (!sent?.id) filtered.push(row);
      if (filtered.length >= limit) break;
    }
    rows = filtered;
  } else {
    rows = (candidates || []) as typeof rows;
  }

  const results = [];
  let sent = 0;
  for (const row of rows) {
    if (!row.bank_account_number) continue;
    const result = await sendForRow(row);
    results.push(result);
    if (result.sent) sent += 1;
  }

  console.log(LOG, 'drain_done', { attempted: results.length, sent });
  return json(200, {
    success: true,
    attempted: results.length,
    sent,
    results,
  });
});
