// Dùng chung cho mọi hành động: trạng thái đã chạy, báo cáo, quyền, gửi tin.
import { invoke } from '@/shared/cliBridge';
import { askModel } from '@/features/agent/suggestReplies';
import { canWrite } from '@/features/inbox/AccountChatSettings';
import { sourceSnapshot, type Source } from '@/features/inbox/ai-sources';
import { threadGrant } from '@/features/inbox/ai-thread-grant';
import { threadReadOnlyValue } from '@/features/inbox/read-only';
import { canRead } from '../ai-read';
import { loadWork, WORK_KEY, type Task } from '../work';

/** Chưa chạy được vì thiếu kết nối hoặc quyền: chưa gọi AI nên cứ thử lại. */
export class Waiting extends Error {}
/** Đã soạn xong nhưng tin chưa đi: thử lại, tính vào số lần tối đa. */
export class NotSent extends Waiting {}

export const SENT_KEY = 'lumina.work.sent';
export const REPORT_KEY = 'lumina.work.report';
export const REPORT_EVENT = 'lumina-work-report';

export const read = (key: string): Record<string, string> => JSON.parse(localStorage.getItem(key) ?? '{}');
const write = (key: string, id: string, value: string) =>
  localStorage.setItem(key, JSON.stringify({ ...read(key), [id]: value }));
export const markSent = (id: string, value: string) => write(SENT_KEY, id, value);
export const remember = (id: string, value: string) => write('lumina.work.history', id, value);
export const reports = () => read(REPORT_KEY);
export function report(id: string, text: string) {
  // Thử lại mỗi 30 giây mà lý do không đổi thì không ghi và vẽ lại.
  if (read(REPORT_KEY)[id]?.endsWith('\n' + text.slice(0, 4000))) return false;
  write(REPORT_KEY, id, `${new Date().toLocaleString('vi-VN')}\n${text.slice(0, 4000)}`);
  window.dispatchEvent(new Event(REPORT_EVENT));
  return true;
}

export const notify = (eventId: string, text: string) =>
  invoke('notifications_message', { accountId: 'schedule', eventId, sender: 'AI đảm nhận', text }).catch(() => {});

/** Dấu của một tin: id của Messenger cá nhân chỉ là vị trí trong danh sách nên không dùng được. */
export const stamp = (last: NonNullable<Source['last']>) => `${last.at}|${last.text}`;

/** Đọc lại ngay trước khi gửi: việc đã xóa hoặc tắt thì thôi. */
export function stillOn(id: string) {
  if (!loadWork(localStorage, WORK_KEY).tasks.some((task) => task.id === id && !task.done))
    throw new Waiting('Việc đã bị tắt hoặc xóa nên không gửi.');
}

/** Tin đã xử lý, hoặc cũ hơn tin đã xử lý (kênh tải lại lịch sử) thì bỏ, để không lặp. */
export const handled = (mark = '', last: NonNullable<Source['last']>) =>
  !!mark && (mark === stamp(last) || last.at < Number(mark.split('|')[0]));

export const findSource = (id: string) => sourceSnapshot()?.().find((row) => row.id === id);

/** Lý do AI không được đọc và gửi ở hội thoại này; không có thì được. */
export function sendBlocked(source: Source): string | null {
  const scope = JSON.stringify([source.accountKey, source.threadKey]);
  const need = `Tài khoản “${source.owner}” cần bật “Đọc và nhắn tin” (Cài đặt → Kết nối → Cài đặt của tài khoản), hoặc đặt riêng cho hội thoại “${source.name}”.`;
  if (!canRead(localStorage, source)) return `AI chưa được đọc “${source.name}”. ${need}`;
  if (threadReadOnlyValue(localStorage, scope)) return `“${source.name}” đang đặt chỉ đọc. ${need}`;
  let own: { inherited?: boolean; paused?: boolean; auto?: boolean; model?: string } | null = null;
  try {
    own = JSON.parse(localStorage.getItem('veyra.chat.ai.v1.' + scope) ?? 'null');
  } catch {
    return `Không đọc được cài đặt AI của “${source.name}”.`;
  }
  if (own && !own.inherited && 'model' in own && (own.paused || !own.auto))
    return `“${source.name}” đang chỉ cho đọc. ${need}`;
  if (!threadGrant(localStorage, scope) && !canWrite(source.accountKey, true)) return `Hiện chỉ được đọc. ${need}`;
  return null;
}

export const ask = async (lines: string[]) => (await askModel(lines.join('\n'), new AbortController().signal)).trim();
export const today = () =>
  new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });

export function target(id: string, name: string): Source & { sendAuto: NonNullable<Source['sendAuto']> } {
  const source = findSource(id);
  if (!source?.sendAuto) throw new Waiting(`Chưa gửi được: hãy kết nối và chọn tài khoản của “${name}” trong Hộp thư.`);
  const blocked = sendBlocked(source);
  if (blocked) throw new Waiting(blocked);
  return source as Source & { sendAuto: NonNullable<Source['sendAuto']> };
}

export async function deliver(to: string, task: Task, name: string, text: string) {
  stillOn(task.id);
  // Kiểm tra lại quyền sau khi AI soạn xong.
  const source = target(to, name);
  const sent = await source.sendAuto(text).catch((error: Error) => {
    throw error.name === 'NotSent' ? new NotSent(error.message) : error;
  });
  if (!sent) throw new Error('Kênh không xác nhận đã gửi. App không tự gửi lại.');
  report(task.id, `Đã gửi cho ${source.name}: ${text}`);
  await notify(`${task.id}:${Date.now()}`, `Đã gửi cho ${source.name}: ${text.slice(0, 300)}`);
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
export const matches = (text: string, part: string) => fold(text).includes(fold(part));
