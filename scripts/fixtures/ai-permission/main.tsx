import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { storeSet } from '../../../src/store/stores';
import { getAiState } from '../../../src/features/ai/aiCli';
import { QuickTarget } from '../../../src/features/inbox/ConversationTools';
import { ConversationSettings } from '../../../src/features/inbox/ConversationSettings';
import { syncZaloReadOnly } from '../../../src/features/inbox/read-only-sync';
Object.assign(window, { syncZaloReadOnly });
store.dispatch(storeSet({ name: 'ai', value: { ...getAiState(), model: 'codex', checked: true, checking: false, providers: [{ id: 'codex', label: 'Test', installed: true, loggedIn: true, version: null }] } }));
function App() {
  const [quick, setQuick] = useState<HTMLDivElement | null>(null);
  const [account, setAccount] = useState('zalo:111');
  const [thread, setThread] = useState('user:222');
  const [blocked, setBlocked] = useState(false);
  const [messages, setMessages] = useState([{ id:'old', self:false, text:'Tin trước', timestamp:String(Date.now()) }]);
  const scope = JSON.stringify([account, thread]);
  return <><button onClick={() => setThread(thread === 'user:222' ? 'user:333' : 'user:222')}>thread</button><button onClick={() => setAccount(account === 'zalo:111' ? 'zalo:444' : 'zalo:111')}>account</button><button onClick={() => setBlocked(!blocked)}>block</button><button onClick={() => setMessages(previous => [...previous, {id:'new', self:false, text:'Tin mới', timestamp:String(Date.now())}])}>incoming</button><button onClick={() => setAccount(account.startsWith('zalo:') ? 'messenger:111' : 'zalo:111')}>channel</button><div ref={setQuick} data-quick/><QuickTarget.Provider value={quick}><ConversationSettings key={scope} scope={scope} account={account} labelKey={scope} reply={{ thread, messages, blocked, draft: () => { throw Error('draft'); }, send: async () => { throw Error('send'); } }}/></QuickTarget.Provider></>;
}
createRoot(document.getElementById('root')!).render(<Provider store={store}><App /></Provider>);
