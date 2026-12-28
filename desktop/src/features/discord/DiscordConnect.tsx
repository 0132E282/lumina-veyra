import { confirmDialog } from '@/shared/confirm';
import { ui } from '@/components/ui';
import {
  forgetDiscord,
  loadDiscordAccounts,
  openDiscordPersonal,
  syncPersonalAccounts,
  useDiscord,
} from '@/features/discord/Discord';
import { AccountChatSettings } from '@/features/inbox/AccountChatSettings';
import { AccountRow } from '@/features/settings/AccountManager';
import { LogoutButton } from '@/features/settings/LogoutButton';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@/features/ai/cliBridge';
import { useEffect, useState } from 'react';

// Settings page for Discord. Source: the native layer lists every account window and whether it is signed in; Lumina keeps nothing else per account.
export function DiscordConnect() {
  const { slots, error } = useDiscord();
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    void loadDiscordAccounts();
    void syncPersonalAccounts();
    const refresh = () => {
      void syncPersonalAccounts();
    };
    window.addEventListener('focus', refresh);
    const off = listen<{ message?: string }>('discord-personal-error', ({ payload }) =>
      setActionError(payload?.message ?? 'Không đăng nhập được tài khoản Discord.'),
    );
    return () => {
      window.removeEventListener('focus', refresh);
      void off.then((stop) => stop());
    };
  }, []);
  // Without a slot a new account is added (or the one still waiting for its login is shown again).
  const openWindow = (slot?: string) => {
    setActionError('');
    openDiscordPersonal(slot)
      .then(() => syncPersonalAccounts())
      .catch((failure) =>
        setActionError(failure instanceof Error ? failure.message : 'Không mở được Trình duyệt Lumina cho Discord.'),
      );
  };
  return (
    <>
      <div className={ui.connectToolbar}>
        <strong>Tài khoản Discord cá nhân</strong>
        <button type="button" className={ui.btnPrimary} disabled={!isTauri()} onClick={() => openWindow()}>
          Thêm tài khoản
        </button>
      </div>
      {slots.map((slot) => (
        <AccountRow
          key={slot.slot}
          label={`Discord cá nhân ${slot.name || slot.slot}`}
          icon="discord.svg"
          name={slot.name || 'Discord cá nhân'}
          detail={
            slot.connected
              ? 'Hộp thư chung · Hồ sơ Trình duyệt Lumina Discord riêng trên máy'
              : 'Chưa đăng nhập hoặc phiên đã hết hạn'
          }
        >
          {slot.connected && (
            <AccountChatSettings account={'discord:personal:' + slot.slot} name={slot.name || 'Discord'} />
          )}
          {!slot.connected && (
            <button type="button" className={ui.btnSecondary} onClick={() => openWindow(slot.slot)}>
              Đăng nhập lại bằng Trình duyệt Lumina
            </button>
          )}
          {slot.connected ? (
            <LogoutButton
              label={`Đăng xuất ${slot.name || 'tài khoản này'} khỏi Lumina? Phiên đăng nhập của riêng tài khoản này sẽ bị xóa.`}
              logout={() => forgetDiscord(slot.slot)}
            />
          ) : (
            <button
              type="button"
              className={ui.btnSecondary}
              onClick={async () => {
                if (await confirmDialog('Gỡ tài khoản này khỏi danh sách và xóa phiên đã lưu của nó?'))
                  void forgetDiscord(slot.slot);
              }}
            >
              Gỡ
            </button>
          )}
        </AccountRow>
      ))}
      {!slots.length && (
        <div className={ui.connectEmpty}>
          <h2>Chưa có tài khoản</h2>
          <p>
            {isTauri()
              ? 'Mỗi tài khoản đăng nhập trong một cửa sổ Trình duyệt Lumina (discord.com) và hồ sơ riêng, sau đó Trình duyệt Lumina chạy nền. Lumina đọc tin nhắn trực tiếp, nhóm chat và gửi văn bản một dòng.'
              : 'Mở ứng dụng desktop để quản lý tài khoản Discord.'}
          </p>
        </div>
      )}
      {(actionError || error) && (
        <p className={ui.settingsError} role="alert">
          {actionError || error}
        </p>
      )}
    </>
  );
}
