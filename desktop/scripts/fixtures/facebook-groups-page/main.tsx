import { createRoot } from 'react-dom/client';
import FacebookGroupsPage from '../../../src/features/groups/FacebookGroupsPage';
import '../../../src/tailwind.css';
const canvas = document.createElement('canvas');
canvas.width = 40; canvas.height = 40;
const context = canvas.getContext('2d');
if (context) { context.fillStyle = '#4267b2'; context.fillRect(0, 0, 40, 40); }
const image = canvas.toDataURL('image/jpeg', 0.6);
Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: { invoke: async (command: string, args: { slot?: string; destination?: string }) => {
  if (command === 'messenger_personal_accounts' && location.search === '?error') throw 'Không đọc được tài khoản thử.';
  if (command === 'messenger_personal_accounts' && location.search === '?empty') return [];
  if (command === 'messenger_personal_accounts') return [{ slot: 'one', name: 'Tài khoản một', connected: true }, { slot: 'two', name: 'Tài khoản hai', connected: true }];
  if (command === 'messenger_facebook_groups_status') return { running: false, error: null, groups: args.slot === 'one' ? [{ id: '101', name: 'Nhóm Một', image: 'data:image/jpeg;base64,YWJj' }, { id: '102', name: 'Nhóm Khác', image: 'https://evil.example/image.jpg' }, ...Array.from({ length: 21 }, (_, i) => ({ id: `${300+i}`, name: `Nhóm thử ${i+1}`, image: i === 0 ? image : undefined }))] : [{ id: '201', name: 'Nhóm Hai' }] };
  if (command === 'messenger_open_facebook') { Object.assign(window, { lastOpen: args }); return; }
  if (command === 'plugin:event|listen') return 1;
  return null;
} } });
createRoot(document.getElementById('root')!).render(<FacebookGroupsPage />);
