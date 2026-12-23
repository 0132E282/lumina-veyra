import { useCallback, useEffect, useMemo } from 'react';
import type { ChannelController, ChannelMessage, ChannelThread } from '@/features/inbox/channel';
import { messageKind, messageText } from '@/features/linkedin/helpers.mjs';
import { acquireLinkedInPolling, forgetLinkedIn, loadLinkedInAccounts, openLinkedInConversation, refreshAllLinkedIn, sendLinkedInText, useLinkedIn } from '@/features/linkedin/LinkedIn';
import { LinkedInConnectForm } from '@/features/linkedin/LinkedInConnectForm';

// Adapts the LinkedIn store to the generic inbox contract. Polling lives only while this hook is mounted and an account exists.
export function useLinkedInController(): ChannelController {
  const { accounts, accountsLoaded, conversations, messages, open, loadingKey, connecting, error, expired } = useLinkedIn();
  useEffect(() => { void loadLinkedInAccounts(); }, []);
  const hasAccount = accounts.length > 0;
  useEffect(() => (hasAccount ? acquireLinkedInPolling() : undefined), [hasAccount]);

  const threads = useMemo<ChannelThread[]>(() => accounts.flatMap((account) => (conversations[account.id] ?? []).map((c) => ({
    id: c.id, accountId: account.id, localAccount: 'linkedin:' + account.id, name: c.participantName || 'Thành viên LinkedIn', preview: c.snippet, timestamp: c.updatedTime,
    unread: c.unread && !(open?.accountId === account.id && open.conversationId === c.id),
  }))), [accounts, conversations, open]);

  const mapped = useMemo(() => {
    const out: Record<string, ChannelMessage[]> = {};
    for (const [key, list] of Object.entries(messages)) {
      out[key] = list.map((m) => {
        const kind = messageKind(m);
        return { id: m.id, sender: m.self ? 'Bạn' : m.fromName || 'LinkedIn', text: messageText(m), timestamp: String(m.createdTime), self: m.self, ...(kind ? { kind } : {}) };
      });
    }
    return out;
  }, [messages]);

  const anyExpired = accounts.some((a) => expired[a.id]);
  const refresh = useCallback(() => refreshAllLinkedIn({ manual: true }), []);
  const openThread = useCallback((accountId: string, threadId: string) => openLinkedInConversation(accountId, threadId), []);
  const send = useCallback((accountId: string, threadId: string, text: string) => sendLinkedInText(accountId, threadId, text), []);
  const removeAccount = useCallback(async (accountId: string) => {
    if (!window.confirm('Xóa tài khoản LinkedIn này khỏi Lumina? Bạn sẽ cần đăng nhập lại LinkedIn để kết nối.')) return;
    await forgetLinkedIn(accountId);
  }, []);

  return {
    channel: 'linkedin', label: 'LinkedIn',
    status: connecting ? 'connecting' : anyExpired || (error && !accountsLoaded) || (error && !hasAccount) ? 'error' : hasAccount ? 'connected' : 'disconnected',
    error: anyExpired && !error ? 'Phiên LinkedIn đã hết hạn. Hãy kết nối lại bằng cookie mới.' : error,
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, connected: !expired[a.id] })),
    threads, messages: mapped,
    loadingThread: loadingKey,
    canSend: true,
    composeHint: 'LinkedIn có thể giới hạn nếu gửi tin nhắn quá nhanh hoặc liên tục; hãy gửi thong thả.',
    refresh, openThread, send, removeAccount,
    ConnectForm: LinkedInConnectForm,
  };
}
