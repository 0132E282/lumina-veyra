// Viết và đăng bài theo lịch.
import { invoke } from '@/shared/cliBridge';
import type { NewTarget, Page, Profile } from '@/features/publishing/api';
import type { LinkedInMember } from '@/features/publishing/LinkedInConnect';
import type { Task } from '../work';
import { ask, markSent, notify, report, stillOn, today } from './runtime';
import type { Job } from './types';
import type { Action } from './types';

async function pageTargets(value: string): Promise<NewTarget[]> {
  const pages = (await invoke<Page[]>('messenger_accounts')) ?? [];
  const named = pages.filter((page) => value.includes(page.name.toLowerCase()));
  const chosen = named.length ? named : pages.length === 1 ? pages : [];
  if (!chosen.length) throw new Error(pages.length ? 'Hãy ghi tên Page cần đăng.' : 'Chưa kết nối Page nào.');
  return chosen.map((page) => ({
    kind: 'page',
    account: page.id,
    owner: '',
    pageName: null,
    label: `Page ${page.name}`,
  }));
}

/** Nơi đăng theo chữ trong câu lệnh; nhiều Page thì phải ghi tên. */
async function postTargets(text: string): Promise<NewTarget[]> {
  const value = text.toLowerCase();
  const targets: NewTarget[] = [];
  if (/(?<!\p{L})(page|fanpage)(?!\p{L})|lên trang(?! cá nhân)/u.test(value)) {
    targets.push(...(await pageTargets(value)));
  }
  if (/linkedin/.test(value)) {
    const member = await invoke<LinkedInMember | null>('publishing_linkedin_account');
    if (!member) throw new Error('Chưa kết nối LinkedIn.');
    targets.push({
      kind: 'linkedin',
      account: member.id,
      owner: member.id,
      pageName: null,
      label: `LinkedIn ${member.name}`,
    });
  }
  if (/(facebook|fb|trang) cá nhân/.test(value)) {
    const profiles = (await invoke<Profile[]>('messenger_personal_accounts')) ?? [];
    for (const profile of profiles.filter((item) => item.connected && item.id))
      targets.push({
        kind: 'profile',
        account: profile.slot,
        owner: profile.id!,
        pageName: null,
        label: `Cá nhân ${profile.name}`,
      });
  }
  if (!targets.length) throw new Error('Hãy ghi nơi đăng: Page, LinkedIn hoặc Facebook cá nhân.');
  return targets;
}

async function run(task: Task, job: Job<'post'>, day: string) {
  const text = await ask([
    'Viết đúng một bài đăng mạng xã hội theo yêu cầu. Chỉ trả về nội dung bài. Không bịa số liệu, giá hay cam kết.',
    `Hôm nay: ${today()}. Yêu cầu: ${job.instruction}`,
  ]);
  if (!text) throw new Error('AI chưa trả về nội dung.');
  markSent(task.id, day);
  stillOn(task.id);
  await invoke('publishing_submit', {
    draftId: `ai-${task.id}`,
    message: text,
    scheduledAt: null,
    media: [],
    targets: job.targets,
  });
  report(task.id, `Đã gửi yêu cầu đăng (kết quả xem ở Đăng bài):\n${text}`);
  return notify(`${task.id}:${day}`, `Đã gửi yêu cầu đăng: ${text.slice(0, 200)}`);
}

export const postAction: Action<'post'> = {
  async create({ intent, instruction }) {
    return { kind: 'post', when: intent.when, targets: await postTargets(instruction), instruction };
  },
  run,
};
