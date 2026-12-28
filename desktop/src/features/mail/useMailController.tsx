import { confirmDialog } from '@/shared/confirm';
import type { ChannelController } from '@/features/inbox/channel';
import { MailComposeForm } from '@/features/mail/MailComposeForm';
import { MailConnectForm } from '@/features/mail/MailConnectForm';
import {
  openThread,
  refresh,
  removeMailAccount,
  sendReply,
  setMailActive,
  setMailBackground,
  useMail,
} from '@/features/mail/mailStore';
import { useMemo } from 'react';

// Adapts the module-level mail store (IMAP read, SMTP send) to the generic inbox contract.
export function useMailController(): ChannelController {
  const state = useMail();
  return useMemo<ChannelController>(
    () => ({
      channel: 'mail',
      label: 'Mail',
      status:
        !state.loaded || (state.busy && state.threads.length === 0 && state.accounts.length > 0)
          ? 'connecting'
          : state.error && state.threads.length === 0
            ? 'error'
            : state.accounts.length
              ? 'connected'
              : 'disconnected',
      error: state.error,
      accounts: state.accounts.map((settings) => ({
        id: settings.email,
        name: settings.name || settings.email,
        ...(settings.picture ? { avatar: settings.picture } : {}),
        connected: true,
      })),
      threads: state.threads,
      messages: state.messages,
      loadingThread: state.loadingThread,
      canSend: state.accounts.length > 0,
      richText: true,
      composeHint: 'Trả lời sẽ được gửi qua SMTP tới người gửi gần nhất của hội thoại.',
      refresh,
      openThread,
      send: sendReply,
      removeAccount: async (accountId) => {
        if (await confirmDialog(`Xóa tài khoản mail "${accountId}" khỏi Lumina? Mật khẩu đã lưu sẽ bị xóa.`))
          await removeMailAccount(accountId);
      },
      setActive: setMailActive,
      setBackground: setMailBackground,
      ConnectForm: MailConnectForm,
      ComposeForm: MailComposeForm,
    }),
    [state],
  );
}
