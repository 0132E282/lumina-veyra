import { createRoot } from 'react-dom/client';
import { AccountChatSettings } from '../../../src/features/inbox/AccountChatSettings';
import { NotificationSettings } from '../../../src/features/inbox/NotificationSettings';
import * as policy from '../../../src/features/inbox/notification-settings';
import '../../../src/tailwind.css';
Object.assign(window, {
  isTauri:true,
  calls:[],
  policy,
  __TAURI_INTERNALS__: { invoke:async (command:string,args:unknown) => { (window as any).calls.push({command,args}); } },
});
createRoot(document.getElementById('root')!).render(<><AccountChatSettings account="messenger:personal:123" name="Facebook thử" /><NotificationSettings /></>);
