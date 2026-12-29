import { appConfig } from '../../shared/config.ts';
import { confirmDialog } from '@/shared/confirm';
import { useLinkedInMember } from '@/features/publishing/LinkedInConnect';
import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { invoke } from '@/shared/cliBridge';
import {
  errorText,
  stageMedia,
  usePublishingJobs,
  type JobTarget,
  type NewTarget,
  type Page,
  type Profile,
} from '@/features/publishing/api';
import { FACEBOOK_LIMIT, LINKEDIN_LIMIT, parseLocalTime, type Draft } from '@/features/publishing/draft';
import { isTauri } from '@tauri-apps/api/core';
import { useRef, useState } from 'react';
import { defaultSchedule, SchedulePicker } from '@/features/publishing/SchedulePicker';

const MB = 1024 * 1024;

// CLI kiểm tra lại toàn bộ; đây là để báo sớm trước khi chép tệp.
function pageMediaProblem({ images, videos }: Draft): string {
  if (videos.length > 1 || (videos.length && images.length))
    return 'Mỗi bài trên Page chỉ nhận một video, không kèm ảnh.';
  if (videos.some((file) => file.size > appConfig.publishing.pageVideoMiB * MB))
    return `Video phải nhỏ hơn ${appConfig.publishing.pageVideoMiB} MB.`;
  if (images.length > appConfig.publishing.pageMaxPhotos)
    return `Mỗi bài tối đa ${appConfig.publishing.pageMaxPhotos} ảnh.`;
  if (images.some((file) => !appConfig.publishing.pagePhotoTypes.includes(file.type)))
    return 'Facebook chỉ nhận ảnh JPEG, PNG, GIF, BMP hoặc TIFF.';
  if (images.some((file) => file.size > appConfig.publishing.pagePhotoMiB * MB))
    return `Mỗi ảnh đăng lên Page không được vượt quá ${appConfig.publishing.pagePhotoMiB} MB.`;
  return '';
}

const formatWhen = (date: Date) =>
  date.toLocaleString('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const isWaiting = ({ state }: JobTarget) => state === 'queued' || state === 'scheduled';

function selectedPages(draft: Draft, pages: Page[]) {
  const pageTargets: NewTarget[] = pages
    .filter((page) => draft.pageIds.includes(page.id))
    .map((page) => ({ kind: 'page', account: page.id, owner: '', pageName: null, label: `Page ${page.name}` }));
  return pageTargets;
}

function selectedProfiles(draft: Draft, profiles: Profile[]) {
  const personal = profiles
    .filter((profile) => draft.profiles.some((pick) => pick.slot === profile.slot && pick.owner === profile.id))
    .map((profile) => ({
      account: profile.slot,
      owner: profile.id!,
      pageName: null,
      label: `Cá nhân ${profile.name || 'Facebook cá nhân'}`,
    }));
  return personal;
}

function manualDestinations(
  draft: Draft,
  personal: ReturnType<typeof selectedProfiles>,
  hasMedia: boolean,
  linkedinTargets: NewTarget[],
) {
  const manualLabels = [
    ...(hasMedia ? personal.map((target) => `${target.label} (có ảnh/video)`) : []),
    ...(draft.groups
      ? [`Nhóm Facebook${draft.groupSelectedIds?.length ? ` (${draft.groupSelectedIds.length} nhóm)` : ''}`]
      : []),
    ...(draft.linkedin && !linkedinTargets.length ? ['LinkedIn'] : []),
    ...(draft.x ? ['X'] : []),
  ];
  return manualLabels;
}

function emptyDestinationProblem(manualLabels: string[]) {
  return manualLabels.length
    ? 'Các nơi đã chọn cần tự đăng; dùng phần "Tự đăng" bên dưới.'
    : 'Chọn ít nhất một nơi đăng.';
}

const scheduledLabels = {
  page: 'Facebook giữ lịch (đăng cả khi tắt Lumina):',
  profile: 'Lumina giữ lịch (phải mở ứng dụng; lỡ giờ sẽ không tự đăng):',
  linkedin: 'Lumina giữ lịch cho LinkedIn (phải mở ứng dụng):',
};
const immediateLabels = {
  page: 'Lumina gửi:',
  profile: 'Đăng qua phiên Facebook đã đăng nhập:',
  linkedin: 'Đăng qua API chính thức của LinkedIn:',
};

function scheduleWindow(at: Date | null, hasPages: boolean) {
  const lead = hasPages ? appConfig.publishing.pageLeadMinutes : appConfig.publishing.localLeadMinutes;
  if (
    at &&
    (at.getTime() < Date.now() + lead * 60_000 ||
      at.getTime() > Date.now() + appConfig.publishing.maxScheduleDays * 86_400_000)
  ) {
    return `Chọn thời gian cách hiện tại từ ${lead} phút đến ${appConfig.publishing.maxScheduleDays} ngày.`;
  }
  return '';
}

export function PublishPanel({
  draft,
  pages,
  profiles,
  onChange,
}: {
  draft: Draft;
  pages: Page[];
  profiles: Profile[];
  onChange: (changes: Partial<Draft>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ draftId: string; text: string } | null>(null);
  const hasMedia = draft.images.length + draft.videos.length > 0;
  const hasText = draft.text.trim() !== '';
  const scheduleRef = useRef<HTMLDialogElement>(null);
  const [scheduling, setScheduling] = useState(false);
  // Các lượt của bài này đang chờ đến giờ: hiện ngay dưới nút để thấy đã đặt lịch lúc nào.
  const { jobs } = usePublishingJobs();
  const upcoming = jobs
    .filter((job) => job.draftId === draft.id && job.scheduledAt && job.targets.some(isWaiting))
    .sort((left, right) => left.scheduledAt! - right.scheduledAt!);

  const pageTargets = selectedPages(draft, pages);
  const personal = selectedProfiles(draft, profiles);
  const profileTargets: NewTarget[] = hasMedia ? [] : personal.map((target) => ({ kind: 'profile', ...target }));
  // API chính thức của LinkedIn: chữ và ảnh. Có video hoặc chưa kết nối thì người dùng tự đăng.
  const member = useLinkedInMember();
  const linkedinTargets: NewTarget[] =
    draft.linkedin && member && !draft.videos.length
      ? [{ kind: 'linkedin', account: member.id, owner: member.id, pageName: null, label: `LinkedIn ${member.name}` }]
      : [];
  const manualLabels = manualDestinations(draft, personal, hasMedia, linkedinTargets);
  const automatic = [...pageTargets, ...profileTargets, ...linkedinTargets];

  function validationProblem(): string {
    if (!automatic.length) return emptyDestinationProblem(manualLabels);
    if (draft.text.length > FACEBOOK_LIMIT) return 'Nội dung vượt giới hạn của Facebook.';
    if (linkedinTargets.length && draft.text.length > LINKEDIN_LIMIT)
      return `LinkedIn chỉ nhận tối đa ${LINKEDIN_LIMIT} ký tự.`;
    if (!hasText && (profileTargets.length > 0 || linkedinTargets.length > 0 || !hasMedia))
      return 'Nhập nội dung trước khi đăng.';
    return pageTargets.length ? pageMediaProblem(draft) : '';
  }
  const problem = validationProblem();

  function confirmPublication(at: Date | null) {
    const labels = at ? scheduledLabels : immediateLabels;
    const when = at ? ` lúc ${at.toLocaleString('vi-VN')}` : ' ngay';
    const list = (title: string, labels: string[]) =>
      labels.length ? `\n\n${title}\n${labels.map((label) => `• ${label}`).join('\n')}` : '';
    return (
      `Đăng nội dung hiện tại${when} đến ${automatic.length} nơi?` +
      list(
        labels.page,
        pageTargets.map((target) => target.label),
      ) +
      list(
        labels.profile,
        profileTargets.map((target) => target.label),
      ) +
      list(
        labels.linkedin,
        linkedinTargets.map((target) => target.label),
      ) +
      list('Bạn tự đăng, Lumina không gửi:', manualLabels) +
      (pageTargets.length && hasMedia
        ? `\n\nKèm ${draft.images.length} ảnh, ${draft.videos.length} video cho Page.`
        : '')
    );
  }

  async function submit(scheduled: boolean) {
    if (busy || problem) return;
    const at = scheduled ? parseLocalTime(draft.scheduleTime) : null;
    if (scheduled && !at) {
      setStatus({ draftId: draft.id, text: 'Chọn giờ đăng hợp lệ (giờ không bị trùng hoặc bỏ qua do đổi múi giờ).' });
      return;
    }
    const timingProblem = scheduleWindow(at, !!pageTargets.length);
    if (timingProblem) {
      setStatus({ draftId: draft.id, text: timingProblem });
      return;
    }
    if (!(await confirmDialog(confirmPublication(at)))) return;
    await publish(at);
  }

  function showSubmissionStatus(draftId: string, at: Date | null) {
    onChange({ status: at ? 'Đã hẹn giờ' : 'Đã gửi yêu cầu đăng' });
    setStatus({
      draftId,
      text: at ? `Đã đặt lịch đăng lúc ${formatWhen(at)}.` : 'Đã nhận. Xem kết quả từng nơi bên dưới.',
    });
  }

  async function publish(at: Date | null) {
    const draftId = draft.id;
    setBusy(true);
    setStatus(null);
    try {
      const media =
        pageTargets.length || linkedinTargets.length ? await stageMedia([...draft.images, ...draft.videos]) : [];
      const manual: NewTarget[] = manualLabels.map((label) => ({
        kind: 'manual',
        account: '',
        owner: '',
        pageName: null,
        label,
      }));
      await invoke('publishing_submit', {
        draftId,
        message: draft.text,
        scheduledAt: at ? Math.floor(at.getTime() / 1000) : null,
        media,
        targets: [...automatic, ...manual],
      });
      showSubmissionStatus(draftId, at);
    } catch (reason: unknown) {
      setStatus({
        draftId,
        text: errorText(reason, reason instanceof Error ? reason.message : 'Không gửi được yêu cầu đăng.'),
      });
    } finally {
      setBusy(false);
    }
  }

  const blocked = !isTauri() || busy || Boolean(problem);
  const count = automatic.length ? ` (${automatic.length})` : '';

  function renderPublishWarnings() {
    return (
      <>
        {hasMedia && pageTargets.length > 0 && <p className={ui.hint}>Ảnh và video chỉ được gửi tự động lên Page.</p>}
        {problem && <p className={ui.hint}>{problem}</p>}
      </>
    );
  }

  function renderScheduleDialog() {
    return (
      <dialog
        ref={scheduleRef}
        tabIndex={-1}
        aria-label="Đặt lịch đăng"
        onClose={() => setScheduling(false)}
        className="max-h-[92vh] w-[min(720px,calc(100vw-32px))] overflow-y-auto rounded-2xl border border-(--line) bg-(--surface) p-6 text-(--ink) shadow-2xl outline-none backdrop:bg-black/50"
      >
        <h2 className="m-0 mb-4 text-lg font-semibold">Đặt lịch đăng</h2>
        {scheduling && (
          <SchedulePicker value={draft.scheduleTime} onChange={(scheduleTime) => onChange({ scheduleTime })}>
            <p className="m-0 text-xs leading-5 text-(--muted)">Cá nhân và LinkedIn chỉ đăng khi Lumina đang mở.</p>
            {problem && <p className="m-0 text-xs leading-5 text-(--danger)">{problem}</p>}
            <div className="mt-auto flex justify-end gap-2 pt-2">
              <button
                type="button"
                className="h-10 cursor-pointer rounded-lg border border-(--line) bg-transparent px-4 text-[13px] font-semibold text-(--ink)"
                onClick={() => scheduleRef.current?.close()}
              >
                Hủy
              </button>
              <button
                type="button"
                className="h-10 flex-1 cursor-pointer rounded-lg border-0 bg-(--blue) px-5 text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                disabled={blocked || !draft.scheduleTime}
                onClick={() => {
                  scheduleRef.current?.close();
                  void submit(true);
                }}
              >
                {`Đặt lịch${count}`}
              </button>
            </div>
          </SchedulePicker>
        )}
      </dialog>
    );
  }

  function renderPublicationStatus() {
    return (
      <>
        {upcoming.length > 0 && (
          <ul className="m-0 grid list-none gap-1.5 p-0" aria-label="Lịch đã đặt cho bài này">
            {upcoming.map((job) => (
              <li
                key={job.id}
                className="flex items-start gap-2 rounded-lg bg-(--blue-soft) px-3 py-2 text-[13px] text-(--blue)"
              >
                <Icon name="calendar" size={15} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <strong>Sẽ đăng {formatWhen(new Date(job.scheduledAt! * 1000))}</strong>
                  <span className="block text-(--muted)">
                    {job.targets
                      .filter(isWaiting)
                      .map((target) => target.label)
                      .join(', ')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {!isTauri() && <p className={ui.hint}>Đăng bài yêu cầu ứng dụng desktop.</p>}
        {status?.draftId === draft.id && (
          <p role="status" className={ui.hint}>
            {status.text}
          </p>
        )}
      </>
    );
  }

  return (
    <div className="grid gap-2.5">
      {renderPublishWarnings()}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className={`${ui.button} ${ui.btnPrimaryTone}`}
          disabled={blocked}
          onClick={() => void submit(false)}
        >
          {busy ? 'Đang gửi…' : `Đăng ngay${count}`}
        </button>
        <button
          type="button"
          className={ui.btnSecondary}
          aria-haspopup="dialog"
          disabled={busy}
          onClick={() => {
            // Chưa chọn hoặc giờ cũ đã qua: gợi ý sẵn để không phải gõ từ đầu.
            if (!(new Date(draft.scheduleTime).getTime() > Date.now())) onChange({ scheduleTime: defaultSchedule() });
            setScheduling(true);
            scheduleRef.current?.showModal();
            scheduleRef.current?.focus();
          }}
        >
          Đặt lịch
        </button>
      </div>
      {renderScheduleDialog()}
      {renderPublicationStatus()}
    </div>
  );
}
