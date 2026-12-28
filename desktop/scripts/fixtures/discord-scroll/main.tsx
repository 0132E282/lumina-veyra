import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { ConversationTools } from '../../../src/features/inbox/ConversationTools';
import { ChannelInbox } from '../../../src/features/inbox/ChannelInbox';
import type { ChannelController } from '../../../src/features/inbox/channel';
import '../../../src/tailwind.css';
const threads = ['a', 'b'].flatMap((accountId) =>
  Array.from({ length: 60 }, (_, i) => ({
    id: String(10000 + i),
    accountId,
    name: `${accountId === 'b' ? 'B ' : ''}Kênh ${String(i + 1).padStart(2, '0')}`,
    preview: '',
    timestamp: 0,
    space: accountId + ':g',
    section: i < 30 ? 'Chung' : 'Khác',
    group: true,
  })),
);
const ctrl: ChannelController = {
  channel: 'discord',
  label: 'Discord',
  status: 'connected',
  error: null,
  accounts: [
    { id: 'a', name: 'A', connected: true },
    { id: 'b', name: 'B', connected: true },
  ],
  threads,
  messages: {},
  loadingThread: null,
  canSend: true,
  refresh: async () => {},
  openThread: async (account, thread) => {
    Object.assign(window, { lastOpen: { account, thread } });
  },
  send: async () => false,
  removeAccount: async () => {},
  ConnectForm: () => null,
};
function App() {
  const [account, setAccount] = useState('a');
  return (
    <ConversationTools>
      <section className="group/shell m-0 grid h-full min-h-0 w-full grid-rows-[minmax(0,1fr)] overflow-hidden grid-cols-[225px_340px_minmax(260px,1fr)] max-[920px]:h-auto max-[920px]:min-h-screen max-[920px]:grid-rows-[auto_minmax(450px,1fr)_auto] max-[920px]:overflow-visible max-[920px]:grid-cols-[minmax(130px,35%)_minmax(0,1fr)]">
        <aside className="max-[920px]:col-span-full">
          <button onClick={() => setAccount(account === 'a' ? 'b' : 'a')}>Đổi tài khoản</button>
        </aside>
        <ChannelInbox
          controller={ctrl}
          accountId={account}
          spaceId={account + ':g'}
          connecting={false}
          onAddAccount={() => {}}
        />
      </section>
    </ConversationTools>
  );
}
document.documentElement.style.height = '100%';
document.body.style.height = '100%';
document.getElementById('root')!.style.height = '100%';
createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <App />
  </Provider>,
);
