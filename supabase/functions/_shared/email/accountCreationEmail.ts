/**
 * Deposit account number email (SafeHaven historically; Nomba going forward).
 * Records rows in account_creation_emails and sends via send-email.
 * Idempotent: skips when a successful send already exists for the same user + account number.
 */

import {
  ctaButton,
  detailRow,
  detailsTable,
  greeting,
  paragraph,
  titleBlock,
  wrapEmail,
} from './layout.ts';

// deno-lint-ignore no-explicit-any
type AdminClient = any;

export type DepositAccountEmailInput = {
  userId: string;
  accountNumber: string;
  accountName: string;
  bankName: string;
};

function buildDepositAccountEmail(input: {
  firstName: string;
  accountNumber: string;
  accountName: string;
  bankName: string;
}): { subject: string; html: string } {
  const subject = 'Your Planmoni account number is ready';
  const html = wrapEmail({
    title: subject,
    preheader: `Account ${input.accountNumber} · ${input.bankName}`,
    bodyHtml: `
      ${titleBlock('Your account number is ready')}
      ${greeting(input.firstName)}
      ${paragraph(
        'You can now fund your Planmoni wallet by transferring from any Nigerian bank to the account below. Use this number on Home and Add funds.',
      )}
      ${detailsTable(
        [
          detailRow('Account name', input.accountName || '—'),
          detailRow('Account number', input.accountNumber),
          detailRow('Bank', input.bankName, { last: true }),
        ].join(''),
      )}
      ${ctaButton('myapp://home', 'Open Planmoni')}
      ${paragraph('If the button does not open the app, open Planmoni from your phone.')}
    `,
  });
  return { subject, html };
}

/**
 * Best-effort: never throws. Returns whether a new email was sent.
 */
export async function sendDepositAccountEmail(
  admin: AdminClient,
  input: DepositAccountEmailInput,
): Promise<{ sent: boolean; skipped?: string }> {
  const userId = input.userId;
  const accountNumber = String(input.accountNumber || '').trim();
  const accountName = String(input.accountName || '').trim();
  const bankName = String(input.bankName || 'Nombank MFB').trim() || 'Nombank MFB';

  if (!userId || !accountNumber) {
    return { sent: false, skipped: 'missing_account' };
  }

  try {
    const { data: existing } = await admin
      .from('account_creation_emails')
      .select('id')
      .eq('user_id', userId)
      .eq('account_number', accountNumber)
      .eq('email_sent', true)
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      return { sent: false, skipped: 'already_sent' };
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('email, first_name')
      .eq('id', userId)
      .maybeSingle();

    let email = profile?.email ? String(profile.email) : null;
    let firstName = profile?.first_name ? String(profile.first_name) : '';

    if (!email) {
      try {
        const { data: authData } = await admin.auth.admin.getUserById(userId);
        email = authData?.user?.email ?? null;
        if (!firstName) {
          firstName = String(authData?.user?.user_metadata?.first_name || '');
        }
      } catch {
        // fall through
      }
    }

    if (!email) {
      console.error('[account-creation-email] no email for user', userId);
      return { sent: false, skipped: 'no_email' };
    }

    const { data: record, error: insertError } = await admin
      .from('account_creation_emails')
      .insert({
        user_id: userId,
        account_number: accountNumber,
        account_name: accountName || null,
        bank_name: bankName,
        email_sent: false,
      })
      .select('id')
      .single();

    if (insertError) {
      // Unique race / duplicate pending: treat as skip if a sent row appeared.
      const { data: raced } = await admin
        .from('account_creation_emails')
        .select('id, email_sent')
        .eq('user_id', userId)
        .eq('account_number', accountNumber)
        .eq('email_sent', true)
        .limit(1)
        .maybeSingle();
      if (raced?.id) return { sent: false, skipped: 'already_sent' };
      console.error('[account-creation-email] insert failed', insertError.message);
      return { sent: false, skipped: 'insert_failed' };
    }

    const { subject, html } = buildDepositAccountEmail({
      firstName,
      accountNumber,
      accountName,
      bankName,
    });

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      await admin
        .from('account_creation_emails')
        .update({
          error_message: 'Email service not configured',
          updated_at: new Date().toISOString(),
        })
        .eq('id', record.id);
      return { sent: false, skipped: 'not_configured' };
    }

    const emailRes = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: email, subject, html }),
      signal: AbortSignal.timeout(30_000),
    });

    const emailBody = await emailRes.json().catch(() => ({}));

    if (!emailRes.ok) {
      console.error('[account-creation-email] send-email failed', emailRes.status, emailBody);
      await admin
        .from('account_creation_emails')
        .update({
          email_sent: false,
          error_message: String(
            (emailBody as { error?: string })?.error || `HTTP ${emailRes.status}`,
          ).slice(0, 500),
          email_provider_response: emailBody,
          updated_at: new Date().toISOString(),
        })
        .eq('id', record.id);
      return { sent: false, skipped: 'send_failed' };
    }

    await admin
      .from('account_creation_emails')
      .update({
        email_sent: true,
        sent_at: new Date().toISOString(),
        error_message: null,
        email_provider_response: emailBody,
        updated_at: new Date().toISOString(),
      })
      .eq('id', record.id);

    console.log('[account-creation-email] sent', {
      userId,
      last4: accountNumber.slice(-4),
      emailId: (emailBody as { id?: string })?.id ?? null,
    });
    return { sent: true };
  } catch (error) {
    console.error(
      '[account-creation-email] exception',
      error instanceof Error ? error.message : 'unknown',
    );
    return { sent: false, skipped: 'exception' };
  }
}
