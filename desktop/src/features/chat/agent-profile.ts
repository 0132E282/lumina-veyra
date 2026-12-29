// Tên, ảnh và tính cách của trợ lý AI do người dùng đặt. Chỉ lưu trên máy này.
import { useSyncExternalStore } from 'react';

export const LENGTHS = { '': 'Tự điều chỉnh', short: 'Ngắn gọn', detail: 'Chi tiết' };
export const LANGUAGES = { '': 'Theo câu hỏi', vi: 'Tiếng Việt', en: 'Tiếng Anh' };
export type AgentProfile = {
  name: string;
  avatar: string;
  persona: string;
  greeting: string;
  call: string;
  length: keyof typeof LENGTHS;
  language: keyof typeof LANGUAGES;
  about: string;
  /** Số điện thoại người dùng cấp cho trợ lý để điền form đăng ký. */
  phone: string;
  /** Giọng đọc của máy (voiceURI); trống là giọng mặc định. */
  voice: string;
  rate: number;
};
const KEY = 'lumina.agent';
const CHANGED = 'lumina-agent';
export const DEFAULT_AGENT: AgentProfile = {
  name: 'Lumina',
  avatar: '/logo.svg',
  persona: '',
  greeting: 'Bạn muốn làm gì hôm nay?',
  call: '',
  length: '',
  language: '',
  about: '',
  phone: '',
  voice: '',
  rate: 1,
};

export function parseAgent(raw: string | null): AgentProfile {
  let value: Partial<Record<keyof AgentProfile, unknown>> = {};
  try {
    value = JSON.parse(raw ?? '{}') ?? {};
  } catch {
    /* Dữ liệu hỏng thì dùng mặc định. */
  }
  const read = (field: unknown, limit: number) => (typeof field === 'string' ? field.trim().slice(0, limit) : '');
  const avatar = typeof value.avatar === 'string' && value.avatar.startsWith('data:image/') ? value.avatar : '';
  return {
    name: read(value.name, 40) || DEFAULT_AGENT.name,
    avatar: avatar || DEFAULT_AGENT.avatar,
    persona: read(value.persona, 1000),
    greeting: read(value.greeting, 80) || DEFAULT_AGENT.greeting,
    call: read(value.call, 40),
    length: Object.hasOwn(LENGTHS, String(value.length)) ? (value.length as AgentProfile['length']) : '',
    language: Object.hasOwn(LANGUAGES, String(value.language)) ? (value.language as AgentProfile['language']) : '',
    about: read(value.about, 1000),
    phone: read(value.phone, 20),
    voice: read(value.voice, 200),
    rate: typeof value.rate === 'number' && value.rate >= 0.5 && value.rate <= 2 ? value.rate : 1,
  };
}

let cached: { raw: string | null; profile: AgentProfile } | null = null;
export function agentProfile(): AgentProfile {
  const raw = localStorage.getItem(KEY);
  if (cached?.raw !== raw) cached = { raw, profile: parseAgent(raw) };
  return cached.profile;
}

export function saveAgent(profile: AgentProfile) {
  localStorage.setItem(KEY, JSON.stringify(profile));
  window.dispatchEvent(new Event(CHANGED));
}

function watch(changed: () => void) {
  window.addEventListener(CHANGED, changed);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener('storage', changed);
  };
}
export const useAgentProfile = () => useSyncExternalStore(watch, agentProfile);

/** Đọc một đoạn bằng giọng và tốc độ đã chọn. */
export function speech(text: string, { voice, rate }: Pick<AgentProfile, 'voice' | 'rate'>) {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'vi-VN';
  utterance.rate = rate;
  const picked = window.speechSynthesis.getVoices().find((item) => item.voiceURI === voice);
  if (picked) {
    utterance.voice = picked;
    utterance.lang = picked.lang;
  }
  return utterance;
}

/** Phần dặn kèm câu hỏi trong chat: tên, tính cách, cách trả lời và đôi điều về người dùng. */
export function personaNote({ name, persona, call, length, language, about }: AgentProfile) {
  const notes = [
    name !== DEFAULT_AGENT.name && `Tên của bạn là ${name}.`,
    persona && `Tính cách: ${persona}`,
    call && `Gọi người dùng là “${call}”.`,
    length === 'short' && 'Trả lời ngắn gọn.',
    length === 'detail' && 'Trả lời chi tiết.',
    language && `Luôn trả lời bằng ${LANGUAGES[language]}.`,
    about && `Về người dùng: ${about}`,
  ].filter(Boolean);
  return notes.length ? `\n\n(${notes.join(' ')})` : '';
}
