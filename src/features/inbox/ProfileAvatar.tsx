import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';

export type Profile = {
  network: 'Zalo' | 'Facebook' | 'LinkedIn';
  scope?: string;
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

export function ProfileAvatar({ profile, label = false }: { profile: Profile; label?: boolean }) {
  const [open, setOpen] = useState(false);
  const { network, name, image, group } = profile;
  const title = group ? 'Thông tin nhóm' : 'Hồ sơ ' + network;
  return <>
    <button type="button" className={'profile-trigger' + (label ? ' profile-link' : '')} aria-label={title + ' · ' + name}
      title={title} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {label ? title : <ConversationAvatar name={name} image={image} />}
    </button>
    {open && createPortal(<ProfileDialog profile={profile} close={() => setOpen(false)} />, document.body)}
  </>;
}

function ProfileDialog({ profile, close }: { profile: Profile; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const [selected, setSelected] = useState<string>();
  const person = (selected && profile.members?.get(selected)) || profile;
  const { name, image, network, group, memberOf, onChat } = person;
  const title = group ? 'Thông tin nhóm' : 'Hồ sơ ' + network;
  return <dialog ref={dialog} className="chat-profile" aria-label={title} onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div>
      <header>{selected && <button type="button" aria-label="Quay lại nhóm" onClick={() => setSelected(undefined)}>‹</button>}<strong>{title}</strong><button type="button" aria-label="Đóng hồ sơ" onClick={close}>×</button></header>
      <div className="profile-cover" />
      <div className="profile-identity">
        <ConversationAvatar name={name} image={image} />
        <div><h2>{name}</h2><span>{network} · {group ? 'Nhóm' : person.friends ? 'Bạn bè' : 'Cá nhân'}{!group && person.gender && (person.gender === 'female' ? ' · Nữ' : ' · Nam')}</span></div>
      </div>
      {!!person.members?.size && <section className="profile-members">
        <strong>Thành viên đã nhắn tin</strong>
        {Array.from(person.members, ([id, member]) => <button type="button" key={id} onClick={() => setSelected(id)}>
          <ConversationAvatar name={member.name} image={member.image} /><span>{member.name}</span>›
        </button>)}
      </section>}
      {memberOf && <p>Thành viên nhóm <strong>{memberOf}</strong></p>}
      {(person.onCall || onChat) && <div className="profile-actions">
        {person.onCall && <button type="button" title={network === 'Zalo' ? 'Mở ứng dụng Zalo để gọi' : 'Gọi thoại'} onClick={() => { close(); person.onCall?.(); }}>Gọi điện</button>}
        {onChat && <button type="button" className="profile-chat" onClick={() => { close(); onChat(); }}>{memberOf ? 'Nhắn tin riêng' : 'Nhắn tin'}</button>}
      </div>}
      {!!person.groups?.length && <details><summary>Nhóm chung đã ghi nhận ({person.groups.length})</summary>
        {person.groups.map((title, i) => <p key={i}>{title}</p>)}
      </details>}
      {memberOf && !onChat && <p>Chưa xác định được cuộc trò chuyện riêng của thành viên này.</p>}
    </div>
  </dialog>;
}
