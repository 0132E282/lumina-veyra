import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { storesReducer } from '../../../src/store/stores';
const store = configureStore({ reducer: { stores: storesReducer }, middleware: getDefault => getDefault({ serializableCheck: false, immutableCheck: false }) });
import { ChatInputTools } from '../../../src/features/inbox/ChatInputTools';
import { ConversationChatInput } from '../../../src/features/inbox/ConversationChatInput';
function App() {
  const [draft, setDraft] = useState('');
  const [thread, setThread] = useState('one');
  const [account, setAccount] = useState('zalo:test-account');
  const [hasContext, setHasContext] = useState(true);
  const input = useRef<HTMLTextAreaElement>(null);
  return <><button onClick={() => setThread(thread === 'one' ? 'two' : 'one')}>switch</button><button onClick={() => setHasContext(!hasContext)}>context</button><button onClick={() => setAccount(account.startsWith('zalo:') ? 'messenger:personal:test-account' : 'zalo:test-account')}>channel</button>
    <ConversationChatInput aiContext={hasContext ? { id: thread, title: thread, summary: () => 'test' } : null} accountKey={account} threadKey={thread} draft={draft} onDraftChange={setDraft} onSubmit={() => { throw new Error('chat send was called'); }} inputRef={input} inputId="message" hintId="hint" placeholder="message" hint={null} disabled={false} canSend={!!draft} sending={false} overLimit={false} maxLength={10000} reply={null} toolbar={<ChatInputTools disabled={false} attachDisabled={false} onInsert={setDraft} onAttach={() => {}} />} onPasteFiles={() => { throw new Error('media sent'); }} onCancelReply={() => {}} />
  </>;
}
createRoot(document.getElementById('root')!).render(<Provider store={store}><App /></Provider>);
