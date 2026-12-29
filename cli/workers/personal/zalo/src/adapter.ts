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

function stickerImage(content: Record<string, unknown>): ChatMessage['attachment'] {
  const url = [content.stickerWebpUrl, content.stickerUrl, content.href, content.url, content.thumb].find(stickerUrl);
  if (!url) return;
  const frames = Number(content.totalFrames);
  const sprite = content.stickerSpriteUrl;
  const animation =
    stickerUrl(sprite) && Number.isInteger(frames) && frames > 1 && frames <= 120
      ? { sprite, frames, duration: Number(content.duration) || 0 }
      : undefined;
  return { kind: 'image', url, thumb: url, filename: '[Nhãn dán]', size: null, animation };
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const details = await Promise.race([
      api.getStickersDetail(id),
      new Promise<never>((_, reject) => {
        timer = setTimeout(reject, 3500);
      }),
    ]);
    const detail = details.find((item) => Number(item.id) === id);
    const attachment = detail && stickerImage(detail);
    // Chỉ ghi khi không lấy được ảnh.
    if (!attachment)
      diagnostic('sticker', `details=${details.length} keys=${detail ? Object.keys(detail).join(',') : ''}`);
    if (attachment) return { ...message, unsupported: false, kind: 'image', attachment };
  } catch (error) {
    diagnostic('sticker', error instanceof Error ? `failed ${error.name} ${error.message}` : 'timeout');
    /* Keep the message even if the catalogue is offline. */
  } finally {
    clearTimeout(timer);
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
  const group = groupId !== undefined ? true : message.type === ThreadType.Group;
  return { threadId, group, messageId, actor: message.isSelf ? 'self' : 'other' };
}

// Attachment bodies may contain private URLs or provider-specific structures; do
// not expose them until they are supported. Keep a truthful visible placeholder.
export function normalizeMessage(message: Message, groupId?: string): ChatMessage | null {
  const data = message?.data;
  if (!data) return null;
  if (data.msgType === 'chat.undo' || data.msgType === 'chat.delete') return null;
  const id = stableId(data.msgId);
  const threadId = stableId(groupId ?? message.threadId);
  if (!id || !threadId || (!groupId && message.type !== ThreadType.Group && message.type !== ThreadType.User))
    return null;
  const labels: Record<string, string> = {
    'chat.sticker': '[Nhãn dán]',
    'chat.photo': '[Ảnh Zalo chưa được hỗ trợ]',
    'chat.gif': '[Ảnh động Zalo chưa được hỗ trợ]',
    'chat.video.msg': '[Video Zalo chưa được hỗ trợ]',
    'chat.voice': '[Tin nhắn thoại Zalo chưa được hỗ trợ]',
    'share.file': '[Tệp Zalo chưa được hỗ trợ]',
  };
  // Cuộc gọi Zalo ghi lại thành thẻ (chat.recommended: action chứa "call", title như "Cuộc gọi nhỡ"); thẻ khác có tiêu đề thì hiện tiêu đề.
  const card =
    data.content && typeof data.content === 'object' && !Array.isArray(data.content)
      ? (data.content as Record<string, unknown>)
      : null;
  const cardText = (value: unknown) =>
    typeof value === 'string'
      ? value
          .replace(/[\u0000-\u001f\u007f]/g, ' ')
          .trim()
          .slice(0, 200)
      : '';
  const callAction = /call/i.test(String(data.msgType))
    ? String(data.msgType)
    : card && typeof card.action === 'string' && /call/i.test(card.action)
      ? card.action
      : '';
  // Tiêu đề dạng định danh kỹ thuật (vd "sendBubbleMessage") không dành cho người dùng.
  const isTechnicalId = (value: string) => !/\s/.test(value) && /^[a-z][A-Za-z0-9_]*$/.test(value);
  const callTitleRaw = cardText(card?.title);
  const callTitle = callTitleRaw && !isTechnicalId(callTitleRaw) ? callTitleRaw : '';
  const callDescription = cardText(card?.description);
  const callLabel = callTitle || callDescription || (/miss/i.test(callAction) ? 'Cuộc gọi nhỡ' : 'Cuộc gọi');
  const callExtra = callTitle && callDescription && callDescription !== callTitle ? callDescription : '';
  const callText = callAction ? `📞 ${callLabel}${callExtra ? ` · ${callExtra}` : ''}` : '';
  // Ảnh Zalo: content.title là chú thích của ảnh, hiện nguyên văn (không bọc trong "[...]").
  const photoCaption =
    !callText && data.msgType === 'chat.photo' && card && typeof card.title === 'string'
      ? card.title
          .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
          .trim()
          .slice(0, 4000)
      : '';
  // Link cards carry the user's message, including line breaks, in title.
  const caption = typeof card?.title === 'string' ? card.title.trim() : '';
  const linkCard =
    !callText && !labels[data.msgType] && card && (data.msgType === 'chat.link' || /^https?:\/\//i.test(caption));
  const href = linkCard && typeof card.href === 'string' && /^https?:\/\/[^\s]+$/i.test(card.href) ? card.href : '';
  const linkText = linkCard
    ? /https?:\/\//i.test(caption)
      ? caption
      : [caption, href].filter(Boolean).join('\n')
    : '';
  const cardTitle = !callText && !photoCaption && card ? cardText(card.title) : '';
  // Tạm thời: ghi hình dạng (tên trường, giá trị ngắn không phải liên kết) của tin lạ và tin cuộc gọi (call: true) để dựng giao diện cuộc gọi; sẽ bỏ sau.
  if (callText || (!cardTitle && !labels[data.msgType] && typeof data.content !== 'string')) {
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
  const unsupported =
    !callText &&
    !linkText &&
    !cardTitle &&
    !photoCaption &&
    (Boolean(labels[data.msgType]) || typeof data.content !== 'string');
  const text =
    callText ||
    linkText ||
    photoCaption ||
    (cardTitle
      ? `[${cardTitle}]`
      : (labels[data.msgType] ??
        (typeof data.content === 'string'
          ? data.content
          : `[Nội dung Zalo chưa được hỗ trợ${typeof data.msgType === 'string' && /^[\w.]{1,40}$/.test(data.msgType) ? `: ${data.msgType}` : ''}${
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
            }]`)));
  if (!text || Buffer.byteLength(text, 'utf8') > 100000) return null;
  // Offsets are meaningful only while the displayed text is the provider's exact text.
  const rawMentions = (data as { mentions?: unknown }).mentions;
  const mentions =
    (groupId !== undefined || message.type === ThreadType.Group) &&
    typeof data.content === 'string' &&
    text === data.content &&
    Array.isArray(rawMentions)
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
  const senderId = typeof data.uidFrom === 'string' && /^\d{1,128}$/.test(data.uidFrom) ? data.uidFrom : null;
  let attachment =
    groupId === undefined && data.msgType === 'chat.sticker' ? stickerImage(stickerContent(data.content)) : undefined;
  if (groupId === undefined && data.msgType === 'chat.voice') {
    const content = stickerContent(data.content);
    const params = stickerContent(content.params);
    const url = [content.m4aUrl, params.m4aUrl, content.voiceUrl, content.href, content.url].find(stickerUrl);
    if (url) attachment = { kind: 'file', url, filename: 'voice.m4a', size: null };
  }
  if (
    groupId === undefined &&
    (data.msgType === 'chat.photo' || data.msgType === 'chat.gif' || data.msgType === 'share.file') &&
    data.content &&
    typeof data.content === 'object' &&
    !Array.isArray(data.content)
  ) {
    const content = data.content as Record<string, unknown>;
    const rawName = content.title ?? content.name ?? content.fileName;
    const filename =
      typeof rawName === 'string'
        ? rawName
            .replace(/[\/\\\u0000-\u001f\u007f]/g, '')
            .trim()
            .slice(0, 180) || null
        : null;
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
    const size =
      typeof parsedSize === 'number' && Number.isSafeInteger(parsedSize) && parsedSize >= 0 ? parsedSize : null;
    const url = content.href || content.url;
    const thumb = typeof content.thumb === 'string' && content.thumb.length <= 4096 ? content.thumb : undefined;
    if (data.msgType === 'chat.gif' && stickerUrl(url))
      attachment = { kind: 'image', url, filename: 'Ảnh động.gif', size };
    else if (data.msgType !== 'chat.gif' && typeof url === 'string' && url.length <= 4096)
      attachment = {
        kind: data.msgType === 'chat.photo' ? 'image' : 'file',
        url,
        ...(thumb ? { thumb } : {}),
        filename,
        size,
      };
  }
  const shown = attachment
    ? {
        kind: attachment.kind,
        text: photoCaption || attachment.filename || (attachment.kind === 'image' ? 'Ảnh Zalo' : 'Tệp Zalo'),
      }
    : null;
  const rawQuote = (data as { quote?: { msg?: unknown; attach?: unknown; fromD?: unknown } }).quote;
  const replyText =
    rawQuote && typeof rawQuote.msg === 'string' && rawQuote.msg.trim()
      ? rawQuote.msg.trim().slice(0, 300)
      : rawQuote && rawQuote.attach
        ? '[Tệp đính kèm]'
        : '';
  const replyTo =
    rawQuote && replyText
      ? { sender: typeof rawQuote.fromD === 'string' ? rawQuote.fromD.slice(0, 120) : '', text: replyText }
      : null;
  return {
    threadId,
    group: groupId !== undefined || message.type === ThreadType.Group,
    id,
    sender: typeof data.dName === 'string' ? data.dName.slice(0, 256) : '',
    ...(senderId ? { senderId } : {}),
    ...(mentions.length ? { mentions } : {}),
    ...(unsupported && !shown ? { unsupported: true } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(attachment ? { attachment } : {}),
    ...(shown ? { kind: shown.kind } : {}),
    text: shown?.text ?? text,
    timestamp: String(data.ts ?? ''),
    self: message.isSelf === true,
  };
}

// A quote restored from disk is provider data: accept it only with the exact shape sendMessage needs.
function validQuote(value: unknown, messageId: string): SendMessageQuote | undefined {
  if (!value || typeof value !== 'object') return undefined;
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
    return undefined;
  if ((q.msgType === 'webchat' && typeof q.content !== 'string') || q.msgType === 'group.poll') return undefined;
  if (typeof q.content !== 'string' && (!q.content || typeof q.content !== 'object')) return undefined;
  return q as unknown as SendMessageQuote;
}

export async function ownProfile(
  api: Pick<API, 'fetchAccountInfo'>,
  expectedId: string | null,
): Promise<AccountProfile> {
  const response = await api.fetchAccountInfo();
  if (!expectedId || response?.profile?.userId !== expectedId) throw new Error('Profile account mismatch');
  const displayName =
    typeof response.profile.displayName === 'string' ? response.profile.displayName.trim().slice(0, 120) : null;
  const zaloName =
    typeof response.profile.zaloName === 'string' ? response.profile.zaloName.trim().slice(0, 120) : null;
  const statusText =
    typeof response.profile.status === 'string'
      ? response.profile.status.trim().slice(0, 300)
      : response.profile.status === null
        ? null
        : undefined;
  const name = [displayName, zaloName].find((value) => value && value.length > 0);
  const avatar = response?.profile?.avatar;
  return {
    name: name || null,
    displayName,
    zaloName,
    ...(statusText !== undefined ? { statusText } : {}),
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
  private profileTimer: ReturnType<typeof setTimeout> | undefined;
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
      this.profileTimer = undefined;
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
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('timeout')), 10000);
      });
      void Promise.race([Promise.resolve().then(() => api.getUserInfo(ids)), expired])
        .then((result) => {
          if (this.api !== api || this.generation !== generation) return;
          const profiles: ThreadProfile[] = [];
          for (const id of ids) {
            const user = result?.changed_profiles?.[id] ?? result?.changed_profiles?.[id + '_0'];
            if (!user || user.userId !== id) continue;
            const name = [user.displayName, user.zaloName].find((n) => typeof n === 'string' && n.trim());
            const avatarUrl =
              typeof user.avatar === 'string' && user.avatar.length <= 4096 && user.avatar ? user.avatar : null;
            const identity = profileGender(user.gender);
            if (!name && !avatarUrl && !identity.gender) continue;
            if (avatarUrl) this.profileSeen.add(id);
            profiles.push({
              ...identity,
              id,
              group: false,
              name: typeof name === 'string' ? name.trim().slice(0, 120) : null,
              avatarUrl,
            });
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

  private emitDelivery(
    api: API,
    generation: number,
    events: Array<{
      type: ThreadType;
      threadId: string;
      isSelf: boolean;
      data: { msgId?: string; realMsgId?: string; deliveredUids?: string[]; seenUids?: string[] };
    }>,
    state: 'delivered' | 'seen',
  ) {
    if (generation !== this.generation || this.api !== api || !Array.isArray(events)) return;
    const own = api.getOwnId();
    for (const event of events) {
      const threadId = stableId(event?.threadId);
      if (!threadId || !event.data) continue;
      const group = event.type === ThreadType.Group;
      // Group receipts only count when another member (not this account) is reported.
      if (group) {
        const uids = (state === 'seen' ? event.data.seenUids : event.data.deliveredUids) ?? [];
        if (event.isSelf || !uids.some((uid) => String(uid) !== String(own))) continue;
      }
      const messageIds = [
        ...new Set([event.data.msgId, event.data.realMsgId].map(stableId).filter((id): id is string => !!id)),
      ];
      if (messageIds.length) this.onDelivery?.({ threadId, group, messageIds, state });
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
      const item = {
        ...normalized,
        ...(historical ? { historical: true } : {}),
        ...(quote ? { quotable: true, quote } : {}),
      };
      if (message.data.msgType === 'chat.sticker' && !item.attachment?.animation) {
        void resolveSticker(api, message.data.content, item).then((result) => {
          if (active()) onMessage(result);
        });
      } else onMessage(item);
      const peer = item.group ? !item.self && item.senderId : item.threadId;
      if (peer && peer !== '0') this.queueDirectProfile(api, generation, peer, onProfiles);
      for (const mention of item.mentions ?? []) {
        if (mention.uid !== accountId) this.queueDirectProfile(api, generation, mention.uid, onProfiles);
      }
      return true;
    };
    api.listener.on('message', (message) => receive(message, false));

    // Each stream has its own cursor. Wait for the listener handshake before asking for history.
    const streams = new Map<ThreadType, { cursor: string | null; pages: number }>();
    const seen = new Set<string>();
    let ready = false;
    let count = 0;
    let partial = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (type: ThreadType, incomplete = false) => {
      partial ||= incomplete;
      streams.delete(type);
      if (!streams.size) {
        clearTimeout(timer);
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
      clearTimeout(timer);
      streams.clear();
      ready = true;
      sync();
    });
    api.listener.on('disconnected', () => {
      ready = false;
      clearTimeout(timer);
      streams.clear();
    });
    api.listener.on('old_messages', (messages, type) => {
      const stream = streams.get(type);
      if (!active() || !stream) return;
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
      if (emoji === undefined || !actor || !stableId(event.threadId)) return;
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
      const api = await new Zalo(ZALO_OPTIONS).loginQR(undefined, (event) => {
        if (generation !== this.generation) {
          event.actions?.abort();
          return;
        }
        if (event.type === 0) onEvent({ kind: 'qr', image: qrImageDataUrl(event.data.image) });
        else if (event.type === 1) onEvent({ kind: 'expired' });
        else if (event.type === 2) onEvent({ kind: 'scanned' });
        else if (event.type === 3) onEvent({ kind: 'declined' });
        else if (event.type === 4)
          credentials = { cookie: event.data.cookie, imei: event.data.imei, userAgent: event.data.userAgent };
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
    let list;
    try {
      list = await this.api.getAllGroups();
    } catch {
      throw Object.assign(new Error('Group request failed'), { code: 'group_request_failed' });
    }
    if (!isActive()) throw new Error('Group sync cancelled');
    // The bridge reference also handles an array response; this shape is not
    // documented by zca-js, so never treat it as an authoritative full sync.
    if (Array.isArray(list)) {
      const unique = new Map<string, GroupThread>();
      for (const row of list) {
        if (!row || typeof row !== 'object') continue;
        const id = stableId(row.groupId ?? row.id);
        if (!id || id.length > 128) continue;
        const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 120) : null;
        if (unique.size < 500 || unique.has(id)) unique.set(id, { id, name });
      }
      return { groups: [...unique.values()], partial: true };
    }
    if (!list?.gridVerMap || typeof list.gridVerMap !== 'object' || Array.isArray(list.gridVerMap))
      throw Object.assign(new Error('Unexpected group list'), { code: 'group_response_invalid' });
    const rawIds = Object.keys(list.gridVerMap);
    const all = rawIds.filter((id) => /^\d{1,128}$/.test(id));
    if (rawIds.length && !all.length)
      throw Object.assign(new Error('Unexpected group list IDs'), { code: 'group_response_invalid' });
    if (!rawIds.length) {
      if (typeof list.version !== 'string')
        throw Object.assign(new Error('Unexpected group list version'), { code: 'group_response_invalid' });
      return { groups: [], partial: true, empty: true };
    }
    const ids = all.slice(0, 500);
    const groups: GroupThread[] = [];
    let partial = rawIds.length !== ids.length || typeof list.version !== 'string';
    if (ids.length) onDiscovered?.({ groups: ids.map((id) => ({ id, name: null })), partial: true });
    for (let offset = 0; offset < ids.length; offset += 50) {
      if (!isActive()) throw new Error('Group sync cancelled');
      const chunk = ids.slice(offset, offset + 50);
      try {
        const result = await this.api.getGroupInfo(chunk);
        const profiles: ThreadProfile[] = [];
        for (const id of chunk) {
          const info = result?.gridInfoMap?.[id];
          const name = info?.name;
          const avatar = info?.fullAvt || info?.avt;
          if (info) {
            const members = Array.isArray(info.currentMems) ? info.currentMems : [];
            const memberAvatars =
              typeof avatar === 'string' && avatar
                ? []
                : members
                    .map((member: { avatar?: unknown }) => member?.avatar)
                    .filter(
                      (url: unknown): url is string => typeof url === 'string' && url.length > 0 && url.length <= 4096,
                    )
                    .slice(0, 3);
            const memberCount =
              typeof info.totalMember === 'number' &&
              Number.isInteger(info.totalMember) &&
              info.totalMember > 0 &&
              info.totalMember <= 100000
                ? info.totalMember
                : undefined;
            const admins = new Set<string>(
              [info.creatorId, ...(Array.isArray(info.adminIds) ? info.adminIds : [])].filter(
                (value): value is string => typeof value === 'string',
              ),
            );
            const ownId = info.setting ? this.api?.getOwnId() : undefined;
            const sendRestricted = info.setting?.lockSendMsg === 1 && !!ownId && !admins.has(ownId);
            profiles.push({
              id,
              group: true,
              name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null,
              avatarUrl: typeof avatar === 'string' && avatar.length <= 4096 ? avatar : null,
              ...(memberAvatars.length >= 2 ? { memberAvatars } : {}),
              ...(memberCount ? { memberCount } : {}),
              ...(info.setting && ownId ? { sendRestricted } : {}),
            });
          }
          if (typeof name !== 'string' || !name.trim()) partial = true;
          groups.push({ id, name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null });
        }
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
    if (matches.length !== 1)
      throw Object.assign(new Error('Profile identity unavailable'), { code: 'DIRECT_IDENTITY' });
    const user = matches[0]!;
    // These flags are numeric in zca-js types but their presence is not guaranteed
    // by the wire response. Explicit negative/unknown values fail closed.
    if (user.isValid != null && user.isValid !== 1)
      throw Object.assign(new Error('Profile unavailable'), { code: 'DIRECT_UNAVAILABLE' });
    if (user.isBlocked != null && user.isBlocked !== 0)
      throw Object.assign(new Error('Profile blocked'), { code: 'DIRECT_BLOCKED' });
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
      from: Date.now() - 14 * 86400000,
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
      if (conversation.type !== ThreadType.User) continue;
      const threadId = stableId(conversation.threadId);
      if (!threadId) {
        partial = true;
        continue;
      }
      for (const message of conversation.messages) {
        const id = stableId(message.msgId);
        const senderId = stableId(message.uidFrom);
        if (
          !id ||
          !senderId ||
          (senderId !== account && senderId !== threadId) ||
          !Number.isSafeInteger(message.ts) ||
          message.ts <= 0 ||
          message.status === 1 ||
          message.status === 2
        ) {
          partial = true;
          continue;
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
          partial = true;
          continue;
        }
        rows.push({
          id,
          threadId,
          group: false,
          sender: '',
          senderId,
          text,
          timestamp: String(message.ts),
          self: senderId === account,
        });
      }
    }
    return { rows, partial };
  }

  async groupHistory(groupId: string): Promise<ChatMessage[]> {
    if (!this.api || !/^\d{1,128}$/.test(groupId)) throw new Error('Group unavailable');
    const api = this.api;
    const generation = this.generation;
    const result = await api.getCloudMessage(groupId);
    if (this.api !== api || this.generation !== generation) throw new Error('Zalo session changed');
    if (!result || !Array.isArray(result.groupMsgs)) throw new Error('Unexpected group history');
    for (const message of result.groupMsgs) {
      const undone = zaloSystemUndo(message, groupId);
      if (undone) this.onUndo?.(undone);
    }
    const messages = result.groupMsgs
      .map((message) => {
        const normalized = normalizeMessage(message, groupId);
        const quote = normalized ? this.rememberQuote(message, normalized) : null;
        return normalized && quote ? { ...normalized, quotable: true, quote } : normalized;
      })
      .filter((message): message is ChatMessage => message !== null)
      .slice(0, 50);
    const onProfiles = this.onThreadProfiles;
    if (onProfiles)
      for (const message of messages)
        for (const mention of message.mentions ?? []) {
          if (mention.uid !== api.getOwnId()) this.queueDirectProfile(api, generation, mention.uid, onProfiles);
        }
    return messages;
  }

  async react(threadId: string, group: boolean, messageId: string, emoji: string, storedQuote?: unknown) {
    const code = reactions.get(emoji);
    const quote =
      this.quotes.get(`${group ? 'g' : 'u'}:${threadId}:${messageId}`) ?? validQuote(storedQuote, messageId);
    if (!this.api || code === undefined || !quote || String(quote.msgId) !== messageId)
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

  async send(
    threadId: string,
    group: boolean,
    text: string,
    quoteId?: string,
    storedQuote?: unknown,
  ): Promise<string | null> {
    if (!this.api) throw new Error('Zalo session unavailable');
    if (!threadId.trim() || !text.trim()) throw new Error('Thread and message are required');
    const quote = quoteId
      ? (validQuote(storedQuote, quoteId) ?? this.quotes.get(`${group ? 'g' : 'u'}:${threadId}:${quoteId}`))
      : undefined;
    if (quoteId && !quote) throw new Error('Quoted message unavailable');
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
      const api = this.api;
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
    this.syncMessages = undefined;
    this.onThreadProfiles = undefined;
    if (this.profileTimer) clearTimeout(this.profileTimer);
    this.profileTimer = undefined;
    this.profilePending.clear();
    this.profileSeen.clear();
    this.profileInFlight.clear();
    this.profileAttempts.clear();
    this.quotes.clear();
    this.api?.listener.stop();
    this.api = null;
  }
}
