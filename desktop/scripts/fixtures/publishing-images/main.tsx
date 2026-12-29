import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { PostComposer } from '../../../src/features/publishing/PostComposer';
import { newDraft, type Draft } from '../../../src/features/publishing/draft';
import '../../../src/tailwind.css';

const fixtureCommands: Record<string, (args: { slot?: string; destination?: string }) => unknown> = {
  messenger_personal_accounts: () => {
    return [
      { slot: 'one', name: 'Tài khoản một', connected: true },
      { slot: 'two', name: 'Tài khoản hai', connected: true },
      { slot: 'offline', name: 'Đã ngắt kết nối', connected: false },
    ];
  },
  messenger_publish_personal: (args) => {
    Object.assign(window, { lastPersonalPost: args });
    if (Reflect.get(window, 'personalDuplicate'))
      throw 'Bài này đã được gửi hoặc chưa rõ kết quả. Hãy kiểm tra Facebook trước khi đăng lại.';
    return;
  },
  messenger_personal_post_ack: (args) => {
    Object.assign(window, { lastPersonalAck: args });
    return;
  },
  messenger_personal_post_login: (args) => {
    Object.assign(window, { lastLogin: args });
    return;
  },
  messenger_open_facebook: (args) => {
    Object.assign(window, { lastOpen: args });
    return;
  },
  messenger_accounts: () => {
    return [
      { id: '1', name: 'Page một' },
      { id: '2', name: 'Page hai' },
    ];
  },
  'plugin:shell|spawn': (args) => {
    const { onEvent } = args as unknown as {
      onEvent: { onmessage: (event: { event: string; payload: string }) => void };
    };
    onEvent.onmessage({
      event: 'Stdout',
      payload:
        JSON.stringify({ kind: 'lumina-service-ready', schemaVersion: 1, port: 1, token: '0'.repeat(64) }) + '\n',
    });
    return 1;
  },
  facebook_publish_page: (args) => {
    Object.assign(window, { lastPublish: args });
    if (Reflect.get(window, 'publishFailure'))
      throw 'Facebook đã nhận bài, nhưng chưa xác minh được lịch. Hãy kiểm tra Page trước khi thử lại.';
    return 'test-post';
  },
  'plugin:event|listen': () => {
    return 1;
  },
};

Object.assign(window, {
  isTauri: true,
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args: { slot?: string; destination?: string }) => {
      if (Object.hasOwn(fixtureCommands, command)) return fixtureCommands[command]!(args);
      return null;
    },
    transformCallback: () => 0,
    unregisterCallback: () => {},
  },
});

// LinkedIn chạy trong Lumina CLI: giả lập phản hồi HTTP loopback của CLI.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  if (String(input) !== 'http://127.0.0.1:1/v1/dispatch') return realFetch(input, init);
  const { requestId, command } = JSON.parse(String(init?.body)) as { requestId: string; command: string };
  const data =
    command === 'linkedin_accounts'
      ? [
          { id: 'li1', name: 'LinkedIn một' },
          { id: 'li2', name: 'LinkedIn hai' },
        ]
      : [];
  return new Response(JSON.stringify({ schemaVersion: 1, requestId, data }));
};

function Fixture() {
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft(), newDraft()]);
  const [active, setActive] = useState(0);
  const draft = drafts[active]!;
  return (
    <>
      <button onClick={() => setActive(0)}>Bài đầu</button>
      <button onClick={() => setActive(1)}>Bài thứ hai</button>
      <PostComposer
        key={draft.id}
        draft={draft}
        index={active}
        onBack={() => {}}
        onDelete={() => {}}
        onOpenService={(event) => event.preventDefault()}
        onOpenAi={() => {
          Object.assign(window, { askedAi: active });
        }}
        onChange={(changes) =>
          setDrafts((items) => items.map((item, i) => (i === active ? { ...item, ...changes } : item)))
        }
      />
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <Fixture />
  </Provider>,
);
