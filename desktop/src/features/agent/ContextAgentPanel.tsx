import { Icon } from '@/components/Icon';
import { useDropPaste } from '@/components/useDropPaste';
import {
  onAskAgent,
  onOpenAgent,
  RETRY_STEP,
  sanitizeContext,
  setAgentSlot,
  setAgentStage,
  useActiveAgentContext,
  type AgentAction,
  type AgentStep,
} from '@/features/agent/agent-context';
import { requestLuminaCli } from '@/shared/luminaCli';
import {
  cancelChat,
  getBrowserGoogleKey,
  isModelReady,
  modelOption,
  pollChat,
  refreshProviders,
  startChat,
  supportsImages,
  useAi,
  type ChatPoll,
} from '@/features/ai/aiCli';
import { bubbleAction } from '@/features/chat/FormatPicker';
import { googleChat } from '@/features/chat/googleChat';
import { ModelPicker } from '@/features/chat/ModelPicker';
import { agentReplyText, RichMessageText } from '@/features/inbox/RichMessageText';
import { StagedFilesBar, useStagedFiles } from '@/features/inbox/StagedFiles';
import { GENERIC_QUICK_PROMPTS } from '@/features/agent/quickPrompts';
import { buildPrompt, type PromptSpec } from '@/prompts/build';
import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';

/**
 * Khung chat Agent theo ngữ cảnh ở cạnh phải.
 * Nguồn dữ liệu: ngữ cảnh do trang đang hiển thị đăng ký (agent-context). Nơi lưu: trạng thái mở/rộng nằm trong localStorage của thiết bị;
 * cuộc trò chuyện chỉ giữ trong bộ nhớ phiên, tách theo khóa ngữ cảnh (kênh/tài khoản/hội thoại). Agent trả lời theo ngữ cảnh; bài viết hoàn chỉnh có thể tự vào bản nháp nếu chưa bị thay đổi.
 */
const FINAL_POST_REQUEST = 'Viết bài hoàn chỉnh theo dàn ý đã duyệt';
const SEO_IDEAS_REQUEST = 'Gợi ý các ý tưởng bài viết SEO từ nội dung bản nháp.';
const SEO_OUTLINE_REQUEST = 'Lập dàn ý SEO cho ý tưởng đã chọn:';
const OPEN_KEY = 'lumina.contextAgent.open';
const WIDTH_KEY = 'lumina.contextAgent.width';
const MIN_W = 320;
const MAX_W = 440;
const DEFAULT_W = 360;
const NARROW = '(max-width: 1100px)';
const scrollThin =
  '[scrollbar-width:thin] [scrollbar-color:#cfd5e1_transparent] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-lg [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-[#cfd5e1] [&::-webkit-scrollbar-thumb]:bg-clip-content';
const chipClass =
  'max-w-full cursor-pointer rounded-full border border-[#d5dae3] bg-white px-3 py-[5px] text-[13px] leading-[1.35] text-[#3d4556] hover:enabled:border-(--blue-line) hover:enabled:bg-(--blue-soft) disabled:cursor-not-allowed disabled:opacity-50 dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) dark:hover:enabled:border-(--blue-line) dark:hover:enabled:bg-(--blue-soft)';
const iconButton =
  'grid size-[30px] flex-none cursor-pointer place-items-center rounded-lg border bg-transparent text-[#5d6575] hover:bg-[#eef1f6] hover:text-(--ink) aria-expanded:bg-[#eef1f6] aria-expanded:text-(--ink) dark:text-(--muted) dark:hover:bg-(--raised) dark:hover:text-(--ink) dark:aria-expanded:bg-(--raised) dark:aria-expanded:text-(--ink)';
const bubbleBase =
  'relative max-w-full min-w-0 text-[15px] leading-[1.6] wrap-anywhere whitespace-pre-wrap shadow-[0_1px_1px_rgb(16_24_40/8%)]';
const sendBtn =
  'grid size-8 flex-none cursor-pointer place-items-center rounded-full border-0 text-white disabled:text-white';
const alertBox = 'grid gap-1 mb-2 rounded-[10px] border border-[#f1d9a8] bg-[#fff8e8] px-2.5 py-2 text-[12.5px]';
/** Biểu tượng cho gợi ý nhanh, đoán theo nội dung câu gợi ý. */
const promptIcons = [
  { match: /tóm tắt|tổng kết/, icon: '🧾' },
  { match: /bước tiếp|tiếp theo/, icon: '➡️' },
  { match: /trả lời|soạn|viết/, icon: '✍️' },
  { match: /dịch/, icon: '🌐' },
  { match: /việc|làm/, icon: '✅' },
  { match: /ý tưởng|gợi ý/, icon: '💡' },
  { match: /sửa|kiểm tra|lỗi/, icon: '🔧' },
];

function promptIcon(text: string): string {
  const prompt = text.toLowerCase();
  return promptIcons.find(({ match }) => match.test(prompt))?.icon ?? '✨';
}

type Status = 'done' | 'thinking' | 'error' | 'cancelled';
interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  status: Status;
  requestId?: string;
  phase?: ChatPoll['phase'];
  elapsedMs?: number;
  activity?: string | null;
  modelLabel?: string;
  at: number;
}

const newId = () => crypto.randomUUID();

// Lưu tiến trình trong app: cuộc trò chuyện với Agent theo từng ngữ cảnh (mỗi project video một luồng) và bước quy trình
// đang chờ người dùng đồng ý. Trong app desktop ghi thành tệp JSON ở thư mục dữ liệu của app (project_store.rs);
// chạy trên trình duyệt thì dùng localStorage. Dữ liệu chỉ nằm trên máy này.
const THREADS_KEY = 'lumina.agent.threads.v1';
const FLOW_KEY = 'lumina.agent.flow.v1';
const THREADS_FILE = 'agent-threads';
const FLOW_FILE = 'agent-flows';
const MAX_SAVED_MESSAGES = 80;
interface SavedFlow {
  index: number;
  idea: string;
  outputs: string[];
}
async function readState<T>(file: string, legacyKey: string, fallback: T): Promise<T> {
  try {
    const text = isTauri() ? ((await requestLuminaCli('app_state_get', { name: file })) as string | null) : null;
    return JSON.parse(text ?? localStorage.getItem(legacyKey) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
function writeState(file: string, legacyKey: string, value: unknown) {
  const text = JSON.stringify(value);
  if (isTauri()) {
    void requestLuminaCli('app_state_put', { name: file, json: text }).catch(() => {});
    return;
  }
  try {
    localStorage.setItem(legacyKey, text);
  } catch {
    /* đầy bộ nhớ hoặc bị chặn: bỏ qua */
  }
}
const interrupted = (list: Msg[]) =>
  (Array.isArray(list) ? list : []).map((message) =>
    message.status === 'thinking'
      ? { ...message, status: 'error' as const, activity: 'Bị gián đoạn khi đóng app' }
      : message,
  );
const trimThreads = (threads: Record<string, Msg[]>) =>
  Object.fromEntries(
    Object.entries(threads)
      .filter(([, list]) => list.length)
      .map(([threadKey, list]) => [threadKey, list.slice(-MAX_SAVED_MESSAGES)]),
  );

const clampWidth = (width: number) =>
  Math.min(Math.max(MIN_W, Math.min(MAX_W, window.innerWidth - 240)), Math.max(MIN_W, Math.round(width)));
function loadWidth() {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    if (saved > 0) return clampWidth(saved);
  } catch {
    /* dùng mặc định */
  }
  return clampWidth(DEFAULT_W);
}
function loadOpen() {
  try {
    return localStorage.getItem(OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function applyPoll(message: Msg, poll: ChatPoll): Msg {
  const base: Msg = {
    ...message,
    phase: poll.phase,
    activity: poll.activity,
    elapsedMs: poll.elapsedMs,
    text: poll.text,
  };
  if (poll.status === 'done') return { ...base, status: 'done' };
  if (poll.status === 'cancelled') return { ...base, status: 'cancelled' };
  if (poll.status === 'error') return { ...base, status: 'error', activity: poll.error };
  return { ...base, status: 'thinking' };
}

// Agent chỉ đọc được văn bản: tệp văn bản/mã nguồn được chèn nội dung vào câu hỏi; ảnh và tệp nhị phân bị từ chối kèm lý do.
const TEXT_EXT =
  /\.(txt|md|markdown|json|csv|tsv|log|xml|html?|css|scss|ya?ml|toml|ini|sql|sh|py|rb|php|go|rs|java|kt|swift|c|h|cpp|js|jsx|ts|tsx|vue|svelte)$/i;
const MAX_FILE_CHARS = 30_000;
const MAX_ATTACH_CHARS = 90_000;
const isReadable = (file: File) =>
  file.type.startsWith('text/') || file.type === 'application/json' || TEXT_EXT.test(file.name);
const isImage = (file: File) => /^image\/(png|jpeg|webp|gif)$/.test(file.type);
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const readDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

function cancelledReplyText(text: string) {
  return text ? '\nĐã dừng.' : 'Đã dừng.';
}

function splitFiles(files: File[]) {
  const imageFiles: File[] = [],
    textFiles: File[] = [];
  for (const file of files) {
    if (isImage(file)) imageFiles.push(file);
    else textFiles.push(file);
  }
  return { imageFiles, textFiles };
}

function panelLayout(narrow: boolean, shown: boolean, entered: boolean, width: number) {
  const className =
    'flex h-screen min-w-0 flex-col border-l border-(--line) bg-white motion-reduce:animate-none dark:bg-(--surface) dark:text-(--ink) ' +
    (narrow
      ? (shown
          ? 'animate-[agent-in_.22s_ease-out] '
          : 'pointer-events-none animate-[agent-out_.2s_ease-in_forwards] ') +
        'fixed top-0 right-0 z-60 shadow-[-8px_0_24px_rgba(28,32,29,.16)]'
      : 'sticky top-0 overflow-hidden contain-layout transition-[width,opacity] duration-200 ease-out will-change-[width] motion-reduce:transition-none [&>*:not([role=separator])]:min-w-(--agent-w) ' +
        (shown && entered ? 'opacity-100' : 'pointer-events-none opacity-0'));
  const style = narrow
    ? { width: Math.min(width, window.innerWidth - 64) }
    : ({ width: shown && entered ? width : 0, '--agent-w': width + 'px' } as React.CSSProperties);
  return { className, style };
}

export function ContextAgentPanel({ screen, onOpenConnect }: { screen: string; onOpenConnect: () => void }) {
  const ai = useAi();
  const ctx = useActiveAgentContext(screen);
  const [open, setOpen] = useState(loadOpen);
  const [width, setWidth] = useState(loadWidth);
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  const [threads, setThreads] = useState<Record<string, Msg[]>>({});
  const [prompt, setPrompt] = useState('');
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const staging = useStagedFiles(() => {}, 'agent');
  const drop = useDropPaste({
    onFiles: (files) => {
      const canImage = !!option && supportsImages(option.provider);
      let imageRoom = MAX_IMAGES - staging.staged.filter(isImage).length;
      const accepted = files.filter((file) => {
        if (!isReadable(file) && !(canImage && isImage(file) && file.size <= MAX_IMAGE_BYTES)) return false;
        if (!isImage(file)) return true;
        return imageRoom-- > 0;
      });
      if (accepted.length) staging.add(accepted);
      if (accepted.length < files.length) {
        const hasImage = files.some(isImage);
        setActionNote({
          id: 'flow',
          text:
            hasImage && !canImage
              ? 'Ảnh chỉ đính kèm được khi chọn ChatGPT (Codex) làm model.'
              : hasImage
                ? `Chỉ nhận tối đa ${MAX_IMAGES} ảnh png, jpeg, webp, gif, mỗi ảnh dưới 5 MB; các tệp khác chỉ nhận văn bản hoặc mã nguồn.`
                : 'Agent chỉ đọc được tệp văn bản hoặc mã nguồn, hoặc ảnh khi dùng ChatGPT (Codex).',
        });
      }
    },
    onText: (text) => setPrompt((current) => (current.trim() ? current.replace(/\s+$/, '') + '\n' : '') + text.trim()),
  });
  const listRef = useRef<HTMLDivElement>(null);
  const googleRequest = useRef<AbortController | null>(null);
  const pendingWrittenReplies = useRef(new Map<string, { owner: string; apply: (text: string) => boolean }>());
  const option = modelOption(ai.model);
  const ready = isModelReady(ai.providers, option);
  const browserKey = getBrowserGoogleKey();
  const connected = ready || !!browserKey;
  const key = ctx?.id ?? 'none';
  const messages = threads[key] ?? [];
  const active = Object.values(threads)
    .flat()
    .find((message) => message.status === 'thinking');
  const activeRequestId = active?.requestId;
  const [narrowOpen, setNarrowOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [actionNote, setActionNote] = useState<{ id: string; text: string } | null>(null);
  // Replies that are data for the screen are saved once, as soon as they are complete.
  const mountedAt = useRef(Date.now());
  const savedReplies = useRef(new Set<string>());
  // A running guided flow: which step waits for the agent's answer, and what the earlier steps produced.
  const [flow, setFlow] = useState<{
    steps: AgentStep[];
    index: number;
    idea: string;
    outputs: string[];
    sentAt: number;
    waiting: boolean;
    ask?: boolean;
  } | null>(null);

  useEffect(() => {
    void refreshProviders();
  }, []);
  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const onChange = () => setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, messages[messages.length - 1]?.text]);

  const patch = (threadKey: string, id: string, change: (message: Msg) => Msg) =>
    setThreads((current) => ({
      ...current,
      [threadKey]: (current[threadKey] ?? []).map((message) => (message.id === id ? change(message) : message)),
    }));
  const threadOf = (requestId: string) =>
    Object.entries(threads).find(([, list]) => list.some((message) => message.requestId === requestId))?.[0];

  useEffect(() => {
    if (!activeRequestId || activeRequestId.startsWith('google-web-')) return;
    const owner = threadOf(activeRequestId);
    if (!owner) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const poll = await pollChat(activeRequestId);
        if (!alive) return;
        setThreads((current) => ({
          ...current,
          [owner]: (current[owner] ?? []).map((message) =>
            message.requestId === activeRequestId ? applyPoll(message, poll) : message,
          ),
        }));
        if (poll.status === 'running') timer = window.setTimeout(tick, 350);
      } catch {
        if (!alive) return;
        setThreads((current) => ({
          ...current,
          [owner]: (current[owner] ?? []).map((message) =>
            message.requestId === activeRequestId
              ? { ...message, status: 'error', activity: 'Mất kết nối với tiến trình AI.' }
              : message,
          ),
        }));
      }
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRequestId]);

  // "@veyra …" trong ô soạn tin: mở khung và hỏi ngay.
  const asked = useRef<(request: { text: string; contextId: string; accepted: boolean }) => void>(() => {});
  asked.current = (request) => {
    if (!ctx || ctx.id !== request.contextId) return;
    request.accepted = true;
    changeOpen(true);
    void send(request.text, false);
  };
  useEffect(() => onAskAgent((request) => asked.current(request)), []);
  const openRequested = useRef<(contextId: string) => void>(() => {});
  openRequested.current = (contextId) => {
    if (ctx?.id === contextId) changeOpen(true);
  };
  useEffect(() => onOpenAgent((contextId) => openRequested.current(contextId)), []);
  function changeOpen(next: boolean) {
    if (narrow) {
      setNarrowOpen(next);
      return;
    }
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? '1' : '0');
    } catch {
      /* bỏ qua */
    }
  }
  function saveWidth(next: number) {
    setWidth(next);
    try {
      localStorage.setItem(WIDTH_KEY, String(next));
    } catch {
      /* bỏ qua */
    }
  }
  function onGrip(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX,
      startW = width;
    let last = width;
    const move = (event: globalThis.PointerEvent) => {
      last = clampWidth(startW + startX - event.clientX);
      setWidth(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      saveWidth(last);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // Dựng prompt là bất đồng bộ (CLI làm), nên chặn lần gửi thứ hai trong lúc chờ.
  const sending = useRef(false);
  async function send(text: string, includeStaged = true) {
    if (sending.current) return;
    sending.current = true;
    try {
      await sendRequest(text, includeStaged);
    } catch (error) {
      // Quy trình đang chờ câu trả lời sẽ không bao giờ có: dừng lại.
      setFlow((current) => (current?.waiting ? null : current));
      setActionNote({
        id: 'flow',
        text: error instanceof Error ? error.message : 'Không gửi được yêu cầu tới AI.',
      });
    } finally {
      sending.current = false;
    }
  }
  function requestBlocked() {
    return active
      ? 'Agent đang trả lời câu trước. Chờ xong hoặc bấm Dừng rồi gửi lại.'
      : !ctx
        ? 'Trang này chưa có ngữ cảnh cho Agent. Chuyển sang một màn khác rồi quay lại.'
        : !connected
          ? 'Chưa kết nối AI nên chưa gửi được. Kết nối ở Cài đặt.'
          : !ready && !browserKey
            ? 'Chưa chọn model AI dùng được.'
            : !ready && !option
              ? 'Chưa chọn model AI.'
              : null;
  }

  async function readRequestFiles(files: File[]) {
    const { imageFiles, textFiles } = splitFiles(files);
    let images: string[] = [];
    if (imageFiles.length) {
      if (!option || !supportsImages(option.provider)) {
        setActionNote({
          id: 'flow',
          text: 'Ảnh chỉ gửi được khi chọn ChatGPT (Codex) làm model. Bỏ ảnh hoặc đổi model.',
        });
        return null;
      }
      images = await Promise.all(imageFiles.map(readDataUrl)).catch(() => []);
    }
    const attachments: { name: string; body: string }[] = [];
    let left = MAX_ATTACH_CHARS;
    for (const file of textFiles) {
      const body = (await file.text().catch(() => '')).slice(0, Math.min(MAX_FILE_CHARS, Math.max(0, left)));
      left -= body.length;
      attachments.push({ name: file.name, body: sanitizeContext(body) });
    }
    return { images, attachments };
  }

  async function requestPrompt(
    context: NonNullable<typeof ctx>,
    owner: string,
    summary: string,
    request: string,
    attachments: { name: string; body: string }[],
  ) {
    const guide = context.guide();
    return buildPrompt({
      kind: 'agent',
      title: context.title,
      summary: guide ? sanitizeContext([context.summary(), await buildPrompt(guide)].join('\n\n')) : summary,
      history: (threads[owner] ?? [])
        .filter((message) => message.status === 'done' && message.text.trim())
        .slice(-8)
        .map(({ role, text, status }) => ({ role, text, status })),
      request,
      attachments,
      replyOptions: wantsOptions(request),
    });
  }

  async function requestBrowserReply(
    browserKey: string,
    full: string,
    owner: string,
    userMsg: Msg,
    applyWrittenReply: ReturnType<NonNullable<typeof ctx>['prepareWrittenReply']> | null,
  ) {
    const bubble: Msg = {
      id: newId(),
      role: 'assistant',
      text: '',
      status: 'thinking',
      requestId: `google-web-${newId()}`,
      phase: 'starting',
      elapsedMs: 0,
      modelLabel: 'Gemini',
      at: Date.now(),
    };
    if (applyWrittenReply) pendingWrittenReplies.current.set(bubble.id, { owner, apply: applyWrittenReply });
    const controller = new AbortController();
    googleRequest.current = controller;
    setThreads((current) => ({ ...current, [owner]: [...(current[owner] ?? []), userMsg, bubble] }));
    try {
      const answer = await googleChat(browserKey, full, controller.signal);
      patch(owner, bubble.id, (message) => ({ ...message, status: 'done', text: answer }));
    } catch (error) {
      patch(owner, bubble.id, (message) => ({
        ...message,
        status: controller.signal.aborted ? 'cancelled' : 'error',
        activity: error instanceof Error ? error.message : 'Không kết nối được Google.',
      }));
    } finally {
      if (googleRequest.current === controller) googleRequest.current = null;
    }
  }

  function writtenReply(context: NonNullable<typeof ctx>, owner: string, request: string) {
    const writingPost =
      owner.startsWith('content:draft:') &&
      (request.startsWith(FINAL_POST_REQUEST) || /^viết bài(?:\s|[,:.!?]|$)/iu.test(request));
    return writingPost ? context.prepareWrittenReply() : null;
  }

  function beginAgentRequest(request: string, files: File[], includeStaged: boolean) {
    // Từ đây trạng thái `active` chặn lần gửi mới, nhả khóa dựng prompt.
    sending.current = false;
    if (files.length) staging.flush();
    const userMsg: Msg = {
      id: newId(),
      role: 'user',
      text: request + files.map((file) => `\n📎 ${file.name}`).join(''),
      status: 'done',
      at: Date.now(),
    };
    if (includeStaged) setPrompt('');
    return userMsg;
  }

  async function sendAgentReply(
    owner: string,
    full: string,
    images: string[],
    userMsg: Msg,
    applyWrittenReply: ReturnType<typeof writtenReply>,
  ) {
    if (!ready && browserKey) {
      await requestBrowserReply(browserKey, full, owner, userMsg, applyWrittenReply);
      return;
    }
    if (!option) return;
    const requestId = newId();
    const bubble: Msg = {
      id: newId(),
      role: 'assistant',
      text: '',
      status: 'thinking',
      requestId,
      phase: 'starting',
      elapsedMs: 0,
      modelLabel: option.label,
      at: Date.now(),
    };
    if (applyWrittenReply) pendingWrittenReplies.current.set(bubble.id, { owner, apply: applyWrittenReply });
    setThreads((current) => ({ ...current, [owner]: [...(current[owner] ?? []), userMsg, bubble] }));
    try {
      await startChat(requestId, option, ai.effort, full, images);
    } catch (error) {
      patch(owner, bubble.id, (message) => ({
        ...message,
        status: 'error',
        activity: typeof error === 'string' ? error : 'Không gửi được yêu cầu tới AI.',
      }));
    }
  }

  async function sendRequest(text: string, includeStaged: boolean) {
    const request = text.trim();
    if (!request) return;
    // Say why nothing was sent instead of ignoring the click.
    const blocked = requestBlocked();
    if (blocked) {
      setActionNote({ id: 'flow', text: blocked });
      return;
    }
    if (!ctx) return;
    const owner = ctx.id;
    const summary = sanitizeContext(ctx.summary());
    const applyWrittenReply = writtenReply(ctx, owner, request);
    // Tệp văn bản đính kèm: đọc nội dung (cắt bớt) và chèn vào câu hỏi gửi cho AI; tin hiển thị chỉ ghi tên tệp.
    const files = includeStaged ? staging.staged : [];
    const media = await readRequestFiles(files);
    if (!media) return;
    const { images, attachments } = media;
    const full = await requestPrompt(ctx, owner, summary, request, attachments);
    const userMsg = beginAgentRequest(request, files, includeStaged);
    await sendAgentReply(owner, full, images, userMsg, applyWrittenReply);
  }

  async function runAction(action: AgentAction, messageId: string, text: string) {
    setActionNote(null);
    try {
      const result = await action.run(text);
      if (typeof result === 'string' && result) setActionNote({ id: messageId, text: result });
    } catch (error) {
      setActionNote({
        id: messageId,
        text: error instanceof Error ? error.message : 'Không áp dụng được nội dung này.',
      });
    }
  }

  async function stop() {
    if (!activeRequestId) return;
    if (activeRequestId.startsWith('google-web-')) {
      googleRequest.current?.abort();
      return;
    }
    try {
      await cancelChat(activeRequestId);
    } catch {
      /* đã kết thúc */
    }
  }

  const actions: AgentAction[] = ctx?.actions() ?? [];
  const [picked, setPicked] = useState<Record<string, number>>({});
  const wantsOptions = (request: string) =>
    actions.some((action) =>
      action.optionsFor?.some((prompt) => request.trim() === prompt || request.trim().startsWith(prompt + ':')),
    );
  /** Tách các dòng "1. …" thành phương án; ít hơn hai dòng thì coi như không phải danh sách phương án. */
  function optionsAt(list: Msg[], index: number): string[] {
    const message = list[index];
    const request = list[index - 1]?.role === 'user' ? list[index - 1]!.text : '';
    if (
      !message ||
      message.role !== 'assistant' ||
      message.status !== 'done' ||
      (!wantsOptions(request) && !(ctx?.id.startsWith('content:draft:') && request.startsWith(SEO_IDEAS_REQUEST)))
    )
      return [];
    const found = message.text
      .split('\n')
      .map(
        (line) =>
          /^\s*(?:\d{1,2}[.)]|[-•*])\s+(.+?)\s*$/
            .exec(line)?.[1]
            ?.replace(/^["“](.*)["”]$/, '$1')
            .trim() ?? '',
      )
      .filter(Boolean);
    return found.length >= 2 ? found.slice(0, 5) : [];
  }
  const pipeline = ctx?.pipeline();
  // Nạp lại những gì đã lưu (một lần khi mở); tin mới phát sinh trong lúc nạp được giữ lại.
  const [restored, setRestored] = useState(false);
  const savedFlows = useRef<Record<string, SavedFlow>>({});
  useEffect(() => {
    let alive = true;
    void Promise.all([
      readState<Record<string, Msg[]>>(THREADS_FILE, THREADS_KEY, {}),
      readState<Record<string, SavedFlow>>(FLOW_FILE, FLOW_KEY, {}),
    ]).then(([savedThreads, flows]) => {
      if (!alive) return;
      savedFlows.current = flows;
      setThreads((current) => ({
        ...Object.fromEntries(Object.entries(savedThreads).map(([threadKey, list]) => [threadKey, interrupted(list)])),
        ...current,
      }));
      setRestored(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!restored) return;
    const timer = window.setTimeout(() => writeState(THREADS_FILE, THREADS_KEY, trimThreads(threads)), 400);
    return () => window.clearTimeout(timer);
  }, [threads, restored]);
  // Quy trình đang chờ "Tiếp tục": nhớ lại để mở lại app vẫn thấy. Đang chạy dở một bước thì giữ nguyên điểm dừng trước đó.
  const hadFlow = useRef(false);
  const rememberFlow = (value: SavedFlow | null) => {
    if (value) savedFlows.current = { ...savedFlows.current, [key]: value };
    else {
      const { [key]: _removed, ...rest } = savedFlows.current;
      savedFlows.current = rest;
    }
    writeState(FLOW_FILE, FLOW_KEY, savedFlows.current);
  };
  useEffect(() => {
    if (!ctx || !restored) return;
    const saved = savedFlows.current[key];
    const steps = ctx.pipeline()?.steps;
    if (!flow && !active && saved && steps && saved.index + 1 < steps.length) {
      hadFlow.current = true;
      setFlow({
        steps,
        index: saved.index,
        idea: saved.idea,
        outputs: saved.outputs,
        sentAt: 0,
        waiting: false,
        ask: true,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, restored]);
  useEffect(() => {
    if (!ctx || !restored) return;
    if (flow) {
      hadFlow.current = true;
      if (flow.ask) rememberFlow({ index: flow.index, idea: flow.idea, outputs: flow.outputs });
    } else if (hadFlow.current) {
      hadFlow.current = false;
      rememberFlow(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);
  const nextStep = flow && flow.steps[flow.index + Number(!!flow.ask)];
  const stageLabel = nextStep?.label ?? null;
  useEffect(() => {
    setAgentStage(stageLabel);
    return () => setAgentStage(null);
  }, [stageLabel]);
  const finishFlow = (text?: string) => {
    setFlow(null);
    if (text) setActionNote({ id: 'flow', text });
  };
  useEffect(() => {
    if (!ctx) return;
    for (const message of messages) {
      if (
        message.role !== 'assistant' ||
        message.status !== 'done' ||
        message.at < mountedAt.current ||
        savedReplies.current.has(message.id)
      )
        continue;
      const data = ctx.dataReply(message.text);
      if (!data) continue;
      savedReplies.current.add(message.id);
      void data.save().then(
        (note) => {
          if (note) setActionNote({ id: message.id, text: note });
        },
        (error) =>
          setActionNote({
            id: message.id,
            text: error instanceof Error ? error.message : 'Không lưu được danh sách video.',
          }),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, ctx]);
  // Runs from `index`: steps with no question only act; the first step with a question is sent and waited for.
  async function runFrom(steps: AgentStep[], index: number, idea: string, outputs: string[]) {
    try {
      let at = index,
        produced = outputs;
      while (at < steps.length && !steps[at]!.prompt) {
        const note = await steps[at]!.apply('', produced);
        if (note) {
          finishFlow(note);
          return;
        }
        produced = [...produced, ''];
        at += 1;
      }
      if (at >= steps.length) {
        finishFlow('Đã chạy xong quy trình.');
        return;
      }
      setFlow({ steps, index: at, idea, outputs: produced, sentAt: Date.now(), waiting: true });
      void send(await buildPrompt(steps[at]!.prompt!(produced, idea)));
    } catch (error) {
      finishFlow(error instanceof Error ? error.message : 'Quy trình dừng giữa chừng.');
    }
  }
  function continueFlow() {
    if (!flow?.ask || active) return;
    void runFrom(flow.steps, flow.index + 1, flow.idea, flow.outputs);
  }
  function redoStep() {
    if (!flow?.ask || active) return;
    void runFrom(flow.steps, flow.index, flow.idea, flow.outputs.slice(0, -1));
  }
  function startFlow() {
    if (!pipeline || flow || active) return;
    const idea = prompt.trim();
    const resume = pipeline.resume?.();
    // With an idea typed the flow starts from the top; without one it continues from what the project already has.
    const start = idea
      ? { index: 0, outputs: [] as string[], idea }
      : resume && resume.index > 0
        ? { index: resume.index, outputs: resume.outputs, idea: pipeline.fallbackIdea?.().trim() ?? '' }
        : null;
    const brief = pipeline.fallbackIdea?.().trim() ?? '';
    if (!start && !brief) {
      setActionNote({ id: 'flow', text: 'Nhập ý tưởng video vào ô chat rồi bấm lại.' });
      return;
    }
    setActionNote(null);
    setPrompt('');
    const first = start ?? { index: 0, outputs: [] as string[], idea: brief };
    void runFrom(pipeline.steps, first.index, first.idea, first.outputs);
  }
  // Apply only completed writing requests, to their original unchanged draft.
  useEffect(() => {
    for (const [id, pending] of pendingWrittenReplies.current) {
      const message = threads[pending.owner]?.find((item) => item.id === id);
      if (!message || message.status === 'thinking') continue;
      pendingWrittenReplies.current.delete(id);
      if (message.status === 'done' && message.text.trim() && !pending.apply(message.text.trim())) {
        setActionNote({ id, text: 'Bản nháp đã thay đổi; hãy dùng nút Thay nội dung nếu muốn áp dụng bài AI.' });
      }
    }
  }, [threads]);

  // Each time the agent finishes the step being waited for: apply its answer, then ask for the next one.
  useEffect(() => {
    if (!flow?.waiting || active) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || last.at < flow.sentAt) return;
    if (last.status === 'error' || last.status === 'cancelled') {
      finishFlow(`Quy trình dừng ở bước "${flow.steps[flow.index]!.label}".`);
      return;
    }
    if (last.status !== 'done') return;
    const current = flow;
    setFlow({ ...current, waiting: false });
    void (async () => {
      try {
        const stop = await current.steps[current.index]!.apply(last.text, current.outputs);
        if (stop === RETRY_STEP) {
          // Once more, with a reminder of the format, before giving up.
          setFlow({ ...current, sentAt: Date.now(), waiting: true });
          const prompt = await buildPrompt(current.steps[current.index]!.prompt!(current.outputs, current.idea));
          void send(await buildPrompt({ kind: 'flow_retry', prompt }));
          return;
        }
        if (stop) {
          finishFlow(stop);
          return;
        }
        // Làm tới đâu hỏi tới đó: dừng lại chờ người dùng đồng ý trước khi sang bước kế tiếp.
        if (current.index + 1 >= current.steps.length) {
          finishFlow('Đã chạy xong quy trình.');
          return;
        }
        setFlow({ ...current, outputs: [...current.outputs, last.text], waiting: false, ask: true });
      } catch (error) {
        finishFlow(
          error instanceof Error ? error.message : `Quy trình dừng ở bước "${current.steps[current.index]!.label}".`,
        );
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, active, messages]);
  const prompts = ctx && ctx.quickPrompts.length ? ctx.quickPrompts : GENERIC_QUICK_PROMPTS;
  const isWritePost = (item: string) => ctx?.id.startsWith('content:draft:') && item === 'Viết bài';
  const sendBuilt = (spec: PromptSpec) =>
    void buildPrompt(spec)
      .then((text) => send(text, false))
      .catch((error: unknown) =>
        setActionNote({ id: 'flow', text: error instanceof Error ? error.message : 'Không gửi được yêu cầu tới AI.' }),
      );
  const selectPrompt = (item: string) => {
    if (ctx && isWritePost(item)) {
      const source = ctx.ideaSource().trim();
      if (!source) {
        setActionNote({ id: 'flow', text: 'Nhập nội dung vào bản nháp trước khi gợi ý ý tưởng.' });
        return;
      }
      setActionNote(null);
      sendBuilt({ kind: 'seo_ideas', source: sanitizeContext(source) });
      return;
    }
    void send(item);
  };
  const shown = narrow ? narrowOpen : open;
  const chips = (center: boolean) => (
    <div className={center ? 'flex w-full max-w-[330px] flex-col gap-2' : 'mb-2 flex flex-wrap gap-1.5'}>
      {pipeline ? (
        flow ? (
          <button
            type="button"
            className={chipClass + ' border-(--blue-line)! text-(--blue)!'}
            onClick={() => {
              finishFlow('Đã dừng quy trình.');
            }}
            aria-label="Dừng quy trình"
          >
            ■ Bước {flow.index + 1}/{flow.steps.length}: {flow.steps[flow.index]!.label} · Dừng
          </button>
        ) : (
          <button
            type="button"
            className={chipClass + ' border-(--blue-line)! font-semibold text-(--blue)!'}
            disabled={!connected || !!active}
            onClick={startFlow}
            title="Nhập ý tưởng vào ô chat rồi bấm: viết kịch bản, tạo nhân vật, bối cảnh, chia video và tạo video"
          >
            ▶ {pipeline.label}
          </button>
        )
      ) : null}
      {prompts.map((item) =>
        center ? (
          <button
            key={item}
            type="button"
            className="group/card flex cursor-pointer items-center gap-3 rounded-xl border border-[#e4e7ec] bg-white p-[9px_12px] text-left text-[13px] text-(--ink) shadow-[0_1px_2px_rgba(16,24,40,.05)] transition-[border-color,background-color,box-shadow] duration-150 hover:enabled:border-(--blue-line) hover:enabled:bg-(--blue-soft) hover:enabled:shadow-[0_2px_8px_rgba(56,131,245,.14)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-(--line) dark:bg-(--surface)"
            disabled={!!active || (!connected && !isWritePost(item))}
            onClick={() => selectPrompt(item)}
          >
            <span
              className="grid size-8 flex-none place-items-center rounded-[10px] bg-(--blue-soft) text-base group-hover/card:enabled:bg-white dark:bg-(--raised)"
              aria-hidden="true"
            >
              {promptIcon(item)}
            </span>
            <span className="min-w-0 flex-1 font-medium leading-snug">{item}</span>
            <Icon name="chevron" size={15} />
          </button>
        ) : (
          <button
            key={item}
            type="button"
            className={chipClass}
            disabled={!!active || (!connected && !isWritePost(item))}
            onClick={() => selectPrompt(item)}
          >
            {item}
          </button>
        ),
      )}
    </div>
  );

  // Giữ khung trên màn hình thêm một nhịp khi đóng để chạy hiệu ứng trượt ra.
  const [mounted, setMounted] = useState(shown);
  useEffect(() => {
    if (shown) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), 200);
    return () => window.clearTimeout(timer);
  }, [shown]);
  // Màn rộng: khung giãn/co độ rộng (nội dung bên trong giữ nguyên cỡ nên không bị xuống dòng giật); màn hẹp: trượt ra/vào.
  const [entered, setEntered] = useState(shown);
  useEffect(() => {
    if (!shown) {
      setEntered(false);
      return;
    }
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  if (!shown && !mounted) {
    return (
      <button
        type="button"
        className="fixed top-1/2 right-0 z-40 group flex w-6 -translate-y-1/2 animate-[agent-tab-in_.2s_ease-out] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-l-[10px] border border-r-0 border-(--blue-line) bg-white py-3 text-[11px] font-semibold text-(--blue) opacity-70 shadow-[-2px_2px_10px_rgba(28,32,29,.1)] transition-[width,opacity] duration-200 ease-out hover:w-[52px] hover:bg-(--blue-soft) hover:opacity-100 focus-visible:w-[52px] focus-visible:opacity-100 motion-reduce:animate-none motion-reduce:transition-none dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) dark:hover:bg-(--surface)"
        onClick={() => changeOpen(true)}
        aria-label="Mở Agent"
        title="Mở Agent theo ngữ cảnh"
      >
        <Icon name="ai" size={16} className="shrink-0" />
        <span className="max-h-0 overflow-hidden text-center leading-none whitespace-nowrap opacity-0 transition-[max-height,opacity,margin] duration-200 ease-out group-hover:mt-1 group-hover:max-h-4 group-hover:opacity-100 group-focus-visible:mt-1 group-focus-visible:max-h-4 group-focus-visible:opacity-100 motion-reduce:transition-none">
          Agent
        </span>
      </button>
    );
  }

  function renderAgentHeader() {
    return (
      <header className="relative box-border flex h-[72px] flex-none items-center gap-2.5 border-b border-(--line) py-2 pr-3 pl-3.5">
        <span
          className="grid size-8 flex-none place-items-center rounded-[9px] bg-(--blue-soft) text-(--blue) dark:bg-[#194473] dark:text-[#9dbcf5]"
          aria-hidden="true"
        >
          <Icon name="ai" size={18} />
        </span>
        <div className="flex min-w-0 flex-auto flex-col items-start gap-[3px]">
          <strong className="text-sm leading-[1.1] text-(--ink)">Agent</strong>
          <span
            className="max-w-full overflow-hidden rounded-full border border-(--line) bg-[#f6f7fa] px-2 py-px text-[11.5px] leading-normal text-ellipsis whitespace-nowrap text-[#5d6575] dark:bg-(--raised) dark:text-(--muted)"
            title={ctx?.title}
          >
            {ctx?.title ?? 'Trang hiện tại'}
          </span>
        </div>
        <div>
          <button
            type="button"
            className={iconButton + ' border-transparent'}
            aria-expanded={noteOpen}
            aria-controls="ctx-agent-note"
            aria-label="Thông tin riêng tư của Agent"
            title="Thông tin riêng tư"
            onClick={() => setNoteOpen((value) => !value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setNoteOpen(false);
            }}
          >
            <Icon name="info" size={16} />
          </button>
          {noteOpen ? (
            <div
              id="ctx-agent-note"
              className="absolute top-[calc(100%+6px)] right-3 left-3 z-5 m-0 rounded-[10px] border border-(--line) bg-white px-3 py-2.5 text-xs leading-normal text-[#4a5160] shadow-[0_8px_24px_rgba(28,32,29,.14)] dark:bg-(--raised) dark:text-(--ink)"
              role="note"
            >
              Agent chỉ nhận phần ngữ cảnh đang hiển thị (tối đa 6.000 ký tự, không gồm key/mật khẩu) và chỉ gửi khi bạn
              bấm gửi, tới {option?.label ?? (browserKey ? 'Gemini' : 'model đã chọn')}. Agent chỉ gợi ý; nội dung chỉ
              được áp dụng khi bạn bấm nút.
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className={iconButton + ' border-(--line)'}
          onClick={() => changeOpen(false)}
          aria-label="Thu gọn Agent"
          title="Thu gọn"
        >
          <Icon name="close" size={16} />
        </button>
      </header>
    );
  }

  function renderAgentInput() {
    return (
      <div
        className={
          'rounded-[14px] border bg-white px-2 pt-2 pb-1.5 transition-[border-color,box-shadow] duration-150 focus-within:border-(--blue-line) focus-within:shadow-[0_0_0_3px_rgba(26,98,232,.1)] dark:bg-[#171717] dark:focus-within:border-[#b5b5b5] dark:focus-within:shadow-[0_0_0_2px_#555] ' +
          (drop.dragging
            ? 'border-(--blue) bg-(--blue-soft) shadow-[0_0_0_3px_rgba(26,98,232,.14)] dark:border-[#eee] dark:bg-[#222] dark:shadow-[0_0_0_2px_#555]'
            : 'border-[#d5dae3] dark:border-[#444]')
        }
        {...drop.handlers}
      >
        <StagedFilesBar files={staging.staged} onRemove={staging.remove} />
        {drop.dragging ? (
          <p className="m-0 px-1.5 pb-1 text-xs font-medium text-(--blue) dark:text-[#f0f0f0]" role="status">
            Thả tệp văn bản hoặc tin nhắn vào đây để hỏi Agent
          </p>
        ) : null}
        <label className="sr-only" htmlFor="ctx-agent-prompt">
          Nhắn tin cho Agent
        </label>
        <textarea
          id="ctx-agent-prompt"
          ref={promptRef}
          className="field-sizing-content max-h-[140px] min-h-10 w-full resize-none border-0 bg-transparent px-1.5 py-1 text-[15px] leading-normal text-[#39413a] outline-0! placeholder:text-[#a2a9a1] dark:bg-transparent dark:text-[#f2f2f2] dark:placeholder:text-[#aaa]"
          value={prompt}
          rows={2}
          maxLength={4000}
          placeholder="Nhắn cho Agent…"
          onChange={(event) => setPrompt(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send(prompt);
            }
          }}
        />
        <div className="mt-1 flex min-w-0 items-center justify-between gap-1.5">
          <ModelPicker onConnect={onOpenConnect} className="min-w-0" />
          <span className="flex-1" />
          {active ? (
            <button
              className={
                sendBtn +
                ' bg-[#4a5160] text-xs dark:bg-[#3a3a3a] dark:text-white dark:focus-visible:outline-2 dark:focus-visible:outline-white'
              }
              type="button"
              onClick={() => {
                void stop();
              }}
              aria-label="Dừng"
              title="Dừng"
            >
              <span aria-hidden="true">■</span>
            </button>
          ) : (
            <button
              className={
                sendBtn +
                ' bg-(--blue) text-[17px] disabled:bg-[#dfe3ec] dark:bg-[#f2f2f2] dark:text-[#171717] dark:disabled:bg-[#363636] dark:disabled:text-[#aaa] dark:focus-visible:outline-2 dark:focus-visible:outline-white'
              }
              type="submit"
              disabled={!prompt.trim() || !connected}
              aria-label="Gửi"
              title="Gửi (Enter)"
            >
              <Icon name="send" />
            </button>
          )}
        </div>
      </div>
    );
  }

  function renderFlowControls() {
    return (
      <>
        {!connected ? (
          <div className={alertBox + ' justify-items-start dark:border-(--line) dark:bg-(--raised)'} role="status">
            <span>Chưa kết nối AI nên Agent chưa trả lời được.</span>
            <button type="button" className={bubbleAction} onClick={onOpenConnect}>
              Kết nối AI
            </button>
          </div>
        ) : null}
        {flow?.ask ? (
          <div
            className="mb-2 grid gap-2 rounded-lg border border-(--blue-line) bg-(--raised) px-3 py-2 text-[12.5px] text-(--ink)"
            role="status"
            aria-live="polite"
          >
            <span>
              Xong bước {flow.index + 1}/{flow.steps.length}: <strong>{flow.steps[flow.index]!.label}</strong>. Tiếp tục
              bước <strong>{flow.steps[flow.index + 1]!.label}</strong>?
              {flow.steps[flow.index + 1]!.hint ? (
                <span className="mt-1 block text-(--muted)">{flow.steps[flow.index + 1]!.hint}</span>
              ) : null}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className={chipClass + ' border-(--blue)! bg-(--blue)! font-semibold text-white!'}
                disabled={!!active}
                onClick={continueFlow}
              >
                Tiếp tục
              </button>
              <button
                type="button"
                className={chipClass}
                disabled={!!active || !flow.steps[flow.index]!.prompt}
                onClick={redoStep}
              >
                Làm lại bước này
              </button>
              <button
                type="button"
                className={chipClass}
                onClick={() => {
                  finishFlow('Đã dừng quy trình.');
                }}
              >
                Dừng
              </button>
            </div>
          </div>
        ) : null}
        {actionNote?.id === 'flow' ? (
          <p className="mx-0 mt-0 mb-2 text-[12.5px] leading-[1.45] text-(--muted)" role="status">
            {actionNote.text}
          </p>
        ) : null}
        {messages.length > 0 && (flow || ctx?.id.startsWith('content:draft:')) ? chips(false) : null}
      </>
    );
  }

  return (
    <aside data-veyra-agent-panel {...panelLayout(narrow, shown, entered, width)} aria-label="Agent theo ngữ cảnh">
      <div
        className="absolute inset-y-0 -left-1 z-2 w-2 cursor-col-resize touch-none hover:bg-(--blue-line) focus-visible:bg-(--blue-line)"
        role="separator"
        aria-orientation="vertical"
        aria-label="Đổi độ rộng khung Agent"
        tabIndex={0}
        onPointerDown={onGrip}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') saveWidth(clampWidth(width + 24));
          if (event.key === 'ArrowRight') saveWidth(clampWidth(width - 24));
        }}
      />
      {renderAgentHeader()}
      <div ref={listRef} className={'flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 py-4 ' + scrollThin}>
        {messages.length === 0 ? (
          <div className="my-auto flex flex-col items-center gap-1.5 px-1 py-2 text-center">
            <span
              className="grid size-14 place-items-center rounded-[18px] bg-gradient-to-br from-[#e8f0ff] to-[#f3e8ff] text-(--blue) shadow-[0_6px_18px_rgba(56,131,245,.18)] dark:from-[#194473] dark:to-[#2d1f4d] dark:text-[#9dbcf5]"
              aria-hidden="true"
            >
              <Icon name="ai" size={28} />
            </span>
            <h3 className="m-0 mt-2 text-[17px] font-semibold text-(--ink)">Hỏi Agent về trang này</h3>
            <p className="m-0 mb-3 max-w-[260px] text-[13px] leading-[1.5] text-[#6b7384] dark:text-(--muted)">
              Hỏi về nội dung đang xem hoặc chọn một gợi ý nhanh bên dưới.
            </p>
            {chips(true)}
          </div>
        ) : null}
        {messages.map((message, messageIndex) => {
          const options = optionsAt(messages, messageIndex);
          const previousRequest = messages[messageIndex - 1]?.text ?? '';
          const ideasRequest = previousRequest.startsWith(SEO_IDEAS_REQUEST);
          const outlineRequest =
            ctx?.id.startsWith('content:draft:') && previousRequest.startsWith(SEO_OUTLINE_REQUEST);
          function renderResponseStatus() {
            function renderMessageContent() {
              return (
                <>
                  {message.status === 'error' ? (
                    <strong className="mb-[3px] block text-sm">AI chưa trả lời được</strong>
                  ) : null}
                  {message.text ? (
                    <span className="block whitespace-pre-wrap">
                      {message.role === 'user' ? (
                        message.text
                      ) : (
                        <RichMessageText text={ctx?.dataReply(message.text)?.display ?? agentReplyText(message.text)} />
                      )}
                    </span>
                  ) : null}
                  {message.status === 'error' && message.activity ? (
                    <span className="block whitespace-pre-wrap">{message.activity}</span>
                  ) : null}
                  {message.status === 'cancelled' ? (
                    <span className="block whitespace-pre-wrap text-[#7b8494]">{cancelledReplyText(message.text)}</span>
                  ) : null}
                </>
              );
            }

            return (
              <div
                className={
                  bubbleBase +
                  ' ' +
                  (message.role === 'user'
                    ? 'rounded-[14px] rounded-tr-[4px] border border-(--blue-line) bg-(--blue-soft) px-3 py-2 text-(--ink) dark:border-[#2a5f9e] dark:bg-[#194473]'
                    : message.status === 'error'
                      ? 'rounded-xl border border-[#f1c9c9] bg-[#fff3f3] px-3 py-2 text-(--ink) dark:border-[#6b2f35] dark:bg-[#3a1f22] dark:text-[#ffb4b4]'
                      : 'rounded-none border-0 bg-transparent px-0 py-2 text-(--ink) shadow-none')
                }
              >
                {renderMessageContent()}
              </div>
            );
          }

          function renderFollowUpChoices() {
            return (
              <div className="flex flex-wrap gap-1.5">
                {actions
                  .filter((action) => !action.optionsFor)
                  .map((action) => (
                    <button
                      key={action.label}
                      type="button"
                      className="cursor-pointer rounded-lg border border-(--blue-line) bg-white px-2.5 py-1 text-xs font-semibold text-(--blue) hover:bg-(--blue-soft) dark:bg-transparent dark:hover:bg-(--raised)"
                      onClick={() => {
                        void runAction(action, message.id, message.text.trim());
                      }}
                    >
                      {action.label}
                    </button>
                  ))}
              </div>
            );
          }

          function renderMessageActions() {
            return (
              <>
                {message.status !== 'thinking' ? (
                  <time
                    className="text-xs leading-none text-[#8a91a0] tabular-nums dark:text-(--muted)"
                    dateTime={new Date(message.at).toISOString()}
                  >
                    {new Date(message.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                  </time>
                ) : null}
                {outlineRequest && message.role === 'assistant' && message.status === 'done' && message.text.trim() ? (
                  <button
                    type="button"
                    className="cursor-pointer rounded-lg border border-(--blue-line) bg-white px-2.5 py-1 text-xs font-semibold text-(--blue) hover:bg-(--blue-soft) disabled:opacity-50 dark:bg-transparent dark:hover:bg-(--raised)"
                    disabled={!!active}
                    onClick={() => {
                      sendBuilt({ kind: 'seo_post', outline: message.text });
                    }}
                  >
                    Duyệt dàn ý và viết bài
                  </button>
                ) : null}
                {!ideasRequest &&
                message.role === 'assistant' &&
                message.status === 'done' &&
                message.text.trim() &&
                actions.some((action) => !action.optionsFor)
                  ? renderFollowUpChoices()
                  : null}
                {actionNote?.id === message.id ? (
                  <p className="mx-0 mt-2 mb-0 text-[12.5px] text-[#a52a32]" role="alert">
                    {actionNote.text}
                  </p>
                ) : null}
              </>
            );
          }

          function renderReplyOptions() {
            return (
              <>
                {options.length ? (
                  <div className="flex w-full min-w-0 flex-col gap-1.5">
                    <span className="text-[13px] font-semibold text-(--muted)">
                      {ideasRequest ? 'Chọn một ý tưởng để tạo dàn ý SEO' : 'Chọn một phương án để đưa vào ô soạn tin'}
                    </span>
                    {options.map((option, optionIndex) => {
                      const chosen = picked[message.id] === optionIndex;
                      return (
                        <button
                          key={optionIndex}
                          type="button"
                          aria-pressed={chosen}
                          className={
                            'cursor-pointer rounded-xl border px-3 py-2 text-left text-[14.5px] leading-normal text-(--ink) ' +
                            (chosen
                              ? 'border-(--blue) bg-(--blue-soft) font-medium'
                              : 'border-(--blue-line) bg-white hover:bg-(--blue-soft) dark:bg-transparent dark:hover:bg-(--raised)')
                          }
                          onClick={() => {
                            if (ideasRequest) {
                              if (active) return;
                              setPicked((current) => ({ ...current, [message.id]: optionIndex }));
                              const source = messages[messageIndex - 1]?.text.split('\n\nNội dung gốc:\n')[1] ?? '';
                              sendBuilt({ kind: 'seo_outline', idea: option, source });
                              return;
                            }
                            const action = actions.find((item) => item.optionsFor);
                            if (!action) return;
                            setPicked((current) => ({ ...current, [message.id]: optionIndex }));
                            void runAction(action, message.id, option);
                          }}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {ideasRequest && message.status === 'done' && !options.length ? (
                  <p className="m-0 text-xs text-(--muted)" role="status">
                    Chưa nhận được danh sách ý tưởng để chọn. Hãy yêu cầu Agent gợi ý lại bằng danh sách đánh số.
                  </p>
                ) : null}
              </>
            );
          }

          return (
            <div key={message.id} className={'flex items-start' + (message.role === 'user' ? ' justify-end' : '')}>
              <div
                className={'flex max-w-[92%] min-w-0 flex-col gap-1' + (message.role === 'user' ? ' items-end' : '')}
              >
                {message.status === 'thinking' ? (
                  <div
                    className="flex items-center gap-2 px-1 py-1 text-[13px] text-(--muted)"
                    role="status"
                    aria-live="polite"
                  >
                    <span className="font-medium text-(--ink)">Đang trả lời</span>
                    <span className="flex gap-0.5" aria-hidden="true">
                      {[0, 150, 300].map((delay) => (
                        <i
                          key={delay}
                          className="size-1.5 animate-bounce rounded-full bg-current motion-reduce:animate-none"
                          style={{ animationDelay: `${delay}ms` }}
                        />
                      ))}
                    </span>
                    <span className="text-xs tabular-nums">{Math.round((message.elapsedMs ?? 0) / 1000)}s</span>
                    <button
                      type="button"
                      className="ml-1 cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-(--muted) hover:text-[#b42318]"
                      onClick={() => {
                        void stop();
                      }}
                    >
                      Dừng
                    </button>
                  </div>
                ) : null}
                {renderReplyOptions()}
                {!options.length && (message.text || message.status === 'error' || message.status === 'cancelled')
                  ? renderResponseStatus()
                  : null}
                {renderMessageActions()}
              </div>
            </div>
          );
        })}
      </div>
      <div ref={setAgentSlot} className="max-h-[45vh] flex-none overflow-y-auto empty:hidden" />
      <form
        className="flex-none bg-white px-3.5 pt-2.5 pb-3 dark:bg-(--surface) dark:text-(--ink)"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void send(prompt);
        }}
        noValidate
      >
        {renderFlowControls()}
        {renderAgentInput()}
      </form>
    </aside>
  );
}
