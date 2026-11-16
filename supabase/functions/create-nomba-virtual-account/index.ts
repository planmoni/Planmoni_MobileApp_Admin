/**
 * Create one Nomba deposit NUBAN after Tier 1.
 *
 * SafeHaven users who already have a real account number are returned that number.
 * Nomba is not called for them.
 *
 * POST {}  — the user id always comes from the session, never the body.
 * Business outcomes are HTTP 200 with { success, code?, ... }.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { nombaAllowsUser, nombaFetch, nombaUsesProxy } from '../_shared/nombaHttp.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const NOMBA_BASE_URL = (Deno.env.get('NOMBA_BASE_URL') || 'https://api.nomba.com').replace(/\/$/, '');
const NOMBA_CLIENT_ID = Deno.env.get('NOMBA_CLIENT_ID') || '';
const NOMBA_CLIENT_SECRET = Deno.env.get('NOMBA_CLIENT_SECRET') || '';
const NOMBA_ACCOUNT_ID = Deno.env.get('NOMBA_ACCOUNT_ID') || '';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS_PER_HOUR = 5;
const LOG = '[create-nomba-va]';
const INTERNAL_JOBS = new Set([
  'process-kyc-bvn',
  'admin_review_tier1_bvn',
  'admin_generate_account',
]);

function logInfo(step: string, detail: Record<string, unknown> = {}) {
  console.log(LOG, step, JSON.stringify(detail));
}

function logError(step: string, detail: Record<string, unknown> = {}) {
  console.error(LOG, step, JSON.stringify(detail));
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-internal-job, x-internal-user-id',
};

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type NombaRow = {
  user_id: string;
  account_ref: string;
  sub_account_id: string | null;
  bank_account_number: string | null;
  bank_name: string | null;
  bank_account_name: string | null;
  account_name: string | null;
  status: string;
  attempt_count: number;
  updated_at: string;
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function redact(value: string): string {
  return value.replace(/\d{6,}/g, '[redacted]').slice(0, 240);
}

function accountRef(prefix: 'pmnva' | 'pmnsa', userId: string): string {
  return `${prefix}${userId.replace(/-/g, '')}`;
}

function displayName(first: string, last: string): string {
  const joined = `${first} ${last}`.replace(/\s+/g, ' ').trim();
  const name = joined.length >= 8 ? joined : `${joined} Planmoni`.trim();
  return name.slice(0, 64);
}

/** Best-effort: notify-deposit-account is idempotent (skips if already emailed). */
async function notifyDepositAccountEmail(userId: string) {
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/notify-deposit-account`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ userId }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      logError('deposit_email_http', { userId, status: response.status });
      return;
    }
    const body = await response.json().catch(() => ({}));
    logInfo('deposit_email', {
      userId,
      sent: body?.sent === true,
      skipped: body?.skipped ?? null,
    });
  } catch (error) {
    logError('deposit_email_exception', {
      userId,
      message: error instanceof Error ? error.message : 'email notify failed',
    });
  }
}

/** Vault may store a service_role JWT that differs from Deno.env SUPABASE_SERVICE_ROLE_KEY. */
function isServiceRoleToken(token: string): boolean {
  if (!token) return false;
  if (token === SUPABASE_SERVICE_ROLE_KEY) return true;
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
}

async function nombaToken(): Promise<string> {
  const response = await nombaFetch(`${NOMBA_BASE_URL}/v1/auth/token/issue`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      accountId: NOMBA_ACCOUNT_ID,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: NOMBA_CLIENT_ID,
      client_secret: NOMBA_CLIENT_SECRET,
    }),
  });
  const body = await response.json().catch(() => ({}));
  const token = body?.data?.access_token || body?.data?.accessToken || body?.access_token;
  if (!response.ok || !token) {
    throw new Error(`Nomba auth failed (${response.status})`);
  }
  return String(token);
}

async function nombaPost(path: string, token: string, payload: Record<string, unknown>) {
  const response = await nombaFetch(`${NOMBA_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      accountId: NOMBA_ACCOUNT_ID,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

function nombaAccepted(response: Response, body: { code?: string | number }, id: unknown) {
  const code = body?.code;
  const codeOk = code == null || String(code) === '00';
  return response.ok && Boolean(id) && codeOk;
}

async function auditDecision(args: {
  action: string;
  outcome: 'success' | 'duplicate' | 'rejected' | 'failed' | 'pending';
  userId: string;
  reason: string;
  reference?: string | null;
  evidence?: Record<string, unknown>;
}) {
  const { error } = await admin.rpc('record_financial_audit_event', {
    p_action: args.action,
    p_outcome: args.outcome,
    p_user_id: args.userId,
    p_provider: 'nomba',
    p_provider_reference: args.reference ?? null,
    p_reason: args.reason,
    p_evidence: args.evidence ?? {},
    p_entity_type: 'nomba_virtual_account',
    p_entity_id: args.userId,
    p_actor_id: 'create-nomba-virtual-account',
  });
  if (error) console.error('financial audit failed:', error.message);
}

function publicNomba(row: {
  bank_account_number: string;
  bank_name?: string | null;
  bank_account_name?: string | null;
  account_name?: string | null;
}) {
  return {
    success: true,
    provider: 'nomba',
    bankName: row.bank_name || 'Nombank MFB',
    accountNumber: row.bank_account_number,
    accountName: row.bank_account_name || row.account_name || '',
  };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const header = req.headers.get('Authorization') || '';
  const jwt = header.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) {
    logError('auth_missing');
    return json({ success: false, error: 'Authentication required' }, 401);
  }

  let create = false;
  let internalUserId = '';
  try {
    const payload = await req.json();
    create = payload?.create === true;
    internalUserId = String(payload?.userId || '').trim();
  } catch {
    create = false;
  }

  const internalJob = req.headers.get('x-internal-job') || '';
  const headerUserId = (req.headers.get('x-internal-user-id') || '').trim();
  const isInternalWorker =
    isServiceRoleToken(jwt) &&
    Boolean(headerUserId || internalUserId) &&
    (INTERNAL_JOBS.has(internalJob) || !internalJob);

  let userId = '';
  let user: { id: string; user_metadata?: Record<string, unknown> } | null = null;

  if (isInternalWorker) {
    userId = headerUserId || internalUserId;
    user = { id: userId };
    logInfo('internal_worker_auth', { userId, job: internalJob || 'unspecified' });
  } else {
    const { data: auth, error: authError } = await admin.auth.getUser(jwt);
    user = auth?.user ?? null;
    if (authError || !user) {
      logError('auth_invalid', { message: authError?.message?.slice(0, 120) || 'no_user' });
      return json({ success: false, error: 'Authentication required' }, 401);
    }
    userId = user.id;

    // Admin may create for another Tier-1 user from the admin app.
    if (create && internalUserId && internalUserId !== userId) {
      const { data: allowed, error: adminErr } = await admin.rpc('is_user_admin_safe', {
        p_user_id: user.id,
      });
      if (adminErr || !allowed) {
        logError('admin_create_denied', { adminId: user.id, target: internalUserId });
        return json({ success: false, error: 'Permission denied' }, 403);
      }
      logInfo('admin_create_for_user', { adminId: user.id, userId: internalUserId });
      userId = internalUserId;
      user = { id: userId };
    }
  }

  logInfo('start', {
    userId,
    create,
    nombaBase: NOMBA_BASE_URL,
    fixie: nombaUsesProxy(),
    credentialsPresent: Boolean(NOMBA_CLIENT_ID && NOMBA_CLIENT_SECRET && NOMBA_ACCOUNT_ID),
  });

  const { data: safehaven, error: safehavenError } = await admin
    .from('safehaven_accounts')
    .select('account_number, account_name')
    .eq('user_id', userId)
    .eq('is_deleted', false)
    .not('account_number', 'ilike', 'PENDING_%')
    .maybeSingle();
  if (safehavenError) {
    logError('safehaven_lookup_failed', { message: safehavenError.message, code: safehavenError.code });
  }

  const safehavenNumber = String(safehaven?.account_number || '');
  if (safehavenNumber && !safehavenNumber.startsWith('PENDING_')) {
    logInfo('kept_safehaven', { userId, last4: safehavenNumber.slice(-4) });
    if (create) {
      await auditDecision({
        action: 'provider.nomba.kept_safehaven',
        outcome: 'success',
        userId,
        reason: 'User already has a SafeHaven account number',
        evidence: { account_number: safehavenNumber, provider_shown: 'safehaven' },
      });
    }
    return json({
      success: true,
      provider: 'safehaven',
      bankName: 'SAFEHAVEN MFB',
      accountNumber: safehavenNumber,
      accountName: safehaven?.account_name || '',
    });
  }

  const { data: existingEarly, error: existingEarlyError } = await admin
    .from('nomba_virtual_accounts')
    .select('bank_account_number, bank_name, bank_account_name, account_name, status, account_ref')
    .eq('user_id', userId)
    .maybeSingle();
  if (existingEarlyError) {
    logError('nomba_row_lookup_failed', {
      message: existingEarlyError.message,
      code: existingEarlyError.code,
      details: existingEarlyError.details,
      hint: existingEarlyError.hint,
    });
  }

  if (existingEarly?.status === 'active' && existingEarly.bank_account_number) {
    logInfo('reuse_existing', { userId, status: existingEarly.status, last4: existingEarly.bank_account_number.slice(-4) });
    if (create) {
      await auditDecision({
        action: 'provider.nomba.reused',
        outcome: 'duplicate',
        userId,
        reason: 'Nomba account number already exists',
        reference: existingEarly.account_ref,
        evidence: { account_number: existingEarly.bank_account_number },
      });
    }
    // Idempotent: covers users whose Nomba NUBAN was created before emails were wired.
    await notifyDepositAccountEmail(userId);
    return json(publicNomba(existingEarly));
  }

  if (!create) {
    logInfo('read_missing', { userId, rowStatus: existingEarly?.status || null });
    return json({
      success: false,
      code: 'missing',
      error: 'No account number yet.',
    });
  }

  const { data: progress, error: progressError } = await admin
    .from('kyc_progress')
    .select('personal_info_completed, liveness_test_completed, bvn_verified')
    .eq('user_id', userId)
    .maybeSingle();
  if (progressError) {
    logError('kyc_progress_failed', { message: progressError.message, code: progressError.code });
  }

  const tier1 =
    progress?.personal_info_completed === true &&
    progress?.liveness_test_completed === true &&
    progress?.bvn_verified === true;

  if (!tier1) {
    logInfo('tier_required', {
      userId,
      personal: progress?.personal_info_completed === true,
      liveness: progress?.liveness_test_completed === true,
      bvn: progress?.bvn_verified === true,
    });
    await auditDecision({
      action: 'provider.nomba.tier_required',
      outcome: 'rejected',
      userId,
      reason: 'Tier 1 is not complete',
    });
    return json({
      success: false,
      code: 'tier_required',
      error: 'Finish Tier 1 to get an account number.',
    });
  }

  const { data: kyc } = await admin
    .from('kyc_data')
    .select('first_name, last_name')
    .eq('user_id', userId)
    .maybeSingle();

  const { data: profile } = await admin
    .from('profiles')
    .select('first_name, last_name')
    .eq('id', userId)
    .maybeSingle();

  if (!nombaAllowsUser(userId)) {
    logInfo('sandbox_blocked', { userId });
    await auditDecision({
      action: 'provider.nomba.sandbox_blocked',
      outcome: 'rejected',
      userId,
      reason: 'Nomba sandbox is limited to NOMBA_TEST_USER_IDS',
    });
    return json({
      success: false,
      code: 'sandbox_blocked',
      error: 'This staging account is not on the Nomba sandbox allowlist.',
    });
  }

  if (!NOMBA_CLIENT_ID || !NOMBA_CLIENT_SECRET || !NOMBA_ACCOUNT_ID) {
    logError('not_configured', {
      hasClientId: Boolean(NOMBA_CLIENT_ID),
      hasClientSecret: Boolean(NOMBA_CLIENT_SECRET),
      hasAccountId: Boolean(NOMBA_ACCOUNT_ID),
    });
    await auditDecision({
      action: 'provider.nomba.not_configured',
      outcome: 'failed',
      userId,
      reason: 'Nomba credentials are not set',
    });
    return json({
      success: false,
      code: 'not_configured',
      error: 'Account numbers are not available yet.',
    });
  }

  const first = String(kyc?.first_name || profile?.first_name || user?.user_metadata?.first_name || '').trim();
  const last = String(kyc?.last_name || profile?.last_name || user?.user_metadata?.last_name || '').trim();
  const accountName = displayName(first, last);
  const ref = accountRef('pmnva', userId);

  const { data: existing, error: existingError } = await admin
    .from('nomba_virtual_accounts')
    .select('user_id, account_ref, sub_account_id, bank_account_number, bank_name, bank_account_name, account_name, status, attempt_count, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (existingError) {
    logError('nomba_row_select_failed', {
      message: existingError.message,
      code: existingError.code,
      details: existingError.details,
      hint: existingError.hint,
    });
    return json({
      success: false,
      code: 'db_error',
      error: 'Could not create your account number. Try again.',
    });
  }

  const row = existing as NombaRow | null;
  if (row?.status === 'active' && row.bank_account_number) {
    logInfo('reuse_existing_late', { userId, last4: row.bank_account_number.slice(-4) });
    await auditDecision({
      action: 'provider.nomba.reused',
      outcome: 'duplicate',
      userId,
      reason: 'Nomba account number already exists',
      reference: row.account_ref,
      evidence: { account_number: row.bank_account_number },
    });
    await notifyDepositAccountEmail(userId);
    return json(publicNomba({ ...row, bank_account_number: row.bank_account_number }));
  }

  const now = new Date();
  const updatedAt = row?.updated_at ? new Date(row.updated_at).getTime() : 0;
  const withinHour = now.getTime() - updatedAt < 60 * 60 * 1000;
  if (row && row.attempt_count >= MAX_ATTEMPTS_PER_HOUR && withinHour && row.status !== 'active') {
    logInfo('rate_limited', { userId, attempt_count: row.attempt_count });
    await auditDecision({
      action: 'provider.nomba.rate_limited',
      outcome: 'rejected',
      userId,
      reason: 'Too many account creation attempts in an hour',
      reference: ref,
    });
    return json({
      success: false,
      code: 'rate_limited',
      error: 'Too many attempts. Try again in an hour.',
    });
  }

  if (!row) {
    const { error: insertError } = await admin.from('nomba_virtual_accounts').insert({
      user_id: userId,
      account_ref: ref,
      account_name: accountName,
      status: 'creating',
      attempt_count: 1,
      updated_at: now.toISOString(),
    });
    if (insertError) {
      logError('insert_failed', {
        userId,
        message: insertError.message,
        code: insertError.code,
        details: insertError.details,
        hint: insertError.hint,
      });
      const { data: winner } = await admin
        .from('nomba_virtual_accounts')
        .select('bank_account_number, bank_name, bank_account_name, account_name, status')
        .eq('user_id', userId)
        .maybeSingle();
      if (winner?.status === 'active' && winner.bank_account_number) {
        await auditDecision({
          action: 'provider.nomba.reused',
          outcome: 'duplicate',
          userId,
          reason: 'Another request created the Nomba account first',
          reference: ref,
          evidence: { account_number: winner.bank_account_number },
        });
        await notifyDepositAccountEmail(userId);
        return json(publicNomba(winner));
      }
      const isUniqueRace = insertError.code === '23505' || /duplicate|unique/i.test(insertError.message);
      if (isUniqueRace) {
        await auditDecision({
          action: 'provider.nomba.creating',
          outcome: 'pending',
          userId,
          reason: 'Account creation is already in progress',
          reference: ref,
        });
        return json({
          success: false,
          code: 'creating',
          error: 'Account number is still being created. Try again.',
        });
      }
      await auditDecision({
        action: 'provider.nomba.failed',
        outcome: 'failed',
        userId,
        reason: redact(insertError.message),
        reference: ref,
        evidence: { step: 'insert', code: insertError.code },
      });
      return json({
        success: false,
        code: 'db_error',
        error: 'Could not create your account number. Try again.',
      });
    }
    logInfo('row_inserted', { userId, ref });
  } else {
    const { error: updateError } = await admin
      .from('nomba_virtual_accounts')
      .update({
        attempt_count: withinHour ? row.attempt_count + 1 : 1,
        status: 'creating',
        account_name: accountName,
        updated_at: now.toISOString(),
      })
      .eq('user_id', userId);
    if (updateError) {
      logError('row_update_failed', {
        userId,
        message: updateError.message,
        code: updateError.code,
      });
    } else {
      logInfo('row_retry', { userId, previousStatus: row.status, attempt_count: withinHour ? row.attempt_count + 1 : 1 });
    }
  }

  try {
    logInfo('nomba_auth_start', { userId, base: NOMBA_BASE_URL, fixie: nombaUsesProxy() });
    const token = await nombaToken();
    logInfo('nomba_auth_ok', { userId });

    const virtualPayload: Record<string, unknown> = {
      accountRef: ref,
      accountName,
      currency: 'NGN',
    };

    logInfo('nomba_va_post', { userId, ref, accountNameLen: accountName.length });
    const virtual = await nombaPost('/v1/accounts/virtual', token, virtualPayload);
    const data = virtual.body?.data || {};
    const bankAccountNumber = String(data.bankAccountNumber || data.accountNumber || '');
    if (!nombaAccepted(virtual.response, virtual.body, bankAccountNumber)) {
      const message = redact(String(virtual.body?.description || virtual.body?.message || 'Could not create the account number'));
      logError('nomba_va_rejected', {
        userId,
        httpStatus: virtual.response.status,
        nombaCode: virtual.body?.code ?? null,
        message,
      });
      await admin.from('nomba_virtual_accounts').update({
        status: 'failed',
        last_error: message,
        updated_at: new Date().toISOString(),
      }).eq('user_id', userId);
      await auditDecision({
        action: 'provider.nomba.failed',
        outcome: 'failed',
        userId,
        reason: message,
        reference: ref,
        evidence: { step: 'virtual_account', http_status: virtual.response.status },
      });
      return json({ success: false, code: 'provider_error', error: 'Could not create your account number. Try again.' });
    }

    const saved = {
      bank_account_number: bankAccountNumber,
      bank_name: data.bankName || 'Nombank MFB',
      bank_account_name: data.bankAccountName || data.accountName || accountName,
      account_name: accountName,
      status: 'active',
      last_error: null,
      updated_at: new Date().toISOString(),
    };
    const { error: saveError } = await admin.from('nomba_virtual_accounts').update(saved).eq('user_id', userId);
    if (saveError) {
      logError('save_active_failed', { userId, message: saveError.message, code: saveError.code });
    }
    logInfo('nomba_va_created', { userId, last4: bankAccountNumber.slice(-4), bank: saved.bank_name });
    await auditDecision({
      action: 'provider.nomba.created',
      outcome: 'success',
      userId,
      reason: 'Nomba static virtual account created',
      reference: ref,
      evidence: {
        account_number: bankAccountNumber,
        bank_name: saved.bank_name,
        identity_sent: 'none',
      },
    });
    await notifyDepositAccountEmail(userId);
    return json(publicNomba(saved));
  } catch (error) {
    const message = redact(error instanceof Error ? error.message : 'Nomba request failed');
    logError('nomba_va_exception', { userId, message });
    await admin.from('nomba_virtual_accounts').update({
      status: 'failed',
      last_error: message,
      updated_at: new Date().toISOString(),
    }).eq('user_id', userId);
    await auditDecision({
      action: 'provider.nomba.failed',
      outcome: 'failed',
      userId,
      reason: message,
      reference: ref,
    });
    return json({ success: false, code: 'provider_error', error: 'Could not create your account number. Try again.' });
  }
});
