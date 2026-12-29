import { Icon } from '@/components/Icon';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { copyText } from '@/features/inbox/clipboard';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type Profile = {
  network: 'Zalo' | 'Facebook' | 'LinkedIn' | 'Discord';
  scope?: string | null;
  /** Id on the platform, to tell apart people and groups with the same name. */
  id?: string | null;
  name: string;
  image?: string;
  gender?: 'male' | 'female';
  group?: boolean;
  memberOf?: string;
  members?: Map<string, Profile>;
  friends?: boolean;
  groups?: string[];
  onChat?: () => void;
  onCall?: () => void;
};

const para = 'mx-5 mt-4 mb-0 text-sm text-[#536681] [overflow-wrap:anywhere]';
const closeButton = 'cursor-pointer border-0 bg-transparent text-[24px]! text-inherit!';
const action = 'flex-1 cursor-pointer rounded-[9px] border-0 px-1.5 py-[11px] font-semibold! hover:brightness-95';

/** Nút cạnh tên: chép “@ID” để gọi đúng người hay nhóm khi trùng tên. */
export function CopyId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const label = copied ? 'Đã chép @' + id : 'Sao chép @' + id;
  return (
    <button
      type="button"
      className="ml-1.5 inline-flex cursor-pointer items-center border-0 bg-transparent p-0.5 align-middle text-[#536681] hover:text-[#1964e7]"
      title={label}
      aria-label={label}
      onClick={() => void copyText('@' + id).then(() => setCopied(true))}
    >
      {copied ? <span className="text-xs font-normal">Đã chép</span> : <Icon name="copy" />}
    </button>
  );
}

export function ProfileAvatar({ profile }: { profile: Profile }) {
  const [open, setOpen] = useState(false);
  const { network, name, image, group } = profile;
  const title = group ? 'Thông tin nhóm' : 'Hồ sơ ' + network;
  return (
    <>
      <button
        type="button"
        className={
          'inline-flex flex-none cursor-pointer items-center rounded-full border-0 bg-transparent p-0 focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-[#2563eb]!'
        }
        aria-label={title + ' · ' + name}
        title={title}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <ConversationAvatar name={name} image={image} />
      </button>
      {open && createPortal(<ProfileDialog profile={profile} close={() => setOpen(false)} />, document.body)}
    </>
  );
}

function ProfileDialog({ profile, close }: { profile: Profile; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const person = (selected && profile.members?.get(selected)) || profile;
  const { name, image, network, group, memberOf, onChat } = person;
  const title = group ? 'Thông tin nhóm' : 'Hồ sơ ' + network;
  function renderIdentity() {
    return (
      <div className="-mt-7 flex items-end gap-3.5 px-[18px] dark:text-(--ink) [&_[data-avatar]]:h-[88px]! [&_[data-avatar]]:w-[88px]! [&_[data-avatar]]:border-4! [&_[data-avatar]]:border-white! [&_[data-avatar]]:text-[32px]!">
        <ConversationAvatar name={name} image={image} />
        <div>
          <h2 className="mt-8 mr-0 mb-[3px] ml-0 text-[19px] [overflow-wrap:anywhere]">
            {name}
            {person.id && <CopyId key={person.id} id={person.id} />}
          </h2>
          <span className="text-sm text-[#536681]">
            {network} · {group ? 'Nhóm' : person.friends ? 'Bạn bè' : 'Cá nhân'}
            {!group && person.gender && (person.gender === 'female' ? ' · Nữ' : ' · Nam')}
          </span>
        </div>
      </div>
    );
  }
  function renderContactActions() {
    return (
      (person.onCall || onChat) && (
        <div className="mx-5 mt-[18px] mb-0 flex gap-2.5">
          {person.onCall && (
            <button
              type="button"
              className={action + ' bg-[#edf1f6] text-[#223650]! dark:bg-(--surface) dark:text-(--ink)!'}
              title={network === 'Zalo' ? 'Mở ứng dụng Zalo để gọi' : 'Gọi thoại'}
              onClick={() => {
                close();
                person.onCall?.();
              }}
            >
              Gọi điện
            </button>
          )}
          {onChat && (
            <button
              type="button"
              className={action + ' bg-[#1964e7] text-white! dark:bg-(--blue-soft) dark:text-(--blue)!'}
              onClick={() => {
                close();
                onChat();
              }}
            >
              {memberOf ? 'Nhắn tin riêng' : 'Nhắn tin'}
            </button>
          )}
        </div>
      )
    );
  }
  function renderMemberList() {
    return (
      !!person.members?.size && (
        <section className="mx-5 mt-[18px] mb-0 border-t border-t-[#e4eaf3] pt-3.5 text-sm">
          <strong>Thành viên đã nhắn tin</strong>
          {Array.from(person.members, ([id, member]) => (
            <button
              type="button"
              key={id}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent p-2 text-inherit! hover:bg-[#f2f6fd] dark:bg-(--raised) dark:text-(--ink)! dark:hover:bg-(--raised) [&_[data-avatar]]:h-[34px]! [&_[data-avatar]]:w-[34px]!"
              onClick={() => setSelected(id)}
            >
              <ConversationAvatar name={member.name} image={member.image} />
              <span className="flex-1 text-left [overflow-wrap:anywhere]">{member.name}</span>›
            </button>
          ))}
        </section>
      )
    );
  }
  return (
    <dialog
      ref={dialog}
      className="m-auto max-h-[calc(100dvh-40px)] w-[min(390px,calc(100vw-32px))] rounded-2xl border-0 p-0 text-[#12213b] shadow-[0_18px_70px_#10234c38] backdrop:bg-[#10182866] dark:bg-(--surface) dark:text-(--ink)"
      aria-label={title}
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="pb-5">
        <header className="flex items-center justify-between px-[18px] py-3">
          {selected && (
            <button type="button" className={closeButton} aria-label="Quay lại nhóm" onClick={() => setSelected(null)}>
              ‹
            </button>
          )}
          <strong>{title}</strong>
          <button type="button" className={closeButton} aria-label="Đóng hồ sơ" onClick={close}>
            ×
          </button>
        </header>
        <div className="h-[86px] bg-[linear-gradient(125deg,#d6e9ff,#94beff_55%,#d4defd)]" />
        {renderIdentity()}
        {renderMemberList()}
        {memberOf && (
          <p className={para}>
            Thành viên nhóm <strong>{memberOf}</strong>
          </p>
        )}
        {renderContactActions()}
        {!!person.groups?.length && (
          <details className="mx-5 mt-[18px] mb-0 border-t border-t-[#e4eaf3] pt-3.5 text-sm">
            <summary className="cursor-pointer font-semibold">Nhóm chung đã ghi nhận ({person.groups.length})</summary>
            {person.groups.map((title, index) => (
              <p key={index} className={para}>
                {title}
              </p>
            ))}
          </details>
        )}
        {memberOf && !onChat && <p className={para}>Chưa xác định được cuộc trò chuyện riêng của thành viên này.</p>}
      </div>
    </dialog>
  );
}
