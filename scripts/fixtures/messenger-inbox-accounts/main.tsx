import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { useMessengerController } from '../../../src/features/messenger/useMessengerController';
const slots = [
  { slot: 'first', id: '101', name: 'First', connected: true },
  { slot: 'second', id: '202', name: 'Second', connected: true },
  { slot: 'offline', id: '303', name: 'Offline', connected: false },
];
Object.assign(window, {
  isTauri: true,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: { transformCallback: () => 1, invoke: async (cmd: string) => {
    if (cmd === 'messenger_personal_accounts') return slots;
    if (cmd === 'messenger_api_start') return {url: 'http://fixture.invalid', token: 'fixture'};
    return null;
  } },
});
const realFetch = window.fetch;
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.hostname !== 'fixture.invalid') return realFetch(input, init);
  if (url.searchParams.get('account') === 'first') {
    if (location.search.includes('stale')) { document.body.dataset.staleFetched = 'true'; return Promise.resolve(Response.json({ account: { id: '999', name: 'Stale', hasAvatar: false }, threads: [{ id: 'old-thread', name: 'Old thread', preview: '', unread: false, ageSeconds: 1 }] })); }
    return Promise.resolve(new Response('{}', {status: 503}));
  }
  return Promise.resolve(Response.json({ account: { id: '202', name: 'Second', hasAvatar: false }, threads: [] }));
};
function App() {
  const messenger = useMessengerController();
  return <><output data-testid="status">{messenger.status}</output>{messenger.accounts.map(a => <div key={a.id} data-testid="account">{a.name}</div>)}{messenger.threads.map(t => <div key={t.id}>{t.name}</div>)}</>;
}
createRoot(document.getElementById('root')!).render(<Provider store={store}><App /></Provider>);
