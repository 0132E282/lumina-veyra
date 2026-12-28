import { syncZaloReadOnly, startZaloReadOnlySync, AI_THREAD_PERMISSION_EVENT } from '../../../src/features/inbox/read-only-sync';
import { AI_ACCOUNT_PERMISSION_EVENT } from '../../../src/features/inbox/ai-policy';
Object.assign(window, { syncZaloReadOnly, startZaloReadOnlySync, AI_THREAD_PERMISSION_EVENT, AI_ACCOUNT_PERMISSION_EVENT });
