import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { storeSet } from '../../../src/store/stores';
import { getAiState } from '../../../src/features/ai/aiCli';
import { ConversationChatHeader } from '../../../src/features/inbox/ChatHeaderTools';
import { ConversationChatInput } from '../../../src/features/inbox/ConversationChatInput';
import { startZaloReadOnlySync } from '../../../src/features/inbox/read-only-sync';
import { ConversationTools } from '../../../src/features/inbox/ConversationTools';
store.dispatch(storeSet({name:'ai',value:{...getAiState(),model:'codex',checked:true,checking:false,providers:[{id:'codex',label:'Test',installed:true,loggedIn:true,version:null}]}}));
startZaloReadOnlySync();
function App() {
  const [account,setAccount]=useState('111');
  const [thread,setThread]=useState('group:222');
  const [draft,setDraft]=useState('');
  const header=useRef<HTMLElement>(null), input=useRef<HTMLTextAreaElement>(null);
  const accountKey='zalo:'+account;
  return <ConversationTools>
    <button onClick={()=>setAccount(account==='111'?'444':'111')}>account</button>
    <button onClick={()=>setThread(thread==='group:222'?'user:222':'group:222')}>thread</button>
    <ConversationChatHeader open={false} headerRef={header} thread={{name:'Nhóm thử'}} subtitle="Zalo" backgroundId={accountKey} labelKey={JSON.stringify([accountKey,thread])} replySettings={{thread,messages:[],blocked:false,draft:()=>{throw Error('draft')},send:async()=>{throw Error('send')}}}/>
    <ConversationChatInput accountKey={accountKey} threadKey={thread} aiContext={{id:accountKey+thread,title:'Nhóm thử',summary:()=>''}} draft={draft} onDraftChange={setDraft} onSubmit={()=>{throw Error('send')}} inputRef={input} inputId="message" hintId="hint" placeholder="message" hint={null} disabled={false} canSend={false} sending={false} overLimit={false} maxLength={10000} reply={null} onCancelReply={()=>{}} toolbar={<span/>}/>
  </ConversationTools>;
}
createRoot(document.getElementById('root')!).render(<Provider store={store}><App/></Provider>);
