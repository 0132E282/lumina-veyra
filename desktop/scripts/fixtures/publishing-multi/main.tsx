import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { PublishingWorkspace } from '../../../src/features/publishing/PublishingWorkspace';
import '../../../src/tailwind.css';

// Giả lập CLI: không chạm tài khoản, mạng hay dữ liệu thật.
type Target = { kind: string; label: string; account: string; owner: string; pageName: string | null };
type Submit = { draftId: string; message: string; scheduledAt: number | null; media: unknown[]; targets: Target[] };
const submits: Submit[] = [];
const calls: { command: string; args: unknown }[] = [];
const jobs: unknown[] = [];
const state = { page: 'published', profile: 'unknown', manual: 'manual' } as Record<string, string>;

Object.assign(window, { isTauri: true, submits, calls, __TAURI_INTERNALS__: { invoke: async (command: string, args: Record<string, unknown>) => {
  calls.push({ command, args });
  if (command === 'messenger_accounts') return [{ id: '1', name: 'Một' }, { id: '2', name: 'Hai' }];
  if (command === 'messenger_personal_accounts') return [
    { slot: 'one', id: '100', name: 'An', connected: true },
    { slot: 'two', id: '200', name: 'Bình', connected: true },
  ];
  if (command === 'linkedin_accounts' || command === 'messenger_facebook_groups_status') return command === 'linkedin_accounts' ? [] : { groups: [], running: false, error: null };
  if (command === 'publishing_list') return jobs;
  if (command === 'publishing_submit') {
    const request = args as unknown as Submit;
    submits.push(request);
    jobs.push({ id: `job${jobs.length}`, draftId: request.draftId, message: request.message, media: [], createdAt: 1_800_000_000, scheduledAt: request.scheduledAt,
      targets: request.targets.map((target, index) => ({ id: String(index), kind: target.kind, key: `${target.kind}:${target.account}`, label: target.label,
        state: request.scheduledAt && target.kind === 'profile' ? 'queued' : target.account === '2' ? 'failed' : state[target.kind], detail: '', postId: null })) });
    return null;
  }
  return null;
}, transformCallback: () => 0, unregisterCallback: () => {} } });

createRoot(document.getElementById('root')!).render(<Provider store={store}><PublishingWorkspace onOpenService={(event) => event.preventDefault()} /></Provider>);
