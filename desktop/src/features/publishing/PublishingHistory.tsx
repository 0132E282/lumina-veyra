import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { usePublishingJobs } from '@/features/publishing/api';
import { JobList } from '@/features/publishing/JobList';
import { useState } from 'react';

/** Hàng chờ và lịch sử của mọi bài, lọc theo từng tài khoản hoặc Page. */
export function PublishingHistory() {
  const { jobs, error, reload } = usePublishingJobs();
  const [account, setAccount] = useState('');
  const accounts = new Map(jobs.flatMap((job) => job.targets.filter((target) => target.kind !== 'manual').map((target) => [target.key, target.label] as const)));
  const selected = accounts.has(account) ? account : '';
  if (!jobs.length && !error) return null;
  return (
    <section className="grid gap-3" aria-label="Lịch sử đăng và hẹn giờ">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-lg font-bold">Lịch sử đăng và hẹn giờ</h2>
        {accounts.size > 1 && (
          <Select aria-label="Lọc theo tài khoản" value={selected} onChange={(event) => setAccount(event.target.value)}>
            <option value="">Tất cả tài khoản</option>
            {[...accounts].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        )}
      </div>
      {error && <p className={ui.hint}>{error}</p>}
      <JobList jobs={jobs} accountKey={selected} onChanged={reload} />
    </section>
  );
}
