import { useMemo } from 'react';
import type { ChannelController } from '@/features/inbox/channel';
import { MailComposeForm } from '@/features/mail/MailComposeForm';
import { MailConnectForm } from '@/features/mail/MailConnectForm';
import { openThread, refresh, removeMailAccount, sendReply, setMailActive, useMail } from '@/features/mail/mailStore';

// Adapts the module-level mail store (IMAP read, SMTP send) to the generic inbox contract.
export function useMailController(): ChannelController {
  const s = useMail();
  return useMemo<ChannelController>(() => ({
    channel: 'mail', label: 'Mail',
    status: !s.loaded || (s.busy && s.threads.length === 0 && s.accounts.length > 0) ? 'connecting' : s.error && s.threads.length === 0 ? 'error' : s.accounts.length ? 'connected' : 'disconnected',
    error: s.error,
    accounts: s.accounts.map((a) => ({ id: a.email, name: a.name || a.email, ...(a.picture ? { avatar: a.picture } : {}), connected: true })),
    threads: s.threads, messages: s.messages, loadingThread: s.loadingThread,
    canSend: s.accounts.length > 0,
    richText: true,
    composeHint: 'Trả lời sẽ được gửi qua SMTP tới người gửi gần nhất của hội thoại.',
    refresh, openThread, send: sendReply,
    removeAccount: async (accountId) => { if (window.confirm(`Xóa tài khoản mail "${accountId}" khỏi Lumina? Mật khẩu đã lưu sẽ bị xóa.`)) await removeMailAccount(accountId); },
    setActive: setMailActive,
    ConnectForm: MailConnectForm,
    ComposeForm: MailComposeForm,
  }), [s]);
}
