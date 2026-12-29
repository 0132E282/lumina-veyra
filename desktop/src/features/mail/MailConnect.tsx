import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { disconnectGoogleEmail } from '@/features/settings/google-api';
import { MailConnectForm } from '@/features/mail/MailConnectForm';
import { SignatureEditor } from '@/features/mail/SignatureEditor';
import { isAiReplyEnabled, setAiReplyEnabled } from '@/features/mail/mail-ai';
import { removeMailAccount, useMail } from '@/features/mail/mailStore';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { useEffect, useRef, useState } from 'react';

type MailAccount = { email: string; name?: string; picture?: string; provider?: string };

function AccountSettingsDialog({ account, onClose }: { account: MailAccount; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [aiReply, setAiReply] = useState(() => isAiReplyEnabled(account.email));
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
    onClose();
  };
  const initial = Array.from(account.name || account.email)[0]?.toUpperCase() ?? 'M';
  return (
    <dialog
      ref={dialog}
      className={
        ui.dialog +
        ' max-h-[90dvh] w-[min(810px,calc(100vw-32px))]! overflow-auto bg-(--surface)! p-6! text-base text-(--ink)'
      }
      aria-labelledby="mail-account-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <header className="mb-3.5 flex items-center gap-3 [&>div]:min-w-0 [&>div]:flex-1 [&_h2]:m-0! [&_h2]:overflow-hidden [&_h2]:text-lg [&_h2]:text-ellipsis [&_h2]:whitespace-nowrap [&_small]:text-[13px] [&_small]:text-[#667085] [&_small]:[overflow-wrap:anywhere]">
        {account.picture ? (
          <img className={ui.accountAvatar} src={account.picture} alt="" />
        ) : (
          <span className={ui.accountAvatar} aria-hidden="true">
            {initial}
          </span>
        )}
        <div>
          <h2 id="mail-account-title">{account.name || account.email}</h2>
          <small>
            {account.name && account.name !== account.email ? `${account.email} · ` : ''}
            {account.provider === 'google' ? 'Kết nối qua Google' : 'Kết nối qua IMAP/SMTP'}
          </small>
        </div>
        <button type="button" className={ui.closeX} aria-label="Đóng" onClick={close}>
          ×
        </button>
      </header>
      <section className="mb-[18px] grid gap-1.5 border-b border-(--line) pb-3.5 [&_p]:m-0" aria-label="AI trả lời">
        <label className="flex flex-row-reverse items-center justify-between text-[15px]">
          <input
            className="w-10 cursor-pointer appearance-none rounded-2xl border-0 bg-[#98a2b3] p-[3px] before:block before:size-[18px] before:rounded-full before:bg-white before:content-[''] checked:bg-[#2463eb] checked:before:translate-x-4 h-6"
            type="checkbox"
            role="switch"
            checked={aiReply}
            onChange={(event) => {
              setAiReply(event.target.checked);
              setAiReplyEnabled(account.email, event.target.checked);
            }}
          />{' '}
          <strong>Cho phép AI trả lời</strong>
        </label>
      </section>
      <SignatureEditor
        key={account.email}
        google={account.provider === 'google'}
        name={account.name}
        email={account.email}
        close={close}
      />
    </dialog>
  );
}

// Settings page for Mail accounts, laid out like the Zalo and Messenger connection pages.
export function MailConnect() {
  const state = useMail();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const close = () => {
    dialog.current?.close();
    setOpen(false);
  };
  return (
    <div>
      <div className={ui.connectToolbar}>
        <strong>Tài khoản Google</strong>
        <button type="button" className={ui.btnPrimary} onClick={() => setOpen(true)}>
          Thêm tài khoản
        </button>
      </div>
      {state.accounts.length === 0 ? (
        <div className={ui.connectEmpty}>
          <h2>Chưa có tài khoản</h2>
        </div>
      ) : (
        state.accounts.map((account) => (
          <article className={ui.accountCard} key={account.email} aria-label={`Tài khoản ${account.email}`}>
            {account.picture ? (
              <img className={ui.accountAvatar} src={account.picture} alt="" />
            ) : (
              <span className={ui.accountAvatar} aria-hidden="true">
                {Array.from(account.name || account.email)[0]?.toUpperCase() ?? 'M'}
              </span>
            )}
            <div className={ui.accountInfo}>
              <strong>{account.name || account.email}</strong>
              <span>
                <i className={ui.dotOn} aria-hidden="true" />
                {account.provider === 'google' ? 'Đã kết nối qua Google' : 'Đã kết nối qua IMAP/SMTP'}
              </span>
              {account.name && account.name !== account.email && <small>{account.email}</small>}
            </div>
            <div className={ui.accountActions}>
              <button
                type="button"
                className={ui.btnSecondary + ' inline-flex items-center gap-1.5'}
                onClick={() => setEditing(account.email)}
              >
                <Icon name="settings" size={16} /> Cài đặt
              </button>
              <LogoutButton
                logout={async () => {
                  if (account.provider === 'google') await disconnectGoogleEmail(account.email);
                  await removeMailAccount(account.email);
                }}
              />
            </div>
          </article>
        ))
      )}
      {editing && state.accounts.find((settings) => settings.email === editing) && (
        <AccountSettingsDialog
          account={state.accounts.find((settings) => settings.email === editing)!}
          onClose={() => setEditing(null)}
        />
      )}
      {state.error && (
        <p className={ui.settingsError} role="alert">
          {state.error}
        </p>
      )}
      {open && (
        <dialog
          ref={dialog}
          className={ui.dialog + ' w-[min(460px,calc(100vw-32px))]! focus:outline-none'}
          data-channel-connect
          aria-labelledby="mail-dialog-title"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <h2 id="mail-dialog-title">Thêm tài khoản Mail</h2>
          <MailConnectForm onDone={close} onCancel={close} />
        </dialog>
      )}
    </div>
  );
}
