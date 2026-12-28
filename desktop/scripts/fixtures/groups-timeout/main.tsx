import { createRoot } from 'react-dom/client';
import { AccountChatSettings } from '../../../src/features/inbox/AccountChatSettings';
import '../../../src/tailwind.css';
let mode = 'idle', reads = 0;
Object.assign(window, {
  isTauri: true,
  setGroupMode: (next: string) => { mode = next; reads = 0; },
  __TAURI_INTERNALS__: {
    invoke: async (command: string) => {
      if (command === 'messenger_sync_facebook_groups') {
        if (mode === 'initial-delay') (window as any).groupFinished = true;
        if (mode === 'start-hang') return new Promise(() => {});
        return;
      }
      if (command === 'messenger_facebook_groups_status') {
        reads++;
        if (mode === 'old-reader') return { api_version:9,scan_limit:20, running:false, seen:0, steps:0, groups:[], error:'Trình duyệt đọc nhóm chưa được cập nhật. Hãy khởi động lại ứng dụng sau khi build.' };
        if (mode === 'old-status') return { running:false, seen:0, steps:0, groups:[], error:null };
        if (mode === 'initial-delay' && reads === 1) return new Promise(resolve => {
          (window as any).finishInitial = () => resolve({ api_version:9,scan_limit:20, running:false, seen:0, steps:0, groups:[], error:null });
        });
        if (mode === 'poll-fail' && reads > 1) throw 'Không đọc được trạng thái thử nghiệm.';
        return { api_version:9,scan_limit:20, running: mode === 'poll-fail', seen: mode === 'poll-fail' ? 10 : 0, steps: mode === 'poll-fail' ? 12 : 0, groups: [], error: null };
      }
      return null;
    },
  },
});
createRoot(document.getElementById('root')!).render(<AccountChatSettings account="messenger:personal:123" messengerSlot="slot-a" name="Tài khoản thử" />);
