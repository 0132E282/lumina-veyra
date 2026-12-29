import { appConfig } from '../../shared/config.ts';
import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { invoke } from '@/shared/cliBridge';
import { errorText, type Profile } from '@/features/publishing/api';
import { FacebookGroupsShare } from '@/features/publishing/FacebookGroupsShare';
import { useLinkedInMember } from '@/features/publishing/LinkedInConnect';
import { LINKEDIN_LIMIT, X_LIMIT, type Draft } from '@/features/publishing/draft';
import { openExternalLink } from '@/shared/external-link';
import { useState, type MouseEvent } from 'react';

/** Những nơi Lumina chưa đăng tự động được: chỉ sao chép nội dung và mở đúng nơi, không báo là đã đăng. */
export function ManualDestinations({
  draft,
  profiles,
  onChange,
  onOpenService,
}: {
  draft: Draft;
  profiles: Profile[];
  onChange: (changes: Partial<Draft>) => void;
  onOpenService: (event: MouseEvent<HTMLAnchorElement>, service: string) => void;
}) {
  const [status, setStatus] = useState('');
  const member = useLinkedInMember();
  const hasMedia = draft.images.length + draft.videos.length > 0;
  const mediaProfiles = hasMedia
    ? profiles.filter((profile) =>
        draft.profiles.some((pick) => pick.slot === profile.slot && pick.owner === profile.id),
      )
    : [];
  const manualLinkedIn = draft.linkedin && (!member || draft.videos.length > 0);
  if (!mediaProfiles.length && !draft.groups && !manualLinkedIn && !draft.x) return null;
  // Điền sẵn nội dung vào khung soạn của X; bài quá dài thì chỉ mở khung trống để dán.
  const filled = `${appConfig.urls.xIntentPost}?text=${encodeURIComponent(draft.text)}`;
  const xUrl = filled.length <= 2000 ? filled : appConfig.urls.xComposePost;

  async function writeClipboard(): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(draft.text);
      return true;
    } catch {
      setStatus('Không sao chép được nội dung. Hãy kiểm tra quyền truy cập bảng nhớ tạm.');
      return false;
    }
  }
  const copyContent = () => void writeClipboard().then((done) => done && setStatus('Đã sao chép nội dung.'));
  async function openFacebookComposer(slot: string) {
    setStatus('');
    if (!(await writeClipboard())) return;
    try {
      await invoke('messenger_open_facebook', { slot, destination: 'compose' });
      setStatus('Đã sao chép nội dung và gửi yêu cầu mở Facebook. Hãy dán, thêm ảnh/video và tự đăng.');
    } catch (reason: unknown) {
      setStatus(`${errorText(reason, 'Không mở được Facebook.')} Nội dung đã được sao chép.`);
    }
  }

  function renderManualLinkedIn() {
    return (
      manualLinkedIn && (
        <>
          {draft.text.length > LINKEDIN_LIMIT && (
            <p className={ui.hint}>Nội dung dài hơn giới hạn {LINKEDIN_LIMIT} ký tự của LinkedIn; hãy rút gọn.</p>
          )}
          <div className="flex flex-wrap gap-2.5">
            <button type="button" className={ui.btnSecondary} disabled={!draft.text.trim()} onClick={copyContent}>
              Sao chép nội dung
            </button>
            <a
              className={`${ui.btnSecondary} inline-flex items-center justify-center gap-2 no-underline`}
              href={appConfig.urls.linkedInFeed}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => onOpenService(event, 'linkedin')}
            >
              Mở LinkedIn
              <Icon name="popout" size={16} />
            </a>
          </div>
        </>
      )
    );
  }

  function renderManualX() {
    return (
      draft.x && (
        <>
          {draft.text.length > X_LIMIT && (
            <p className={ui.hint}>Nội dung dài hơn {X_LIMIT} ký tự; tài khoản X thường sẽ không đăng được.</p>
          )}
          <div className="flex flex-wrap gap-2.5">
            <button type="button" className={ui.btnSecondary} disabled={!draft.text.trim()} onClick={copyContent}>
              Sao chép cho X
            </button>
            <a
              className={`${ui.btnSecondary} inline-flex items-center justify-center gap-2 no-underline`}
              href={xUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => openExternalLink(event, xUrl)}
            >
              Mở X
              <Icon name="popout" size={16} />
            </a>
          </div>
        </>
      )
    );
  }

  return (
    <section className="grid min-w-0 gap-3 border-t border-(--line) pt-4" aria-label="Tự đăng">
      <h2 className="m-0 text-[15px]">Tự đăng</h2>
      <p className={ui.hint}>
        Lumina chưa đăng tự động được các nơi này. Sao chép nội dung, mở nơi đăng rồi tự bấm đăng.
      </p>
      {mediaProfiles.map((profile) => (
        <button
          key={profile.slot}
          type="button"
          className={ui.btnSecondary}
          disabled={!draft.text.trim()}
          onClick={() => void openFacebookComposer(profile.slot)}
        >
          Sao chép và mở Facebook: {profile.name || 'Facebook cá nhân'}
        </button>
      ))}
      {draft.groups && (
        <FacebookGroupsShare
          key={`groups-${draft.id}`}
          message={draft.text}
          hasMedia={hasMedia}
          slot={draft.groupSlot}
          onSlotChange={(groupSlot) =>
            onChange({ groupSlot, groupSelectedIds: groupSlot === draft.groupSlot ? draft.groupSelectedIds : [] })
          }
          selectedIds={draft.groupSelectedIds ?? []}
          onSelectedIdsChange={(groupSelectedIds) => onChange({ groupSelectedIds })}
        />
      )}
      {renderManualLinkedIn()}
      {renderManualX()}
      {status && (
        <p role="status" className={ui.hint}>
          {status}
        </p>
      )}
    </section>
  );
}
