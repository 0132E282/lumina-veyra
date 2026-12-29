import { appendFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Gender,
  Reactions,
  SyncDeviceStatus,
  ThreadType,
  Zalo,
  type API,
  type Credentials,
  type Message,
  type SendMessageQuote,
} from 'zca-js';

// Prototype only: the process must be owned by the native core, never by the webview.
// Credentials cross only the private native-worker pipe; the OS vault owns persistence.
export type LoginEvent =
  { kind: 'qr'; image: string } | { kind: 'scanned' } | { kind: 'expired' } | { kind: 'declined' };
export type ChatMessage = {
  historical?: boolean;
  threadId: string;
  group: boolean;
  id: string;
  sender: string;
  senderId?: string;
  mentions?: { uid: string; pos: number; len: number }[];
  unsupported?: boolean;
  quotable?: boolean;
  quote?: SendMessageQuote;
  replyTo?: { sender: string; text: string };
  kind?: 'image' | 'file';
  attachment?: {
    animation?: { sprite: string; frames: number; duration: number };
    kind: 'image' | 'file';
    url: string;
    thumb?: string;
    filename: string | null;
    size: number | null;
  };
  text: string;
  timestamp: string;
  self: boolean;
};
export type AccountProfile = {
  name: string | null;
  displayName: string | null;
  zaloName: string | null;
  statusText?: string | null;
  avatarUrl: string | null;
};
export type GroupThread = { id: string; name: string | null };
function profileGender(value: unknown): { gender?: 'male' | 'female' } {
  if (value === Gender.Male) return { gender: 'male' };
  if (value === Gender.Female) return { gender: 'female' };
  return {};
}
export type ThreadProfile = {
  gender?: 'male' | 'female';
  id: string;
  group: boolean;
  name: string | null;
  avatarUrl: string | null;
  /** A group without its own picture: portraits of some members (for a collage) and how many members there are. */ memberAvatars?: string[];
  memberCount?: number;
  /** Group where only admins may send (Zalo's lockSendMsg) and this account is not one of them. */ sendRestricted?: boolean;
};
const reactions = new Map<string, Reactions>([
  ['👍', Reactions.LIKE],
  ['❤️', Reactions.HEART],
  ['😂', Reactions.HAHA],
  ['😮', Reactions.WOW],
  ['😢', Reactions.CRY],
  ['😡', Reactions.ANGRY],
  ['', Reactions.NONE],
]);

// zca-js downloads Zalo's phone sync module at runtime. Require a matching SHA-256 digest.
const providerFetch: typeof fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname.endsWith('.wasm')) {
    if (url.origin !== 'https://chat.zalo.me') throw new Error('Unexpected sync origin');
    return fetch(input, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      integrity: 'sha256-xOUvPz1gGU/QuRTRPGXYmyZlZ4VOFxYntnfb0NK0Qx8=',
    });
  }
  return fetch(input, options);
};
export const ZALO_OPTIONS = { selfListen: true, polyfill: providerFetch };
function stableId(id: unknown): string | null {
  if (typeof id === 'string' && /^\d{1,128}$/.test(id) && /[1-9]/.test(id)) return id;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

function stickerContent(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string' && raw.length <= 8192) {
    try {
      raw = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (typeof raw === 'number') return { id: raw };
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function stickerUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 4096) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /\.(?:zadn|zdn)\.vn$/.test(u.hostname) && !u.port && !u.username && !u.password;
  } catch {
    return false;
  }
}

function stickerImage(content: Record<string, unknown>): NonNullable<ChatMessage['attachment']> | null {
  const url = [content.stickerWebpUrl, content.stickerUrl, content.href, content.url, content.thumb].find(stickerUrl);
  if (!url) return null;
  const frames = Number(content.totalFrames);
  const sprite = content.stickerSpriteUrl;
  const animation =
    stickerUrl(sprite) && Number.isInteger(frames) && frames > 1 && frames <= 120
      ? { sprite, frames, duration: Number(content.duration) || 0 }
      : null;
  return { kind: 'image', url, thumb: url, filename: '[Nhãn dán]', size: null, ...(animation ? { animation } : {}) };
}

// Nhật ký chẩn đoán dùng chung cho worker: một tệp, giới hạn 64 KB, chỉ chủ máy đọc được.
// Không ghi nội dung tin, người nhận hay địa chỉ.
export function diagnostic(topic: string, line: string) {
  const file = join(tmpdir(), 'lumina-zalo.log');
  try {
    const clean = line.replace(/https?:\/\/\S+/gi, '<url>').slice(0, 600);
    const write = existsSync(file) && statSync(file).size > 65_536 ? writeFileSync : appendFileSync;
    write(file, `${new Date().toISOString()} ${topic} ${clean}\n`, { mode: 0o600 });
  } catch {
    /* Không ghi được thì bỏ qua. */
  }
}

function withStickerDetail(
  details: Awaited<ReturnType<API['getStickersDetail']>>,
  id: number,
  message: ChatMessage,
): ChatMessage {
  const detail = details.find((item) => Number(item.id) === id);
  const attachment = detail && stickerImage(detail);
  // Chỉ ghi khi không lấy được ảnh.
  if (!attachment)
    diagnostic('sticker', `details=${details.length} keys=${detail ? Object.keys(detail).join(',') : ''}`);
  if (attachment) return { ...message, unsupported: false, kind: 'image', attachment };
  return message;
}

// The native layer validates and downloads the preview. No CDN URL enters the UI.
export async function resolveSticker(
  api: Pick<API, 'getStickersDetail'>,
  raw: unknown,
  message: ChatMessage,
): Promise<ChatMessage> {
  const content = stickerContent(raw);
  const id = Number(stableId(content.stickerId ?? content.sticker_id ?? content.id));
  if (!id || !Number.isSafeInteger(id) || message.attachment?.animation) {
    if (!message.attachment) diagnostic('sticker', `no-id keys=${Object.keys(content).join(',')} raw=${typeof raw}`);
    return message;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const details = await Promise.race([
      api.getStickersDetail(id),
      new Promise<never>((_, reject) => {
        timer = setTimeout(reject, 3500);
      }),
    ]);
    return withStickerDetail(details, id, message);
  } catch (error) {
    diagnostic('sticker', error instanceof Error ? `failed ${error.name} ${error.message}` : 'timeout');
    /* Keep the message even if the catalogue is offline. */
  } finally {
    if (timer != null) clearTimeout(timer);
  }
  return message;
}

// Sự kiện hệ thống của Zalo (không phải nội dung chat): chat.undo = thu hồi tin, chat.delete = xóa phía mình.
export function zaloSystemUndo(
  message: Message,
  groupId?: string,
): { threadId: string; group: boolean; messageId: string; actor: 'self' | 'other' } | null {
  const data = message?.data;
  if (!data || data.msgType !== 'chat.undo') return null;
  const content = data.content && typeof data.content === 'object' ? (data.content as Record<string, unknown>) : null;
  const raw = content?.globalMsgId;
  const messageId = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
  const threadId = stableId(groupId ?? message.threadId);
  if (!/^\d{1,40}$/.test(messageId) || !threadId) return null;
  const group = groupId != null || message.type === ThreadType.Group;
  return { threadId, group, messageId, actor: message.isSelf ? 'self' : 'other' };
}

// Attachment bodies may contain private URLs or provider-specific structures; do
// not expose them until they are supported. Keep a truthful visible placeholder.
type MessageData = Message['data'];
type Card = Record<string, unknown>;

const attachmentLabels: Record<string, string> = {
  'chat.sticker': '[Nhãn dán]',
  'chat.photo': '[Ảnh Zalo chưa được hỗ trợ]',
  'chat.gif': '[Ảnh động Zalo chưa được hỗ trợ]',
  'chat.video.msg': '[Video Zalo chưa được hỗ trợ]',
  'chat.voice': '[Tin nhắn thoại Zalo chưa được hỗ trợ]',
  'share.file': '[Tệp Zalo chưa được hỗ trợ]',
};

function messageCard(content: unknown): Card | null {
  return content && typeof content === 'object' && !Array.isArray(content) ? (content as Card) : null;
}

const cardText = (value: unknown) =>
  typeof value === 'string'
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 200)
    : '';

function messageCallAction(msgType: string, card: Card | null) {
  if (/call/i.test(String(msgType))) return String(msgType);
  const action = card?.action;
  return typeof action === 'string' && /call/i.test(action) ? action : '';
}

function callSummary(msgType: string, card: Card | null) {
  const callAction = messageCallAction(msgType, card);
  if (!callAction) return '';
  // Tiêu đề dạng định danh kỹ thuật (vd "sendBubbleMessage") không dành cho người dùng.
  const isTechnicalId = (value: string) => !/\s/.test(value) && /^[a-z][A-Za-z0-9_]*$/.test(value);
  const callTitleRaw = cardText(card?.title);
  const callTitle = callTitleRaw && !isTechnicalId(callTitleRaw) ? callTitleRaw : '';
  const callDescription = cardText(card?.description);
  const callLabel = callTitle || callDescription || defaultCallLabel(callAction);
  const callExtra = callTitle && callDescription && callDescription !== callTitle ? callDescription : '';
  return `📞 ${callLabel}${callExtra ? ` · ${callExtra}` : ''}`;
}

function defaultCallLabel(action: string) {
  return /miss/i.test(action) ? 'Cuộc gọi nhỡ' : 'Cuộc gọi';
}

function photoCaptionFor(msgType: string, card: Card | null, callText: string) {
  return !callText && msgType === 'chat.photo' && card && typeof card.title === 'string'
    ? card.title
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 4000)
    : '';
}

function linkSummary(msgType: string, card: Card | null, callText: string) {
  const caption = typeof card?.title === 'string' ? card.title.trim() : '';
  const linkCard =
    !callText && !attachmentLabels[msgType] && card && (msgType === 'chat.link' || /^https?:\/\//i.test(caption));
  const href = linkCard && typeof card.href === 'string' && /^https?:\/\/[^\s]+$/i.test(card.href) ? card.href : '';
  return linkCard ? (/https?:\/\//i.test(caption) ? caption : [caption, href].filter(Boolean).join('\n')) : '';
}

function logUnsupported(data: MessageData, callText: string, cardTitle: string) {
  // Tạm thời: ghi hình dạng (tên trường, giá trị ngắn không phải liên kết) của tin lạ và tin cuộc gọi (call: true) để dựng giao diện cuộc gọi; sẽ bỏ sau.
  if (callText || (!cardTitle && !attachmentLabels[data.msgType] && typeof data.content !== 'string')) {
    try {
      const shape = (value: unknown, depth = 0): unknown =>
        value && typeof value === 'object' && !Array.isArray(value) && depth < 3
          ? Object.fromEntries(
              Object.entries(value)
                .slice(0, 20)
                .map(([key, item]) => [key.slice(0, 40), shape(item, depth + 1)]),
            )
          : typeof value === 'string'
            ? `<chuỗi ${value.length}>`
            : typeof value === 'number' || typeof value === 'boolean'
              ? value
              : Array.isArray(value)
                ? `<array ${value.length}>`
                : null;
      diagnostic(
        'unsupported',
        JSON.stringify({
          msgType: String(data.msgType).slice(0, 60),
          ...(callText ? { call: true } : {}),
          content: shape(data.content),
        }),
      );
    } catch {
      /* chỉ để chẩn đoán */
    }
  }
}

function unsupportedLabel(data: MessageData, card: Card | null) {
  return `[Nội dung Zalo chưa được hỗ trợ${typeof data.msgType === 'string' && /^[\w.]{1,40}$/.test(data.msgType) ? `: ${data.msgType}` : ''}${
    card
      ? ` {${Object.entries(card)
          .slice(0, 8)
          .map(([key, value]) =>
            /^\w{1,24}$/.test(key)
              ? `${key}${typeof value === 'string' && value.length <= 40 && /^[\w. -]+$/.test(value) ? `=${value}` : ''}`
              : '',
          )
          .filter(Boolean)
          .join(', ')}}`
      : ''
  }]`;
}

function messageDisplay(data: MessageData, card: Card | null) {
  const callText = callSummary(data.msgType, card);
  const photoCaption = photoCaptionFor(data.msgType, card, callText);
  const linkText = linkSummary(data.msgType, card, callText);
  const cardTitle = !callText && !photoCaption && card ? cardText(card.title) : '';
  logUnsupported(data, callText, cardTitle);
  const knownText = callText || linkText || photoCaption || (cardTitle && '[' + cardTitle + ']');
  if (knownText) return { text: knownText, photoCaption, unsupported: false };
  const label = attachmentLabels[data.msgType];
  if (!label && typeof data.content === 'string') return { text: data.content, photoCaption, unsupported: false };
  return { text: label ?? unsupportedLabel(data, card), photoCaption, unsupported: true };
}

function messageMentions(data: MessageData, group: boolean, text: string) {
  // Offsets are meaningful only while the displayed text is the provider's exact text.
  const rawMentions = (data as { mentions?: unknown }).mentions;
  return group && typeof data.content === 'string' && text === data.content && Array.isArray(rawMentions)
    ? rawMentions.slice(0, 100).flatMap((entry: unknown) => {
        if (!entry || typeof entry !== 'object') return [];
        const { uid, pos, len, type } = entry as Record<string, unknown>;
        if (
          typeof uid !== 'string' ||
          !/^[1-9]\d{0,127}$/.test(uid) ||
          type !== 0 ||
          !Number.isSafeInteger(pos) ||
          !Number.isSafeInteger(len)
        )
          return [];
        const start = pos as number,
          length = len as number;
        if (
          start < 0 ||
          length <= 1 ||
          start + length > text.length ||
          !text.slice(start, start + length).startsWith('@')
        )
          return [];
        return [{ uid, pos: start, len: length }];
      })
    : [];
}

function attachmentName(content: Card) {
  const rawName = content.title ?? content.name ?? content.fileName;
  return typeof rawName === 'string'
    ? rawName
        .replace(/[\/\\\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, 180) || null
    : null;
}

function attachmentSize(content: Card) {
  let params: Record<string, unknown> = {};
  if (typeof content.params === 'string' && content.params.length <= 4096) {
    try {
      const parsed: unknown = JSON.parse(content.params);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) params = parsed as Record<string, unknown>;
    } catch {
      /* Ignore malformed params. */
    }
  }
  const rawSize = content.size ?? content.fileSize ?? content.totalSize ?? params.fileSize ?? params.size;
  const parsedSize = typeof rawSize === 'string' && /^\d{1,15}$/.test(rawSize) ? Number(rawSize) : rawSize;
  return typeof parsedSize === 'number' && Number.isSafeInteger(parsedSize) && parsedSize >= 0 ? parsedSize : null;
}

function voiceAttachment(content: Card): ChatMessage['attachment'] | null {
  const params = stickerContent(content.params);
  const url = [content.m4aUrl, params.m4aUrl, content.voiceUrl, content.href, content.url].find(stickerUrl);
  if (url) return { kind: 'file', url, filename: 'voice.m4a', size: null };
  return null;
}

function fileAttachment(msgType: string, content: Card): ChatMessage['attachment'] | null {
  const filename = attachmentName(content);
  const size = attachmentSize(content);
  const url = content.href || content.url;
  const thumb = typeof content.thumb === 'string' && content.thumb.length <= 4096 ? content.thumb : null;
  if (msgType === 'chat.gif' && stickerUrl(url)) return { kind: 'image', url, filename: 'Ảnh động.gif', size };
  if (msgType !== 'chat.gif' && typeof url === 'string' && url.length <= 4096)
    return {
      kind: msgType === 'chat.photo' ? 'image' : 'file',
      url,
      ...(thumb ? { thumb } : {}),
      filename,
      size,
    };
  return null;
}

function readAttachment(data: MessageData, card: Card | null, historicalGroup: boolean) {
  if (historicalGroup) return null;
  if (data.msgType === 'chat.sticker') return stickerImage(stickerContent(data.content));
  if (data.msgType === 'chat.voice') return voiceAttachment(stickerContent(data.content));
  if (!card || !['chat.photo', 'chat.gif', 'share.file'].includes(data.msgType)) return null;
  return fileAttachment(data.msgType, card);
}

function messageReply(data: MessageData) {
  const rawQuote = (data as { quote?: { msg?: unknown; attach?: unknown; fromD?: unknown } }).quote;
  const replyText =
    rawQuote && typeof rawQuote.msg === 'string' && rawQuote.msg.trim()
      ? rawQuote.msg.trim().slice(0, 300)
      : rawQuote && rawQuote.attach
        ? '[Tệp đính kèm]'
        : '';
  return rawQuote && replyText
    ? { sender: typeof rawQuote.fromD === 'string' ? rawQuote.fromD.slice(0, 120) : '', text: replyText }
    : null;
}

function messageMetadata(data: MessageData, group: boolean, text: string) {
  const senderId = typeof data.uidFrom === 'string' && /^\d{1,128}$/.test(data.uidFrom) ? data.uidFrom : null;
  const mentions = messageMentions(data, group, text);
  const replyTo = messageReply(data);
  return {
    sender: typeof data.dName === 'string' ? data.dName.slice(0, 256) : '',
    ...(senderId && { senderId }),
    ...(mentions.length > 0 && { mentions }),
    ...(replyTo && { replyTo }),
  };
}

function messageIdentity(message: Message, groupId?: string) {
  const data = message?.data;
  if (!data) return null;
  if (data.msgType === 'chat.undo' || data.msgType === 'chat.delete') return null;
  const id = stableId(data.msgId);
  const threadId = stableId(groupId ?? message.threadId);
  if (!id || !threadId || (!groupId && message.type !== ThreadType.Group && message.type !== ThreadType.User))
    return null;
  return { id, threadId, group: groupId != null || message.type === ThreadType.Group };
}

export function normalizeMessage(message: Message, groupId?: string): ChatMessage | null {
  const identity = messageIdentity(message, groupId);
  if (!identity) return null;
  const data = message.data;
  const card = messageCard(data.content);
  const { text, photoCaption, unsupported } = messageDisplay(data, card);
  if (!text || Buffer.byteLength(text, 'utf8') > 100000) return null;
  const attachment = readAttachment(data, card, groupId != null);
  return {
    ...identity,
    ...messageMetadata(data, identity.group, text),
    ...(unsupported && !attachment && { unsupported: true }),
    ...(attachment && { attachment, kind: attachment.kind }),
    text: attachment
      ? photoCaption || attachment.filename || (attachment.kind === 'image' ? 'Ảnh Zalo' : 'Tệp Zalo')
      : text,
    timestamp: String(data.ts ?? ''),
    self: message.isSelf === true,
  };
}

// A quote restored from disk is provider data: accept it only with the exact shape sendMessage needs.
function validQuote(value: unknown, messageId: string): SendMessageQuote | null {
  if (!value || typeof value !== 'object') return null;
  const q = value as Record<string, unknown>;
  const text = (field: string) =>
    typeof q[field] === 'string' && (q[field] as string).length > 0 && (q[field] as string).length <= 256;
  if (
    q.msgId !== messageId ||
    !text('cliMsgId') ||
    !text('uidFrom') ||
    !text('msgType') ||
    typeof q.ts !== 'string' ||
    typeof q.ttl !== 'number'
  )
    return null;
  if ((q.msgType === 'webchat' && typeof q.content !== 'string') || q.msgType === 'group.poll') return null;
  if (typeof q.content !== 'string' && (!q.content || typeof q.content !== 'object')) return null;
  return q as unknown as SendMessageQuote;
}

function profileText(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : null;
}

export async function ownProfile(
  api: Pick<API, 'fetchAccountInfo'>,
  expectedId: string | null,
): Promise<AccountProfile> {
  const response = await api.fetchAccountInfo();
  if (!expectedId || response?.profile?.userId !== expectedId) throw new Error('Profile account mismatch');
  const displayName = profileText(response.profile.displayName, 120);
  const zaloName = profileText(response.profile.zaloName, 120);
  const status = response.profile.status;
  const statusText = profileText(status, 300);
  const name = [displayName, zaloName].find((value) => value && value.length > 0);
  const avatar = response?.profile?.avatar;
  return {
    name: name || null,
    displayName,
    zaloName,
    ...(typeof status === 'string' || status === null ? { statusText } : {}),
    avatarUrl: typeof avatar === 'string' && avatar.length <= 4096 ? avatar : null,
  };
}

export function qrImageDataUrl(image: string): string {
  const data = image.replace(/^data:image\/png;base64,/, '');
  if (!data || data.length > 1_500_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('Invalid QR image');
  return `data:image/png;base64,${data}`;
}

/** Tin trả lời kiểu chữ ("> Người gửi\n> nội dung\n\nlời nhắn" hoặc "↪ Người gửi: nội dung\nlời nhắn") khi bị trích dẫn lại thì chỉ trích phần lời nhắn, không kéo theo cả khối trích dẫn cũ. */
function cleanQuote(quote: SendMessageQuote): SendMessageQuote {
  const content = quote.content;
  if (typeof content !== 'string') return quote;
  let body: string | null = null;
  if (content.startsWith('> ')) {
    const lines = content.split('\n');
    const end = lines.findIndex((line) => !line.startsWith('> '));
    if (end >= 2) body = lines.slice(end).join('\n').replace(/^\n/, '');
  } else if (content.startsWith('↪ ') && content.includes('\n')) body = content.slice(content.indexOf('\n') + 1);
  return body && body.trim() ? { ...quote, content: body.trim() } : quote;
}

type GroupList = Awaited<ReturnType<API['getAllGroups']>>;
type GroupInfo = Awaited<ReturnType<API['getGroupInfo']>>['gridInfoMap'][string];

function groupName(name: unknown): string | null {
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null;
}

function groupsFromRows(list: unknown[]) {
  const unique = new Map<string, GroupThread>();
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const entry = row as Record<string, unknown>;
    const id = stableId(entry.groupId ?? entry.id);
    if (!id || id.length > 128) continue;
    const name = groupName(entry.name);
    if (unique.size < 500 || unique.has(id)) unique.set(id, { id, name });
  }
  return { groups: [...unique.values()], partial: true };
}

function groupIds(list: GroupList) {
  if (!list?.gridVerMap || typeof list.gridVerMap !== 'object' || Array.isArray(list.gridVerMap))
    throw Object.assign(new Error('Unexpected group list'), { code: 'group_response_invalid' });
  const rawIds = Object.keys(list.gridVerMap);
  const all = rawIds.filter((id) => /^\d{1,128}$/.test(id));
  if (rawIds.length && !all.length)
    throw Object.assign(new Error('Unexpected group list IDs'), { code: 'group_response_invalid' });
  if (!rawIds.length) {
    if (typeof list.version !== 'string')
      throw Object.assign(new Error('Unexpected group list version'), { code: 'group_response_invalid' });
    return { ids: [], partial: true };
  }
  const ids = all.slice(0, 500);
  return { ids, partial: rawIds.length !== ids.length || typeof list.version !== 'string' };
}

function groupMemberAvatars(info: GroupInfo, avatar: unknown) {
  const members = Array.isArray(info.currentMems) ? info.currentMems : [];
  return typeof avatar === 'string' && avatar
    ? []
    : members
        .map((member: { avatar?: unknown }) => member?.avatar)
        .filter((url: unknown): url is string => typeof url === 'string' && url.length > 0 && url.length <= 4096)
        .slice(0, 3);
}

function groupMemberCount(info: GroupInfo) {
  return typeof info.totalMember === 'number' &&
    Number.isInteger(info.totalMember) &&
    info.totalMember > 0 &&
    info.totalMember <= 100000
    ? info.totalMember
    : null;
}

function groupPermissions(info: GroupInfo, getOwnId: () => string | null) {
  const admins = new Set<string>(
    [info.creatorId, ...(Array.isArray(info.adminIds) ? info.adminIds : [])].filter(
      (value): value is string => typeof value === 'string',
    ),
  );
  const ownId = info.setting ? getOwnId() : null;
  const sendRestricted = info.setting?.lockSendMsg === 1 && !!ownId && !admins.has(ownId);
  return info.setting && ownId ? { sendRestricted } : {};
}

function groupProfile(id: string, info: GroupInfo, getOwnId: () => string | null): ThreadProfile {
  const avatar = info.fullAvt || info.avt;
  const memberAvatars = groupMemberAvatars(info, avatar);
  const memberCount = groupMemberCount(info);
  return {
    id,
    group: true,
    name: groupName(info.name),
    avatarUrl: typeof avatar === 'string' && avatar.length <= 4096 ? avatar : null,
    ...(memberAvatars.length >= 2 ? { memberAvatars } : {}),
    ...(memberCount ? { memberCount } : {}),
    ...groupPermissions(info, getOwnId),
  };
}

async function appendGroupChunk(api: API, chunk: string[], groups: GroupThread[], getOwnId: () => string | null) {
  let partial = false;
  const result = await api.getGroupInfo(chunk);
  const profiles: ThreadProfile[] = [];
  for (const id of chunk) {
    const info = result?.gridInfoMap?.[id];
    const name = info?.name;
    if (info) profiles.push(groupProfile(id, info, getOwnId));
    if (typeof name !== 'string' || !name.trim()) partial = true;
    groups.push({ id, name: groupName(name) });
  }
  return { partial, profiles };
}

function assertGroupActive(isActive: () => boolean) {
  if (!isActive()) throw new Error('Group sync cancelled');
}

function verifiedUser(result: Awaited<ReturnType<API['getUserInfo']>>, threadId: string) {
  const profiles = result?.changed_profiles;
  const unchanged = result?.unchanged_profiles;
  if (
    unchanged &&
    typeof unchanged === 'object' &&
    !Array.isArray(unchanged) &&
    (Object.hasOwn(unchanged, threadId) || Object.hasOwn(unchanged, `${threadId}_0`)) &&
    (!profiles || !Object.values(profiles).some((candidate) => candidate && stableId(candidate.userId) === threadId))
  )
    throw Object.assign(new Error('Profile incomplete'), { code: 'DIRECT_INCOMPLETE' });
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles))
    throw Object.assign(new Error('Profile response unavailable'), { code: 'DIRECT_FORMAT' });
  const matches = Object.values(profiles).filter((candidate) => candidate && stableId(candidate.userId) === threadId);
  if (matches.length !== 1) throw Object.assign(new Error('Profile identity unavailable'), { code: 'DIRECT_IDENTITY' });
  const user = matches[0]!;
  // These flags are numeric in zca-js types but their presence is not guaranteed
  // by the wire response. Explicit negative/unknown values fail closed.
  if (user.isValid != null && user.isValid !== 1)
    throw Object.assign(new Error('Profile unavailable'), { code: 'DIRECT_UNAVAILABLE' });
  if (user.isBlocked != null && user.isBlocked !== 0)
    throw Object.assign(new Error('Profile blocked'), { code: 'DIRECT_BLOCKED' });
  return user;
}

type PhoneMessage = Awaited<ReturnType<API['syncMessages']>>['conversations'][number]['messages'][number];

function phoneMessage(message: PhoneMessage, account: string, threadId: string, group: boolean): ChatMessage | null {
  const id = stableId(message.msgId) ?? stableId(message.cliMsgId);
  const senderId = stableId(message.uidFrom);
  if (
    !id ||
    (!group && (!senderId || (senderId !== account && senderId !== threadId))) ||
    !Number.isSafeInteger(message.ts) ||
    message.ts <= 0 ||
    message.status === 1 ||
    message.status === 2
  ) {
    return null;
  }
  const labels: Record<number, string> = {
    31: '[Tin nhắn thoại]',
    32: '[Ảnh]',
    36: '[Nhãn dán]',
    44: '[Video]',
    46: '[Tệp]',
    49: '[Ảnh động]',
  };
  const text = message.msgType === 1 ? message.content : labels[message.msgType];
  if (!text || typeof text !== 'string' || Buffer.byteLength(text) > 100000) {
    return null;
  }
  return {
    id,
    threadId,
    group,
    sender: '',
    ...(senderId ? { senderId } : {}),
    text,
    timestamp: String(message.ts),
    self: senderId === account,
  };
}

function directProfile(result: Awaited<ReturnType<API['getUserInfo']>>, id: string): ThreadProfile | null {
  const user = result?.changed_profiles?.[id] ?? result?.changed_profiles?.[id + '_0'];
  if (!user || user.userId !== id) return null;
  const name = [user.displayName, user.zaloName].find((n) => typeof n === 'string' && n.trim());
  const avatarUrl = typeof user.avatar === 'string' && user.avatar.length <= 4096 && user.avatar ? user.avatar : null;
  const identity = profileGender(user.gender);
  if (!name && !avatarUrl && !identity.gender) return null;
  return {
    ...identity,
    id,
    group: false,
    name: typeof name === 'string' ? name.trim().slice(0, 120) : null,
    avatarUrl,
  };
}

type DeliveryEvent = {
  type: ThreadType;
  threadId: string;
  isSelf: boolean;
  data: { msgId?: string; realMsgId?: string; deliveredUids?: string[]; seenUids?: string[] };
};

function deliveryReceipt(event: DeliveryEvent, own: string | null, state: 'seen' | 'delivered') {
  const threadId = stableId(event?.threadId);
  if (!threadId || !event.data) return null;
  const group = event.type === ThreadType.Group;
  // Group receipts only count when another member (not this account) is reported.
  if (group) {
    const uids = (state === 'seen' ? event.data.seenUids : event.data.deliveredUids) ?? [];
    if (event.isSelf || !uids.some((uid) => String(uid) !== String(own))) return null;
  }
  const messageIds = [
    ...new Set([event.data.msgId, event.data.realMsgId].map(stableId).filter((id): id is string => !!id)),
  ];
  return messageIds.length ? { threadId, group, messageIds, state } : null;
}

function receivedMessage(normalized: ChatMessage, historical: boolean, quote: SendMessageQuote | null) {
  return {
    ...normalized,
    ...(historical ? { historical: true } : {}),
    ...(quote ? { quotable: true, quote } : {}),
  };
}

const loginStates = { 1: 'expired', 2: 'scanned', 3: 'declined' } as const;

export class ZaloAdapter {
  onHistory?: (state: 'loading' | 'partial' | 'done', count: number) => void;
  syncMessages?: () => void;
  onReaction?: (event: { threadId: string; group: boolean; messageId: string; actor: string; emoji: string }) => void;
  onUndo?: (event: { threadId: string; group: boolean; messageId: string; actor: 'self' | 'other' }) => void;
  onDelivery?: (event: { threadId: string; group: boolean; messageIds: string[]; state: 'delivered' | 'seen' }) => void;
  private api: API | null = null;
  private onThreadProfiles?: (profiles: ThreadProfile[]) => void;
  private connecting = false;
  // Quote payloads hold provider data and attachment URLs: keep them in worker memory only, scoped to this session.
  private quotes = new Map<string, SendMessageQuote>();
  private generation = 0;
  private profilePending = new Set<string>();
  private profileSeen = new Set<string>();
  private profileInFlight = new Set<string>();
  private profileAttempts = new Map<string, { attempts: number; next: number }>();
  private profileNow = () => Date.now();
  private profileTimer: ReturnType<typeof setTimeout> | null = null;
  private queueDirectProfile(
    api: API,
    generation: number,
    id: string,
    onProfiles: (profiles: ThreadProfile[]) => void,
  ) {
    const previous = this.profileAttempts.get(id);
    if (
      this.profileSeen.has(id) ||
      this.profileInFlight.has(id) ||
      this.profilePending.has(id) ||
      (previous?.attempts ?? 0) >= 3 ||
      (previous?.next ?? 0) > this.profileNow() ||
      (!previous && this.profileAttempts.size >= 100)
    )
      return;
    if (!previous) this.profileAttempts.set(id, { attempts: 0, next: 0 });
    this.profilePending.add(id);
    if (this.profileTimer) return;
    this.profileTimer = setTimeout(() => {
      this.profileTimer = null;
      if (this.api !== api || this.generation !== generation) {
        this.profilePending.clear();
        return;
      }
      const ids = [...this.profilePending];
      this.profilePending.clear();
      for (const id of ids) {
        const state = this.profileAttempts.get(id)!;
        state.attempts += 1;
        this.profileInFlight.add(id);
      }
      let timeout: ReturnType<typeof setTimeout> | null = null;
      const expired = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('timeout')), 10000);
      });
      void Promise.race([Promise.resolve().then(() => api.getUserInfo(ids)), expired])
        .then((result) => {
          if (this.api !== api || this.generation !== generation) return;
          const profiles: ThreadProfile[] = [];
          for (const id of ids) {
            const profile = directProfile(result, id);
            if (!profile) continue;
            if (profile.avatarUrl) this.profileSeen.add(id);
            profiles.push(profile);
          }
          if (profiles.length) onProfiles(profiles);
        })
        .catch(() => {
          /* retain fallback; retry only on later activity */
        })
        .finally(() => {
          if (timeout) clearTimeout(timeout);
          if (this.api !== api || this.generation !== generation) return;
          for (const id of ids) {
            this.profileInFlight.delete(id);
            const state = this.profileAttempts.get(id);
            if (state && !this.profileSeen.has(id)) state.next = this.profileNow() + 30000 * state.attempts;
          }
        });
    }, 150);
  }

  private emitDelivery(api: API, generation: number, events: DeliveryEvent[], state: 'delivered' | 'seen') {
    if (generation !== this.generation || this.api !== api || !Array.isArray(events)) return;
    const own = api.getOwnId();
    for (const event of events) {
      const receipt = deliveryReceipt(event, own, state);
      if (receipt) this.onDelivery?.(receipt);
    }
  }

  private rememberQuote(message: Pick<Message, 'data'>, normalized: ChatMessage): SendMessageQuote | null {
    const data = message.data;
    if (
      !data ||
      typeof data.cliMsgId !== 'string' ||
      !data.cliMsgId ||
      typeof data.uidFrom !== 'string' ||
      typeof data.msgType !== 'string' ||
      (data.msgType === 'webchat' && typeof data.content !== 'string') ||
      data.msgType === 'group.poll'
    )
      return null;
    const key = `${normalized.group ? 'g' : 'u'}:${normalized.threadId}:${normalized.id}`;
    if (!this.quotes.has(key) && this.quotes.size >= 300) this.quotes.delete(this.quotes.keys().next().value as string);
    const quote: SendMessageQuote = {
      content: data.content,
      msgType: data.msgType,
      propertyExt: data.propertyExt,
      uidFrom: data.uidFrom,
      msgId: data.msgId,
      cliMsgId: data.cliMsgId,
      ts: data.ts,
      ttl: data.ttl,
    };
    this.quotes.set(key, quote);
    return quote;
  }

  private queueMessageProfiles(
    api: API,
    generation: number,
    accountId: string | null,
    item: ChatMessage,
    onProfiles: (profiles: ThreadProfile[]) => void,
  ) {
    const peer = item.group ? !item.self && item.senderId : item.threadId;
    if (peer && peer !== '0') this.queueDirectProfile(api, generation, peer, onProfiles);
    for (const mention of item.mentions ?? []) {
      if (mention.uid !== accountId) this.queueDirectProfile(api, generation, mention.uid, onProfiles);
    }
  }

  private attach(
    api: API,
    generation: number,
    onMessage: (message: ChatMessage) => void,
    onDisconnected: () => void,
    onProfile: (profile: AccountProfile | null) => void,
    onProfiles: (profiles: ThreadProfile[]) => void,
    expectedId?: string,
  ): string | null {
    if (generation !== this.generation) throw new Error('Connection cancelled');
    const ownId = api.getOwnId();
    const accountId = typeof ownId === 'string' && /^\d{1,128}$/.test(ownId) ? ownId : null;
    if (expectedId && accountId !== expectedId) throw new Error('Account mismatch');
    const active = () => generation === this.generation && this.api === api;
    const receive = (message: Message, historical: boolean) => {
      if (!active()) return;
      const undone = zaloSystemUndo(message);
      if (undone) this.onUndo?.(undone);
      const normalized = normalizeMessage(message);
      if (!normalized) return;
      const quote = this.rememberQuote(message, normalized);
      const item = receivedMessage(normalized, historical, quote);
      if (message.data.msgType === 'chat.sticker' && !item.attachment?.animation) {
        void resolveSticker(api, message.data.content, item).then((result) => {
          if (active()) onMessage(result);
        });
      } else onMessage(item);
      this.queueMessageProfiles(api, generation, accountId, item, onProfiles);
      return true;
    };
    api.listener.on('message', (message) => receive(message, false));

    // Each stream has its own cursor. Wait for the listener handshake before asking for history.
    const streams = new Map<ThreadType, { cursor: string | null; pages: number }>();
    const seen = new Set<string>();
    let ready = false;
    let count = 0;
    let partial = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (type: ThreadType, incomplete = false) => {
      partial ||= incomplete;
      streams.delete(type);
      if (!streams.size) {
        if (timer != null) clearTimeout(timer);
        if (active()) this.onHistory?.(partial ? 'partial' : 'done', count);
      }
    };
    const request = (type: ThreadType, cursor: string | null) => {
      try {
        api.listener.requestOldMessages(type, cursor);
      } catch {
        finish(type, true);
      }
    };
    const sync = () => {
      if (!active() || !ready || streams.size) return;
      count = 0;
      partial = false;
      seen.clear();
      this.onHistory?.('loading', 0);
      for (const type of [ThreadType.User, ThreadType.Group]) streams.set(type, { cursor: null, pages: 0 });
      timer = setTimeout(() => {
        for (const type of streams.keys()) finish(type, true);
      }, 30000);
      timer.unref();
      for (const type of streams.keys()) request(type, null);
    };
    this.syncMessages = sync;
    api.listener.on('cipher_key', () => {
      if (!active()) return;
      if (timer != null) clearTimeout(timer);
      streams.clear();
      ready = true;
      sync();
    });
    api.listener.on('disconnected', () => {
      ready = false;
      if (timer != null) clearTimeout(timer);
      streams.clear();
    });
    const readHistoryPage = (messages: Message[], type: ThreadType) => {
      let oldest: string | null = null;
      for (const message of messages) {
        const id = stableId(message.data?.msgId);
        if (!id || message.type !== type) continue;
        if (!oldest || BigInt(id) < BigInt(oldest)) oldest = id;
        const key = type + ':' + message.threadId + ':' + id;
        if (seen.has(key)) continue;
        seen.add(key);
        if (receive(message, true)) count++;
      }
      return oldest;
    };
    api.listener.on('old_messages', (messages, type) => {
      const stream = streams.get(type);
      if (!active() || !stream) return;
      const oldest = readHistoryPage(messages, type);
      if (!oldest || (stream.cursor && BigInt(oldest) >= BigInt(stream.cursor))) {
        finish(type, messages.length > 0);
        return;
      }
      // Bound each pass even if the provider never signals the end.
      if (++stream.pages >= 20) return finish(type, true);
      stream.cursor = oldest;
      request(type, oldest);
    });
    api.listener.on('reaction', (event) => {
      if (generation !== this.generation || this.api !== api) return;
      const emoji = [...reactions].find(([, code]) => code === event.data?.content?.rIcon)?.[0];
      const actor = event.isSelf ? 'self' : stableId(event.data?.uidFrom);
      if (emoji == null || !actor || !stableId(event.threadId)) return;
      for (const item of event.data.content.rMsg ?? []) {
        const messageId = stableId(item.gMsgID);
        if (messageId) this.onReaction?.({ threadId: event.threadId, group: event.isGroup, messageId, actor, emoji });
      }
    });
    api.listener.on('undo', (event) => {
      if (generation !== this.generation || this.api !== api) return;
      const messageId = stableId(event.data?.content?.globalMsgId) ?? stableId(event.data?.msgId);
      const threadId = stableId(event.threadId);
      if (!messageId || !threadId) return;
      this.onUndo?.({ threadId, group: event.isGroup, messageId, actor: event.isSelf ? 'self' : 'other' });
    });
    api.listener.on('delivered_messages', (events) => this.emitDelivery(api, generation, events, 'delivered'));
    api.listener.on('seen_messages', (events) => this.emitDelivery(api, generation, events, 'seen'));
    api.listener.on('error', () => {
      this.api = null;
      onDisconnected();
    });
    api.listener.on('closed', () => {
      this.api = null;
      onDisconnected();
    });
    this.api = api;
    this.onThreadProfiles = onProfiles;
    api.listener.start({ retryOnClose: true });
    void ownProfile(api, accountId)
      .then((profile) => {
        if (generation === this.generation && this.api === api) onProfile(profile);
      })
      .catch(() => {
        if (generation === this.generation && this.api === api) onProfile(null);
      });
    return accountId;
  }

  async connect(
    onEvent: (event: LoginEvent) => void,
    onMessage: (message: ChatMessage) => void,
    onDisconnected: () => void,
    onProfile: (profile: AccountProfile | null) => void,
    onProfiles: (profiles: ThreadProfile[]) => void = () => {},
  ): Promise<{ accountId: string | null; credentials: Credentials | null }> {
    if (this.connecting || this.api) throw new Error('Zalo session already active');
    this.connecting = true;
    const generation = this.generation;
    let credentials: Credentials | null = null;
    try {
      const api = await new Zalo(ZALO_OPTIONS).loginQR({}, (event) => {
        if (generation !== this.generation) {
          event.actions?.abort();
          return;
        }
        if (event.type === 0) onEvent({ kind: 'qr', image: qrImageDataUrl(event.data.image) });
        else if (event.type === 4)
          credentials = { cookie: event.data.cookie, imei: event.data.imei, userAgent: event.data.userAgent };
        else {
          const kind = loginStates[event.type];
          if (kind) onEvent({ kind });
        }
      });
      const accountId = this.attach(api, generation, onMessage, onDisconnected, onProfile, onProfiles);
      return { accountId, credentials };
    } finally {
      this.connecting = false;
    }
  }

  async restore(
    credentials: Credentials,
    expectedId: string,
    onMessage: (message: ChatMessage) => void,
    onDisconnected: () => void,
    onProfile: (profile: AccountProfile | null) => void,
    onProfiles: (profiles: ThreadProfile[]) => void = () => {},
  ): Promise<{ accountId: string | null; credentials: null }> {
    if (this.connecting || this.api) throw new Error('Zalo session already active');
    this.connecting = true;
    const generation = this.generation;
    try {
      const api = await new Zalo(ZALO_OPTIONS).login(credentials);
      return {
        accountId: this.attach(api, generation, onMessage, onDisconnected, onProfile, onProfiles, expectedId),
        credentials: null,
      };
    } finally {
      this.connecting = false;
    }
  }

  /** Friend ids, used only to tell stranger conversations apart; bounded and digits-only. */
  private friendEntries: { id: string; name: string }[] = [];

  /** Names of the friends seen by the last `listFriends` call, so the conversation list can offer them. */
  friendNames(): { id: string; name: string }[] {
    return this.friendEntries;
  }

  async listFriends(): Promise<string[]> {
    if (!this.api) throw new Error('Zalo session unavailable');
    const friends = await this.api.getAllFriends();
    if (!Array.isArray(friends)) throw new Error('Unexpected friends list');
    this.friendEntries = friends
      .flatMap((friend) => {
        const id = stableId((friend as { userId?: unknown }).userId);
        const row = friend as { displayName?: unknown; zaloName?: unknown };
        const name = [row.displayName, row.zaloName].find(
          (value): value is string => typeof value === 'string' && value.trim().length > 0,
        );
        return id && name ? [{ id, name: name.trim().slice(0, 120) }] : [];
      })
      .slice(0, 1500);
    return friends
      .map((friend) => stableId((friend as { userId?: unknown }).userId))
      .filter((id): id is string => id !== null)
      .slice(0, 5000);
  }

  async listGroups(
    onDiscovered?: (result: { groups: GroupThread[]; partial: boolean }) => void,
    isActive: () => boolean = () => true,
    onProfiles: (profiles: ThreadProfile[]) => void = () => {},
  ): Promise<{ groups: GroupThread[]; partial: boolean; empty?: boolean }> {
    if (!this.api) throw new Error('Zalo session unavailable');
    let list: GroupList;
    try { list = await this.api.getAllGroups(); } catch {
      throw Object.assign(new Error('Group request failed'), { code: 'group_request_failed' });
    }
    assertGroupActive(isActive);
    // Alternative array responses cannot certify a complete sync.
    if (Array.isArray(list)) return groupsFromRows(list);
    const bounded = groupIds(list);
    const { ids } = bounded;
    if (!ids.length) return { groups: [], partial: true, empty: true };
    const groups: GroupThread[] = [];
    let partial = bounded.partial;
    onDiscovered?.({ groups: ids.map((id) => ({ id, name: null })), partial: true });
    for (let offset = 0; offset < ids.length; offset += 50) {
      assertGroupActive(isActive);
      const chunk = ids.slice(offset, offset + 50);
      try {
        const batch = await appendGroupChunk(this.api, chunk, groups, () => this.api?.getOwnId() ?? null);
        partial ||= batch.partial;
        const { profiles } = batch;
        if (isActive() && profiles.length) onProfiles(profiles);
      } catch {
        partial = true;
        groups.push(...chunk.map((id) => ({ id, name: null })));
      }
    }
    return { groups, partial };
  }

  async verifyDirect(threadId: string): Promise<ThreadProfile> {
    const api = this.api;
    if (!api || !/^\d{1,128}$/.test(threadId) || threadId === api.getOwnId())
      throw new Error('Direct thread unavailable');
    let result;
    try {
      result = await api.getUserInfo([threadId]);
    } catch {
      throw Object.assign(new Error('Profile request failed'), { code: 'DIRECT_REQUEST' });
    }
    if (this.api !== api) throw Object.assign(new Error('Session changed'), { code: 'DIRECT_SESSION' });
    const user = verifiedUser(result, threadId);
    const name = [user.displayName, user.zaloName].find((value) => typeof value === 'string' && value.trim());
    return {
      ...profileGender(user.gender),
      id: threadId,
      group: false,
      name: typeof name === 'string' ? name.trim().slice(0, 120) : null,
      avatarUrl: typeof user.avatar === 'string' && user.avatar.length <= 4096 ? user.avatar : null,
    };
  }

  // Explicit phone confirmation only. Use global message ids so live and restored copies merge.
  async phoneHistory(account: string, progress: (state: 'waiting' | 'loading', count: number) => void) {
    const api = this.api;
    if (!api || !stableId(account) || api.getOwnId() !== account) throw new Error('Account mismatch');
    const generation = this.generation;
    const active = () => this.api === api && this.generation === generation;
    const result = await api.syncMessages({
      deviceName: 'Lumina Veyra',
      // Ask the phone for all history it can provide; the provider can still
      // omit messages that are no longer available on the phone.
      from: 1,
      onProgress: (event) => {
        if (!active()) return;
        if (event.type === 'messages') progress('loading', event.messages);
        else if (event.type === 'device_status' && event.status === SyncDeviceStatus.WaitingConfirm)
          progress('waiting', 0);
        else if (
          event.type === 'conversations' ||
          (event.type === 'device_status' &&
            (event.status === SyncDeviceStatus.Confirmed || event.status === SyncDeviceStatus.BypassConfirmed))
        )
          progress('loading', 0);
      },
    });
    if (!active()) throw new Error('Session changed');
    const rows: ChatMessage[] = [];
    let partial = result.errors.length > 0;
    for (const conversation of result.conversations) {
      if (conversation.type !== ThreadType.User && conversation.type !== ThreadType.Group) continue;
      const threadId = stableId(conversation.threadId);
      if (!threadId) {
        partial = true;
        continue;
      }
      const group = conversation.type === ThreadType.Group;
      for (const message of conversation.messages) {
        const row = phoneMessage(message, account, threadId, group);
        if (row) rows.push(row);
        else partial = true;
      }
    }
    return { rows, partial };
  }

  private groupHistoryMessage(message: Message, groupId: string): ChatMessage | null {
    const undone = zaloSystemUndo(message, groupId);
    if (undone) this.onUndo?.(undone);
    const normalized = normalizeMessage(message, groupId);
    if (!normalized) return null;
    const quote = this.rememberQuote(message, normalized);
    return quote ? { ...normalized, quotable: true, quote } : normalized;
  }

  private emitHistoryBatch(
    raw: Message[],
    groupId: string,
    api: API,
    generation: number,
    onProfiles: ZaloAdapter['onThreadProfiles'],
    onBatch: (messages: ChatMessage[]) => void,
  ) {
    const messages: ChatMessage[] = [];
    for (const message of raw) {
      const normalized = this.groupHistoryMessage(message, groupId);
      if (!normalized) continue;
      messages.push(normalized);
      for (const mention of normalized.mentions ?? []) {
        if (onProfiles && mention.uid !== api.getOwnId())
          this.queueDirectProfile(api, generation, mention.uid, onProfiles);
      }
    }
    for (let index = 0; index < messages.length; index += 50) onBatch(messages.slice(index, index + 50));
  }

  async groupHistory(groupId: string, onBatch: (messages: ChatMessage[]) => void): Promise<void> {
    if (!this.api || !/^\d{1,128}$/.test(groupId)) throw new Error('Group unavailable');
    const api = this.api;
    const generation = this.generation;
    const onProfiles = this.onThreadProfiles;
    let cursor = '';
    let isOld = 0;
    const seenCursors = new Set<string>();
    const ensureCurrent = () => {
      if (this.api !== api || this.generation !== generation) throw new Error('Zalo session changed');
    };
    while (true) {
      ensureCurrent();
      const result = await api.getCloudMessage(groupId, cursor, { isOld });
      ensureCurrent();
      if (!result || result.error !== 0 || !Array.isArray(result.groupMsgs))
        throw new Error('Unexpected group history');
      this.emitHistoryBatch(result.groupMsgs, groupId, api, generation, onProfiles, onBatch);
      if (result.hasMore !== 1 || (result.isFiltered === 1 && result.groupMsgs.length === 0)) return;
      const next = stableId(result.lastMsgId);
      if (!next || seenCursors.has(next) || (cursor && BigInt(next) >= BigInt(cursor)))
        throw new Error('Group history cursor did not advance');
      seenCursors.add(next);
      cursor = next;
      isOld = result.isOld;
    }
  }

  async react(threadId: string, group: boolean, messageId: string, emoji: string, storedQuote?: unknown) {
    const code = reactions.get(emoji);
    const quote =
      this.quotes.get(`${group ? 'g' : 'u'}:${threadId}:${messageId}`) ?? validQuote(storedQuote, messageId);
    if (!this.api || code == null || !quote || String(quote.msgId) !== messageId)
      throw new Error('Reaction unavailable');
    await this.api.addReaction(code, {
      threadId,
      type: group ? ThreadType.Group : ThreadType.User,
      data: { msgId: messageId, cliMsgId: quote.cliMsgId },
    });
  }

  // Recall a message of this account for everyone. Needs the original cliMsgId: never guessed.
  async undo(threadId: string, group: boolean, messageId: string, storedQuote?: unknown) {
    const quote =
      this.quotes.get(`${group ? 'g' : 'u'}:${threadId}:${messageId}`) ?? validQuote(storedQuote, messageId);
    if (!this.api || !quote || String(quote.msgId) !== messageId || !quote.cliMsgId)
      throw new Error('Undo unavailable');
    await this.api.undo(
      { msgId: messageId, cliMsgId: quote.cliMsgId },
      threadId,
      group ? ThreadType.Group : ThreadType.User,
    );
  }

  private quoteForSend(threadId: string, group: boolean, quoteId: string | null, storedQuote?: unknown) {
    const quote = quoteId
      ? (validQuote(storedQuote, quoteId) ?? this.quotes.get(`${group ? 'g' : 'u'}:${threadId}:${quoteId}`))
      : null;
    if (quoteId && !quote) throw new Error('Quoted message unavailable');
    return quote;
  }

  async send(
    threadId: string,
    group: boolean,
    text: string,
    quoteId: string | null = null,
    storedQuote?: unknown,
  ): Promise<string | null> {
    if (!this.api) throw new Error('Zalo session unavailable');
    if (!threadId.trim() || !text.trim()) throw new Error('Thread and message are required');
    const quote = this.quoteForSend(threadId, group, quoteId, storedQuote);
    // No automatic retry: a rejected request may already have reached the provider.
    const result = await this.api.sendMessage(
      { msg: text, ...(quote ? { quote: cleanQuote(quote) } : {}) },
      threadId,
      group ? ThreadType.Group : ThreadType.User,
    );
    if (!result.message?.msgId) throw new Error('Remote result unknown');
    return stableId(result.message.msgId);
  }

  async sendSticker(threadId: string, group: boolean, stickerId: number): Promise<string> {
    if (!this.api) throw new Error('Zalo session unavailable');
    const [detail] = await this.api.getStickersDetail(stickerId);
    if (!detail) throw new Error('Sticker unavailable');
    const result = await this.api.sendSticker(
      { id: detail.id, cateId: detail.cateId, type: detail.type },
      threadId,
      group ? ThreadType.Group : ThreadType.User,
    );
    if (!result.msgId) throw new Error('Remote result unknown');
    return String(result.msgId);
  }

  async suggestStickers(keyword: string): Promise<{ id: number; url: string }[]> {
    if (!this.api) throw new Error('Zalo session unavailable');
    const ids = (await this.api.getStickers(keyword)).slice(0, 12);
    if (!ids.length) return [];
    const details = await this.api.getStickersDetail(ids);
    return details.map((item) => ({ id: item.id, url: item.stickerWebpUrl || item.stickerUrl }));
  }

  async typing(threadId: string, group: boolean) {
    await this.api?.sendTypingEvent(threadId, group ? ThreadType.Group : ThreadType.User);
  }

  private async sendVoiceFile(api: API, threadId: string, group: boolean, data: Buffer) {
    const type = group ? ThreadType.Group : ThreadType.User;
    const [uploaded] = await api.uploadAttachment(
      { data, filename: 'voice.m4a', metadata: { totalSize: data.length } },
      threadId,
      type,
    );
    if (api !== this.api || !uploaded || !('fileUrl' in uploaded) || !stickerUrl(uploaded.fileUrl))
      throw Error('Voice unavailable');
    const result = await api.sendVoice({ voiceUrl: uploaded.fileUrl }, threadId, type);
    if (!stableId(result.msgId)) throw Error('Remote result unknown');
    return stableId(result.msgId);
  }

  async sendFile(
    threadId: string,
    group: boolean,
    filename: string,
    data: Buffer,
    width?: number,
    height?: number,
    /** Ảnh gửi kèm trong cùng một lần: Zalo gộp thành một cụm. */
    more: { filename: string; data: Buffer; width?: number; height?: number }[] = [],
    onIds?: (ids: string[]) => void,
  ): Promise<string | null> {
    if (!this.api) throw new Error('Zalo session unavailable');
    if (/\.m4a$/i.test(filename)) {
      return this.sendVoiceFile(this.api, threadId, group, data);
    }
    const photos = [{ filename, data, width, height }, ...more].map((item) => ({
      data: item.data,
      filename: item.filename as `${string}.${string}`,
      metadata: { totalSize: item.data.length, width: item.width, height: item.height },
    }));
    const result = await this.api.sendMessage(
      {
        msg: '',
        attachments: photos.length > 1 ? photos : photos[0]!,
      },
      threadId,
      group ? ThreadType.Group : ThreadType.User,
    );
    const id = result.attachment?.find((item) => item.msgId)?.msgId;
    if (!id) throw new Error('Remote result unknown');
    onIds?.((result.attachment ?? []).map((item) => stableId(item.msgId) ?? ''));
    return stableId(id);
  }

  disconnect(): void {
    this.generation += 1;
    delete this.syncMessages;
    delete this.onThreadProfiles;
    if (this.profileTimer) clearTimeout(this.profileTimer);
    this.profileTimer = null;
    this.profilePending.clear();
    this.profileSeen.clear();
    this.profileInFlight.clear();
    this.profileAttempts.clear();
    this.quotes.clear();
    this.api?.listener.stop();
    this.api = null;
  }
}
