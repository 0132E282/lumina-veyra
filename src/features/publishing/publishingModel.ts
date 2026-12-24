export type Destination = 'profile' | 'group' | 'page' | 'linkedin';
export type Draft = { id: string; text: string; destination: Destination; status: string };
export type DestinationInfo = {
  id: Destination;
  title: string;
  badge: string;
  hint: string;
  limit: number;
  service: string;
  serviceLabel: string;
  url: string;
};
// Giới hạn ký tự do nền tảng công bố: Facebook 63.206 ký tự cho bài viết, LinkedIn 3.000 ký tự cho bài đăng.
export const destinations: DestinationInfo[] = [
  {
    id: 'profile',
    title: 'Facebook cá nhân',
    badge: 'f',
    hint: 'Sao chép nội dung rồi đăng thủ công trên trang cá nhân.',
    limit: 63206,
    service: 'facebook',
    serviceLabel: 'Facebook',
    url: 'https://www.facebook.com/',
  },
  {
    id: 'group',
    title: 'Nhóm Facebook',
    badge: 'f',
    hint: 'Sao chép nội dung rồi đăng thủ công trong nhóm.',
    limit: 63206,
    service: 'facebook_groups',
    serviceLabel: 'Facebook',
    url: 'https://www.facebook.com/groups/',
  },
  {
    id: 'page',
    title: 'Facebook Page',
    badge: 'f',
    hint: 'Đăng bài văn bản trực tiếp qua API của Page.',
    limit: 63206,
    service: 'facebook',
    serviceLabel: 'Facebook',
    url: 'https://www.facebook.com/',
  },
  {
    id: 'linkedin',
    title: 'LinkedIn',
    badge: 'in',
    hint: 'Sao chép nội dung rồi đăng thủ công trên LinkedIn.',
    limit: 3000,
    service: 'linkedin',
    serviceLabel: 'LinkedIn',
    url: 'https://www.linkedin.com/feed/',
  },
];
const [fallbackInfo] = destinations;
export const infoOf = (id: Destination): DestinationInfo =>
  destinations.find((item) => item.id === id) ?? fallbackInfo!;
export const newDraft = (): Draft => ({
  id: crypto.randomUUID(),
  text: '',
  destination: 'profile',
  status: 'Bản nháp',
});
export const formatCount = (value: number) => value.toLocaleString('vi-VN');
