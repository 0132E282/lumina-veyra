import { ui } from '@/components/ui';
import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { forgetMessengerPage, loadMessengerAccounts, useMessenger } from '@/features/messenger/Messenger';
import { MessengerConnectForm } from '@/features/messenger/MessengerConnectForm';
import { personalOwnerFor } from '@/features/messenger/helpers.mjs';
import { AccountManager, AccountRow } from '@/features/settings/AccountManager';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { invoke, listen } from '@/shared/cliBridge';
import { useEffect, useRef, useState } from 'react';

const note = 'my-3 text-[13px] leading-normal text-[#667085]';

export function MessengerConnect({ fanpage = false }: { fanpage?: boolean }) {
  if (fanpage) return <PageConnections standalone />;
  return <PersonalConnection />;
}

type PersonalProfile = {
  slot: string;
  id?: string | null;
  name: string;
  avatar?: string;
  connected: boolean;
  previouslySignedIn?: boolean;
};

function connectionGroups(profiles: PersonalProfile[]) {
  const connectedProfiles: PersonalProfile[] = [],
    reconnectProfiles: PersonalProfile[] = [];
  for (const profile of profiles) {
    if (profile.connected) connectedProfiles.push(profile);
    else if (profile.previouslySignedIn || (profile.id && profile.id !== '0')) reconnectProfiles.push(profile);
  }
  return { connectedProfiles, reconnectProfiles };
}

function PersonalConnection() {
  const [personalError, setPersonalError] = useState<string | null>(null);
  const revision = useRef(0);
  const [profiles, setProfiles] = useState<PersonalProfile[]>([]);
  useEffect(() => {
    let active = true;
    const read = () => {
      const version = ++revision.current;
      void invoke<PersonalProfile[]>('messenger_personal_accounts')
        .then((next) => {
          if (active && version === revision.current) setProfiles(next);
        })
        .catch(() => {});
    };
    read();
    window.addEventListener('focus', read);
    const events = [
      listen('messenger-personal', read),
      listen('messenger-logout', read),
      listen<{ message?: string }>('messenger-personal-error', ({ payload }) => {
        setPersonalError(payload?.message ?? 'Không đăng nhập được tài khoản Messenger.');
        read();
      }),
    ];
    return () => {
      active = false;
      window.removeEventListener('focus', read);
      events.forEach((event) => void event.then((off) => off()));
    };
  }, []);
  // Without a slot a new account is added (or the one still waiting for its login is shown again).
  const openPersonal = (slot?: string) => {
    setPersonalError(null);
    invoke('open_messenger_personal', { slot: slot ?? null })
      .then(() => {
        revision.current++;
        return invoke<PersonalProfile[]>('messenger_personal_accounts');
      })
      .then(setProfiles)
      .catch((failure) =>
        setPersonalError(
          typeof failure === 'string'
            ? failure
            : 'Không mở được Trình duyệt Lumina cho Messenger. Hãy chạy ứng dụng desktop.',
        ),
      );
  };
  const { connectedProfiles, reconnectProfiles } = connectionGroups(profiles);
  const logoutButton = (profile: (typeof connectedProfiles)[number]) => (
    <LogoutButton
      label={`Đăng xuất ${profile.name || 'tài khoản này'} và đóng cuộc gọi Messenger trên máy này?`}
      logout={async () => {
        await invoke('logout_messenger', { id: null, slot: profile.slot });
        revision.current++;
        setProfiles((list) => list.filter((item) => item.slot !== profile.slot));
        setPersonalError(null);
      }}
    />
  );
  return (
    <div>
      <AccountManager
        service="messenger"
        title="Messenger cá nhân"
        hideToolbar
        prefix={
          <>
            <div className={ui.connectToolbar}>
              <strong>Tài khoản Facebook</strong>
              <button type="button" className={ui.btnPrimary} onClick={() => openPersonal()}>
                Thêm Messenger
              </button>
            </div>
            {connectedProfiles.map((profile) => (
              <AccountRow
                key={profile.slot}
                label={`Messenger cá nhân ${profile.name || profile.slot}`}
                avatar={<ConversationAvatar name={profile.name || 'Messenger'} image={profile.avatar} />}
                name={profile.name || 'Messenger cá nhân'}
                detail={
                  profile.connected
                    ? 'Hộp thư chung · Hồ sơ Trình duyệt Lumina Facebook riêng trên máy'
                    : 'Chưa đăng nhập'
                }
              >
                {(profile.id || profile.connected) && (
                  <AccountChatSettings
                    account={personalOwnerFor(profile.id, profile.slot)!}
                    name={profile.name || 'Messenger'}
                    messengerSlot={profile.slot}
                  >
                    {!profile.connected && <div className="border-t border-(--line) py-3">{logoutButton(profile)}</div>}
                  </AccountChatSettings>
                )}
                {profile.connected ? (
                  logoutButton(profile)
                ) : (
                  <button type="button" className={ui.btnSecondary} onClick={() => openPersonal(profile.slot)}>
                    Đăng nhập lại
                  </button>
                )}
              </AccountRow>
            ))}
            {reconnectProfiles.map((profile) => (
              <div key={profile.slot} className="my-3 flex flex-wrap items-center gap-3 text-sm text-(--muted)">
                <span>{profile.name || `Hồ sơ Facebook ${profile.slot}`} · Cần mở lại hoặc đăng nhập</span>
                <button type="button" className={ui.btnSecondary} onClick={() => openPersonal(profile.slot)}>
                  Đăng nhập lại
                </button>
              </div>
            ))}
            {!connectedProfiles.length && !reconnectProfiles.length && (
              <p className={note}>
                Chưa có tài khoản Messenger cá nhân. Mỗi tài khoản đăng nhập trong một cửa sổ Trình duyệt Lumina và hồ
                sơ riêng; sau khi đăng nhập Trình duyệt Lumina chạy nền để đọc tin. Tài khoản đã đăng nhập trong cửa sổ
                cũ của ứng dụng cần đăng nhập lại.
              </p>
            )}
          </>
        }
      >
        {personalError && (
          <p className={ui.settingsError} role="alert">
            {personalError}
          </p>
        )}
      </AccountManager>
    </div>
  );
}

function PageConnections({ standalone }: { standalone: boolean }) {
  const model = useMessenger();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => {
    void loadMessengerAccounts();
  }, []);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const close = () => setOpen(false);
  return (
    <section className="mb-6">
      {standalone && (
        <div className={ui.connectToolbar}>
          <button type="button" className={ui.btnPrimary} onClick={() => setOpen(true)}>
            Thêm tài khoản
          </button>
        </div>
      )}
      {standalone && model.accounts.length === 0 && (
        <div className={ui.connectEmpty}>
          <h2>Chưa có tài khoản</h2>
        </div>
      )}
      {model.accounts.map((account) => (
        <article className={ui.accountCard} key={account.id} aria-label={`Fanpage ${account.name}`}>
          <span className={ui.accountAvatar} aria-hidden="true">
            {Array.from(account.name)[0]?.toUpperCase() ?? 'M'}
          </span>
          <div className={ui.accountInfo}>
            <strong>{account.name}</strong>
            <span>
              <i className={model.invalid[account.id] ? ui.dotOff : ui.dotOn} aria-hidden="true" />
              {model.invalid[account.id] ? 'Token không hợp lệ hoặc đã hết hạn' : 'Đã kết nối qua Graph API'}
            </span>
            <small>Page ID {account.id}</small>
          </div>
          <AccountChatSettings account={'messenger:' + account.id} name={account.name} />
          {confirming === account.id ? (
            <span className="ml-auto flex gap-2">
              <button type="button" className={ui.btnSecondary} onClick={() => setConfirming(null)}>
                Hủy
              </button>
              <button
                type="button"
                className={ui.btnPrimary}
                onClick={() => {
                  setConfirming(null);
                  void forgetMessengerPage(account.id);
                }}
              >
                Xóa token
              </button>
            </span>
          ) : (
            <button type="button" className={ui.btnSecondary} onClick={() => setConfirming(account.id)}>
              Gỡ Fanpage
            </button>
          )}
        </article>
      ))}
      {model.error && (
        <p className={ui.settingsError} role="alert">
          {model.error}
        </p>
      )}
      {open && (
        <dialog
          ref={dialog}
          className={ui.dialog}
          aria-labelledby="messenger-dialog-title"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <h2 id="messenger-dialog-title">Kết nối Fanpage Messenger</h2>
          <MessengerConnectForm pageOnly onDone={close} onCancel={close} />
        </dialog>
      )}
    </section>
  );
}
