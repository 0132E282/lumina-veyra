import React from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import '../../../src/tailwind.css';
const callbacks = new Map<number, (x: unknown) => void>();
const kinds = new Map<string, string>();
let next = 0;
let eventHandler = 0;
Object.assign(window, {
  isTauri: true,
  calls: [],
  emitTelegram: (slot: string, data: unknown, overrideAttempt?: string) =>
    callbacks.get(eventHandler)?.({
      payload: {
        slot,
        attempt:
          overrideAttempt ||
          (window as any).calls.filter((x: any) => x.cmd === 'telegram_open' && x.args.slot === slot).at(-1)?.args
            .attempt,
        data,
      },
    }),
  __TAURI_INTERNALS__: {
    transformCallback: (cb: (x: unknown) => void) => {
      callbacks.set(++next, cb);
      return next;
    },
    invoke: async (cmd: string, args: any) => {
      (window as any).calls.push({ cmd, args });
      if (cmd === 'plugin:event|listen') {
        eventHandler = args.handler;
        return 1;
      }
      if (cmd === 'telegram_accounts') return [];
      if (cmd === 'telegram_open') {
        kinds.set(args.slot, args.kind);
        return;
      }
      if (cmd === 'telegram_auth_input') return;
      if (cmd === 'telegram_request') {
        if (args.op === 'dialogs')
          return [
            {
              id: '42',
              name: kinds.get(args.slot) === 'bot' ? 'Nhóm bot' : 'Nhóm kiểm thử',
              group: true,
              timestamp: 1000,
            },
          ];
        if (args.op === 'updates')
          return [{ threadId: '42', id: '1', text: 'Tin nhắn bot', timestamp: '1000', sender: 'B', self: false }];
        if (args.op === 'messages')
          return [{ id: '1', text: 'Tin nhắn thử', timestamp: '1000', sender: 'A', self: false }];
        if (args.op === 'send') {
          if ((window as any).delaySend)
            await new Promise((resolve) => {
              (window as any).resolveSend = resolve;
            });
          return { id: '2' };
        }
        return [];
      }
      return;
    },
  },
});
const { store } = await import('../../../src/store/index');
const { useTelegram } = await import('../../../src/features/telegram/Telegram');
const { TelegramConnect } = await import('../../../src/features/telegram/TelegramConnect');
const { useTelegramController } = await import('../../../src/features/telegram/useTelegramController');
function View() {
  const c = useTelegramController();
  const state = useTelegram();
  return (
    <>
      <span data-open>{state.open?.slot || ''}</span>
      <TelegramConnect />
      <div data-threads>
        {c.threads.map((t) => (
          <button key={t.id} onClick={() => void c.openThread(t.accountId, t.id)}>
            {t.name}
          </button>
        ))}
      </div>
      <div data-messages>
        {Object.values(c.messages)
          .flat()
          .map((m) => (
            <span key={m.id}>{m.text}</span>
          ))}
      </div>
      <button onClick={() => void c.send(c.accounts[0]!.id, '42', 'Chào')}>Gửi thử</button>
      <button onClick={() => void c.send(c.accounts[1]!.id, '42', 'Chào bot')}>Gửi bot</button>
      <button onClick={() => void c.send(c.accounts[0]!.id, '42', 'AI', undefined, true)}>AI thử</button>
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <View />
  </Provider>,
);
