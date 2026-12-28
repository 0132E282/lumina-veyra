import { invoke, listen } from '@/features/ai/cliBridge';
import { uploadLuminaBlob } from '@/features/ai/luminaCli';
import { useCallback, useEffect, useState } from 'react';

// Trạng thái và lịch sử đăng nằm trong Lumina CLI (cli/src/publishing); giao diện chỉ đọc và gửi yêu cầu.
export type TargetState = 'queued' | 'sending' | 'published' | 'scheduled' | 'unknown' | 'failed' | 'missed' | 'cancelled' | 'manual';
export type JobTarget = { id: string; kind: 'page' | 'profile' | 'linkedin' | 'manual'; key: string; label: string; state: TargetState; detail: string; postId: string | null };
export type Job = { id: string; draftId: string; message: string; media: { name: string }[]; createdAt: number; scheduledAt: number | null; targets: JobTarget[] };
export type NewTarget = { kind: JobTarget['kind']; account: string; owner: string; pageName: string | null; label: string };
export type MediaRef = { blob: string; name: string; mime: string; size: number };

export type Page = { id: string; name: string };
export type Profile = { slot: string; id?: string; name: string; connected: boolean };

/** Chép ảnh/video vào vùng tạm của CLI; tên tệp là mã SHA-256 để CLI kiểm tra đúng tệp đã xác nhận. */
export async function stageMedia(files: File[]): Promise<MediaRef[]> {
  const staged: MediaRef[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const blob = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    await uploadLuminaBlob('publishing-media', blob, bytes);
    staged.push({ blob, name: file.name, mime: file.type, size: bytes.length });
  }
  return staged;
}

export const errorText = (reason: unknown, fallback: string) => (typeof reason === 'string' ? reason : fallback);

export function usePublishingJobs() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState('');
  const reload = useCallback(() => {
    void invoke<Job[]>('publishing_list').then((items) => {
      setJobs(Array.isArray(items) ? [...items].reverse() : []);
      setError('');
    }).catch((reason: unknown) => setError(errorText(reason, 'Lịch sử đăng chỉ xem được trong ứng dụng desktop.')));
  }, []);
  useEffect(() => {
    reload();
    const subscription = listen('publishing-update', reload);
    return () => { void subscription.then((off) => off()); };
  }, [reload]);
  return { jobs, error, reload };
}

export function usePublishingAccounts() {
  const [pages, setPages] = useState<Page[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const read = () => void Promise.all([
      invoke<Page[]>('messenger_accounts'),
      invoke<Profile[]>('messenger_personal_accounts'),
    ]).then(([nextPages, nextProfiles]) => {
      if (!active) return;
      setPages(nextPages ?? []);
      setProfiles((nextProfiles ?? []).filter((item) => item.connected && item.id));
      setError('');
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setError('Không đọc được danh sách tài khoản đã kết nối.');
      setLoading(false);
    });
    read();
    const subscriptions = ['messenger-personal', 'messenger-logout'].map((event) => listen(event, read));
    return () => { active = false; subscriptions.forEach((item) => void item.then((off) => off())); };
  }, []);
  return { pages, profiles, loading, error };
}
