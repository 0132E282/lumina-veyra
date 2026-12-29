import { confirmDialog } from '@/shared/confirm';
import type { ChannelController, ChannelMessage, ChannelThread } from '@/features/inbox/channel';
import { messageKind, messageText } from '@/features/linkedin/helpers.mjs';
import {
  acquireLinkedInPolling,
  forgetLinkedIn,
  loadLinkedInAccounts,
  openLinkedInConversation,
  refreshAllLinkedIn,
  sendLinkedInText,
  useLinkedIn,
} from '@/features/linkedin/LinkedIn';
import { LinkedInConnectForm } from '@/features/linkedin/LinkedInConnectForm';
import { useCallback, useEffect, useMemo } from 'react';

// Adapts the LinkedIn store to the generic inbox contract. Polling lives only while this hook is mounted and an account exists.
export function useLinkedInController(): ChannelController {
  const { accounts, accountsLoaded, conversations, messages, open, loadingKey, connecting, error, expired } =
    useLinkedIn();
  useEffect(() => {
    void loadLinkedInAccounts();
  }, []);
  const hasAccount = accounts.length > 0;
  useEffect(() => { if (hasAccount) return acquireLinkedInPolling(); }, [hasAccount]);

  const threads = useMemo<ChannelThread[]>(
    () =>
      accounts.flatMap((account) =>
        (conversations[account.id] ?? []).map((conversation) => ({
          id: conversation.id,
          accountId: account.id,
          localAccount: 'linkedin:' + account.id,
          name: conversation.participantName || 'Thành viên LinkedIn',
          preview: conversation.snippet,
          timestamp: conversation.updatedTime,
          unread: conversation.unread && !(open?.accountId === account.id && open.conversationId === conversation.id),
        })),
      ),
    [accounts, conversations, open],
  );

  const mapped = useMemo(() => {
    const out: Record<string, ChannelMessage[]> = {};
    for (const [key, list] of Object.entries(messages)) {
      out[key] = list.map((message) => {
        const kind = messageKind(message);
        return {
          id: message.id,
          sender: message.self ? 'Bạn' : message.fromName || 'LinkedIn',
          text: messageText(message),
          timestamp: String(message.createdTime),
          self: message.self,
          ...(kind ? { kind } : {}),
        };
      });
    }
    return out;
  }, [messages]);

  const anyExpired = accounts.some((account) => expired[account.id]);
  const refresh = useCallback(() => refreshAllLinkedIn({ manual: true }), []);
  const openThread = useCallback(
    (accountId: string, threadId: string) => openLinkedInConversation(accountId, threadId),
    [],
  );
  const send = useCallback(
    (accountId: string, threadId: string, text: string) => sendLinkedInText(accountId, threadId, text),
    [],
  );
  const removeAccount = useCallback(async (accountId: string) => {
    if (!(await confirmDialog('Xóa tài khoản LinkedIn này khỏi Lumina? Bạn sẽ cần đăng nhập lại LinkedIn để kết nối.')))
      return;
    await forgetLinkedIn(accountId);
  }, []);

  return {
    channel: 'linkedin',
    label: 'LinkedIn',
    status: connecting
      ? 'connecting'
      : anyExpired || (error && !accountsLoaded) || (error && !hasAccount)
        ? 'error'
        : hasAccount
          ? 'connected'
          : 'disconnected',
    error: anyExpired && !error ? 'Phiên LinkedIn đã hết hạn. Hãy kết nối lại bằng cookie mới.' : error,
    accounts: accounts.map((account) => ({ id: account.id, name: account.name, connected: !expired[account.id] })),
    threads,
    messages: mapped,
    loadingThread: loadingKey,
    canSend: true,
    composeHint: 'LinkedIn có thể giới hạn nếu gửi tin nhắn quá nhanh hoặc liên tục; hãy gửi thong thả.',
    refresh,
    openThread,
    send,
    removeAccount,
    ConnectForm: LinkedInConnectForm,
  };
}
