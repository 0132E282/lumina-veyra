import { appConfig } from '../../shared/config.ts';
import { BackgroundButton } from '@/features/inbox/ChatBackground';
import { ThreadWriteToggle } from '@/features/inbox/ThreadWriteToggle';
import { readOnlySupported } from '@/features/inbox/read-only';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { ChatName, Nickname } from '@/features/inbox/ChatOrganizer';
import { LabelChip } from '@/features/inbox/ConversationLabels';
import { RegisterTools } from '@/features/inbox/ConversationTools';
import type { InboxLabel } from '@/features/inbox/labels';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { Reminders } from '@/features/inbox/Reminders';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useContext, type ReactNode } from 'react';

// Aside là group/customer (data-customer) cho Reminders; trạng thái ẩn đọc từ group/shell (data-customer-hidden) trên khung hộp thư cha.
const aside =
  'group/customer max-h-full min-w-0 overflow-y-auto bg-(--surface) px-4 pt-0 pb-5 [transition:opacity_180ms_ease,padding_220ms_ease,visibility_0s_linear] aria-[hidden=false]:border-l aria-[hidden=false]:border-(--line) dark:[&_:is(section,details,article,label,summary,div):not([data-avatar])]:border-(--line) motion-reduce:[transition:none]! max-[920px]:col-[1/-1] max-[920px]:max-h-[700px] max-[920px]:border-t max-[920px]:border-(--line) max-[920px]:[transition:max-height_220ms_ease,opacity_180ms_ease,padding_220ms_ease,visibility_0s_linear] group-data-[customer-hidden]/shell:invisible group-data-[customer-hidden]/shell:overflow-hidden! group-data-[customer-hidden]/shell:px-0! group-data-[customer-hidden]/shell:opacity-0 group-data-[customer-hidden]/shell:[transition:opacity_140ms_ease,padding_220ms_ease,visibility_0s_linear_220ms] max-[920px]:group-data-[customer-hidden]/shell:max-h-0! max-[920px]:group-data-[customer-hidden]/shell:p-0! max-[920px]:group-data-[customer-hidden]/shell:border-0! max-[920px]:group-data-[customer-hidden]/shell:[transition:max-height_220ms_ease,opacity_140ms_ease,padding_220ms_ease,visibility_0s_linear_220ms]';

type Person = { facebookProfile?: string; name: string; subtitle: string; profile?: Profile; avatar: ReactNode };

// Conversation info panel. Sections the channel cannot serve yet say so instead of inventing data.
export function ConversationSidebarRight({
  scope,
  labels,
  onRemoveLabel,
  onManageLabels,
  open,
  headingHeight,
  person,
  children,
}: {
  scope?: string | null;
  labels: InboxLabel[];
  onRemoveLabel: (id: string) => void;
  onManageLabels: () => void;
  open: boolean;
  headingHeight: number;
  person: Person | null;
  children?: ReactNode;
}) {
  const register = useContext(RegisterTools);
  const [account]: [string, string] = scope ? JSON.parse(scope) : ['', ''];
  const slug = person?.facebookProfile;
  function renderProfile() {
    return person ? (
      <div className="flex flex-col items-center gap-2.5 px-0 pt-5 pb-3.5 text-center [overflow-wrap:anywhere] text-[#101828] dark:text-(--ink) [&_[data-avatar]]:size-[66px] [&>div]:max-w-full">
        {person.profile ? <ProfileAvatar profile={person.profile} /> : person.avatar}
        <div>
          <strong className="block text-lg leading-[1.3] [overflow-wrap:anywhere]">
            <ChatName scope={scope} name={person.name} />
            {scope && <Nickname key={scope} name={person.name} scope={scope} />}
          </strong>
          <p className="mx-0 mt-1 mb-0 inline-block bg-transparent p-0 text-[13px] font-medium text-(--muted)">
            {person.subtitle}
          </p>
        </div>
      </div>
    ) : (
      <p className="py-4 text-sm leading-normal text-[#667085] dark:text-(--muted)">
        Chọn hội thoại để xem thông tin hiện có.
      </p>
    );
  }
  function renderLabels() {
    return (
      person && (
        <div className="border-t border-(--line) px-1 pt-3 pb-0">
          <h3 className="m-0 flex items-center justify-between gap-2.5 text-sm font-bold text-[#101828] dark:text-(--ink)">
            Nhãn
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent p-0 text-xs! text-[#175cd3]"
              onClick={onManageLabels}
            >
              Quản lý nhãn
            </button>
          </h3>
          {labels.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {labels.map((label) => (
                <LabelChip key={label.id} label={label} onRemove={() => onRemoveLabel(label.id)} />
              ))}
            </div>
          )}
        </div>
      )
    );
  }
  function renderFacebookProfileLink() {
    return (
      slug && (
        <a
          className="mx-auto -mt-1 mb-4 block w-fit rounded-[18px] bg-(--blue-soft) px-[13px] py-1.5 text-center text-[13px] font-semibold text-(--blue) no-underline hover:underline"
          href={appConfig.urls.facebookHome + encodeURIComponent(slug)}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => {
            if (!isTauri()) return;
            event.preventDefault();
            void invoke('open_personal_service', { service: 'facebook', profile: slug }).catch(() =>
              showChatNotice('Không mở được hồ sơ Facebook.'),
            );
          }}
        >
          Hồ sơ Facebook ↗
        </a>
      )
    );
  }
  return (
    <aside
      id="unified-customer-panel"
      className={aside}
      aria-label="Thông tin hội thoại"
      data-customer
      aria-hidden={!open}
      inert={!open}
    >
      <div
        className="sticky top-0 z-2 -mx-4 box-border flex items-center gap-2 border-b border-(--line) bg-(--surface) px-4 py-0 max-[920px]:h-auto! max-[920px]:min-h-[72px]"
        style={{ height: headingHeight }}
      >
        <h2 className="m-0 flex min-w-0 flex-1 items-center justify-center gap-2.5 border-0 pb-0 text-base leading-[1.4] tracking-[-.2px] text-[#101828] dark:text-(--ink)">
          Thông tin hội thoại
        </h2>
      </div>
      {renderProfile()}
      {renderFacebookProfileLink()}
      {renderLabels()}

      <div
        ref={register}
        className="not-empty:pt-2 [&>button]:flex [&>button]:min-h-[38px] [&>button]:w-full [&>button]:cursor-pointer [&>button]:items-center [&>button]:justify-start [&>button]:gap-2.5 [&>button]:rounded-lg [&>button]:border-0 [&>button]:bg-transparent [&>button]:px-1 [&>button]:py-2 [&>button]:text-sm! [&>button]:font-medium! [&>button]:text-(--ink)! [&>button]:hover:bg-(--blue-soft) dark:[&>button]:hover:bg-(--raised)"
      >
        {person && scope && <BackgroundButton key={scope} scope={scope} />}
      </div>
      {person && scope && readOnlySupported(account) && (
        <ThreadWriteToggle key={'write:' + scope} scope={scope} account={account} />
      )}
      {person && scope && (
        <Reminders
          key={'reminder:' + scope}
          scope={scope}
          name={person.name}
          account={account.split(':', 2).join('-')}
        />
      )}
      {person && children}
    </aside>
  );
}
