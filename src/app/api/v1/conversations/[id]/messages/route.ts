// ============================================================
// GET /api/v1/conversations/{id}/messages — list a conversation's
// messages (scope: messages:read), newest first, keyset-paginated.
//
// The conversation is verified to belong to the key's account before
// any message is returned — a foreign or unknown id → 404.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  parseListParams,
  keysetFilter,
  buildPage,
} from '@/lib/api/v1/pagination';
import { serializeMessage, type ApiMessage } from '@/lib/api/v1/conversations';
import {
  API_RESPONSE_URL_TTL_SECONDS,
  MediaOwnershipError,
  signStorageMediaUrl,
} from '@/lib/storage/signed-media';
import { log } from '@/lib/observability/logger';

/**
 * API clients hold an API key, not a browser session, so private media
 * (chat-media / flow-media) is returned as a short-lived signed URL —
 * only for objects in the key's own account. A stored URL naming another
 * account's object yields null (never signed, never echoed). Other
 * signing failures keep the stored URL rather than failing the page.
 */
async function withFetchableMedia(
  message: ApiMessage,
  accountId: string
): Promise<ApiMessage> {
  if (!message.media_url) return message;
  try {
    return {
      ...message,
      media_url: await signStorageMediaUrl(
        message.media_url,
        API_RESPONSE_URL_TTL_SECONDS,
        accountId
      ),
    };
  } catch (error) {
    if (error instanceof MediaOwnershipError) {
      log.warn('api.media_foreign_object', 'Message media points outside the key account', {
        messageId: message.id,
        accountId,
      });
      return { ...message, media_url: null };
    }
    log.warn('api.media_sign_failed', 'Could not sign media URL for API response', {
      messageId: message.id,
      error,
    });
    return message;
  }
}
import type { Message } from '@/types';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'messages:read');
    const { id } = await params;
    const { limit, cursor } = parseListParams(request);

    // Gate on account ownership of the conversation first.
    const { data: conv } = await ctx.supabase
      .from('conversations')
      .select('id')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (!conv) return fail('not_found', 'Conversation not found', 404);

    let query = ctx.supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);

    const kf = keysetFilter(cursor);
    if (kf) query = query.or(kf);

    const { data, error } = await query;
    if (error) {
      console.error('[api/v1/messages] list error:', error);
      return fail('internal', 'Failed to list messages', 500);
    }

    const { items, nextCursor } = buildPage(
      (data ?? []) as Array<{ created_at: string; id: string }>,
      limit
    );
    return okList(
      await Promise.all(
        items.map((m) => withFetchableMedia(serializeMessage(m as unknown as Message), ctx.accountId))
      ),
      nextCursor
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
