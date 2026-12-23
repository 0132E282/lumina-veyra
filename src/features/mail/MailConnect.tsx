import { LogoutButton } from '@/features/settings/LogoutButton';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { MailConnectForm } from '@/features/mail/MailConnectForm';
import { SignatureEditor } from '@/features/mail/SignatureEditor';
import { isAiReplyEnabled, setAiReplyEnabled } from '@/features/mail/mail-ai';
import { removeMailAccount, useMail } from '@/features/mail/mailStore';

type MailAccount = { email: string; name?: string; picture?: string; provider?: string };

function AccountSettingsDialog({ account, onClose }: { account: MailAccount; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [aiReply, setAiReply] = useState(() => isAiReplyEnabled(account.email));
  useEffect(() => { dialog.current?.showModal(); }, []);
  const close = () => { dialog.current?.close(); onClose(); };
  const initial = Array.from(account.name || account.email)[0]?.toUpperCase() ?? 'M';
  return <dialog ref={dialog} className="key-dialog mail-account-dialog" aria-labelledby="mail-account-title" onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <header className="mail-account-dialog-head">
      {account.picture ? <img className="zalo-settings-avatar" src={account.picture} alt="" /> : <span className="zalo-settings-avatar" aria-hidden="true">{initial}</span>}
      <div><h2 id="mail-account-title">{account.name || account.email}</h2><small>{account.name && account.name !== account.email ? `${account.email} · ` : ''}{account.provider === 'google' ? 'Kết nối qua Google' : 'Kết nối qua IMAP/SMTP'}</small></div>
      <button type="button" className="label-manager-close" aria-label="Đóng" onClick={close}>×</button>
    </header>
    <section className="mail-ai-settings" aria-label="AI trả lời">
      <label className="settings-check mail-ai-toggle"><input type="checkbox" role="switch" checked={aiReply} onChange={(event) => { setAiReply(event.target.checked); setAiReplyEnabled(account.email, event.target.checked); }} /> <strong>Cho phép AI trả lời</strong></label>
    </section>
    <SignatureEditor key={account.email} google={account.provider === 'google'} name={account.name} email={account.email} close={close} />
  </dialog>;
}

// Settings page for Mail accounts, laid out like the Zalo and Messenger connection pages.
export function MailConnect() {
  const s = useMail();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  const close = () => { dialog.current?.close(); setOpen(false); };
  return <div>
    <div className="zalo-connection-toolbar"><strong>Tài khoản Gmail</strong><button type="button" className="button button-primary" onClick={() => setOpen(true)}>Thêm tài khoản</button></div>
    {s.accounts.length === 0
      ? <div className="zalo-connection-empty"><h2>Chưa có tài khoản</h2></div>
      : s.accounts.map((account) => <article className="zalo-settings-account" key={account.email} aria-label={`Tài khoản ${account.email}`}>
        {account.picture
          ? <img className="zalo-settings-avatar" src={account.picture} alt="" />
          : <span className="zalo-settings-avatar" aria-hidden="true">{Array.from(account.name || account.email)[0]?.toUpperCase() ?? 'M'}</span>}
        <div className="zalo-settings-account-info"><strong>{account.name || account.email}</strong><span><i className="connected" aria-hidden="true" />{account.provider === 'google' ? 'Đã kết nối qua Google' : 'Đã kết nối qua IMAP/SMTP'}</span>{account.name && account.name !== account.email && <small>{account.email}</small>}</div>
        <div className="account-actions">
          <button type="button" className="chat-secondary-button mail-account-settings-button" onClick={() => setEditing(account.email)}><Icon name="settings" size={16} /> Cài đặt</button>
          <LogoutButton logout={() => removeMailAccount(account.email)} />
        </div>
      </article>)}
    {editing && s.accounts.find((a) => a.email === editing) && <AccountSettingsDialog account={s.accounts.find((a) => a.email === editing)!} onClose={() => setEditing(null)} />}
    {s.error && <p className="zalo-settings-error" role="alert">{s.error}</p>}
    {open && <dialog ref={dialog} className="key-dialog channel-connect" aria-labelledby="mail-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
      <h2 id="mail-dialog-title">Thêm tài khoản Mail</h2>
      <MailConnectForm onDone={close} onCancel={close} />
    </dialog>}
  </div>;
}
