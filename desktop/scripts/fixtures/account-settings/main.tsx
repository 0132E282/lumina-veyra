import { createRoot } from 'react-dom/client';
import { AccountChatSettings } from '../../../src/features/inbox/AccountChatSettings';
import '../../../src/tailwind.css';
createRoot(document.getElementById('root')!).render(<AccountChatSettings account="messenger:personal:123" messengerSlot="123" name="Facebook thử nghiệm" />);
