import { useState } from 'react';
import { ui } from '@/components/ui';
import { LinkedInConnect } from '@/features/publishing/LinkedInConnect';
import type { Page, Profile } from '@/features/publishing/api';
import type { Draft } from '@/features/publishing/draft';

const optionRow =
  'flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-(--line) bg-(--surface) px-3 py-1.5 text-sm text-(--ink) has-checked:border-(--blue) has-checked:bg-(--blue-soft) dark:bg-(--raised)';
type Tab = 'profile' | 'page' | 'linkedin' | 'x';

export function DestinationSelector({
  draft,
  pages,
  profiles,
  loading,
  onChange,
}: {
  draft: Draft;
  pages: Page[];
  profiles: Profile[];
  loading: boolean;
  onChange: (changes: Partial<Draft>) => void;
}) {
  const changeDestinations = (changes: Partial<Draft>) => onChange({ ...changes, status: 'Bản nháp' });
  const [tab, setTab] = useState<Tab>('profile');
  // Số trên mỗi tab cho biết còn nơi đã chọn đang nằm ở tab khác.
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'profile', label: 'Facebook', count: draft.profiles.length + Number(Boolean(draft.groups)) },
    { id: 'page', label: 'Page', count: draft.pageIds.length },
    { id: 'linkedin', label: 'LinkedIn', count: Number(Boolean(draft.linkedin)) },
    { id: 'x', label: 'X', count: Number(Boolean(draft.x)) },
  ];
  const panels = {
    profile: () =>
      loading ? null : (
        <>
          {profiles.map((profile) => {
            const checked = draft.profiles.some((pick) => pick.slot === profile.slot && pick.owner === profile.id);
            const others = draft.profiles.filter((pick) => pick.slot !== profile.slot);
            return (
              <label key={profile.slot} className={optionRow}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) =>
                    changeDestinations({
                      profiles: event.target.checked ? [...others, { slot: profile.slot, owner: profile.id! }] : others,
                    })
                  }
                />
                <span className={ui.badge} aria-hidden="true">
                  f
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{profile.name || 'Facebook cá nhân'}</span>
              </label>
            );
          })}
          {profiles.length === 0 && (
            <p className={ui.hint}>Chưa có tài khoản Facebook đang đăng nhập. Kết nối trong Cài đặt → Kết nối.</p>
          )}
          <label className={optionRow}>
            <input
              type="checkbox"
              checked={draft.groups}
              onChange={(event) => changeDestinations({ groups: event.target.checked })}
            />
            <span className={ui.badge} aria-hidden="true">
              f
            </span>
            Nhóm Facebook (tự đăng)
          </label>
        </>
      ),
    page: () =>
      loading ? null : (
        <>
          {pages.map((page) => (
            <label key={page.id} className={optionRow}>
              <input
                type="checkbox"
                checked={draft.pageIds.includes(page.id)}
                onChange={(event) =>
                  changeDestinations({
                    pageIds: event.target.checked
                      ? [...draft.pageIds, page.id]
                      : draft.pageIds.filter((id) => id !== page.id),
                  })
                }
              />
              <span className={ui.badge} aria-hidden="true">
                f
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{page.name}</span>
            </label>
          ))}
          {pages.length === 0 && (
            <p className={ui.hint}>Chưa kết nối Page nào. Kết nối trong Cài đặt → Kết nối → Facebook Page.</p>
          )}
        </>
      ),
    linkedin: () => (
      <>
        <label className={optionRow}>
          <input
            type="checkbox"
            checked={draft.linkedin}
            onChange={(event) => changeDestinations({ linkedin: event.target.checked })}
          />
          <span className={ui.badge} aria-hidden="true">
            in
          </span>
          Đăng lên LinkedIn
        </label>
        <LinkedInConnect />
      </>
    ),
    x: () => (
      <label className={optionRow}>
        <input
          type="checkbox"
          checked={draft.x}
          onChange={(event) => changeDestinations({ x: event.target.checked })}
        />
        <span className={ui.badge} aria-hidden="true">
          X
        </span>
        X (tự đăng)
      </label>
    ),
  };
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className={ui.label}>Đăng đến (chọn được nhiều nơi)</legend>
      <div className="flex gap-1 overflow-x-auto border-b border-(--line)" role="tablist" aria-label="Nhóm nơi đăng">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 border-0 border-b-2 bg-transparent px-2.5 text-[13px] font-semibold ${tab === item.id ? 'border-(--blue) text-(--blue)' : 'border-transparent text-(--muted)'}`}
          >
            {item.label}
            {item.count > 0 && (
              <span className="rounded-full bg-(--blue-soft) px-1.5 text-[11px] text-(--blue)">{item.count}</span>
            )}
          </button>
        ))}
      </div>
      {loading && (
        <p role="status" className={ui.hint}>
          Đang tải tài khoản…
        </p>
      )}
      {panels[tab]()}
    </fieldset>
  );
}
