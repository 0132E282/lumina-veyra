import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { createRoot } from 'react-dom/client';
import { MessengerConnect } from '../../../src/features/messenger/MessengerConnect';
import '../../../src/tailwind.css';
let profiles = [{ slot: 'pending', name: 'Đang chờ', connected: false }];
Object.assign(window, {
  isTauri: true,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  calls: [] as Array<{ command: string; args: unknown }>,
  setTestProfiles: (next: typeof profiles) => { profiles = next; window.dispatchEvent(new Event('focus')); },
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (command: string, args: unknown) => {
      (window as any).calls.push({ command, args });
      if (command === 'messenger_personal_accounts') return profiles;
      if (command === 'messenger_accounts') return [];
      return null;
    },
  },
});
createRoot(document.getElementById('root')!).render(<Provider store={store}><MessengerConnect /></Provider>);
