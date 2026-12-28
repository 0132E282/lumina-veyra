import { conditionHints, triggerKinds } from './meta';
import type { FlowNode, NodeKind } from './types';

export type NodeField = {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'email' | 'datetime-local' | 'select' | 'file' | 'checks' | 'accounts';
  required?: boolean;
  /** Chỉ bắt buộc khi trường khác đang có giá trị này. */
  requiredWhen?: { key: string; value: string };
  options?: string[];
  /** Select luôn có giá trị: chưa chọn thì dùng lựa chọn đầu tiên. */
  preset?: boolean;
  placeholder?: string;
  /** Ô tệp cho chọn nhiều tệp; tên nối bằng FILE_SEPARATOR. */
  multiple?: boolean;
};

export const FILE_SEPARATOR = ' | ';

type Extra = Partial<NodeField>;
const text = (key: string, label: string, extra: Extra = {}): NodeField => ({ key, label, type: 'text', ...extra });
const area = (key: string, label: string, extra: Extra = {}): NodeField =>
  text(key, label, { type: 'textarea', ...extra });
const choice = (key: string, label: string, options: string[]): NodeField =>
  text(key, label, { type: 'select', options, preset: true });
const required = { required: true };

const channel = text('channel', 'Kênh', {
  type: 'select',
  options: ['Zalo', 'Messenger', 'LinkedIn', 'Telegram', 'Discord'],
  required: true,
});
const conversation = text('conversation', 'Hội thoại', { required: true, placeholder: 'Tên người hoặc nhóm' });
const recipient = text('recipient', 'Người nhận', { required: true, placeholder: 'Tên người hoặc nhóm' });
const content = area('content', 'Nội dung', required);
const time = text('time', 'Thời gian', { type: 'datetime-local', required: true });
const page = text('page', 'Facebook Page', { required: true, placeholder: 'Tên Page' });
const draftName = text('draft', 'Tên bản nháp', required);
const message = text('message', 'Tin nhắn cần thao tác', { required: true, placeholder: 'Trích đoạn nội dung tin' });
const query = text('query', 'Từ khóa', required);
const driveFile = text('file', 'Tên tệp', required);
const folder = text('folder', 'Thư mục');

/** Trường cấu hình theo loại node; loại không có trong bảng chỉ dùng ô mô tả. */
export const nodeFields: Partial<Record<NodeKind, NodeField[]>> = {
  report: [
    area('tasks', 'Công việc trong báo cáo (mỗi dòng một việc)'),
    text('to', 'Gửi đến email (để trống thì không gửi)', { type: 'email' }),
    text('accounts', 'Gửi từ (dùng tài khoản đầu tiên được chọn)', { type: 'accounts' }),
  ],
  sendEmail: [
    text('to', 'Người nhận', { type: 'email', required: true, placeholder: 'ten@congty.com' }),
    text('subject', 'Tiêu đề', required),
    area('body', 'Nội dung', required),
    text('attachment', 'Tệp đính kèm', { placeholder: 'Ví dụ: CV đã điều chỉnh' }),
  ],
  sendMessage: [channel, recipient, content],
  readInbox: [channel, { ...conversation, required: false }],
  sendAttachment: [
    channel,
    recipient,
    text('file', 'Tệp', { type: 'file', required: true }),
    area('content', 'Lời nhắn'),
  ],
  search: [
    query,
    text('sources', 'Nơi tìm', {
      type: 'checks',
      options: ['Tin nhắn', 'Google Drive', 'Facebook', 'LinkedIn', 'Google'],
    }),
  ],
  pinConversation: [channel, conversation, choice('action', 'Thao tác', ['Ghim', 'Bỏ ghim'])],
  markConversationRead: [channel, conversation, choice('action', 'Thao tác', ['Đã đọc', 'Chưa đọc'])],
  hideConversation: [channel, conversation, choice('action', 'Thao tác', ['Ẩn', 'Hiện'])],
  labelConversation: [
    channel,
    conversation,
    choice('action', 'Thao tác', ['Gắn nhãn', 'Bỏ nhãn']),
    text('label', 'Nhãn', required),
  ],
  reactDiscordMessage: [
    conversation,
    message,
    text('emoji', 'Biểu cảm', required),
    choice('action', 'Thao tác', ['Thả', 'Gỡ']),
  ],
  editDiscordMessage: [conversation, message, area('content', 'Nội dung mới', required)],
  deleteDiscordMessage: [conversation, message],
  publishFacebookPage: [page, content],
  scheduleFacebookPagePost: [page, content, time],
  checkFacebookComments: [page],
  replyFacebookComment: [page, content],
  generateContent: [area('prompt', 'Hướng dẫn tạo nội dung', required)],
  publishContent: [text('target', 'Kênh đăng', required), content],
  createDraft: [text('title', 'Tiêu đề bản nháp', required), content],
  updateDraft: [draftName, area('content', 'Nội dung mới', required)],
  deleteDraft: [draftName],
  createReminder: [text('title', 'Nội dung nhắc', required), time],
  deleteReminder: [text('reminder', 'Nhắc hẹn cần xóa', required)],
  readDriveFile: [driveFile],
  uploadDriveFile: [text('file', 'Tệp', { type: 'file', required: true }), folder],
  createDriveFolder: [text('name', 'Tên thư mục', required), { ...folder, label: 'Thư mục cha' }],
};

// Mỗi điều kiện kích hoạt là một node riêng, có một ô điều kiện.
for (const kind of triggerKinds)
  if (kind !== 'manual')
    nodeFields[kind] = [
      text('when', kind === 'scheduleTrigger' ? 'Thời gian chạy' : 'Điều kiện', {
        required: true,
        placeholder: conditionHints[kind],
      }),
    ];
// Mail đến là node riêng, không cần cấu hình; tin nhắn chỉ cần chọn nền tảng.
nodeFields.mailReceived = [text('accounts', 'Tài khoản mail áp dụng', { type: 'accounts' })];
nodeFields.messageReceived = [choice('platform', 'Nền tảng', ['Tất cả', 'Zalo', 'Messenger', 'LinkedIn', 'Discord'])];

type Output = { key: string; label: string };
const out = (key: string, label: string): Output => ({ key, label });

/** Dữ liệu mỗi loại bước đưa ra cho các bước phía sau (khi runner có mới có giá trị thật). */
export const nodeOutputs: Partial<Record<NodeKind, Output[]>> = {
  search: [out('results', 'Kết quả tìm được')],
  generateContent: [out('content', 'Nội dung đã tạo')],
  generateReport: [out('report', 'Báo cáo')],
  readInbox: [out('messages', 'Tin đã đọc')],
  findContact: [out('contact', 'Liên hệ tìm được')],
  readDriveFile: [out('content', 'Nội dung tệp')],
};

/** Chỉ ô nhập chữ, email và tệp nhận được dữ liệu của bước trước. */
export const acceptsRef = (field: NodeField) => ['text', 'textarea', 'email', 'file'].includes(field.type);

type Config = FlowNode['config'];
type Refs = FlowNode['refs'];

export const fieldValue = (field: NodeField, config: Config) =>
  config?.[field.key] ?? (field.preset ? (field.options?.[0] ?? '') : '');

export function isRequired(field: NodeField, fields: NodeField[], config: Config) {
  if (field.required) return true;
  if (!field.requiredWhen) return false;
  const other = fields.find((item) => item.key === field.requiredWhen!.key);
  return !!other && fieldValue(other, config) === field.requiredWhen.value;
}

export const missingFields = (kind: NodeKind, config: Config, refs: Refs) => {
  const fields = nodeFields[kind] ?? [];
  return fields.filter(
    (field) => isRequired(field, fields, config) && !refs?.[field.key] && !fieldValue(field, config).trim(),
  );
};

/** Các trường đã điền, dùng cho thẻ node và ô lọc. */
export const filledFields = (node: Pick<FlowNode, 'kind' | 'config' | 'refs'>) =>
  (nodeFields[node.kind] ?? []).flatMap((field) => {
    if (node.refs?.[field.key]) return [{ label: field.label, value: '← từ bước trước' }];
    const value = node.config?.[field.key]?.trim();
    return value
      ? [{ label: field.label, value: value.replace('T', field.type === 'datetime-local' ? ' ' : 'T') }]
      : [];
  });
