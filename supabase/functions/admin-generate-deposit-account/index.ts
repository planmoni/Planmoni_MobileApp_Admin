/**
 * Admin: create a deposit account number for a verified user who does not have one.
 *
 * Verifies the caller is an admin, then calls create-nomba-virtual-account with the
 * service-role internal worker path (same path process-kyc-bvn uses).
 *
 * POST { userId: string }
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const LOG = '[admin-generate-deposit-account]';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const header = req.headers.get('Authorization') || '';
  const jwt = header.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return json({ success: false, error: 'Authentication required' }, 401);

  const { data: auth, error: authError } = await admin.auth.getUser(jwt);
  const caller = auth?.user;
  if (authError || !caller) {
    console.error(LOG, 'auth_invalid', authError?.message);
    return json({ success: false, error: 'Authentication required' }, 401);
  }

  const { data: isAdmin, error: adminError } = await admin.rpc('is_user_admin_safe', {
    p_user_id: caller.id,
  });
  if (adminError) {
    console.error(LOG, 'admin_check_failed', adminError.message);
    return json({ success: false, error: 'Could not verify admin access' }, 500);
  }
  if (!isAdmin) {
    return json({ success: false, error: 'Permission denied' }, 403);
  }

  let targetUserId = '';
  try {
    const body = await req.json();
    targetUserId = String(body?.userId || '').trim();
  } catch {
    targetUserId = '';
  }
  if (!targetUserId) {
    return json({ success: false, error: 'userId is required' }, 400);
  }

  const { data: progress } = await admin
    .from('kyc_progress')
    .select('personal_info_completed, liveness_test_completed, bvn_verified, tier_1_completed')
    .eq('user_id', targetUserId)
    .maybeSingle();

  const tier1 =
    progress?.tier_1_completed === true ||
    (progress?.personal_info_completed === true &&
      progress?.liveness_test_completed === true &&
      progress?.bvn_verified === true);

  if (!tier1) {
    return json({
      success: false,
      code: 'tier_required',
      error: 'User must complete Tier 1 before an account number can be generated.',
    });
  }

  console.log(LOG, 'proxy_create', JSON.stringify({ adminId: caller.id, userId: targetUserId }));

  const upstream = await fetch(`${SUPABASE_URL}/functions/v1/create-nomba-virtual-account`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      'Content-Type': 'application/json',
      // create-nomba only treats process-kyc-bvn as an internal worker job today
      'x-internal-job': 'process-kyc-bvn',
      'x-internal-user-id': targetUserId,
    },
    body: JSON.stringify({ create: true, userId: targetUserId }),
  });

  const payload = await upstream.json().catch(() => ({
    success: false,
    error: 'Could not read account creation response',
  }));

  if (!upstream.ok && payload?.success !== true) {
    console.error(LOG, 'upstream_failed', JSON.stringify({ status: upstream.status, payload }));
    return json(
      {
        success: false,
        code: payload?.code || 'provider_error',
        error: payload?.error || 'Could not create the account number. Try again.',
      },
      upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502
    );
  }

  return json(payload, 200);
});
