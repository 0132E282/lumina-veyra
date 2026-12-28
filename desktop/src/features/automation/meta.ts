import type { NodeKind, NodeMeta } from './types';

export const triggerKinds: NodeKind[] = [
  'manual',
  'scheduleTrigger',
  'mailReceived',
  'messageReceived',
  'newFacebookComment',
];
export const isTriggerKind = (kind: NodeKind) => triggerKinds.includes(kind);
export const kinds: NodeKind[] = [
  'manual',
  'facebook',
  'mail',
  'zalo',
  'report',
  'inbox',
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
  'search',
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
  'readDriveFile',
  'uploadDriveFile',
  'createDriveFolder',
  'messageReceived',
  'checkFacebookComments',
  'replyFacebookComment',
  'scheduleTrigger',
  'mailReceived',
  'newFacebookComment',
];
export const nodeGroups: { label: string; kinds: NodeKind[] }[] = [
  {
    label: 'Workflow',
    kinds: ['manual', 'scheduleTrigger', 'mailReceived', 'messageReceived'],
  },
  {
    label: 'Workspace',
    kinds: ['search', 'facebook', 'mail', 'zalo', 'report', 'inbox', 'content', 'calendar'],
  },
  { label: 'Nhắn tin và email', kinds: ['sendMessage', 'readInbox', 'sendEmail', 'sendAttachment'] },
  {
    label: 'Bài đăng và bình luận Facebook',
    kinds: ['publishFacebookPage', 'scheduleFacebookPagePost', 'checkFacebookComments', 'replyFacebookComment'],
  },
  {
    label: 'Inbox · thao tác cục bộ',
    kinds: ['pinConversation', 'markConversationRead', 'hideConversation', 'labelConversation'],
  },
  { label: 'Discord', kinds: ['reactDiscordMessage', 'editDiscordMessage', 'deleteDiscordMessage'] },
  {
    label: 'Nội dung',
    kinds: ['generateContent', 'publishContent', 'createDraft', 'updateDraft', 'deleteDraft'],
  },
  { label: 'Lịch', kinds: ['createCalendarEvent', 'createReminder', 'deleteReminder'] },
  { label: 'Báo cáo', kinds: ['generateReport'] },
  { label: 'Tệp và Google Drive', kinds: ['readDriveFile', 'uploadDriveFile', 'createDriveFolder'] },
];
export const nodeMeta: Record<NodeKind, NodeMeta> = {
  manual: { label: 'Khởi chạy thủ công', category: 'Trigger', icon: 'play', tint: 'bg-[#223451] text-[#a9c7ff]' },
  facebook: { label: 'Facebook', category: 'Cấu hình cục bộ', icon: 'chat', tint: 'bg-[#203958] text-[#9ac5ff]' },
  mail: { label: 'Email', category: 'Cấu hình cục bộ', icon: 'mail', tint: 'bg-[#493126] text-[#f3b58c]' },
  zalo: { label: 'Zalo', category: 'Cấu hình cục bộ', icon: 'chat', tint: 'bg-[#1b3d4d] text-[#9edcf1]' },
  report: {
    label: 'Báo cáo',
    category: 'Báo cáo',
    icon: 'content',
    tint: 'bg-[#303b2b] text-[#b5d89c]',
  },
  inbox: { label: 'Inbox', category: 'Cấu hình cục bộ', icon: 'chat', tint: 'bg-[#26394a] text-[#a9cbe7]' },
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
  search: { label: 'Tìm kiếm', category: 'Cấu hình cục bộ', icon: 'search', tint: 'bg-[#1d3b37] text-[#90dfc5]' },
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
    label: 'Khi có tin nhắn tới',
    category: 'Trigger',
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
    category: 'Trigger · chạy khi app mở',
    icon: 'calendar',
    tint: 'bg-[#45312e] text-[#f0b4a2]',
  },
  mailReceived: {
    label: 'Khi có mail gửi tới',
    category: 'Trigger',
    icon: 'bolt',
    tint: 'bg-[#25384d] text-[#a9c7ed]',
  },
  newFacebookComment: {
    label: 'Khi có người bình luận (Facebook Page)',
    category: 'Trigger · chưa hoạt động',
    icon: 'chat',
    tint: 'bg-[#203958] text-[#9ac5ff]',
  },
};
export const nodeDefaults: Record<NodeKind, string> = {
  manual: 'Cấu hình điểm bắt đầu thủ công. Runner chưa kết nối; không khởi chạy bước nào.',
  facebook: 'Cấu hình bước Facebook cục bộ. Runner chưa kết nối; không đọc hoặc đăng nội dung trên Facebook.',
  mail: 'Cấu hình bước Email cục bộ. Runner chưa kết nối; không đọc hoặc gửi thư.',
  zalo: 'Cấu hình bước Zalo cục bộ. Runner chưa kết nối; không đọc hoặc gửi tin nhắn.',
  report: 'Điền công việc và email nhận; đến giờ đã đặt, app tự gửi báo cáo.',
  inbox: 'Cấu hình bước Inbox cục bộ. Runner chưa kết nối; không đọc hoặc gửi tin nhắn.',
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
  search: 'Nhập từ khóa và chọn nơi tìm. Runner chưa kết nối; node chỉ lưu cấu hình.',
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
  readDriveFile: 'Chỉ lưu cấu hình đọc tệp. App chưa kết nối Google Drive API; node không tải hoặc đọc nội dung tệp.',
  uploadDriveFile:
    'Chỉ lưu cấu hình lưu hoặc tải tệp lên Drive. App chưa kết nối Google Drive API; node không tải lên hoặc ghi tệp.',
  createDriveFolder: 'Chỉ lưu cấu hình tạo thư mục Drive. App chưa kết nối Google Drive API; node không tạo thư mục.',
  messageReceived: 'Chọn nền tảng nhận tin. Runner chưa kết nối; node chỉ lưu cấu hình.',
  checkFacebookComments:
    'Placeholder cấu hình. App hiện không có API kiểm tra bình luận Facebook Page; runner chưa kết nối và node không đọc bình luận.',
  replyFacebookComment:
    'Placeholder cấu hình. App hiện không có API trả lời bình luận Facebook Page; runner chưa kết nối và node không gửi phản hồi.',
  scheduleTrigger:
    'Chỉ lưu điều kiện lịch cục bộ. Runner chưa kết nối nên lịch không được đăng ký và không kích hoạt workflow.',
  mailReceived: 'Chọn tài khoản mail. Runner chưa kết nối; node chỉ lưu cấu hình.',
  newFacebookComment:
    'Chỉ lưu cấu hình trigger khi có người bình luận trên Facebook Page. Runner chưa kết nối nên không tự khởi chạy workflow.',
};
export const conditionHints: Partial<Record<NodeKind, string>> = {
  manual: 'Ghi chú (không bắt buộc)',
  scheduleTrigger: 'Ví dụ: mỗi sáng thứ Hai lúc 9:00',
  mailReceived: 'Ví dụ: khi có tệp mới được thêm vào workspace',
  messageReceived: 'Ví dụ: khi có tin nhắn mới trong Zalo đã chọn',
  newFacebookComment: 'Ví dụ: Page và bài viết cần theo dõi',
};
