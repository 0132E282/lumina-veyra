// Cách liệt kê, đăng nhập và đăng xuất tài khoản của trợ lý ở từng mạng, dùng lại lệnh sẵn có của kênh.
import { googleAccess } from '@/features/chat/google-intent';
import { forgetDiscord } from '@/features/discord/Discord';
import { PersonalLoginCard } from '@/features/inbox/PersonalLoginCard';
import { LinkedInConnectForm } from '@/features/linkedin/LinkedInConnectForm';
import { forgetLinkedIn } from '@/features/linkedin/LinkedIn';
import { forgetMessengerPage } from '@/features/messenger/Messenger';
import { MessengerConnectForm } from '@/features/messenger/MessengerConnectForm';
import { personalOwnerFor } from '@/features/messenger/helpers.mjs';
import { forgetTelegram } from '@/features/telegram/Telegram';
import { TelegramConnect } from '@/features/telegram/TelegramConnect';
import { loadAccounts, ZaloConnect } from '@/features/zalo/Zalo';
import { invoke as zaloInvoke } from '@/features/zalo/transport';
import { invoke } from '@/shared/cliBridge';
import type { ReactNode } from 'react';
import { disconnectGoogle, listGoogleAccounts } from './google-api';
import { accessLabels } from './GoogleWorkspaceAccounts';
import type { SocialId } from './social-networks';

/** `id` là mã mà lệnh đăng xuất của kênh cần; `key` là khóa quyền AI. */
export type NetworkAccount = {
  key: string;
  id: string;
  name: string;
  detail?: string;
  reconnect?: boolean;
  /** Chỉ tài khoản Google: phạm vi đã cấp, để hiện các dịch vụ bật thêm. */
  scopes?: string[];
  fullAccess?: boolean;
};
export type Network = {
  list: () => Promise<NetworkAccount[]>;
  logout: (id: string) => Promise<void>;
  /** Giao diện đăng nhập tài khoản mới. Google đăng nhập thẳng nên không có. */
  login?: (onClose: () => void) => ReactNode;
  /** Kênh chat mà quyền “Đọc và nhắn tin” có hiệu lực thật. */
  grant?: boolean;
  note?: string;
};

type Profile = { slot: string; id?: string | null; name?: string; connected: boolean };
type Named = { id: string; name?: string | null };

const named = (prefix: string, rows: Named[]) =>
  rows.map((row) => ({ key: prefix + row.id, id: row.id, name: row.name || row.id }));

async function profiles(command: string, key: (profile: Profile) => string, fallback: string) {
  const rows = await invoke<Profile[]>(command);
  return rows
    .filter((profile) => profile.connected)
    .map((profile) => ({ key: key(profile), id: profile.slot, name: profile.name || fallback }));
}

async function forgetZalo(account: string) {
  const running = await zaloInvoke<boolean>('zalo_forget_session', { account });
  if (running) await zaloInvoke('zalo_stop', { account });
  await loadAccounts();
}

async function googleRows() {
  return (await listGoogleAccounts()).map((account) => ({
    key: account.email,
    id: account.sub,
    name: account.email,
    detail: accessLabels[googleAccess(account)],
    reconnect: googleAccess(account) === 'reconnect',
    scopes: account.scopes,
    fullAccess: account.fullAccess,
  }));
}

export const networks: Partial<Record<SocialId, Network>> = {
  workspace: { list: googleRows, logout: disconnectGoogle },
  zalo: {
    grant: true,
    list: async () => named('zalo:', await zaloInvoke<Named[]>('zalo_accounts')),
    logout: forgetZalo,
    login: (onClose) => <ZaloConnect startOpen onClosed={onClose} />,
  },
  messenger: {
    grant: true,
    list: () =>
      profiles(
        'messenger_personal_accounts',
        (profile) => personalOwnerFor(profile.id, profile.slot)!,
        'Messenger cá nhân',
      ),
    logout: (slot) => invoke('logout_messenger', { id: null, slot }),
    login: (onClose) => <PersonalLoginCard service="messenger" onClose={onClose} />,
  },
  page: {
    grant: true,
    list: async () => named('messenger:', await invoke<Named[]>('messenger_accounts')),
    logout: forgetMessengerPage,
    login: (onClose) => <MessengerConnectForm pageOnly onDone={onClose} onCancel={onClose} />,
  },
  discord: {
    grant: true,
    list: () => profiles('discord_personal_accounts', (profile) => 'discord:' + profile.slot, 'Discord cá nhân'),
    logout: forgetDiscord,
    login: (onClose) => <PersonalLoginCard service="discord" onClose={onClose} />,
  },
  linkedin: {
    grant: true,
    list: async () => named('linkedin:', await invoke<Named[]>('linkedin_accounts')),
    logout: forgetLinkedIn,
    login: (onClose) => <LinkedInConnectForm onDone={onClose} onCancel={onClose} />,
  },
  telegram: {
    // Đăng nhập Telegram dùng “slot” làm mã tài khoản.
    list: async () =>
      (await invoke<{ slot: string; name: string }[]>('telegram_accounts')).map(({ slot, name }) => ({
        key: 'telegram:' + slot,
        id: slot,
        name,
      })),
    logout: forgetTelegram,
    login: (onClose) => <TelegramConnect mode="add" onCancel={onClose} />,
    note: 'Trợ lý đọc được, chưa tự gửi được',
  },
};
