// Mô tả từng loại việc cho chat và trang Công việc. Không phụ thuộc giao diện nên kiểm thử được.
import { appConfig } from '@/shared/config';
import type { IconName } from '@/components/Icon';
import type { AiJob } from './jobs';
import { describe } from './schedule.ts';

type Info<K extends AiJob['kind']> = {
  label: string;
  icon: IconName;
  /** Gửi ra ngoài theo cách khó thu hồi: hỏi xác nhận khi giao. */
  risky: (job: Extract<AiJob, { kind: K }>) => boolean;
  /** Điều kiện kích hoạt. */
  trigger: (job: Extract<AiJob, { kind: K }>) => string;
};

const incoming = (event: string, from?: string, keyword?: string) =>
  [`Mỗi khi có ${event} đến`, from && `từ ${from}`, keyword && `chứa “${keyword}”`].filter(Boolean).join(' ');

const CATALOG: { [K in AiJob['kind']]: Info<K> } = {
  message: {
    label: 'Gửi tin',
    icon: 'chat',
    risky: () => false,
    trigger: (job) => `${describe(job.when)} → ${job.toName}`,
  },
  reply: {
    label: 'Tự trả lời',
    icon: 'chat',
    risky: () => true,
    trigger: (job) => incoming('tin nhắn', job.toName, job.keyword),
  },
  watch: {
    label: 'Theo dõi',
    icon: 'search',
    risky: () => false,
    trigger: (job) =>
      incoming(job.channel === 'mail' ? 'mail' : 'tin nhắn', job.toName ?? job.from, job.keyword) +
      (job.summarize ? ' → tóm tắt và báo' : ' → báo'),
  },
  check: {
    label: 'Kiểm tra',
    icon: 'search',
    risky: () => false,
    trigger: (job) => describe(job.when) + (job.web ? ' → tìm trên web' : ''),
  },
  mail: {
    label: 'Mail',
    icon: 'mail',
    // Gửi từ hộp thư riêng của AI thì không hỏi lại.
    risky: (job) => job.send && job.from !== appConfig.mail.aiAccount,
    trigger: (job) => `${describe(job.when)} → ${job.email}${job.send ? '' : ' (bản nháp)'}`,
  },
  post: {
    label: 'Đăng bài',
    icon: 'play',
    risky: () => true,
    trigger: (job) => `${describe(job.when)} → ${job.targets.map((target) => target.label).join(', ')}`,
  },
};

export const info = <K extends AiJob['kind']>(job: Extract<AiJob, { kind: K }>) => {
  const item = CATALOG[job.kind as K] as unknown as Info<K>;
  return { label: item.label, icon: item.icon, risky: item.risky(job), trigger: item.trigger(job) };
};
