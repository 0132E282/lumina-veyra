import { useSyncExternalStore } from 'react';
import { emptyModel, learn, suggestNext, type NextWordModel } from './next-word.ts';

// Dữ liệu riêng của Lumina, chỉ lưu trên máy này (localStorage); không gửi đi, không lưu nguyên văn tin.
const DATA_KEY = 'lumina.nextword.v1';
const SETTING_KEY = 'lumina.nextword.enabled.v1';
const EVENT = 'lumina-nextword';

let model: NextWordModel | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function storage(): Storage | null {
  try {
    return !('localStorage' in globalThis) ? null : localStorage;
  } catch {
    return null;
  }
}

function load(): NextWordModel {
  if (model) return model;
  model = emptyModel();
  try {
    const raw = storage()?.getItem(DATA_KEY);
    const data = raw ? (JSON.parse(raw) as Partial<NextWordModel>) : null;
    if (data?.bi && data.uni) {
      model = { bi: data.bi, uni: data.uni, pairs: 0, words: Object.keys(data.uni).length };
      for (const nexts of Object.values(model.bi)) model.pairs += Object.keys(nexts).length;
    }
  } catch {
    // Dữ liệu hỏng thì học lại từ đầu.
  }
  return model;
}

function save() {
  if (saveTimer != null) clearTimeout(saveTimer);
  saveTimer = null;
  if (!model) return;
  try {
    storage()?.setItem(DATA_KEY, JSON.stringify({ bi: model.bi, uni: model.uni }));
  } catch {
    // Hết dung lượng: bỏ qua, mô hình trong bộ nhớ vẫn dùng được.
  }
}

export function nextWordEnabled(): boolean {
  return storage()?.getItem(SETTING_KEY) !== 'off';
}

export function setNextWordEnabled(on: boolean) {
  storage()?.setItem(SETTING_KEY, on ? 'on' : 'off');
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(listener: () => void) {
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useNextWordEnabled() {
  return useSyncExternalStore(subscribe, nextWordEnabled, () => true);
}

/** Học từ một tin người dùng vừa gửi. */
export function learnSentText(text: string) {
  if (!nextWordEnabled()) return;
  if (learn(load(), text)) {
    if (saveTimer != null) clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 1500);
  }
}

export function suggestNextWord(textBeforeCaret: string): string | null {
  if (!nextWordEnabled()) return null;
  return suggestNext(load(), textBeforeCaret);
}

export function clearNextWordData() {
  model = emptyModel();
  if (saveTimer != null) clearTimeout(saveTimer);
  saveTimer = null;
  storage()?.removeItem(DATA_KEY);
  window.dispatchEvent(new Event(EVENT));
}
