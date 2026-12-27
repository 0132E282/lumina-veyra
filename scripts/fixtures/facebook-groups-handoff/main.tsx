import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { FacebookGroupsHandoff } from '../../../src/features/publishing/FacebookGroupsHandoff';
import '../../../src/tailwind.css';

Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: { invoke: async (command: string, args: { slot?: string; destination?: string }) => {
  if (command === 'messenger_personal_accounts') return [{ slot: 'one', name: 'Tài khoản một', connected: true }, { slot: 'two', name: 'Tài khoản hai', connected: true }];
  if (command === 'messenger_facebook_groups_status') return { running: false, error: null, groups: args.slot === 'one' ? [{ id: '101', name: 'Nhóm Một' }, { id: '102', name: 'Nhóm Khác' }, ...Array.from({ length: 25 }, (_, index) => ({ id: `extra-${index}`, name: `Cộng đồng ${index}` }))] : [{ id: '201', name: 'Nhóm Hai' }] };
  if (command === 'messenger_open_facebook') { Object.assign(window, { lastOpen: args }); return; }
  if (command === 'plugin:event|listen') return 1;
  return null;
} } });
function Fixture() {
  const [slot, setSlot] = useState('');
  return <FacebookGroupsHandoff slot={slot} onSlotChange={setSlot} />;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
