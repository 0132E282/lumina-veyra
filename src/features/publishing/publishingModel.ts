export type Destination = 'profile' | 'group' | 'page' | 'linkedin';
export type Draft = { id: string; text: string; destination: Destination; status: string; images: File[]; videos: File[]; profileSlot: string; groupSlot: string; groupEnabled?: boolean; groupSelectedIds?: string[]; pageId: string; linkedinId: string; pagePublishMode?: 'now' | 'scheduled'; pageScheduledTime?: string };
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
    title: 'Facebook',
    badge: 'f',
    hint: 'Đăng bài cá nhân dùng phiên Lumina của tài khoản đã chọn và sẽ dừng nếu không xác minh được danh tính.',
    limit: 63206,
    service: 'facebook',
    serviceLabel: 'Facebook',
    url: 'https://www.facebook.com/',
  },
  {
    id: 'group',
    title: 'Nhóm Facebook',
    badge: 'f',
    hint: 'Chưa hỗ trợ đăng trực tiếp vào nhóm; hãy đăng thủ công trên Facebook.',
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
    hint: 'Chưa hỗ trợ đăng trực tiếp lên LinkedIn; hãy đăng thủ công trên LinkedIn.',
    limit: 3000,
    service: 'linkedin',
    serviceLabel: 'LinkedIn',
    url: 'https://www.linkedin.com/feed/',
  },
];
const [fallbackInfo] = destinations;
export const infoOf = (id: Destination): DestinationInfo =>
  destinations.find((item) => item.id === (id === 'group' ? 'profile' : id)) ?? fallbackInfo!;
export const newDraft = (): Draft => ({
  id: crypto.randomUUID(),
  text: '',
  destination: 'profile',
  status: 'Bản nháp',
  images: [],
  videos: [],
  profileSlot: '',
  groupSlot: '',
  pageId: '',
  linkedinId: '',
});
export const formatCount = (value: number) => value.toLocaleString('vi-VN');
