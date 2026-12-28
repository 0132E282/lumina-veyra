import type { IconName } from '@/components/Icon';

export type NodeKind =
  | 'manual'
  | 'facebook'
  | 'mail'
  | 'zalo'
  | 'report'
  | 'inbox'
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
  | 'search'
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
  | 'readDriveFile'
  | 'uploadDriveFile'
  | 'createDriveFolder'
  | 'messageReceived'
  | 'checkFacebookComments'
  | 'replyFacebookComment'
  | 'scheduleTrigger'
  | 'mailReceived'
  | 'newFacebookComment';
export type Point = { x: number; y: number };
export type ReferenceFile = { name: string; type: string; size: number; lastModified: number };
export type FlowNode = Point & {
  id: string;
  kind: NodeKind;
  title: string;
  details: string;
  sourceUrl?: string;
  referenceFile?: ReferenceFile;
  /** Node khởi đầu chạy khi khớp một trong các điều kiện này. */
  /** Giá trị các trường cấu hình theo loại node, xem `nodeFields`. */
  config?: Record<string, string>;
  /** Trường lấy dữ liệu từ đầu ra của một bước phía trước, theo khóa trường. */
  refs?: Record<string, FieldRef>;
};
export type FieldRef = { node: string; output: string };
export type FlowEdge = { id: string; from: string; to: string };
export type Workflow = {
  /** false: tắt, không tự chạy. Không có giá trị nghĩa là đang bật. */
  enabled?: boolean;
  id: string;
  name: string;
  description?: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
};
export type View = Point & { zoom: number };
export type ActivePointer = { id: number; startClient: Point; startPosition: Point; nodeId: string | null };
export type NodeFilter = { type: 'all' | 'trigger' | 'action' | 'unlinked'; text: string };
export type NodeMeta = { label: string; category: string; icon: IconName; tint: string };
export type Wire = { from: string; x: number; y: number; over: string | null };
export type NodeDraft = Omit<FlowNode, 'id' | 'x' | 'y'>;
