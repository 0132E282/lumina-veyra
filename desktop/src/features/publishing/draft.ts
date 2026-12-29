import { appConfig } from '../../shared/config.ts';
export type ProfilePick = { slot: string; owner: string };
export type Draft = {
  id: string; text: string; status: string; images: File[]; videos: File[];
  /** Nơi đăng đã chọn, mỗi nơi gắn với đúng tài khoản hoặc Page. */
  pageIds: string[]; profiles: ProfilePick[];
  groups: boolean; groupSlot: string; groupSelectedIds?: string[];
  linkedin: boolean;
  x: boolean;
  scheduleTime: string;
};
// Giới hạn ký tự do nền tảng công bố: Facebook 63.206 ký tự cho bài viết, LinkedIn 3.000 ký tự cho bài đăng.
export const FACEBOOK_LIMIT = appConfig.publishing.facebookPostUtf16;
export const LINKEDIN_LIMIT = appConfig.publishing.linkedInPostChars;
// X: tài khoản thường được 280 ký tự; tài khoản trả phí được nhiều hơn nên chỉ nhắc, không chặn.
export const X_LIMIT = 280;
export const characterLimit = (draft: Draft) => (draft.linkedin ? LINKEDIN_LIMIT : FACEBOOK_LIMIT);
export const newDraft = (): Draft => ({
  id: crypto.randomUUID(),
  text: '',
  status: 'Bản nháp',
  images: [],
  videos: [],
  pageIds: [],
  profiles: [],
  groups: false,
  groupSlot: '',
  linkedin: false,
  x: false,
  scheduleTime: '',
});
export const destinationSummary = (draft: Draft) => [
  draft.pageIds.length && `Facebook Page (${draft.pageIds.length})`,
  draft.profiles.length && `Facebook cá nhân (${draft.profiles.length})`,
  draft.groups && 'Nhóm Facebook',
  draft.linkedin && 'LinkedIn',
  draft.x && 'X',
].filter(Boolean).join(', ') || 'Chưa chọn nơi đăng';
export const formatCount = (value: number) => value.toLocaleString('vi-VN');

export const padTwoDigits = (value: number) => String(value).padStart(2, '0');
/** Cùng định dạng `YYYY-MM-DDTHH:mm` mà bản nháp lưu. */
export const toLocalInputValue = (date: Date) =>
  `${date.getFullYear()}-${padTwoDigits(date.getMonth() + 1)}-${padTwoDigits(date.getDate())}T${padTwoDigits(date.getHours())}:${padTwoDigits(date.getMinutes())}`;
const matchesLocalTime = (date: Date, input: string) => toLocalInputValue(date) === input;

/** Giờ trên đồng hồ máy, hoặc null nếu giờ đó không tồn tại hay xuất hiện hai lần do đổi múi giờ. */
export function parseLocalTime(input: string): Date | null {
  const date = new Date(input);
  if (!input || !Number.isFinite(date.getTime()) || !matchesLocalTime(date, input)) return null;
  const ambiguous = [-120, -90, -60, -30, 30, 60, 90, 120].some((minutes) =>
    matchesLocalTime(new Date(date.getTime() + minutes * 60_000), input));
  return ambiguous ? null : date;
}
