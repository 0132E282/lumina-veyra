import { createRoot } from 'react-dom/client';
import FacebookGroupsPage from '../../../src/features/groups/FacebookGroupsPage';
import '../../../src/tailwind.css';
const canvas = document.createElement('canvas');
canvas.width = 40;
canvas.height = 40;
const context = canvas.getContext('2d');
if (context) {
  context.fillStyle = '#4267b2';
  context.fillRect(0, 0, 40, 40);
}
const image = canvas.toDataURL('image/jpeg', 0.6);
const fixtureCommands: Record<string, (args: { slot?: string; destination?: string }) => unknown> = {
  messenger_personal_accounts: () => {
    if (location.search === '?error') throw 'Không đọc được tài khoản thử.';
    if (location.search === '?empty') return [];
    return [
      { slot: 'one', name: 'Tài khoản một', connected: true },
      { slot: 'two', name: 'Tài khoản hai', connected: true },
    ];
  },
  messenger_facebook_groups_status: (args) => {
    return {
      running: false,
      error: null,
      groups:
        args.slot === 'one'
          ? [
              { id: '101', name: 'Nhóm Một', image: 'data:image/jpeg;base64,YWJj' },
              { id: '102', name: 'Nhóm Khác', image: 'https://evil.example/image.jpg' },
              ...Array.from({ length: 21 }, (_, i) => ({
                id: `${300 + i}`,
                name: `Nhóm thử ${i + 1}`,
                ...(i === 0 && { image }),
              })),
            ]
          : [{ id: '201', name: 'Nhóm Hai' }],
    };
  },
  messenger_open_facebook: (args) => {
    Object.assign(window, { lastOpen: args });
    return;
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
  },
});
createRoot(document.getElementById('root')!).render(<FacebookGroupsPage />);
