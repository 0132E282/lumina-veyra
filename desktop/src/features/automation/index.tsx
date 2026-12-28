import { ui } from '@/components/ui';
import { fold } from '@/features/inbox/search-text';
import { Icon, type IconName } from '@/components/Icon';
import { useEffect, useRef, useState, type PointerEvent } from 'react';

type NodeKind =
  | 'manual'
  | 'search'
  | 'choose'
  | 'resume'
  | 'prepare'
  | 'review'
  | 'facebook'
  | 'mail'
  | 'zalo'
  | 'report'
  | 'inbox'
  | 'contacts'
  | 'jobs'
  | 'content'
  | 'calendar'
  | 'sendMessage'
  | 'readInbox'
  | 'sendEmail'
  | 'findContact'
  | 'createContact'
  | 'updateContact'
  | 'generateContent'
  | 'publishContent'
  | 'createCalendarEvent'
  | 'generateReport'
  | 'searchInbox'
  | 'pinConversation'
  | 'markConversationRead'
  | 'hideConversation'
  | 'labelConversation'
  | 'sendAttachment'
  | 'reactDiscordMessage'
  | 'editDiscordMessage'
  | 'deleteDiscordMessage'
  | 'createDraft'
  | 'updateDraft'
  | 'deleteDraft'
  | 'publishFacebookPage'
  | 'scheduleFacebookPagePost'
  | 'createReminder'
  | 'deleteReminder'
  | 'searchFacebookGroups'
  | 'findDriveFile'
  | 'readDriveFile'
  | 'uploadDriveFile'
  | 'createDriveFolder'
  | 'messageReceived'
  | 'checkFacebookComments'
  | 'replyFacebookComment'
  | 'scheduleTrigger'
  | 'appEventTrigger'
  | 'newFacebookComment';
type Point = { x: number; y: number };
type ReferenceFile = { name: string; type: string; size: number; lastModified: number };
type TriggerSource = 'manual' | 'schedule' | 'appEvent';
const triggerKinds: NodeKind[] = [
  'manual',
  'scheduleTrigger',
  'appEventTrigger',
  'messageReceived',
  'newFacebookComment',
];
const isTriggerKind = (kind: NodeKind) => triggerKinds.includes(kind);
type FlowNode = Point & {
  id: string;
  kind: NodeKind;
  title: string;
  details: string;
  sourceUrl?: string;
  referenceFile?: ReferenceFile;
  triggerSource?: TriggerSource;
  triggerCondition?: string;
};
type FlowEdge = { id: string; from: string; to: string };
type Workflow = { id: string; name: string; nodes: FlowNode[]; edges: FlowEdge[] };
type View = Point & { zoom: number };
type ActivePointer = { id: number; startClient: Point; startPosition: Point; nodeId: string | null };

const STORAGE_KEY = 'lumina.automations.v1';
const JOB_WORKFLOW_MIGRATION_KEY = 'lumina.automations.remove-job-workflow.v2';
const CANVAS_WIDTH = 2200;
const CANVAS_HEIGHT = 1100;
const NODE_WIDTH = 300;
const NODE_HEIGHT = 136;
const kinds: NodeKind[] = [
  'manual',
  'search',
  'choose',
  'resume',
  'prepare',
  'review',
  'facebook',
  'mail',
  'zalo',
  'report',
  'inbox',
  'contacts',
  'jobs',
  'content',
  'calendar',
  'sendMessage',
  'readInbox',
  'sendEmail',
  'findContact',
  'createContact',
  'updateContact',
  'generateContent',
  'publishContent',
  'createCalendarEvent',
  'generateReport',
  'searchInbox',
  'pinConversation',
  'markConversationRead',
  'hideConversation',
  'labelConversation',
  'sendAttachment',
  'reactDiscordMessage',
  'editDiscordMessage',
  'deleteDiscordMessage',
  'createDraft',
  'updateDraft',
  'deleteDraft',
  'publishFacebookPage',
  'scheduleFacebookPagePost',
  'createReminder',
  'deleteReminder',
  'searchFacebookGroups',
  'findDriveFile',
  'readDriveFile',
  'uploadDriveFile',
  'createDriveFolder',
  'messageReceived',
  'checkFacebookComments',
  'replyFacebookComment',
  'scheduleTrigger',
  'appEventTrigger',
  'newFacebookComment',
];
const nodeGroups: { label: string; kinds: NodeKind[] }[] = [
  {
    label: 'Workflow',
    kinds: ['manual', 'scheduleTrigger', 'appEventTrigger', 'messageReceived', 'newFacebookComment'],
  },
  {
    label: 'Workspace',
    kinds: ['facebook', 'mail', 'zalo', 'report', 'inbox', 'contacts', 'content', 'calendar'],
  },
  { label: 'Nhắn tin và email', kinds: ['sendMessage', 'readInbox', 'sendEmail', 'sendAttachment'] },
  {
    label: 'Bài đăng và bình luận Facebook',
    kinds: ['publishFacebookPage', 'scheduleFacebookPagePost', 'checkFacebookComments', 'replyFacebookComment'],
  },
  {
    label: 'Inbox · thao tác cục bộ',
    kinds: ['searchInbox', 'pinConversation', 'markConversationRead', 'hideConversation', 'labelConversation'],
  },
  { label: 'Discord', kinds: ['reactDiscordMessage', 'editDiscordMessage', 'deleteDiscordMessage'] },
  {
    label: 'Nhóm Facebook',
    kinds: ['searchFacebookGroups'],
  },
  {
    label: 'Nội dung',
    kinds: ['generateContent', 'publishContent', 'createDraft', 'updateDraft', 'deleteDraft'],
  },
  { label: 'Lịch', kinds: ['createCalendarEvent', 'createReminder', 'deleteReminder'] },
  { label: 'Báo cáo', kinds: ['generateReport'] },
  { label: 'Tệp và Google Drive', kinds: ['findDriveFile', 'readDriveFile', 'uploadDriveFile', 'createDriveFolder'] },
];
const nodeMeta: Record<
  NodeKind,
  {
    label: string;
    category: string;
    icon: IconName;
    tint: string;
  }
> = {
  manual: { label: 'Khởi chạy thủ công', category: 'Trigger', icon: 'play', tint: 'bg-[#223451] text-[#a9c7ff]' },
  search: { label: 'Tìm việc nhiều nền tảng', category: 'Search', icon: 'search', tint: 'bg-[#1d3b37] text-[#90dfc5]' },
  choose: {
    label: 'Chọn tin tuyển dụng',
    category: 'Manual input',
    icon: 'tasks',
    tint: 'bg-[#453619] text-[#f5cd78]',
  },
  resume: { label: 'Cung cấp CV gốc', category: 'Manual input', icon: 'file', tint: 'bg-[#453619] text-[#f5cd78]' },
  prepare: { label: 'Điều chỉnh CV và soạn email', category: 'AI', icon: 'ai', tint: 'bg-[#382951] text-[#cfb5ff]' },
  review: { label: 'Duyệt hồ sơ', category: 'Approval', icon: 'tasks', tint: 'bg-[#453619] text-[#f5cd78]' },
  facebook: { label: 'Facebook', category: 'Cấu hình cục bộ', icon: 'chat', tint: 'bg-[#203958] text-[#9ac5ff]' },
  mail: { label: 'Email', category: 'Cấu hình cục bộ', icon: 'mail', tint: 'bg-[#493126] text-[#f3b58c]' },
  zalo: { label: 'Zalo', category: 'Cấu hình cục bộ', icon: 'chat', tint: 'bg-[#1b3d4d] text-[#9edcf1]' },
  report: {
    label: 'Báo cáo (chưa có workspace)',
    category: 'Chưa có workspace',
    icon: 'content',
    tint: 'bg-[#303b2b] text-[#b5d89c]',
  },
  inbox: { label: 'Inbox', category: 'Cấu hình cục bộ', icon: 'chat', tint: 'bg-[#26394a] text-[#a9cbe7]' },
  contacts: {
    label: 'Nhóm Facebook đã đồng bộ',
    category: 'Cấu hình cục bộ',
    icon: 'contacts',
    tint: 'bg-[#423449] text-[#d7b8e8]',
  },
  jobs: {
    label: 'Việc làm (chưa có workspace)',
    category: 'Chưa có workspace',
    icon: 'jobs',
    tint: 'bg-[#233d34] text-[#a8ddbd]',
  },
  content: { label: 'Nội dung', category: 'Cấu hình cục bộ', icon: 'content', tint: 'bg-[#493c25] text-[#edd08c]' },
  calendar: { label: 'Lịch', category: 'Cấu hình cục bộ', icon: 'calendar', tint: 'bg-[#45312e] text-[#f0b4a2]' },
  sendMessage: {
    label: 'Trả lời / gửi tin nhắn',
    category: 'Thao tác · cục bộ',
    icon: 'send',
    tint: 'bg-[#243d4f] text-[#a7d7f4]',
  },
  readInbox: {
    label: 'Kiểm tra / đọc tin nhắn mới',
    category: 'Inbox · cấu hình cục bộ',
    icon: 'mail',
    tint: 'bg-[#26394a] text-[#a9cbe7]',
  },
  sendEmail: { label: 'Gửi email', category: 'Thao tác · cục bộ', icon: 'send', tint: 'bg-[#493126] text-[#f3b58c]' },
  findContact: {
    label: 'Tìm liên hệ (chưa hỗ trợ)',
    category: 'Chưa có API',
    icon: 'search',
    tint: 'bg-[#423449] text-[#d7b8e8]',
  },
  createContact: {
    label: 'Tạo liên hệ (chưa hỗ trợ)',
    category: 'Chưa có API',
    icon: 'contacts',
    tint: 'bg-[#423449] text-[#d7b8e8]',
  },
  updateContact: {
    label: 'Cập nhật liên hệ (chưa hỗ trợ)',
    category: 'Chưa có API',
    icon: 'contacts',
    tint: 'bg-[#423449] text-[#d7b8e8]',
  },
  generateContent: {
    label: 'Tạo nội dung',
    category: 'Thao tác · cục bộ',
    icon: 'ai',
    tint: 'bg-[#493c25] text-[#edd08c]',
  },
  publishContent: {
    label: 'Đăng nội dung',
    category: 'Thao tác · cục bộ',
    icon: 'send',
    tint: 'bg-[#493c25] text-[#edd08c]',
  },
  createCalendarEvent: {
    label: 'Tạo sự kiện lịch (chưa hỗ trợ)',
    category: 'Chưa có API',
    icon: 'calendar',
    tint: 'bg-[#45312e] text-[#f0b4a2]',
  },
  generateReport: {
    label: 'Tạo báo cáo (chưa có workspace)',
    category: 'Chưa có workspace',
    icon: 'content',
    tint: 'bg-[#303b2b] text-[#b5d89c]',
  },
  searchInbox: {
    label: 'Tìm hội thoại / tin nhắn',
    category: 'Inbox · cục bộ',
    icon: 'search',
    tint: 'bg-[#26394a] text-[#a9cbe7]',
  },
  pinConversation: {
    label: 'Ghim / bỏ ghim hội thoại',
    category: 'Inbox · cục bộ',
    icon: 'pin',
    tint: 'bg-[#26394a] text-[#a9cbe7]',
  },
  markConversationRead: {
    label: 'Đánh dấu đã đọc / chưa đọc',
    category: 'Inbox · cục bộ',
    icon: 'tasks',
    tint: 'bg-[#26394a] text-[#a9cbe7]',
  },
  hideConversation: {
    label: 'Ẩn hội thoại trong Lumina',
    category: 'Inbox · cục bộ',
    icon: 'chat',
    tint: 'bg-[#26394a] text-[#a9cbe7]',
  },
  labelConversation: {
    label: 'Gắn / bỏ nhãn hội thoại',
    category: 'Inbox · cục bộ',
    icon: 'tasks',
    tint: 'bg-[#26394a] text-[#a9cbe7]',
  },
  sendAttachment: {
    label: 'Gửi tệp đính kèm',
    category: 'Tin nhắn · theo kênh',
    icon: 'paperclip',
    tint: 'bg-[#243d4f] text-[#a7d7f4]',
  },
  reactDiscordMessage: {
    label: 'Thả biểu cảm (Discord)',
    category: 'Discord · theo kênh',
    icon: 'smile',
    tint: 'bg-[#34315a] text-[#c8baff]',
  },
  editDiscordMessage: {
    label: 'Sửa tin nhắn của bạn (Discord)',
    category: 'Discord · theo kênh',
    icon: 'file',
    tint: 'bg-[#34315a] text-[#c8baff]',
  },
  deleteDiscordMessage: {
    label: 'Xóa tin nhắn của bạn (Discord)',
    category: 'Discord · theo kênh',
    icon: 'trash',
    tint: 'bg-[#34315a] text-[#c8baff]',
  },
  createDraft: {
    label: 'Tạo bản nháp nội dung',
    category: 'Nội dung · phiên hiện tại',
    icon: 'file',
    tint: 'bg-[#493c25] text-[#edd08c]',
  },
  updateDraft: {
    label: 'Sửa bản nháp nội dung',
    category: 'Nội dung · phiên hiện tại',
    icon: 'file',
    tint: 'bg-[#493c25] text-[#edd08c]',
  },
  deleteDraft: {
    label: 'Xóa bản nháp nội dung',
    category: 'Nội dung · phiên hiện tại',
    icon: 'trash',
    tint: 'bg-[#493c25] text-[#edd08c]',
  },
  publishFacebookPage: {
    label: 'Đăng lên Facebook Page',
    category: 'Facebook Page · bên ngoài',
    icon: 'send',
    tint: 'bg-[#203958] text-[#9ac5ff]',
  },
  scheduleFacebookPagePost: {
    label: 'Lên lịch bài Facebook Page',
    category: 'Facebook Page · bên ngoài',
    icon: 'calendar',
    tint: 'bg-[#203958] text-[#9ac5ff]',
  },
  createReminder: {
    label: 'Tạo nhắc hẹn Lumina',
    category: 'Lịch · cục bộ',
    icon: 'calendar',
    tint: 'bg-[#45312e] text-[#f0b4a2]',
  },
  deleteReminder: {
    label: 'Xóa nhắc hẹn Lumina',
    category: 'Lịch · cục bộ',
    icon: 'trash',
    tint: 'bg-[#45312e] text-[#f0b4a2]',
  },
  searchFacebookGroups: {
    label: 'Tìm nhóm Facebook đã đồng bộ',
    category: 'Nhóm Facebook · cục bộ',
    icon: 'search',
    tint: 'bg-[#203958] text-[#9ac5ff]',
  },
  findDriveFile: {
    label: 'Tìm tệp Drive',
    category: 'Google Drive · chưa kết nối',
    icon: 'search',
    tint: 'bg-[#2d3c50] text-[#a9c7ed]',
  },
  readDriveFile: {
    label: 'Đọc nội dung tệp Drive',
    category: 'Google Drive · chưa kết nối',
    icon: 'file',
    tint: 'bg-[#2d3c50] text-[#a9c7ed]',
  },
  uploadDriveFile: {
    label: 'Lưu / tải tệp lên Drive',
    category: 'Google Drive · chưa kết nối',
    icon: 'upload',
    tint: 'bg-[#2d3c50] text-[#a9c7ed]',
  },
  createDriveFolder: {
    label: 'Tạo thư mục Drive',
    category: 'Google Drive · chưa kết nối',
    icon: 'file',
    tint: 'bg-[#2d3c50] text-[#a9c7ed]',
  },
  messageReceived: {
    label: 'Khi có tin nhắn mạng xã hội mới',
    category: 'Trigger · chưa hoạt động',
    icon: 'mail',
    tint: 'bg-[#25384d] text-[#a9c7ed]',
  },
  checkFacebookComments: {
    label: 'Kiểm tra bình luận Facebook Page (chưa hỗ trợ)',
    category: 'Facebook Page · chưa có API',
    icon: 'chat',
    tint: 'bg-[#203958] text-[#9ac5ff]',
  },
  replyFacebookComment: {
    label: 'Trả lời bình luận Facebook Page (chưa hỗ trợ)',
    category: 'Facebook Page · chưa có API',
    icon: 'reply',
    tint: 'bg-[#203958] text-[#9ac5ff]',
  },
  scheduleTrigger: {
    label: 'Kích hoạt theo lịch',
    category: 'Trigger · chưa hoạt động',
    icon: 'calendar',
    tint: 'bg-[#45312e] text-[#f0b4a2]',
  },
  appEventTrigger: {
    label: 'Kích hoạt theo sự kiện app',
    category: 'Trigger · chưa hoạt động',
    icon: 'bolt',
    tint: 'bg-[#25384d] text-[#a9c7ed]',
  },
  newFacebookComment: {
    label: 'Khi có bình luận Facebook Page (chưa hỗ trợ)',
    category: 'Trigger · chưa có API',
    icon: 'chat',
    tint: 'bg-[#203958] text-[#9ac5ff]',
  },
};
const nodeDefaults: Record<NodeKind, string> = {
  manual: 'Cấu hình điểm bắt đầu thủ công. Runner chưa kết nối; không khởi chạy bước nào.',
  search:
    'Cấu hình bước tìm việc trên nhiều nền tảng. Runner chưa kết nối; node này không mở tìm kiếm hoặc thao tác trên các nền tảng.',
  choose:
    'Ghi chú tin tuyển dụng đã chọn và mô tả công việc. Runner chưa kết nối; node này không mở trang hoặc tìm tin.',
  resume: 'Ghi chú CV được dùng trong quy trình. Runner chưa kết nối; node này không tải hoặc gửi CV.',
  prepare:
    'Cấu hình bước AI để điều chỉnh CV và soạn email. Runner chưa kết nối; node này không gọi AI hoặc tạo tài liệu.',
  review: 'Bạn rà soát, sửa và tự gửi hồ sơ trên nền tảng hoặc email. Workflow không tự nộp hồ sơ.',
  facebook: 'Cấu hình bước Facebook cục bộ. Runner chưa kết nối; không đọc hoặc đăng nội dung trên Facebook.',
  mail: 'Cấu hình bước Email cục bộ. Runner chưa kết nối; không đọc, soạn hoặc gửi thư.',
  zalo: 'Cấu hình bước Zalo cục bộ. Runner chưa kết nối; không đọc hoặc gửi tin nhắn.',
  report: 'Chưa có workspace hoặc API Báo cáo trong app. Runner chưa kết nối; bước này chỉ lưu cấu hình.',
  inbox: 'Cấu hình bước Inbox cục bộ. Runner chưa kết nối; không đọc hoặc gửi tin nhắn.',
  contacts: 'Cấu hình bước nhóm Facebook đã đồng bộ. Runner chưa kết nối; không đồng bộ hoặc mở nhóm.',
  jobs: 'Chưa có workspace Việc làm trong app. Runner chưa kết nối; bước này chỉ lưu cấu hình.',
  content: 'Cấu hình bước Nội dung cục bộ. Runner chưa kết nối; không tạo hoặc đăng nội dung.',
  calendar: 'Cấu hình bước Lịch cục bộ. Runner chưa kết nối; không đọc hoặc tạo sự kiện.',
  sendMessage:
    'Cấu hình trả lời hoặc gửi tin trên kênh đã chọn. Runner chưa kết nối; node chỉ lưu cấu hình và không gửi tin.',
  readInbox:
    'Cấu hình kiểm tra tin nhắn mới hoặc đọc hội thoại. Runner chưa kết nối; node chỉ lưu cấu hình và không đọc inbox.',
  sendEmail: 'Gửi email theo cấu hình. Runner chưa kết nối; node này chỉ lưu cấu hình và không gửi thư.',
  findContact:
    'Placeholder tương thích workflow cũ. App hiện chưa có API tìm liên hệ; runner chưa kết nối và node không truy vấn danh bạ.',
  createContact:
    'Placeholder tương thích workflow cũ. App hiện chưa có API tạo liên hệ; runner chưa kết nối và node không ghi danh bạ.',
  updateContact:
    'Placeholder tương thích workflow cũ. App hiện chưa có API cập nhật liên hệ; runner chưa kết nối và node không sửa danh bạ.',
  generateContent: 'Tạo nội dung theo hướng dẫn đã nhập. Runner chưa kết nối; node này không gọi AI hoặc tạo nội dung.',
  publishContent: 'Đăng nội dung lên kênh đã chọn. Runner chưa kết nối; node này không đăng bài.',
  createCalendarEvent:
    'Placeholder tương thích workflow cũ. App chỉ hỗ trợ nhắc hẹn Lumina, không có API tạo sự kiện lịch; runner chưa kết nối.',
  generateReport:
    'Placeholder tương thích workflow cũ. App hiện chưa có workspace hoặc API Báo cáo; runner chưa kết nối và node không tạo báo cáo.',
  searchInbox:
    'Tìm trong tên hội thoại, nội dung xem trước và tin nhắn đã tải ở các kênh được chọn. Runner chưa kết nối; node không thực hiện tìm kiếm.',
  pinConversation:
    'Ghim hoặc bỏ ghim hội thoại trong tùy chọn Lumina theo kênh, tài khoản và hội thoại. Không thay đổi trạng thái ghim trên nền tảng; runner chưa kết nối.',
  markConversationRead:
    'Đánh dấu hội thoại đã đọc hoặc chưa đọc trong Lumina; nếu connector hỗ trợ, trạng thái nền tảng chỉ đổi khi kênh xác nhận. Runner chưa kết nối.',
  hideConversation:
    'Ẩn hoặc hiện hội thoại trong danh sách Lumina theo tài khoản. Không xóa hội thoại trên nền tảng; runner chưa kết nối.',
  labelConversation:
    'Gắn hoặc bỏ nhãn Lumina cho hội thoại đã chọn. Nhãn được lưu riêng theo kênh, tài khoản và hội thoại; runner chưa kết nối.',
  sendAttachment:
    'Gửi tệp qua kênh và tài khoản đã chọn nếu connector hỗ trợ. Runner chưa kết nối; node không tải lên hoặc gửi tệp.',
  reactDiscordMessage:
    'Thả hoặc gỡ biểu cảm trên tin nhắn Discord đã chọn. Chỉ cấu hình cho Discord; runner chưa kết nối nên không thay đổi tin nhắn.',
  editDiscordMessage:
    'Sửa nội dung tin nhắn do bạn gửi trên Discord. Chỉ cấu hình cho Discord và tin của bạn; runner chưa kết nối nên không sửa tin.',
  deleteDiscordMessage:
    'Xóa tin nhắn do bạn gửi trên Discord. Chỉ cấu hình cho Discord và tin của bạn; runner chưa kết nối nên không xóa tin.',
  createDraft:
    'Tạo bản nháp Nội dung trong phiên hiện tại. Bản nháp hiện không được lưu bền; runner chưa kết nối nên node không tạo bản nháp.',
  updateDraft:
    'Sửa bản nháp Nội dung trong phiên hiện tại. Bản nháp hiện không được lưu bền; runner chưa kết nối nên node không sửa bản nháp.',
  deleteDraft: 'Xóa bản nháp Nội dung trong phiên hiện tại. Runner chưa kết nối nên node không xóa bản nháp.',
  publishFacebookPage:
    'Cấu hình đăng bài lên Facebook Page đã chọn. Việc đăng là thao tác bên ngoài cần được người dùng duyệt; runner chưa kết nối nên node không đăng bài.',
  scheduleFacebookPagePost:
    'Cấu hình lên lịch bài cho Facebook Page đã chọn. Việc lên lịch là thao tác bên ngoài cần được người dùng duyệt; runner chưa kết nối nên node không lên lịch.',
  createReminder: 'Tạo nhắc hẹn cục bộ trong Lịch Lumina. Runner chưa kết nối nên node không tạo hoặc lưu nhắc hẹn.',
  deleteReminder: 'Xóa nhắc hẹn cục bộ đã chọn trong Lịch Lumina. Runner chưa kết nối nên node không xóa nhắc hẹn.',
  searchFacebookGroups:
    'Tìm trong danh sách nhóm Facebook đã đồng bộ cục bộ. Node không đồng bộ hoặc mở nhóm; runner chưa kết nối nên không truy vấn danh sách.',
  findDriveFile:
    'Chỉ lưu cấu hình tìm tệp. App chưa kết nối Google Drive API; thư mục đồng bộ cục bộ không đại diện cho tìm kiếm Drive và node không truy vấn tệp.',
  readDriveFile: 'Chỉ lưu cấu hình đọc tệp. App chưa kết nối Google Drive API; node không tải hoặc đọc nội dung tệp.',
  uploadDriveFile:
    'Chỉ lưu cấu hình lưu hoặc tải tệp lên Drive. App chưa kết nối Google Drive API; node không tải lên hoặc ghi tệp.',
  createDriveFolder: 'Chỉ lưu cấu hình tạo thư mục Drive. App chưa kết nối Google Drive API; node không tạo thư mục.',
  messageReceived:
    'Cấu hình trigger khi có tin nhắn mạng xã hội mới. Runner chưa kết nối; node không theo dõi kênh hoặc tự khởi chạy workflow.',
  checkFacebookComments:
    'Placeholder cấu hình. App hiện không có API kiểm tra bình luận Facebook Page; runner chưa kết nối và node không đọc bình luận.',
  replyFacebookComment:
    'Placeholder cấu hình. App hiện không có API trả lời bình luận Facebook Page; runner chưa kết nối và node không gửi phản hồi.',
  scheduleTrigger:
    'Chỉ lưu điều kiện lịch cục bộ. Runner chưa kết nối nên lịch không được đăng ký và không kích hoạt workflow.',
  appEventTrigger:
    'Chỉ lưu điều kiện sự kiện trong app. Runner chưa kết nối nên không theo dõi sự kiện hoặc kích hoạt workflow.',
  newFacebookComment:
    'Placeholder cấu hình. App không có API bình luận Facebook Page; runner chưa kết nối nên không theo dõi bình luận hoặc kích hoạt workflow.',
};
const btn =
  'inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-[8px] border border-(--line) bg-white px-3 text-sm font-medium text-(--ink) hover:bg-(--raised) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) disabled:cursor-not-allowed disabled:opacity-50 dark:bg-(--surface)';
const field =
  'w-full rounded-[9px] border border-(--line) bg-white px-3 py-2.5 text-sm text-(--ink) outline-none focus-visible:border-(--blue) focus-visible:ring-2 focus-visible:ring-(--blue)/20 dark:bg-(--surface)';
const newId = () => crypto.randomUUID();
const isNodeKind = (value: unknown): value is NodeKind =>
  typeof value === 'string' && kinds.some((kind) => kind === value);
const edgeId = (from: string, to: string) => `${from}:${to}`;

function newWorkflow(): Workflow {
  const node: FlowNode = {
    id: newId(),
    kind: 'manual',
    title: nodeMeta.manual.label,
    details: nodeDefaults.manual,
    x: 180,
    y: 250,
  };
  return { id: newId(), name: 'Workflow mới', nodes: [node], edges: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10000;
}

function parseWorkflow(value: unknown): Workflow | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || !Array.isArray(value.nodes))
    return null;

  const nodes: FlowNode[] = [];
  for (const [index, candidate] of value.nodes.entries()) {
    if (
      !isRecord(candidate) ||
      typeof candidate.id !== 'string' ||
      !isNodeKind(candidate.kind) ||
      typeof candidate.title !== 'string' ||
      typeof candidate.details !== 'string'
    )
      continue;
    const x = finiteCoordinate(candidate.x) ? candidate.x : 120 + index * 340;
    const y = finiteCoordinate(candidate.y) ? candidate.y : 300;
    nodes.push({
      id: candidate.id,
      kind: candidate.kind,
      title: candidate.title,
      details: candidate.details,
      x,
      y,
      ...(typeof candidate.sourceUrl === 'string' ? { sourceUrl: candidate.sourceUrl.slice(0, 2048) } : {}),
      ...(isRecord(candidate.referenceFile) &&
      typeof candidate.referenceFile.name === 'string' &&
      typeof candidate.referenceFile.type === 'string' &&
      typeof candidate.referenceFile.size === 'number' &&
      Number.isFinite(candidate.referenceFile.size) &&
      typeof candidate.referenceFile.lastModified === 'number' &&
      Number.isFinite(candidate.referenceFile.lastModified)
        ? {
            referenceFile: {
              name: candidate.referenceFile.name.slice(0, 240),
              type: candidate.referenceFile.type.slice(0, 160),
              size: Math.max(0, candidate.referenceFile.size),
              lastModified: Math.max(0, candidate.referenceFile.lastModified),
            },
          }
        : {}),
      ...(candidate.triggerSource === 'manual' ||
      candidate.triggerSource === 'schedule' ||
      candidate.triggerSource === 'appEvent'
        ? { triggerSource: candidate.triggerSource }
        : {}),
      ...(typeof candidate.triggerCondition === 'string'
        ? { triggerCondition: candidate.triggerCondition.slice(0, 2000) }
        : {}),
    });
  }

  const validNodeIds = new Set(nodes.map((node) => node.id));
  const triggerNodeIds = new Set(nodes.filter((node) => isTriggerKind(node.kind)).map((node) => node.id));
  let edges: FlowEdge[];
  if (Array.isArray(value.edges)) {
    edges = value.edges.filter((candidate): candidate is FlowEdge => {
      if (!isRecord(candidate)) return false;
      return (
        typeof candidate.id === 'string' &&
        typeof candidate.from === 'string' &&
        typeof candidate.to === 'string' &&
        candidate.from !== candidate.to &&
        validNodeIds.has(candidate.from) &&
        validNodeIds.has(candidate.to) &&
        !triggerNodeIds.has(candidate.to)
      );
    });
  } else {
    edges = nodes
      .slice(0, -1)
      .map((node, index) => ({
        id: edgeId(node.id, nodes[index + 1]!.id),
        from: node.id,
        to: nodes[index + 1]!.id,
      }))
      .filter((edge) => !triggerNodeIds.has(edge.to));
  }
  return { id: value.id, name: value.name, nodes, edges };
}

function loadWorkflows(): Workflow[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (Array.isArray(raw)) {
      const parsed = raw.map(parseWorkflow).filter((workflow): workflow is Workflow => workflow !== null);
      const migrated = localStorage.getItem(JOB_WORKFLOW_MIGRATION_KEY) === '1';
      const workflows = migrated ? parsed : parsed.filter((workflow) => workflow.name !== 'Tìm việc và chuẩn bị hồ sơ');
      if (!migrated) localStorage.setItem(JOB_WORKFLOW_MIGRATION_KEY, '1');
      if (workflows.length) return workflows;
    }
  } catch {
    // Show the usable starter flow when local storage is unavailable or invalid.
  }
  return [newWorkflow()];
}

function portOf(node: FlowNode, side: 'input' | 'output'): Point {
  return { x: side === 'input' ? node.x : node.x + NODE_WIDTH, y: node.y + NODE_HEIGHT / 2 };
}

function pathFor(from: FlowNode, to: FlowNode): string {
  const start = portOf(from, 'output');
  const end = portOf(to, 'input');
  const sign = end.x >= start.x ? 1 : -1;
  const bend = Math.max(72, Math.abs(end.x - start.x) * 0.48);
  return `M ${start.x} ${start.y} C ${start.x + sign * bend} ${start.y}, ${end.x - sign * bend} ${end.y}, ${end.x} ${end.y}`;
}

function arrangeByDepth(workflow: Workflow): FlowNode[] {
  const stable = [...workflow.nodes].sort((left, right) => {
    if (left.y !== right.y) return left.y - right.y;
    if (left.x !== right.x) return left.x - right.x;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  const stableRank = new Map(stable.map((node, index) => [node.id, index]));
  const known = new Set(stable.map((node) => node.id));
  const indegree = new Map(stable.map((node) => [node.id, 0]));
  const outgoing = new Map(stable.map((node) => [node.id, [] as string[]]));
  for (const edge of workflow.edges) {
    if (!known.has(edge.from) || !known.has(edge.to) || edge.from === edge.to) continue;
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    outgoing.get(edge.from)?.push(edge.to);
  }

  const depths = new Map(stable.map((node) => [node.id, 0]));
  const queue = stable.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const processed = new Set<string>();
  let deepest = -1;
  while (queue.length) {
    queue.sort((leftId, rightId) => (stableRank.get(leftId) ?? 0) - (stableRank.get(rightId) ?? 0));
    const id = queue.shift()!;
    processed.add(id);
    const depth = depths.get(id) ?? 0;
    deepest = Math.max(deepest, depth);
    for (const target of outgoing.get(id) ?? []) {
      depths.set(target, Math.max(depths.get(target) ?? 0, depth + 1));
      const nextIndegree = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, nextIndegree);
      if (nextIndegree === 0) queue.push(target);
    }
  }

  const layers = new Map<number, FlowNode[]>();
  for (const node of stable) {
    const depth = processed.has(node.id) ? (depths.get(node.id) ?? 0) : deepest + 1;
    const layer = layers.get(depth) ?? [];
    layer.push(node);
    layers.set(depth, layer);
  }

  const positions = new Map<string, Point>();
  for (const [depth, layer] of layers) {
    layer.forEach((node, row) => positions.set(node.id, { x: 120 + depth * 360, y: 130 + row * 190 }));
  }
  return workflow.nodes.map((node) => {
    const position = positions.get(node.id);
    return position ? { ...node, ...position } : node;
  });
}

function fittedView(nodes: FlowNode[], viewport: HTMLDivElement | null): View {
  if (!viewport || nodes.length === 0) return { x: 40, y: 40, zoom: 0.7 };
  const rect = viewport.getBoundingClientRect();
  const left = Math.min(...nodes.map((node) => node.x));
  const top = Math.min(...nodes.map((node) => node.y));
  const right = Math.max(...nodes.map((node) => node.x + NODE_WIDTH));
  const bottom = Math.max(...nodes.map((node) => node.y + NODE_HEIGHT));
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  const zoom = Math.max(0.3, Math.min(1.1, Math.min((rect.width - 100) / width, (rect.height - 100) / height)));
  return {
    zoom,
    x: (rect.width - width * zoom) / 2 - left * zoom,
    y: (rect.height - height * zoom) / 2 - top * zoom,
  };
}

export default function AutomationPage({ listRequest = 0 }: { listRequest?: number }) {
  const [workflows, setWorkflows] = useState(loadWorkflows);
  const [activeId, setActiveId] = useState(() => workflows[0]?.id ?? '');
  const [pageMode, setPageMode] = useState<'list' | 'editor'>('list');
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(null);
  const [editingWorkflowName, setEditingWorkflowName] = useState('');
  const [listQuery, setListQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(() => workflows[0]?.nodes[0]?.id ?? '');
  const [configOpen, setConfigOpen] = useState(false);
  const [nodeDraft, setNodeDraft] = useState<{
    kind: NodeKind;
    title: string;
    details: string;
    sourceUrl?: string;
    referenceFile?: ReferenceFile;
    triggerSource?: TriggerSource;
    triggerCondition?: string;
  } | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [nodeSearch, setNodeSearch] = useState('');
  const [canvasMessage, setCanvasMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [view, setView] = useState<View>({ x: 22, y: 25, zoom: 0.68 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const configDialogRef = useRef<HTMLElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLElement>());
  const dialogWasOpenRef = useRef(false);
  const pointerRef = useRef<ActivePointer | null>(null);
  const draggedNodeRef = useRef(false);
  const active = workflows.find((workflow) => workflow.id === activeId) ?? workflows[0];
  const selectedNode = active?.nodes.find((node) => node.id === selectedNodeId);

  useEffect(() => {
    if (!listRequest || !active) return;
    setPageMode('list');
    setConfigOpen(false);
    setConnectFrom(null);
  }, [listRequest]);

  useEffect(() => {
    if (configOpen) {
      dialogWasOpenRef.current = true;
      configDialogRef.current?.focus();
      if (selectedNode)
        setNodeDraft({
          kind: selectedNode.kind,
          title: selectedNode.title,
          details: selectedNode.details,
          sourceUrl: selectedNode.sourceUrl,
          referenceFile: selectedNode.referenceFile,
          triggerSource: selectedNode.kind === 'manual' ? (selectedNode.triggerSource ?? 'manual') : undefined,
          triggerCondition: isTriggerKind(selectedNode.kind) ? (selectedNode.triggerCondition ?? '') : undefined,
        });
    } else if (dialogWasOpenRef.current) {
      dialogWasOpenRef.current = false;
      nodeRefs.current.get(selectedNodeId)?.focus();
    }
  }, [configOpen, selectedNodeId, selectedNode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(workflows));
      setSaveError('');
    } catch {
      setSaveError('Không lưu được workflow trên thiết bị này. Kiểm tra dung lượng trình duyệt.');
    }
  }, [workflows]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !active) return;
    setView(fittedView(active.nodes, viewport));
  }, [activeId]);

  function updateActive(update: (workflow: Workflow) => Workflow) {
    if (!active) return;
    setWorkflows((current) => current.map((workflow) => (workflow.id === active.id ? update(workflow) : workflow)));
  }

  function updateNode(nodeId: string, update: (node: FlowNode) => FlowNode) {
    updateActive((workflow) => {
      const nodes = workflow.nodes.map((node) => (node.id === nodeId ? update(node) : node));
      const updatedNode = nodes.find((node) => node.id === nodeId);
      return {
        ...workflow,
        nodes,
        edges:
          updatedNode && isTriggerKind(updatedNode.kind)
            ? workflow.edges.filter((edge) => edge.to !== nodeId)
            : workflow.edges,
      };
    });
  }

  function removeNode(nodeId: string) {
    if (!active) return;
    const remainingNodes = active.nodes.filter((node) => node.id !== nodeId);
    updateActive((workflow) => ({
      ...workflow,
      nodes: workflow.nodes.filter((node) => node.id !== nodeId),
      edges: workflow.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
    }));
    setSelectedNodeId(remainingNodes[0]?.id ?? '');
    setConnectFrom(null);
    setConfigOpen(false);
    setCanvasMessage('Đã xóa node.');
  }

  function createWorkflow() {
    const workflow = newWorkflow();
    setWorkflows((current) => [...current, workflow]);
    setActiveId(workflow.id);
    setSelectedNodeId(workflow.nodes[0]?.id ?? '');
    setConnectFrom(null);
    setPageMode('editor');
  }

  function addNode(kind: NodeKind) {
    if (!active) return;
    if (isTriggerKind(kind) && active.nodes.some((node) => isTriggerKind(node.kind))) {
      setCanvasMessage('Mỗi workflow chỉ được có một node khởi đầu.');
      return;
    }
    const anchor = active.nodes.find((node) => node.id === selectedNodeId);
    const node: FlowNode = {
      id: newId(),
      kind,
      title: nodeMeta[kind].label,
      details: nodeDefaults[kind],
      x: anchor ? anchor.x + NODE_WIDTH + 120 : 220,
      y: anchor?.y ?? 240,
    };
    updateActive((workflow) => ({
      ...workflow,
      nodes: [...workflow.nodes, node],
      edges:
        anchor && !isTriggerKind(kind)
          ? [...workflow.edges, { id: edgeId(anchor.id, node.id), from: anchor.id, to: node.id }]
          : workflow.edges,
    }));
    setSelectedNodeId(node.id);
    setCanvasMessage(
      anchor && isTriggerKind(kind) ? 'Trigger là điểm bắt đầu nên được thêm độc lập, không nhận kết nối.' : '',
    );
  }

  function arrangeNodes() {
    if (!active) return;
    const nodes = arrangeByDepth(active);
    updateActive((workflow) => ({ ...workflow, nodes }));
    setView(fittedView(nodes, viewportRef.current));
    setCanvasMessage('Đã sắp node theo độ sâu kết nối. Các kết nối được giữ nguyên.');
  }

  function beginRenameWorkflow(workflow: Workflow) {
    setEditingWorkflowId(workflow.id);
    setEditingWorkflowName(workflow.name);
  }

  function finishRenameWorkflow(workflowId: string) {
    const name = editingWorkflowName.trim();
    if (name)
      setWorkflows((current) =>
        current.map((workflow) => (workflow.id === workflowId ? { ...workflow, name } : workflow)),
      );
    setEditingWorkflowId(null);
  }

  function deleteWorkflow(workflowId: string) {
    const workflow = workflows.find((item) => item.id === workflowId);
    if (!workflow || !window.confirm(`Xóa workflow “${workflow.name}”?`)) return;
    const remaining = workflows.filter((workflow) => workflow.id !== workflowId);
    if (editingWorkflowId === workflowId) setEditingWorkflowId(null);
    if (workflowId !== active?.id) {
      setWorkflows(remaining);
      return;
    }
    const replacement = remaining[0] ?? newWorkflow();
    setWorkflows(remaining.length ? remaining : [replacement]);
    setActiveId(replacement.id);
    setSelectedNodeId(replacement.nodes[0]?.id ?? '');
    setConnectFrom(null);
    setConfigOpen(false);
  }

  function connectNodes(from: string, to: string) {
    if (!active || from === to) {
      setCanvasMessage(from === to ? 'Một node không thể nối vào chính nó.' : 'Chọn workflow trước.');
      return;
    }
    const target = active.nodes.find((node) => node.id === to);
    if (target && isTriggerKind(target.kind)) {
      setCanvasMessage('Trigger không thể nhận kết nối. Hãy nối trigger tới một node thao tác.');
      setConnectFrom(null);
      return;
    }
    if (active.edges.some((edge) => edge.from === from && edge.to === to)) {
      setCanvasMessage('Hai node này đã được nối.');
      return;
    }
    updateActive((workflow) => ({ ...workflow, edges: [...workflow.edges, { id: edgeId(from, to), from, to }] }));
    setCanvasMessage('Đã nối hai node.');
    setConnectFrom(null);
  }

  function onNodePointerDown(event: PointerEvent<HTMLElement>, node: FlowNode) {
    const target = event.target;
    if (!(target instanceof Element) || target.closest('button,input,textarea,select')) return;
    if (event.button !== 0) return;
    draggedNodeRef.current = false;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = {
      id: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      startPosition: { x: node.x, y: node.y },
      nodeId: node.id,
    };
    setSelectedNodeId(node.id);
  }

  function onCanvasPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target;
    if (target instanceof Element && target.closest('[data-node],button,input,textarea,select')) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = {
      id: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      startPosition: { x: view.x, y: view.y },
      nodeId: null,
    };
  }

  function onCanvasPointerMove(event: PointerEvent<HTMLDivElement>) {
    const pointer = pointerRef.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = (event.clientX - pointer.startClient.x) / (pointer.nodeId ? view.zoom : 1);
    const dy = (event.clientY - pointer.startClient.y) / (pointer.nodeId ? view.zoom : 1);
    if (pointer.nodeId) {
      if (Math.hypot(event.clientX - pointer.startClient.x, event.clientY - pointer.startClient.y) > 4)
        draggedNodeRef.current = true;
      updateNode(pointer.nodeId, (node) => ({
        ...node,
        x: Math.max(0, pointer.startPosition.x + dx),
        y: Math.max(0, pointer.startPosition.y + dy),
      }));
    } else {
      setView((current) => ({ ...current, x: pointer.startPosition.x + dx, y: pointer.startPosition.y + dy }));
    }
  }

  function onCanvasPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (pointerRef.current?.id === event.pointerId) pointerRef.current = null;
  }

  function fitView() {
    setView(fittedView(active?.nodes ?? [], viewportRef.current));
  }

  function changeZoom(factor: number) {
    const nextZoom = Math.max(0.25, Math.min(1.5, view.zoom * factor));
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = nextZoom / view.zoom;
    setView({
      zoom: nextZoom,
      x: rect.width / 2 - (rect.width / 2 - view.x) * ratio,
      y: rect.height / 2 - (rect.height / 2 - view.y) * ratio,
    });
  }

  const nodesById = new Map(active?.nodes.map((node) => [node.id, node]) ?? []);
  const incoming = active?.edges.filter((edge) => edge.to === selectedNode?.id) ?? [];
  const outgoing = active?.edges.filter((edge) => edge.from === selectedNode?.id) ?? [];

  if (pageMode === 'list') {
    const query = fold(listQuery);
    // Tìm theo tên workflow hoặc tên bước bên trong.
    const shown = query
      ? workflows.filter((workflow) =>
          fold([workflow.name, ...workflow.nodes.map((node) => nodeMeta[node.kind].label)].join(' ')).includes(query),
        )
      : workflows;
    return (
      <main className="min-h-screen bg-[#f7f6f3] p-6 text-(--ink) dark:bg-(--base)">
        <section className="mx-auto w-full max-w-[1600px]">
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <div className="mr-auto">
              <h1 className="m-0 text-2xl font-bold">Workflows</h1>
              <p className="m-0 mt-1 text-sm text-(--muted)" aria-live="polite">
                {query ? `${shown.length} / ${workflows.length}` : workflows.length} workflow
              </p>
            </div>
            <label className="flex h-10 w-full items-center gap-2 rounded-[10px] border border-(--line) bg-white px-3 text-(--muted) focus-within:border-(--blue) sm:w-80 dark:bg-(--surface)">
              <Icon name="search" size={16} />
              <input
                type="search"
                className="min-w-0 flex-1 border-0 bg-transparent text-sm text-(--ink) outline-none"
                placeholder="Tìm theo tên hoặc bước…"
                aria-label="Tìm workflow"
                value={listQuery}
                onChange={(event) => setListQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setListQuery('');
                }}
              />
            </label>
            <button className={ui.btnPrimary + ' min-h-10 rounded-[10px]!'} type="button" onClick={createWorkflow}>
              <Icon name="plus" size={15} /> Workflow mới
            </button>
          </div>
          {!shown.length && (
            <div className="rounded-xl border border-dashed border-(--line) px-4 py-14 text-center text-(--muted)">
              {query ? (
                <>
                  <p className="m-0 mb-3">Không có workflow khớp “{listQuery.trim()}”.</p>
                  <button className={btn} type="button" onClick={() => setListQuery('')}>
                    Xóa tìm kiếm
                  </button>
                </>
              ) : (
                <p className="m-0">Chưa có workflow nào. Bấm “Workflow mới” để bắt đầu.</p>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.map((workflow) => (
              <div
                key={workflow.id}
                className="group relative flex min-h-36 cursor-pointer flex-col items-stretch justify-between gap-3 rounded-xl border border-(--line) bg-white p-4 text-(--ink) transition-[border-color,box-shadow] hover:border-(--blue) hover:shadow-md focus-visible:outline-2 focus-visible:outline-(--blue) dark:bg-(--surface)"
                role="button"
                tabIndex={0}
                aria-label={`Mở workflow ${workflow.name}`}
                onClick={() => {
                  setActiveId(workflow.id);
                  setSelectedNodeId(workflow.nodes[0]?.id ?? '');
                  setConnectFrom(null);
                  setConfigOpen(false);
                  setPageMode('editor');
                }}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setActiveId(workflow.id);
                    setSelectedNodeId(workflow.nodes[0]?.id ?? '');
                    setConnectFrom(null);
                    setConfigOpen(false);
                    setPageMode('editor');
                  }
                }}
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-(--ink)"
                    onClick={() => {
                      setActiveId(workflow.id);
                      setSelectedNodeId(workflow.nodes[0]?.id ?? '');
                      setConnectFrom(null);
                      setConfigOpen(false);
                      setPageMode('editor');
                    }}
                  >
                    <span className="block truncate font-semibold">{workflow.name}</span>
                    <span className="mt-2 block line-clamp-2 text-sm font-normal text-(--muted)">
                      {workflow.nodes.map((node) => nodeMeta[node.kind].label).join(' → ') || 'Chưa có bước nào'}
                    </span>
                  </button>
                  <div
                    className="ml-auto flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      className={btn + ' size-8 min-h-8 px-0'}
                      type="button"
                      aria-label={`Đổi tên ${workflow.name}`}
                      title="Đổi tên workflow"
                      onClick={() => beginRenameWorkflow(workflow)}
                    >
                      <span aria-hidden="true">✎</span>
                    </button>
                    <button
                      className={btn + ' size-8 min-h-8 px-0'}
                      type="button"
                      aria-label={`Xóa ${workflow.name}`}
                      title="Xóa workflow"
                      onClick={() => deleteWorkflow(workflow.id)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {workflow.nodes.slice(0, 5).map((node) => (
                    <span
                      key={node.id}
                      className={'grid size-7 place-items-center rounded-lg ' + nodeMeta[node.kind].tint}
                      title={nodeMeta[node.kind].label}
                      aria-hidden="true"
                    >
                      <Icon name={nodeMeta[node.kind].icon} size={14} />
                    </span>
                  ))}
                  {workflow.nodes.length > 5 && (
                    <span className="text-xs text-(--muted)">+{workflow.nodes.length - 5}</span>
                  )}
                  <span className="ml-auto text-xs text-(--muted)">{workflow.nodes.length} bước</span>
                </div>
              </div>
            ))}
          </div>
          {editingWorkflowId ? (
            <div
              className="fixed inset-0 z-[100] grid place-items-center bg-black/50 p-4"
              onClick={() => setEditingWorkflowId(null)}
            >
              <section
                className="w-full max-w-md rounded-2xl border border-(--line) bg-white p-6 text-(--ink) shadow-2xl dark:bg-(--surface)"
                role="dialog"
                aria-modal="true"
                aria-labelledby="rename-workflow-title"
                onClick={(event) => event.stopPropagation()}
              >
                <h2 id="rename-workflow-title" className="m-0 mb-4 text-lg font-semibold">
                  Đổi tên workflow
                </h2>
                <input
                  autoFocus
                  aria-label="Tên workflow"
                  className={field + ' w-full'}
                  value={editingWorkflowName}
                  onChange={(event) => setEditingWorkflowName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') finishRenameWorkflow(editingWorkflowId);
                    if (event.key === 'Escape') setEditingWorkflowId(null);
                  }}
                />
                <div className="mt-5 flex justify-end gap-2">
                  <button className={btn} type="button" onClick={() => setEditingWorkflowId(null)}>
                    Hủy
                  </button>
                  <button className={btn} type="button" onClick={() => finishRenameWorkflow(editingWorkflowId)}>
                    Lưu
                  </button>
                </div>
              </section>
            </div>
          ) : null}
        </section>
      </main>
    );
  }

  return (
    <main className="flex h-screen min-h-[620px] flex-col bg-[#f7f6f3] text-(--ink) dark:bg-(--base)">
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(170px,32vh)_minmax(420px,1fr)] lg:grid-cols-[minmax(220px,270px)_minmax(0,1fr)] lg:grid-rows-1">
        <aside className="min-h-0 min-w-0 overflow-y-auto border-b border-(--line) bg-white p-3 dark:bg-(--surface) lg:border-b-0 lg:border-r">
          <h2 className="mb-3 mt-1 px-1 text-sm font-semibold">Thêm node</h2>
          <input
            className={field + ' mb-3 w-full'}
            type="search"
            aria-label="Tìm node"
            placeholder="Tìm node..."
            value={nodeSearch}
            onChange={(event) => setNodeSearch(event.target.value)}
          />
          <div className="grid gap-4">
            {nodeGroups.map((group) => {
              const matchingKinds = group.kinds.filter((kind) =>
                nodeMeta[kind].label.toLowerCase().includes(nodeSearch.trim().toLowerCase()),
              );
              if (matchingKinds.length === 0) return null;
              return (
                <section key={group.label} className="grid gap-1" aria-label={group.label}>
                  <h3 className="m-0 px-1 text-[11px] font-semibold uppercase tracking-wide text-(--muted)">
                    {group.label}
                  </h3>
                  {matchingKinds.map((kind) => (
                    <button
                      key={kind}
                      className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-left text-sm text-(--ink) hover:bg-(--raised)"
                      type="button"
                      title={nodeMeta[kind].label}
                      onClick={() => addNode(kind)}
                      disabled={!active}
                    >
                      <Icon name={nodeMeta[kind].icon} size={16} />
                      <span className="min-w-0 whitespace-normal">{nodeMeta[kind].label}</span>
                    </button>
                  ))}
                </section>
              );
            })}
          </div>
        </aside>

        <section className="flex min-h-0 min-w-0 flex-col">
          <div
            ref={viewportRef}
            className="relative min-h-[420px] min-w-0 flex-1 overflow-hidden bg-[#171b21] [background-image:radial-gradient(#333b46_1px,transparent_1px)] [background-size:20px_20px]"
            style={{ minHeight: 420 }}
            aria-label="Workflow canvas"
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
            onPointerCancel={onCanvasPointerUp}
          >
            <div className="absolute top-3 left-3 right-3 z-30 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-2 rounded-xl border border-[#343b46] bg-[#20252d]/95 p-2 shadow-lg">
              <button
                className="h-9 cursor-pointer rounded-lg border border-[#414954] bg-[#292f38] px-3 text-sm font-medium text-[#eef1f4] hover:bg-[#343c47]"
                type="button"
                onClick={() => setPageMode('list')}
              >
                Workflows
              </button>
              <button
                className="h-9 cursor-pointer rounded-lg border border-[#414954] bg-[#292f38] px-3 text-sm font-medium text-[#eef1f4] hover:bg-[#343c47] disabled:cursor-not-allowed disabled:opacity-50"
                type="button"
                onClick={arrangeNodes}
                disabled={!active?.nodes.length}
                title="Sắp xếp node theo độ sâu kết nối"
              >
                Sắp xếp
              </button>
              <button
                className="h-9 cursor-pointer rounded-lg border border-[#8eaaff] bg-[#30436b] px-3 text-sm font-semibold text-white hover:bg-[#3a5180] disabled:cursor-not-allowed disabled:opacity-50"
                type="button"
                onClick={() => setConfigOpen(true)}
                disabled={!selectedNode}
              >
                Cấu hình node
              </button>
              <span className="mx-1 h-6 w-px bg-[#414954]" aria-hidden="true" />
              <button
                className="size-9 cursor-pointer rounded-lg border border-[#414954] bg-[#292f38] text-[#eef1f4] hover:bg-[#343c47]"
                type="button"
                onClick={() => changeZoom(0.85)}
                aria-label="Thu nhỏ canvas"
                title="Thu nhỏ"
              >
                −
              </button>
              <span className="min-w-10 text-center text-xs tabular-nums text-[#c3cbd5]">
                {Math.round(view.zoom * 100)}%
              </span>
              <button
                className="size-9 cursor-pointer rounded-lg border border-[#414954] bg-[#292f38] text-[#eef1f4] hover:bg-[#343c47]"
                type="button"
                onClick={() => changeZoom(1.18)}
                aria-label="Phóng to canvas"
                title="Phóng to"
              >
                +
              </button>
              <button
                className="h-9 cursor-pointer rounded-lg border border-[#414954] bg-[#292f38] px-2.5 text-xs font-medium text-[#eef1f4] hover:bg-[#343c47]"
                type="button"
                onClick={fitView}
              >
                Fit view
              </button>
            </div>

            <div
              className="absolute top-0 left-0"
              style={{
                width: CANVAS_WIDTH,
                height: CANVAS_HEIGHT,
                transformOrigin: '0 0',
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
              }}
            >
              <svg
                className="pointer-events-none absolute top-0 left-0 overflow-visible"
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
                aria-hidden="true"
              >
                <defs>
                  <marker
                    id="flow-arrow"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#86a9ff" />
                  </marker>
                </defs>
                {active?.edges.map((edge) => {
                  const from = nodesById.get(edge.from);
                  const to = nodesById.get(edge.to);
                  if (!from || !to) return null;
                  return (
                    <path
                      key={edge.id}
                      d={pathFor(from, to)}
                      fill="none"
                      stroke="#7896e8"
                      strokeWidth="2.5"
                      markerEnd="url(#flow-arrow)"
                    />
                  );
                })}
              </svg>
              {active?.nodes.map((node) => {
                const meta = nodeMeta[node.kind];
                return (
                  <article
                    key={node.id}
                    ref={(element) => {
                      if (element) nodeRefs.current.set(node.id, element);
                      else nodeRefs.current.delete(node.id);
                    }}
                    data-node
                    role="group"
                    aria-label={`Node: ${node.title}. Nhấn Enter hoặc dấu cách để cấu hình.`}
                    aria-keyshortcuts="Enter Space"
                    tabIndex={0}
                    onClick={() => {
                      if (draggedNodeRef.current) {
                        draggedNodeRef.current = false;
                        return;
                      }
                      setSelectedNodeId(node.id);
                      setConfigOpen(true);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedNodeId(node.id);
                        setConfigOpen(true);
                      }
                    }}
                    onPointerDown={(event) => onNodePointerDown(event, node)}
                    className={
                      'absolute flex h-[136px] w-[300px] cursor-grab flex-col rounded-xl border bg-[#22272f] text-[#e6eaf0] shadow-[0_8px_24px_#0007] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8eaaff] active:cursor-grabbing ' +
                      (node.id === selectedNodeId ? 'border-[#90aaff] ring-1 ring-[#90aaff]' : 'border-[#414954]')
                    }
                    style={{ left: node.x, top: node.y }}
                  >
                    <div className="flex min-h-[48px] items-center gap-2.5 border-b border-[#353c47] px-3">
                      <span
                        className={'grid size-8 flex-none place-items-center rounded-lg ' + meta.tint}
                        aria-hidden="true"
                      >
                        <Icon name={meta.icon} size={17} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[10px] font-semibold uppercase tracking-[.1em] text-[#9ca7b5]">
                          {meta.category}
                        </span>
                        <span className="block truncate text-[13px] font-semibold">{node.title}</span>
                      </span>
                    </div>
                    <p className="m-0 line-clamp-3 px-3 py-2.5 text-[11.5px] leading-[1.45] text-[#abb4c1]">
                      {node.details}
                    </p>
                    {!isTriggerKind(node.kind) ? (
                      <button
                        className="absolute top-1/2 -left-[11px] grid size-[22px] -translate-y-1/2 cursor-crosshair place-items-center rounded-full border-2 border-[#171b21] bg-[#87a4f2] p-0 text-[14px] font-bold leading-none text-[#171b21] shadow-[0_0_0_1px_#7896e8] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                        type="button"
                        aria-label={connectFrom ? `Nối node vào ${node.title}` : `Cổng vào ${node.title}`}
                        title={connectFrom ? 'Nối từ node đã chọn' : 'Cổng vào'}
                        onKeyDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedNodeId(node.id);
                          if (connectFrom) connectNodes(connectFrom, node.id);
                          else setCanvasMessage('Chọn cổng ra của node nguồn trước.');
                        }}
                      >
                        <span aria-hidden="true">+</span>
                      </button>
                    ) : null}
                    <button
                      className="absolute top-1/2 -right-[11px] grid size-[22px] -translate-y-1/2 cursor-crosshair place-items-center rounded-full border-2 border-[#171b21] bg-[#87a4f2] p-0 text-[14px] font-bold leading-none text-[#171b21] shadow-[0_0_0_1px_#7896e8] hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      type="button"
                      aria-label={`Cổng ra ${node.title}`}
                      title="Chọn để nối sang node khác"
                      onPointerUp={(event) => {
                        event.stopPropagation();
                        if (connectFrom && connectFrom !== node.id) connectNodes(connectFrom, node.id);
                      }}
                      onKeyDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (connectFrom && connectFrom !== node.id) {
                          connectNodes(connectFrom, node.id);
                          return;
                        }
                        setSelectedNodeId(node.id);
                        setConnectFrom((current) => (current === node.id ? null : node.id));
                        setCanvasMessage(
                          connectFrom === node.id
                            ? 'Đã hủy nối node.'
                            : `Đã chọn ${node.title}. Bấm cổng vào node đích.`,
                        );
                      }}
                    >
                      <span aria-hidden="true">+</span>
                    </button>
                  </article>
                );
              })}
            </div>
            {canvasMessage ? (
              <div
                className="absolute right-3 bottom-3 z-20 rounded-lg border border-[#414954] bg-[#20252d] px-3 py-2 text-xs text-[#e5eaf2]"
                role="status"
              >
                {canvasMessage}
              </div>
            ) : null}
          </div>

          {configOpen && selectedNode ? (
            <div
              className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-4"
              onClick={() => setConfigOpen(false)}
            >
              <section
                ref={configDialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="node-config-title"
                tabIndex={-1}
                className="max-h-[min(92vh,900px)] w-full max-w-4xl overflow-y-auto rounded-2xl border border-(--line) bg-white p-5 text-(--ink) shadow-2xl outline-none dark:bg-(--surface) sm:p-7"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setConfigOpen(false);
                }}
              >
                <header className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h2 id="node-config-title" className="m-0 text-lg font-semibold">
                      Cấu hình node
                    </h2>
                    <p className="m-0 mt-1 text-xs text-(--muted)">
                      {nodeMeta[nodeDraft?.kind ?? selectedNode.kind].category}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      className={btn + ' min-h-11 border-[#f1b4b0] bg-[#fff4f2] px-4 text-[#b42318] hover:bg-[#fee4e2]'}
                      type="button"
                      onClick={() => removeNode(selectedNode.id)}
                    >
                      <Icon name="trash" size={15} />
                      Xóa node
                    </button>
                    <button
                      className={btn}
                      type="button"
                      aria-label="Đóng cấu hình node"
                      onClick={() => setConfigOpen(false)}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                </header>
                <div className="grid gap-4">
                  <section
                    className="grid gap-3 rounded-xl border border-(--line) bg-(--raised)/50 p-4"
                    aria-labelledby="node-info-heading"
                  >
                    <h3
                      id="node-info-heading"
                      className="m-0 text-xs font-semibold uppercase tracking-wide text-(--muted)"
                    >
                      Thông tin node
                    </h3>
                    <div className="grid gap-3 md:grid-cols-2">
                      <label className="grid gap-1 text-[13px] font-medium">
                        Loại node
                        <select
                          className={field}
                          aria-label="Loại node"
                          value={nodeDraft?.kind ?? selectedNode.kind}
                          onChange={(event) => {
                            const kind = event.target.value as NodeKind;
                            setNodeDraft({
                              kind,
                              title: nodeMeta[kind].label,
                              details: nodeDefaults[kind],
                              ...(kind === 'manual' ? { triggerSource: 'manual' as const } : {}),
                              ...(isTriggerKind(kind) ? { triggerCondition: '' } : {}),
                              ...(kind === 'search' ? {} : { sourceUrl: undefined, referenceFile: undefined }),
                            });
                          }}
                        >
                          {!nodeGroups.some((group) => group.kinds.includes(nodeDraft?.kind ?? selectedNode.kind)) && (
                            <option value={nodeDraft?.kind ?? selectedNode.kind}>
                              {nodeMeta[nodeDraft?.kind ?? selectedNode.kind].label}
                            </option>
                          )}
                          {nodeGroups.map((group) => (
                            <optgroup key={group.label} label={group.label}>
                              {group.kinds.map((kind) => (
                                <option key={kind} value={kind}>
                                  {nodeMeta[kind].label}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                      <label className="grid gap-1 text-[13px] font-medium">
                        Tên node
                        <input
                          className={field}
                          value={nodeDraft?.title ?? selectedNode.title}
                          onChange={(event) =>
                            setNodeDraft((draft) => (draft ? { ...draft, title: event.target.value } : draft))
                          }
                        />
                      </label>
                      <label className="grid gap-1 text-[13px] font-medium md:col-span-2">
                        Mô tả / cấu hình
                        <textarea
                          className={field + ' min-h-24 resize-y'}
                          value={nodeDraft?.details ?? selectedNode.details}
                          onChange={(event) =>
                            setNodeDraft((draft) => (draft ? { ...draft, details: event.target.value } : draft))
                          }
                        />
                      </label>
                    </div>
                    {nodeDraft && isTriggerKind(nodeDraft.kind) && (
                      <section className="grid gap-3 rounded-xl border border-(--line) p-4 md:grid-cols-2">
                        <h3 className="m-0 text-sm font-semibold md:col-span-2">Điều kiện kích hoạt</h3>
                        {nodeDraft.kind === 'manual' && (
                          <label className="grid gap-1 text-[13px] font-medium">
                            Nguồn kích hoạt
                            <select
                              className={field}
                              value={nodeDraft.triggerSource ?? 'manual'}
                              onChange={(event) =>
                                setNodeDraft((draft) =>
                                  draft ? { ...draft, triggerSource: event.target.value as TriggerSource } : draft,
                                )
                              }
                            >
                              <option value="manual">Bấm chạy thủ công</option>
                              <option value="schedule">Theo lịch</option>
                              <option value="appEvent">Sự kiện trong app</option>
                            </select>
                          </label>
                        )}
                        <label className="grid gap-1 text-[13px] font-medium">
                          Mô tả điều kiện / chi tiết
                          <input
                            className={field}
                            value={nodeDraft.triggerCondition ?? ''}
                            onChange={(event) =>
                              setNodeDraft((draft) =>
                                draft ? { ...draft, triggerCondition: event.target.value.slice(0, 2000) } : draft,
                              )
                            }
                            placeholder={
                              nodeDraft.kind === 'scheduleTrigger'
                                ? 'Ví dụ: mỗi sáng thứ Hai lúc 9:00'
                                : nodeDraft.kind === 'appEventTrigger'
                                  ? 'Ví dụ: khi có tệp mới được thêm vào workspace'
                                  : nodeDraft.kind === 'messageReceived'
                                    ? 'Ví dụ: khi có tin nhắn mới trong Zalo đã chọn'
                                    : nodeDraft.kind === 'newFacebookComment'
                                      ? 'Ví dụ: Page và bài viết cần theo dõi (chưa hỗ trợ API)'
                                      : 'Ghi điều kiện bổ sung nếu cần'
                            }
                          />
                        </label>
                        <p className="m-0 text-xs text-(--muted) md:col-span-2">
                          Chỉ lưu cấu hình cục bộ. Runner chưa kết nối nên trigger chưa theo dõi lịch, sự kiện hay tin
                          nhắn; trigger bình luận Facebook cũng chưa có API hỗ trợ.
                        </p>
                      </section>
                    )}
                    {nodeDraft?.kind === 'search' && (
                      <section className="grid gap-3 rounded-xl border border-(--line) p-4 md:grid-cols-2">
                        <h3 className="m-0 text-sm font-semibold md:col-span-2">Nguồn tham chiếu</h3>
                        <label className="grid gap-1 text-[13px] font-medium">
                          URL tin tuyển dụng hoặc trang tìm kiếm
                          <input
                            className={field}
                            type="url"
                            value={nodeDraft.sourceUrl ?? ''}
                            onChange={(event) =>
                              setNodeDraft((draft) =>
                                draft ? { ...draft, sourceUrl: event.target.value.slice(0, 2048) } : draft,
                              )
                            }
                            placeholder="https://..."
                          />
                        </label>
                        <label className="grid gap-1 text-[13px] font-medium">
                          Chọn tệp tham chiếu
                          <input
                            className="text-xs"
                            type="file"
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              if (!file) return;
                              setNodeDraft((draft) =>
                                draft
                                  ? {
                                      ...draft,
                                      referenceFile: {
                                        name: file.name.slice(0, 240),
                                        type: file.type.slice(0, 160),
                                        size: file.size,
                                        lastModified: file.lastModified,
                                      },
                                    }
                                  : draft,
                              );
                            }}
                          />
                        </label>
                        {nodeDraft.referenceFile && (
                          <p className="m-0 text-xs text-(--muted) md:col-span-2">
                            Đã chọn: {nodeDraft.referenceFile.name} · {(nodeDraft.referenceFile.size / 1024).toFixed(1)}{' '}
                            KB
                          </p>
                        )}
                        <p className="m-0 text-xs text-(--muted)">
                          URL và thông tin tệp chỉ được lưu trong cấu hình cục bộ. Runner chưa kết nối; AI chưa xử lý
                          URL hoặc nội dung tệp. Nội dung tệp không được lưu.
                        </p>
                      </section>
                    )}
                  </section>
                  <section
                    className="grid gap-1.5 border-t border-(--line) pt-3"
                    aria-labelledby="node-connections-heading"
                  >
                    <h3
                      id="node-connections-heading"
                      className="m-0 text-xs font-semibold uppercase tracking-wide text-(--muted)"
                    >
                      Kết nối
                    </h3>
                    {incoming.map((edge) => {
                      const from = nodesById.get(edge.from);
                      return from ? (
                        <EdgeRow
                          key={edge.id}
                          label={`Từ: ${from.title}`}
                          onRemove={() =>
                            updateActive((workflow) => ({
                              ...workflow,
                              edges: workflow.edges.filter((item) => item.id !== edge.id),
                            }))
                          }
                        />
                      ) : null;
                    })}
                    {outgoing.map((edge) => {
                      const to = nodesById.get(edge.to);
                      return to ? (
                        <EdgeRow
                          key={edge.id}
                          label={`Đến: ${to.title}`}
                          onRemove={() =>
                            updateActive((workflow) => ({
                              ...workflow,
                              edges: workflow.edges.filter((item) => item.id !== edge.id),
                            }))
                          }
                        />
                      ) : null;
                    })}
                    {!incoming.length && !outgoing.length ? (
                      <p className="m-0 text-xs text-(--muted)">
                        Chưa có kết nối. Dùng cổng tròn trên canvas để nối node.
                      </p>
                    ) : null}
                  </section>
                  <section className="grid gap-2 border-t border-(--line) pt-3" aria-labelledby="runner-status-heading">
                    <h3
                      id="runner-status-heading"
                      className="m-0 text-xs font-semibold uppercase tracking-wide text-(--muted)"
                    >
                      Trạng thái runner
                    </h3>
                    <div className="rounded-lg border border-[#e8d4a5] bg-[#fff8e7] p-3 text-xs leading-5 text-[#604a1d]">
                      Đây là cấu hình workflow cục bộ. Runner chưa được kết nối; các node không chạy hành động, đọc dữ
                      liệu, gửi tin hoặc thư, sửa danh bạ, gọi AI, đăng nội dung hay tạo sự kiện/báo cáo.
                    </div>
                    {saveError ? (
                      <p className="m-0 text-sm text-[#b42318]" role="alert">
                        {saveError}
                      </p>
                    ) : null}
                  </section>
                </div>
                <footer className="sticky bottom-[-28px] -mx-5 -mb-7 mt-4 flex justify-between gap-3 border-t border-(--line) bg-white/95 px-5 py-3 backdrop-blur dark:bg-(--surface)/95 sm:-mx-7 sm:px-7">
                  <button
                    className={btn + ' min-h-11 border-(--blue) bg-(--blue) px-5 text-white hover:opacity-90'}
                    type="button"
                    onClick={() => {
                      if (!nodeDraft) return;
                      updateNode(selectedNode.id, (node) => ({
                        ...node,
                        ...nodeDraft,
                        ...(nodeDraft.kind === 'manual'
                          ? {}
                          : {
                              triggerSource: undefined,
                              ...(!isTriggerKind(nodeDraft.kind) ? { triggerCondition: undefined } : {}),
                            }),
                      }));
                      setConfigOpen(false);
                    }}
                  >
                    Cập nhật node
                  </button>
                </footer>
              </section>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}

function EdgeRow({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-(--line) px-2.5 py-2 text-xs">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <button
        className="cursor-pointer border-0 bg-transparent px-1 text-(--muted) hover:text-(--danger)"
        type="button"
        onClick={onRemove}
        aria-label={`Ngắt ${label}`}
      >
        Ngắt
      </button>
    </div>
  );
}
