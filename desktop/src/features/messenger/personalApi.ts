import { messengerThreadPath } from '../../shared/cli-routes.ts';
import { appConfig } from '../../shared/config.ts';
import { invoke } from '@/shared/cliBridge';
import { isTauri } from '@tauri-apps/api/core';

// Client for the app's own loopback API (see messenger_api.rs). The token only lives in this module's memory.
type Endpoint = { url: string; token: string };
export type PersonalThread = {
  profile?: string;
  id: string;
  name: string;
  preview: string;
  ageSeconds: number;
  /** False when the chat list showed no time we could read. */ hasTime?: boolean;
  unread: boolean;
  replied?: boolean | null;
  firstRequest?: boolean;
  /** The window showed several people in this chat. */ group?: boolean;
  members?: number | null;
  selfUpdate?: { text: string; at: number } | null;
  hasAvatar: boolean;
  avatar?: string;
};
export type PersonalAccount = {
  slot: string;
  id?: string | null;
  name: string;
  hasAvatar: boolean;
  connected: boolean;
};
export type PersonalThreads = {
  account: { id?: string; slot?: string; name: string; hasAvatar: boolean; avatar?: string };
  threads: PersonalThread[];
};
export type PersonalMessage = {
  senderId?: string;
  reactionToken?: string;
  replyToken?: string;
  reactionIcons?: string;
  sender: string;
  text: string;
  image?: string;
  hasImage?: boolean;
  at: number;
  self: boolean;
};
export type PersonalChat = {
  pending?: boolean;
  account?: { id?: string | null; slot: string };
  thread: { id: string; name: string; preview?: string };
  messages: PersonalMessage[];
};

let endpoint: Promise<Endpoint> | null = null;
const ensureEndpoint = () =>
  (endpoint ??= invoke<{ url: string; token: string }>('messenger_api_start').catch((event) => {
    endpoint = null;
    throw event;
  }));

async function request<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
  if (!isTauri()) throw new Error('Cần chạy ứng dụng desktop.');
  const { url, token } = await ensureEndpoint();
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, {
      ...init,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch (error) {
    // The API may have been stopped from settings: start it again once.
    // A lost POST response can mean the message was already submitted.
    if (retried || init.method === 'POST') throw error;
    endpoint = null;
    return request<T>(path, init, true);
  }
  if (response.status === 401 && !retried) {
    endpoint = null;
    return request<T>(path, init, true);
  }
  return readResponse<T>(response);
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Lỗi ${response.status}`);
  return body as T;
}

// Every call names the account (slot id); a thread id only means something inside one account.
const query = (account: string, extra: Record<string, string> = {}) => `?${new URLSearchParams({ ...extra, account })}`;
const routes = appConfig.routes;

export const fetchPersonalAccounts = () =>
  request<{ accounts: PersonalAccount[] }>(routes.messengerAccounts).then((record) => record.accounts);
export type PersonalSyncStatus = { running: boolean; done: number; total: number };
export const startPersonalSync = (account: string) =>
  request<{ accepted: boolean; total: number }>(`${routes.messengerSync}${query(account)}`, { method: 'POST' });
export const personalSyncStatus = (account: string) =>
  request<PersonalSyncStatus>(`${routes.messengerSync}${query(account)}`);
export const fetchPersonalThreads = (account: string, avatars: boolean) =>
  request<PersonalThreads>(`${routes.messengerThreads}${query(account, avatars ? { avatars: '1' } : {})}`);
export const fetchPersonalMessages = (account: string, id: string, activate = true) =>
  request<PersonalChat>(
    `${messengerThreadPath('messengerMessages', id)}${query(account, activate ? {} : { passive: '1' })}`,
  );
export const sendPersonalMessage = (account: string, id: string, text: string, typing = false, reply?: string) =>
  request<{ accepted: boolean }>(`${messengerThreadPath('messengerMessages', id)}${query(account)}`, {
    method: 'POST',
    body: JSON.stringify({ text, typing, ...(reply ? { reply } : {}) }),
  });

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Không đọc được tệp.'));
    reader.readAsDataURL(file);
  });
export const uploadPersonalFile = async (account: string, id: string, file: File) =>
  request<{ accepted: boolean }>(`${messengerThreadPath('messengerFiles', id)}${query(account)}`, {
    method: 'POST',
    body: JSON.stringify({ name: file.name, data: await toBase64(file) }),
  });
