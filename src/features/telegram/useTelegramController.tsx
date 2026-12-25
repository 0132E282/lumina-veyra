import { TelegramConnect } from './TelegramConnect';
import { useEffect } from 'react';
import type { ChannelController } from '@/features/inbox/channel';
import {
  accounts,
  forgetTelegram,
  initTelegram,
  openTelegramThread,
  refreshOpenTelegramThread,
  refreshSlot,
  sendTelegram,
  useTelegram,
} from './Telegram';
function TelegramConnectForm({ onCancel }: { onDone: () => void; onCancel: () => void }) {
  return <TelegramConnect mode="add" onCancel={onCancel} />;
}
export function useTelegramController(): ChannelController {
  const state = useTelegram();
  useEffect(() => {
    void initTelegram();
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      for (const slot of state.slots) if (slot.connected) void refreshSlot(slot.slot);
      void refreshOpenTelegramThread();
    }, 15000);
    return () => clearInterval(timer);
  }, [state.slots]);
  return {
    channel: 'telegram',
    label: 'Telegram',
    ConnectForm: TelegramConnectForm,
    status: state.slots.some((x) => x.connected) ? 'connected' : 'disconnected',
    error: state.error,
    accounts: accounts(),
    threads: state.threads,
    messages: state.messages,
    loadingThread: null,
    canSend: true,
    canSendTo: (id) => !!state.slots.find((x) => x.slot === id && x.connected),
    refresh: async () => {
      await Promise.all(state.slots.filter((x) => x.connected).map((x) => refreshSlot(x.slot)));
    },
    openThread: openTelegramThread,
    removeAccount: forgetTelegram,
    send: (account, thread, text, _html, automated) =>
      automated ? Promise.resolve(false) : sendTelegram(account, thread, text),
  };
}
