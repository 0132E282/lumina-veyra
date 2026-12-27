import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { PublishingForm } from '../../../src/features/publishing/PublishingForm';
import { newDraft, type Draft } from '../../../src/features/publishing/publishingModel';
import '../../../src/tailwind.css';

Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: { invoke: async (command: string, args: { slot?: string; destination?: string }) => {
  if (command === 'messenger_personal_accounts') return [
    { slot: 'one', name: 'Tài khoản một', connected: true },
    { slot: 'two', name: 'Tài khoản hai', connected: true },
    { slot: 'offline', name: 'Đã ngắt kết nối', connected: false },
  ];
  if (command === 'messenger_publish_personal') { Object.assign(window, { lastPersonalPost: args }); if (Reflect.get(window, 'personalDuplicate')) throw 'Bài này đã được gửi hoặc chưa rõ kết quả. Hãy kiểm tra Facebook trước khi đăng lại.'; return; }
  if (command === 'messenger_personal_post_ack') { Object.assign(window, { lastPersonalAck: args }); return; }
  if (command === 'messenger_personal_post_login') { Object.assign(window, { lastLogin: args }); return; }
  if (command === 'messenger_open_facebook') { Object.assign(window, { lastOpen: args }); return; }
  if (command === 'messenger_accounts') return [{ id: '1', name: 'Page một' }, { id: '2', name: 'Page hai' }];
  if (command === 'linkedin_accounts') return [{ id: 'li1', name: 'LinkedIn một' }, { id: 'li2', name: 'LinkedIn hai' }];
  if (command === 'facebook_publish_page') {
    Object.assign(window, { lastPublish: args });
    if (Reflect.get(window, 'publishFailure')) throw 'Facebook đã nhận bài, nhưng chưa xác minh được lịch. Hãy kiểm tra Page trước khi thử lại.';
    return 'test-post';
  }
  if (command === 'plugin:event|listen') return 1;
  return null;
} } });

function Fixture() {
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft(), newDraft()]);
  const [active, setActive] = useState(0);
  const draft = drafts[active]!;
  return (
    <>
      <button onClick={() => setActive(0)}>Bài đầu</button>
      <button onClick={() => setActive(1)}>Bài thứ hai</button>
      <PublishingForm
        key={draft.id}
        draft={draft}
        index={active}
        onBack={() => {}}
        onDelete={() => {}}
        onOpenService={(event) => event.preventDefault()}
        onOpenAi={() => { Object.assign(window, { askedAi: active }); }}
        onChange={(changes) =>
          setDrafts((items) => items.map((item, i) => (i === active ? { ...item, ...changes } : item)))
        }
      />
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Provider store={store}><Fixture /></Provider>);
