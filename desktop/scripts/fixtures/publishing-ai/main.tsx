import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { onAskAgent, onOpenAgent, setAgentSlot, useActiveAgentContext } from '../../../src/features/agent/agent-context';
import { PublishingWorkspace } from '../../../src/features/publishing/PublishingWorkspace';
import '../../../src/tailwind.css';

Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: { invoke: async (command: string) => {
  if (command === 'messenger_personal_accounts') return [];
  if (command === 'plugin:event|listen') return 1;
  if (command === 'media_gen_providers') return { google: true, openai: false };
  if (command === 'media_gen_start') { Object.assign(window, { imageStarted: true }); return null; }
  if (command === 'media_gen_poll') return { status: 'done', data: 'aGVsbG8=', mimeType: 'image/png', error: null, elapsedMs: 1 };
  return null;
} } });
function AgentProbe() {
  const context = useActiveAgentContext('content');
  const [open, setOpen] = useState(true);
  useEffect(() => onAskAgent((request) => {
    if (request.contextId !== context?.id) return;
    request.accepted = true;
    Object.assign(window, { agentRequest: { text: request.text, contextId: request.contextId, summary: context.summary() } });
  }), [context]);
  useEffect(() => onOpenAgent(() => setOpen(true)), []);
  return open ? <aside aria-label="Agent"><button onClick={() => setOpen(false)}>Đóng Agent</button><div ref={setAgentSlot} /><textarea aria-label="Nhắn tin cho Agent" /><button onClick={() => context?.actions()[0]?.run('Gợi ý từ AI')}>Áp dụng nội dung thử</button></aside> : null;
}
createRoot(document.getElementById('root')!).render(<Provider store={store}>
  <PublishingWorkspace onOpenService={(event) => event.preventDefault()} /><AgentProbe />
</Provider>);
