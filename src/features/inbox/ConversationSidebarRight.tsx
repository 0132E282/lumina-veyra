import { BackgroundButton } from '@/features/inbox/ChatBackground';
import { ChatName, Nickname } from '@/features/inbox/ChatOrganizer';
import { ProfileAvatar, type Profile } from '@/features/inbox/ProfileAvatar';
import { Reminders } from '@/features/inbox/Reminders';
import { RegisterTools } from '@/features/inbox/ConversationTools';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { useContext, type ReactNode } from 'react';
import { LabelChip } from '@/features/inbox/ConversationLabels';
import type { InboxLabel } from '@/features/inbox/labels';

type Person = { facebookProfile?: string; name: string; subtitle: string; profile?: Profile; avatar: ReactNode };

// Conversation info panel. Sections the channel cannot serve yet say so instead of inventing data.
export function ConversationSidebarRight({ scope, labels, onRemoveLabel, onManageLabels, open, headingHeight, person, children }: { scope?: string; labels: InboxLabel[]; onRemoveLabel: (id: string) => void; onManageLabels: () => void; open: boolean; headingHeight: number; person: Person | null; children?: ReactNode }) {
  const register = useContext(RegisterTools);
  const [account]: [string, string] = scope ? JSON.parse(scope) : ['', ''];
  const slug = person?.facebookProfile;
  return <aside id="unified-customer-panel" className="unified-customer" aria-label="Thông tin hội thoại" aria-hidden={!open} inert={!open}>
    <div className="unified-customer-heading" style={{ height: headingHeight }}><h2>Thông tin hội thoại</h2></div>
    {person ? <div className="unified-customer-person">{person.profile ? <ProfileAvatar profile={person.profile} /> : person.avatar}<div><strong><ChatName scope={scope} name={person.name} />{scope && <Nickname key={scope} name={person.name} scope={scope} />}</strong><p>{person.subtitle}</p></div></div> : <p className="unified-customer-empty">Chọn hội thoại để xem thông tin hiện có.</p>}
    {slug && <a className="facebook-profile" href={'https://www.facebook.com/' + encodeURIComponent(slug)} target="_blank" rel="noreferrer" onClick={e => {
      if (!isTauri()) return;
      e.preventDefault();
      void invoke('open_personal_service', { service: 'facebook', profile: slug }).catch(() => showChatNotice('Không mở được hồ sơ Facebook.'));
    }}>Hồ sơ Facebook ↗</a>}
    {person && <div className="unified-customer-section">
      <h3>Nhãn<button type="button" className="label-section-manage" onClick={onManageLabels}>Quản lý nhãn</button></h3>
      {labels.length > 0 && <div className="label-section">
        {labels.map(label => <LabelChip key={label.id} label={label} onRemove={() => onRemoveLabel(label.id)} />)}
      </div>}
    </div>}

    <div ref={register} className="conversation-tool-slot">
      {person && scope && <BackgroundButton key={scope} scope={scope} />}
    </div>
    {person && scope && <Reminders key={"reminder:" + scope} scope={scope} name={person.name} account={account.split(':', 2).join('-')} />}
    {person && children}
  </aside>;
}
