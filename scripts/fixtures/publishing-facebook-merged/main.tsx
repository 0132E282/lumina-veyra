import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PublishingForm } from '../../../src/features/publishing/PublishingForm';
import { newDraft, type Draft } from '../../../src/features/publishing/publishingModel';
import '../../../src/tailwind.css';

Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: { invoke: async (command: string, args: { slot?: string; destination?: string }) => {
  if (command === 'messenger_personal_accounts') return [{ slot: 'one', name: 'Tài khoản một', connected: true }, { slot: 'two', name: 'Tài khoản hai', connected: true }];
  if (command === 'messenger_facebook_groups_status') return { running: false, error: null, groups: args.slot === 'one' ? [{ id: '101', name: 'Nhóm Một' }] : [{ id: '201', name: 'Nhóm Hai' }] };
  if (command === 'messenger_open_facebook') { Object.assign(window, { lastOpen: args }); return; }
  if (command === 'plugin:event|listen') return 1;
  return null;
} } });
function Fixture() {
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft(), { ...newDraft(), destination: 'group', groupSlot: 'two' }]);
  const [index, setIndex] = useState(0);
  const draft = drafts[index]!;
  return <><button onClick={() => setIndex(0)}>Nháp một</button><button onClick={() => setIndex(1)}>Nháp hai cũ</button>
    <PublishingForm draft={draft} index={index} onBack={() => {}} onChange={(changes) => setDrafts((items) => items.map((item, i) => i === index ? { ...item, ...changes } : item))} onDelete={() => {}} onOpenService={(event) => event.preventDefault()} onOpenAi={() => {}} />
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
