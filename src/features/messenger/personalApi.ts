import { invoke, isTauri } from '@tauri-apps/api/core';

// Client for the app's own loopback API (see messenger_api.rs). The token only lives in this module's memory.
type Endpoint = { url: string; token: string };
export type PersonalThread = { profile?: string; id: string; name: string; preview: string; ageSeconds: number; /** False when the chat list showed no time we could read. */ hasTime?: boolean; unread: boolean; replied?: boolean | null; firstRequest?: boolean; selfUpdate?: { text: string; at: number } | null; hasAvatar: boolean; avatar?: string };
export type PersonalThreads = { account: { id?: string; name: string; hasAvatar: boolean; avatar?: string }; threads: PersonalThread[] };
export type PersonalMessage = { senderId?: string; reactionToken?: string; reactionIcons?: string; sender: string; text: string; image?: string; hasImage?: boolean; at: number; self: boolean };
export type PersonalChat = { pending?: boolean; thread: { id: string; name: string; preview?: string }; messages: PersonalMessage[] };

let endpoint: Promise<Endpoint> | null = null;
const ensureEndpoint = () => (endpoint ??= invoke<{ url: string; token: string }>('messenger_api_start').catch((e) => { endpoint = null; throw e; }));

async function request<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
  if (!isTauri()) throw new Error('Cần chạy ứng dụng desktop.');
  const { url, token } = await ensureEndpoint();
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  } catch (e) {
    // The API may have been stopped from settings: start it again once.
    // A lost POST response can mean the message was already submitted.
    if (retried || init.method === 'POST') throw e;
    endpoint = null;
    return request<T>(path, init, true);
  }
  if (response.status === 401 && !retried) { endpoint = null; return request<T>(path, init, true); }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Lỗi ${response.status}`);
  return body as T;
}

export const fetchPersonalThreads = (avatars: boolean) => request<PersonalThreads>(`/v1/messenger/personal/threads${avatars ? '?avatars=1' : ''}`);
export const fetchPersonalMessages = (id: string, activate = true) => request<PersonalChat>(`/v1/messenger/personal/threads/${encodeURIComponent(id)}/messages${activate ? '' : '?passive=1'}`);
export const sendPersonalMessage = (id: string, text: string, typing = false) => request<{ accepted: boolean }>(`/v1/messenger/personal/threads/${encodeURIComponent(id)}/messages`, { method: 'POST', body: JSON.stringify({ text, typing }) });

const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(new Error('Không đọc được tệp.'));
  reader.readAsDataURL(file);
});
export const uploadPersonalFile = async (id: string, file: File) => request<{ accepted: boolean }>(`/v1/messenger/personal/threads/${encodeURIComponent(id)}/files`, { method: 'POST', body: JSON.stringify({ name: file.name, data: await toBase64(file) }) });

export type PersonalSync = { running: boolean; done: number; total: number };
export const startPersonalSync = () => request<{ accepted: boolean; total: number }>('/v1/messenger/personal/sync', { method: 'POST' });
export const fetchPersonalSync = () => request<PersonalSync>('/v1/messenger/personal/sync');
export const callPersonal = (id: string, kind: 'voice' | 'video') => request<{ accepted: boolean }>(`/v1/messenger/personal/threads/${encodeURIComponent(id)}/call`, { method: 'POST', body: JSON.stringify({ kind }) });
