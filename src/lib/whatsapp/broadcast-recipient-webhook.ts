import type { SupabaseClient } from '@supabase/supabase-js';

import { allowedPredecessors, isRecipientStatus } from '@/lib/broadcast-status';

export const BROADCAST_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface RecipientStatusFailure {
  code: number;
  title: string;
  details: string | null;
}

export interface RecipientStatusEvent {
  whatsappMessageId: string;
  status: string;
  occurredAt: string;
  failure: RecipientStatusFailure | null;
}

export type RecipientStatusOutcome = 'updated' | 'skipped' | 'error';

function failureMessage(failure: RecipientStatusFailure): string {
  return (
    `[${failure.code}] ${failure.title}` +
    (failure.details ? `: ${failure.details}` : '')
  );
}

/**
 * Mirror a Meta status event onto the matching broadcast recipient.
 *
 * Tenant-scoped (RelayOS phase 0.5): `broadcast_recipients` carries no
 * `account_id`, and agents can write `whatsapp_message_id` on their own
 * account's recipient rows through RLS. Matching on the wamid alone
 * would let a row planted with another tenant's wamid receive that
 * tenant's delivery / failure details. So the row is first resolved
 * through its parent broadcast, restricted to the account that owns the
 * phone number the event arrived on, and then updated by id.
 *
 * `accountId` null means the phone number didn't resolve to exactly one
 * account; the event can't be attributed, so it is skipped — the same
 * treatment message statuses already get in that case.
 */
export async function applyBroadcastRecipientStatus(
  db: SupabaseClient,
  accountId: string | null,
  event: RecipientStatusEvent
): Promise<RecipientStatusOutcome> {
  if (!accountId) return 'skipped';
  if (!isRecipientStatus(event.status)) return 'skipped';
  const predecessors = allowedPredecessors(event.status);
  if (predecessors.length === 0) return 'skipped';

  const update: Record<string, unknown> = { status: event.status };
  if (event.status === 'sent') update.sent_at = event.occurredAt;
  if (event.status === 'delivered') update.delivered_at = event.occurredAt;
  if (event.status === 'read') update.read_at = event.occurredAt;
  if (event.failure) update.error_message = failureMessage(event.failure);

  const { data: owned, error: lookupError } = await db
    .from('broadcast_recipients')
    .select('id, broadcasts!inner(account_id)')
    .eq('whatsapp_message_id', event.whatsappMessageId)
    .eq('broadcasts.account_id', accountId);

  if (lookupError) {
    console.error('Error resolving broadcast recipient for status:', lookupError);
    return 'error';
  }
  const ids = (owned ?? []).map((r: { id: string }) => r.id);
  if (ids.length === 0) return 'skipped';

  const { data, error } = await db
    .from('broadcast_recipients')
    .update(update)
    .in('id', ids)
    .in('status', predecessors)
    .select('id');

  if (error) {
    console.error('Error updating broadcast recipient status:', error);
    return 'error';
  }
  return data && data.length > 0 ? 'updated' : 'skipped';
}

interface LatestBroadcastRecipient {
  id: string;
  status: string;
  sent_at: string | null;
}

export function isReplyAttributable(
  recipient: LatestBroadcastRecipient,
  now: Date
): boolean {
  if (!isRecipientStatus(recipient.status)) return false;
  if (!allowedPredecessors('replied').includes(recipient.status)) return false;
  if (!recipient.sent_at) return false;
  const sentAt = Date.parse(recipient.sent_at);
  if (Number.isNaN(sentAt)) return false;
  return now.getTime() - sentAt <= BROADCAST_REPLY_WINDOW_MS;
}

export async function flagBroadcastReply(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  now: Date = new Date()
): Promise<RecipientStatusOutcome> {
  const { data: rows, error } = await db
    .from('broadcast_recipients')
    .select('id, status, sent_at, broadcasts!inner(account_id)')
    .eq('contact_id', contactId)
    .eq('broadcasts.account_id', accountId)
    .order('created_at', { ascending: false })
    .limit(1);

  if (error) {
    console.error('Error fetching latest broadcast recipient:', error);
    return 'error';
  }
  const latest = (rows?.[0] ?? null) as LatestBroadcastRecipient | null;
  if (!latest || !isReplyAttributable(latest, now)) return 'skipped';

  const { data: updated, error: updateError } = await db
    .from('broadcast_recipients')
    .update({ status: 'replied', replied_at: now.toISOString() })
    .eq('id', latest.id)
    .in('status', allowedPredecessors('replied'))
    .select('id');

  if (updateError) {
    console.error('Error marking broadcast recipient replied:', updateError);
    return 'error';
  }
  return updated && updated.length > 0 ? 'updated' : 'skipped';
}
