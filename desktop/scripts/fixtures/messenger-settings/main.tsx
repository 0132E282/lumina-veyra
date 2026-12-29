import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { SettingsPage } from '../../../src/features/settings/SettingsPage';
import '../../../src/tailwind.css';
const groupSlots = new Set<string>();
const fixtureCommands: Record<string, (args: unknown) => unknown> = {
  messenger_sync_facebook_groups: (args) => {
    groupSlots.add((args as { slot: string }).slot);
    return;
  },
  messenger_facebook_groups_status: (args) => {
    const slot = (args as { slot: string }).slot;
    return {
      api_version: 9,
      scan_limit: 20,
      running: false,
      seen: groupSlots.has(slot) ? 1 : 0,
      steps: groupSlots.has(slot) ? 4 : 0,
      error: null,
      diagnostics: groupSlots.has(slot)
        ? {
            navRegions: 1,
            labelledRegions: 1,
            sidebarLinks: 40,
            sidebarScrollables: 1,
            scrollCandidates: 1,
            scrollTargets: 1,
            scrollMoves: 4,
            maxScroll: 5000,
            maxOffset: 1200,
            outsideSection: 2,
            missingActivity: 3,
            duplicateGroups: 1,
            matchedLinks: 1,
          }
        : null,
      groups: groupSlots.has(slot) ? [{ id: '123', name: 'Nhóm thử' }] : [],
    };
  },
  messenger_api_start: () => {
    return { url: 'http://127.0.0.1:47891', token: 'fixture' };
  },
  messenger_personal_accounts: () => {
    return [
      { slot: 'one', id: '456', name: 'Người A', connected: true },
      { slot: 'two', id: '789', name: 'Người B', connected: true },
    ];
  },
  messenger_accounts: () => {
    return [{ id: '12345', name: 'Page A' }];
  },
};

Object.assign(window, {
  isTauri: true,
  calls: [] as Array<{ command: string; args: unknown }>,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (command: string, args: unknown) => {
      (window as any).calls.push({ command, args });
      if (Object.hasOwn(fixtureCommands, command)) return fixtureCommands[command]!(args);
      return [];
    },
  },
});
createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <SettingsPage onBack={() => {}} onOpenService={() => {}} />
  </Provider>,
);
