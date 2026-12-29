import { appsOff } from '@/features/settings/app-switch';
import { PickQr } from '@/features/shopping/ShopQr';
import { ProductPicker } from '@/features/shopping/ProductPicker';
import { shopLink } from '@/features/shopping/qr';
import { linksIn } from '@/features/shopping/suggest';
import { asksPlace, locate, parseCoords, placeText, savedPlace, savePlace } from '@/features/chat/location';
import { SHOPS, asksRide, rideNote, shoppingNote, shoppingRequest } from '@/features/chat/shopping';
import { personaNote, useAgentProfile } from '@/features/chat/agent-profile';
import { DeleteChatDialog } from '@/features/chat/DeleteChatDialog';
import { Icon } from '@/components/Icon';
import { ProviderKeys } from '@/features/ai/ProviderKeys';
import {
  cancelChat,
  getBrowserGoogleKey,
  googleSessionId,
  isModelReady,
  modelOption,
  pollChat,
  SECRET_NAMES,
  sessionKey,
  startChat,
  useAi,
} from '@/features/ai/aiCli';
import { DraftReview } from '@/features/chat/DraftReview';
import { ModelPicker } from '@/features/chat/ModelPicker';
import { collect } from '@/features/chat/actions/check';
import { isImage, pickFiles, readAttachments } from '@/features/chat/attachments';
import { useDropPaste } from '@/components/useDropPaste';
import { StagedFilesBar, useStagedFiles } from '@/features/inbox/StagedFiles';
import { VoiceMode } from '@/features/chat/VoiceMode';
import { ABILITIES, asksForFile, FILE_HINT } from '@/features/chat/answer-files';
import { QueuedMessages, type Queued } from '@/features/chat/QueuedMessages';
import { ThinkingDots, TurnSteps } from '@/features/chat/TurnSteps';
import { TypedAnswer } from '@/features/chat/TypedAnswer';
import { asksToCompose, asksToSendNow, commands, parseCommand, parseMention } from '@/features/chat/ai-commands';
import { removeChat, searchChats } from '@/features/chat/ai-history';
import { composerDraft, draftSession, moveComposerDraft } from '@/features/chat/ai-draft';
import { googleChat } from '@/features/chat/googleChat';
import { agentReplyText } from '@/features/inbox/RichMessageText';
import { WorkPanel } from './WorkPanel';
import { NewProjectDialog } from './NewProjectDialog';
import { type Task, loadWork, WORK_KEY, type Work } from './work';
import { looksLikeAutomation, parseJob, planJob } from './planner';
import {
  pickJob,
  amendment,
  asksToRun,
  followUp,
  isRetry,
  readIntent,
  wantsWeb,
  typedTarget,
  type AiJob,
  type Intent,
  parseSkill,
  promptRequest,
  type Skill,
  editedJob,
  whichJob,
} from './jobs';
import { firstRun, passedToday } from './schedule';
import { actionFor } from './actions';
import { markSent, report, stamp } from './actions/runtime';
import { info } from './catalog';
import { confirmDialog } from '@/shared/confirm';
import { canRead, needsData, parseCall, planPrompt, readOne, runRead } from './ai-read';
import { askModel } from '@/features/agent/suggestReplies';
import { type AIStart, type Source, findSources, sourceSnapshot, subscribeSources } from '@/features/inbox/ai-sources';
import { buildPrompt } from '@/prompts/build';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

type Turn = {
  targetId?: string;
  /** Công việc mà lượt này đã giao hoặc sửa, để câu sau chỉnh đúng việc đó. */
  taskId?: string;
  reference?: string;
  writing?: boolean;
  steps?: string[];
  sent?: boolean;
  question: string;
  answer: string;
  model: string;
  time: number;
  error?: string;
};
type Chat = { id: string; turns: Turn[]; project?: string };
const suggestions = [
  { icon: 'file', label: 'Viết nội dung', hint: 'Soạn một bài đăng', prompt: 'Viết một bài đăng về ' },
  { icon: 'bolt', label: 'Lên ý tưởng', hint: 'Gợi ý 5 hướng mới', prompt: 'Gợi ý 5 ý tưởng cho ' },
  {
    icon: 'content',
    label: 'Tóm tắt văn bản',
    hint: 'Rút gọn thành các ý chính',
    prompt: 'Tóm tắt các ý chính trong văn bản sau\n',
  },
  { icon: 'monitor', label: 'Làm PowerPoint', hint: 'Tạo tệp trình chiếu', prompt: 'Làm file PowerPoint về ' },
  { icon: 'tasks', label: 'Làm bảng Excel', hint: 'Tạo tệp bảng tính', prompt: 'Làm file Excel về ' },
  { icon: 'search', label: 'Tìm trên web', hint: 'Tra cứu kèm link', prompt: 'Tìm trên Google ' },
] as const;
// Nút trong trang: bỏ kiểu mặc định của trình duyệt; "!" để thắng quy tắc button { font-size } không nằm trong layer.
const reset = 'cursor-pointer text-inherit [font:inherit]! disabled:cursor-default';
const btn =
  reset +
  ' inline-flex items-center justify-center gap-[9px] rounded-[10px] border-0 bg-transparent p-2 disabled:opacity-50';
const tint = 'hover:enabled:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]';
const headerBtn = btn + ' ' + tint + ' aria-expanded:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]';
const alertText = 'px-3.5 text-[#d54646]';
const focusRing = 'focus-visible:outline-2 focus-visible:outline-(--blue) focus-visible:outline-offset-2';
const panelHeader = 'flex min-h-[62px] items-center justify-between gap-1.5 text-[17px]';
const draftAction =
  reset +
  ' inline-flex items-center justify-center gap-[9px] rounded-[10px] border-0 bg-(--blue-soft) px-2.5 py-1.5 text-sm! font-semibold text-(--blue) hover:enabled:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)] disabled:opacity-50';
const bubble = 'rounded-[19px] px-4 py-[11px] text-[15px] leading-[1.6] wrap-anywhere whitespace-pre-wrap';
const shortcut =
  reset +
  ' inline-flex size-8 items-center justify-center rounded-[10px] border-0 bg-(--soft) p-2 text-[17px]! font-semibold hover:bg-(--blue-soft) hover:text-(--blue)';
const hintText = 'mr-auto text-[13px] text-(--muted)';
const link = btn + ' px-0 py-1 text-left text-[13px]! font-medium text-(--blue)';
const sendBtn =
  reset +
  ' inline-flex size-10 flex-none items-center justify-center rounded-full border-0 bg-[#1767e7] p-2 text-white disabled:bg-(--soft) disabled:text-(--muted)';
const detailText = 'my-2 text-(--muted)';
const SOURCE_LOGOS: Record<Source['channel'], string> = {
  zalo: '/brand-icons/zalo.png',
  messenger: '/brand-icons/messenger.svg',
  mail: '/brand-icons/gmail.png',
  linkedin: '/brand-icons/linkedin.png',
  discord: '/brand-icons/discord.svg',
  telegram: '/brand-icons/telegram.svg',
};
const commandBtn =
  btn +
  ' min-w-0 justify-start p-2.5! text-left text-sm! hover:bg-(--blue-soft) hover:text-(--blue) data-[active=true]:bg-(--blue-soft) data-[active=true]:text-(--blue) [&_b]:max-w-[44%] [&_b]:flex-none [&_b]:truncate [&_small]:ml-auto [&_small]:truncate';
const clock = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
});

function storage(key: string) {
  return key.startsWith('lumina.ai.chats.v1.web.') ? sessionStorage : localStorage;
}

function load(key: string): Chat[] {
  try {
    const data = JSON.parse(storage(key).getItem(key) ?? '[]');
    return Array.isArray(data) ? data.filter((item) => item?.id && Array.isArray(item.turns) && item.turns.length) : [];
  } catch {
    return [];
  }
}

type StartProps = { initial?: AIStart; consume: (value: undefined) => void };
/** Câu mua sắm: bấm một món trong câu trả lời (hoặc trang tìm của sàn) để lấy mã QR. */
function TurnQr({ question, answer }: { question: string; answer: string }) {
  const request = shoppingRequest(question);
  if (!request) return null;
  const searches = request.shops
    .filter((shop) => !appsOff().includes(shop))
    .map((shop) => ({
      label: `Tìm “${request.query}” trên ${SHOPS[shop].name}`,
      link: shopLink(shop, request.query),
      direct: false,
      shop,
      name: request.query,
    }));
  const suggested = linksIn(answer).map((pick) => ({ ...pick, label: `AI gợi ý · ${pick.label}` }));
  const picks = [...suggested, ...searches];
  return (
    <div className="flex flex-col gap-2">
      <ProductPicker shops={request.shops.filter((shop) => !appsOff().includes(shop))} query={request.query} />
      {picks.length > 0 && <PickQr picks={picks} />}
    </div>
  );
}

export default function AIWorkspace(props: StartProps) {
  const ai = useAi();
  const option = modelOption(ai.model);
  const secret = option && SECRET_NAMES[option.provider];
  const identity = secret && (ai.secretSources[secret] === 'env' ? 'env' : ai.keyIds[secret]?.[0]);
  const account = getBrowserGoogleKey()
    ? 'web.' + googleSessionId()
    : option
      ? JSON.stringify([sessionKey(option.provider), identity])
      : 'offline';
  return <Workspace {...props} key={account} storageKey={'lumina.ai.chats.v1.' + account} />;
}

function Workspace({ storageKey, initial, consume }: StartProps & { storageKey: string }) {
  const [session] = useState(() => draftSession(storageKey));
  const [selected, setSelected] = useState(() => session.selected);
  const selectedRef = useRef(selected);
  const saved = composerDraft(session, selected);
  const [draft, setDraftState] = useState(() => saved.text);
  const [sourceId, setSourceIdState] = useState(() => saved.sourceId);
  const [cursor, setCursorState] = useState(() => saved.cursor);
  const [dismissed, dismiss] = useState(false);
  const [index, highlight] = useState(0);
  const [tag, setTagState] = useState(() => saved.tag);
  function select(id: string) {
    session.selected = id;
    selectedRef.current = id;
    setSelected(id);
  }
  function setDraft(value: string) {
    const entry = composerDraft(session, selectedRef.current);
    if (entry.text !== value) entry.revision++;
    entry.text = value;
    setDraftState(value);
  }
  function setSourceId(value: string) {
    const entry = composerDraft(session, selectedRef.current);
    if (entry.sourceId !== value) entry.revision++;
    entry.sourceId = value;
    setSourceIdState(value);
  }
  function setTag(value: string) {
    const entry = composerDraft(session, selectedRef.current);
    if (entry.tag !== value) entry.revision++;
    entry.tag = value;
    setTagState(value);
  }
  function setCursor(value: number) {
    composerDraft(session, selectedRef.current).cursor = value;
    setCursorState(value);
  }
  const mirror = useRef<HTMLDivElement>(null);
  const start = sourceId && tag ? draft.indexOf(tag) : -1;
  const end = start + tag.length;
  const staging = useStagedFiles(undefined, selected ?? '');
  const picker = useRef<HTMLInputElement>(null);
  // Thời điểm mở chế độ nói; 0 là đang gõ chữ.
  const [talking, setTalking] = useState(0);
  const [spoken, setSpoken] = useState('');
  const agent = useAgentProfile();
  // Tin gửi trong lúc AI đang trả lời: xếp hàng rồi tự gửi lần lượt.
  const [queue, setQueue] = useState<Queued[]>([]);
  const [sending, setSending] = useState(false);
  const processing = useRef(false);
  /** Câu đang xử lý đã được lấy khỏi ô nhập; `done` khi đã vào lịch sử chat. */
  const taken = useRef<Omit<Queued, 'key'> & { done?: boolean }>(undefined);
  function takeFiles(files: File[]) {
    const { accepted, refused } = pickFiles(files, staging.staged.filter(isImage).length);
    if (accepted.length) staging.add(accepted);
    setWarning(refused);
  }
  const drop = useDropPaste({ onFiles: takeFiles });
  const plain = start < 0 ? draft : draft.slice(0, start) + draft.slice(end);
  const command = parseCommand(plain);
  const commandText = command.instruction || command.local ? (draft.match(/^\s*\/\w+/)?.[0] ?? '') : '';
  const [review, setReview] = useState<{ turn: Turn; target: Source }>();
  const prefix = draft.slice(0, cursor);
  const lookup = parseMention(prefix);
  const mention = lookup && lookup.start !== start ? lookup : undefined;
  const choosePlatform = !sourceId && /^\/(message|write)\s+$/i.test(draft);
  const slash = /^\/\w*$/.test(prefix) && prefix === draft;
  const snapshot = useSyncExternalStore(subscribeSources, sourceSnapshot);
  const [chats, setChats] = useState(() => load(storageKey));
  const chat = chats.find((chat) => chat.id === selected);
  const listing = !!mention || !!sourceId || !!chat?.turns.some((turn) => turn.writing && turn.targetId);
  const sources = useMemo(() => (listing ? (snapshot?.() ?? []) : []), [snapshot, listing]);
  const byId = useMemo(() => new Map(sources.map((row) => [row.id, row])), [sources]);
  const source = byId.get(sourceId);
  const matches = !dismissed && mention ? findSources(sources, mention, command.name) : [];
  const actions = !dismissed && slash ? commands.filter(([name]) => name.startsWith(prefix)) : [];
  const count = matches.length + actions.length;
  const active = index < count ? index : 0;
  function replaceDraft(text: string, position = text.length) {
    setDraft(text);
    setCursor(position);
    dismiss(false);
    highlight(0);
    setWarning('');
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(position, position);
    });
  }
  useEffect(() => {
    if (!initial) return;
    const token = '@' + initial.name;
    setSourceId(initial.sourceId);
    setTag(token);
    replaceDraft(initial.draft.trimEnd() + ' ' + token + ' ');
    consume(undefined);
  }, [initial, consume]);
  function choose(index: number) {
    const action = actions[index];
    if (action) {
      const local = parseCommand(action[0]).local;
      if (local) setSourceId('');
      replaceDraft(action[0] + (local ? ' @' : ' '));
    } else if (matches[index] && mention) {
      const row = matches[index];
      const token = '@' + row.name;
      const before = prefix.slice(0, mention.start);
      const left = start >= 0 && start < mention.start ? before.slice(0, start) + before.slice(end) : before;
      const right = start >= cursor ? draft.slice(cursor, start) + draft.slice(end) : draft.slice(cursor);
      setSourceId(row.id);
      setTag(token);
      replaceDraft(left + token + ' ' + right.trimStart(), left.length + token.length + 1);
    }
  }
  const ai = useAi();
  const option = modelOption(ai.model);
  const google = getBrowserGoogleKey();
  const ready = !!google || isModelReady(ai.providers, option);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [pick, setPick] = useState(0);
  const [confirming, setConfirming] = useState('');
  const [details, setDetails] = useState(false);
  const [history, setHistory] = useState(() => window.innerWidth > 800);
  const [progress, setProgress] = useState('');
  /** true: khung chính hiện trang Công việc thay cho khung trò chuyện. */
  const [showTasks, setShowTasks] = useState(false);
  const [work, setWork] = useState(() => loadWork(localStorage, WORK_KEY));
  /** Project của cuộc trò chuyện mới đang soạn; cuộc đã lưu thì theo `chat.project`. */
  const [draftProject, setDraftProject] = useState('');
  /** Đang mở popup tạo project. */
  const [naming, setNaming] = useState(false);
  const project = chat ? (chat.project ?? '') : draftProject;
  const [warning, setWarning] = useState('');
  const last = chat?.turns.at(-1);
  const connect = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const job = useRef<AbortController | null>(null);
  const busy = !!progress;
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [selected, last?.answer, last?.time]);
  useEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
      if (mirror.current) mirror.current.scrollTop = el.scrollTop;
    }
  }, [draft]);

  function save(next: Chat[]) {
    setChats(next);
    try {
      storage(storageKey).setItem(storageKey, JSON.stringify(next));
    } catch {
      setWarning('Không thể lưu lịch sử trên máy.');
    }
  }
  function remove(id: string) {
    setConfirming('');
    if (job.current) return;
    const result = removeChat(chats, id, selected);
    session.drafts.delete(id);
    save(result.chats);
    if (result.selected !== selected) open(result.selected);
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Cửa sổ Chat AI riêng cũng sửa danh sách này: nạp lại để không bật lại việc đã tắt.
  useEffect(() => {
    const reload = () => setWork(loadWork(localStorage, WORK_KEY));
    window.addEventListener('storage', reload);
    return () => window.removeEventListener('storage', reload);
  }, []);
  function saveWork(next: Work) {
    setWork(next);
    try {
      localStorage.setItem(WORK_KEY, JSON.stringify(next));
    } catch {
      setWarning('Không thể lưu trên máy.');
    }
  }
  /** Cuộc trò chuyện mới, trong một project hoặc ngoài mọi project. */
  function newChatIn(name: string) {
    setDraftProject(name);
    open('');
  }
  function createProject(name: string) {
    setNaming(false);
    if (!work.projects.includes(name)) saveWork({ ...work, projects: [...work.projects, name] });
    newChatIn(name);
  }
  async function removeProject(name: string) {
    if (
      !(await confirmDialog(`Xóa project “${name}”? Cuộc trò chuyện và công việc được giữ lại, chỉ bỏ khỏi project.`))
    )
      return;
    saveWork({
      projects: work.projects.filter((item) => item !== name),
      tasks: work.tasks.map((task) => (task.project === name ? { ...task, project: '' } : task)),
    });
    save(chats.map((item) => (item.project === name ? { ...item, project: undefined } : item)));
    if (draftProject === name) setDraftProject('');
  }
  function open(id: string) {
    setShowTasks(false);
    setQueue([]);
    select(id);
    const entry = composerDraft(session, id);
    setSourceIdState(entry.sourceId);
    setTagState(entry.tag);
    setCursorState(entry.cursor);
    setDraftState(entry.text);
    if (window.innerWidth <= 800) setHistory(false);
    input.current?.focus();
    requestAnimationFrame(() => input.current?.setSelectionRange(entry.cursor, entry.cursor));
  }
  function answerAsWork(plain: string, source: Source | undefined, answer: string, taskId?: string) {
    const id = chat?.id ?? crypto.randomUUID();
    const reference = source ? '@' + source.name + ' · ' + source.owner : undefined;
    const question = [reference, plain.trim()].filter(Boolean).join(' ');
    const turn: Turn = { question, reference, answer, model: 'Công việc', time: Date.now(), taskId };
    const turns = [...(chat?.turns ?? []), turn];
    if (!chat) moveComposerDraft(session, selectedRef.current, id);
    select(id);
    // Câu đã được lấy khỏi ô nhập thì giữ nguyên những gì đang gõ.
    if (taken.current) taken.current.done = true;
    else fillComposer({ text: '', sourceId: '', tag: '' });
    save([{ id, turns, ...(project && { project }) }, ...chats.filter((item) => item.id !== id)]);
    // Viết thêm vào đúng lượt này; đoạn chat đã bị xóa thì bỏ qua.
    return (patch: Partial<Turn>) =>
      setChats((current) => {
        const next = current.map((item) =>
          item.id === id
            ? { ...item, turns: item.turns.map((old) => (old.time === turn.time ? { ...old, ...patch } : old)) }
            : item,
        );
        storage(storageKey).setItem(storageKey, JSON.stringify(next));
        return next;
      });
  }
  const aiTasks = () => work.tasks.filter((item) => item.ai && !item.done);
  /** Cập nhật một việc đã giao và ghi lại việc đang làm theo yêu cầu nào. */
  function applyJob(task: Task, ai: AiJob, said: string, title = task.title) {
    saveWork({ ...work, tasks: work.tasks.map((item) => (item.id === task.id ? { ...item, ai, title } : item)) });
    if ('when' in ai && passedToday(ai.when.time, new Date())) markSent(task.id, new Date().toDateString());
    const { label, trigger } = info(ai);
    answerAsWork(
      said,
      undefined,
      `Đã sửa công việc.\n${label}: ${trigger}\nYêu cầu hiện tại: ${ai.instruction}`,
      task.id,
    );
  }
  const askWhich = (said: string, tasks: Task[]) =>
    answerAsWork(said, undefined, whichJob(tasks.map((task) => ({ ...info(task.ai!), title: task.title }))));
  /** Câu người dùng gõ → skill (tên, mô tả, prompt). AI không trả lời được thì giữ câu gốc; bấm dừng thì undefined. */
  async function writeSkill(text: string): Promise<Skill | undefined> {
    if (!(ready && option) && !google) return parseSkill('', text);
    takeComposer();
    const writing = new AbortController();
    job.current = writing;
    setProgress('Đang viết prompt…');
    try {
      const answer = await askModel(promptRequest(text), writing.signal);
      return writing.signal.aborted ? undefined : parseSkill(answer, text);
    } catch {
      return writing.signal.aborted ? undefined : parseSkill('', text);
    } finally {
      job.current = null;
      setProgress('');
    }
  }
  /** Sửa công việc theo câu nói thêm, không tạo việc trùng. Không rõ việc nào thì hỏi. */
  async function amend(change: NonNullable<ReturnType<typeof amendment>>) {
    const tasks = aiTasks();
    const task =
      tasks.find((item) => item.id === change.taskId) ??
      (change.asked ? [...tasks].reverse().find((item) => item.title === change.asked.slice(0, 200)) : undefined) ??
      (tasks.length === 1 ? tasks[0] : undefined);
    if (task) {
      const next = await editedJob(task.ai!, task.title, change.change, writeSkill, change.time);
      if (next) applyJob(task, next.ai, change.change, next.title);
    } else if (tasks.length) askWhich(change.change, tasks);
    else return false;
    return true;
  }
  /** Giao việc cho AI. App tự làm và trả lời, không hỏi AI để tránh nói đã làm khi chưa làm. */
  async function assign(intent: Intent, plain: string, source: Source | undefined) {
    const answerWith = (answer: string, taskId?: string) => answerAsWork(plain, source, answer, taskId);
    if (intent.kind === 'error') return answerWith('Chưa giao được việc. ' + intent.error);
    const instruction = plain.trim().slice(0, 2000);
    let job: AiJob;
    try {
      job = await actionFor(intent.kind).create({ intent, source, instruction });
    } catch (error) {
      return answerWith('Chưa giao được việc. ' + (error instanceof Error ? error.message : String(error)));
    }
    // Giờ và người nhận đã nằm trong lịch; phần lưu cho AI chỉ là việc cần làm.
    let skill = parseSkill('', instruction);
    if (job.kind === 'message' || job.kind === 'reply' || job.kind === 'post' || job.kind === 'mail') {
      const written = await writeSkill(instruction);
      if (!written) return;
      skill = written;
      job = { ...job, instruction: skill.instruction, description: skill.description };
    }
    const { label, trigger, risky } = info(job);
    const summary = `${skill.title}\n${label}: ${trigger}\nPrompt:\n${skill.instruction}`;
    // Mỗi hội thoại chỉ một việc tự trả lời, để một tin không bị trả lời hai lần.
    const key = (item: AiJob) => (item.kind === 'reply' ? 'reply:' + item.to : JSON.stringify(item));
    // Đã có việc cùng loại cho cùng người nhận: cập nhật việc đó, không tạo việc thứ hai.
    const same = aiTasks().filter(
      (task) => task.ai!.kind === job.kind && 'to' in job && 'to' in task.ai! && task.ai.to === job.to,
    );
    if (same.length === 1 && key(same[0]!.ai!) !== key(job)) return applyJob(same[0]!, job, instruction, skill.title);
    if (same.length > 1) return askWhich(instruction, same);
    if (work.tasks.some((task) => !task.done && task.ai && key(task.ai) === key(job)))
      return answerWith('Việc này đã được giao rồi, xem ở mục Công việc.');
    if (risky && !(await confirmDialog(`Giao AI làm, không hỏi lại trước mỗi lần gửi?\n\n${summary}`))) return;
    const task = {
      id: crypto.randomUUID(),
      title: skill.title,
      project,
      mine: true,
      done: false,
      from: '',
      ai: job,
    };
    const now = new Date();
    let note =
      'Chỉ trả lời tin đến từ bây giờ; trong nhóm chỉ khi được nhắc tên. Messenger chỉ tự trả lời khi hội thoại đã được mở trong Hộp thư.';
    if (job.kind === 'watch') note = 'Chỉ tính tin đến từ bây giờ.';
    else if (job.kind !== 'reply') {
      note = `Lần đầu: ${firstRun(job.when, now)}.`;
      // Giờ hôm nay đã qua: đánh dấu để không chạy bù ngay khi vừa tạo.
      if (passedToday(job.when.time, now)) markSent(task.id, now.toDateString());
    } else if (source?.last) markSent(task.id, stamp(source.last));
    saveWork({ ...work, tasks: [...work.tasks, task] });
    const assigned = `Đã giao, xem ở mục Công việc.\n${summary}\n${note} App phải đang chạy.`;
    const update = answerWith(assigned, task.id);
    if (job.kind === 'check') await runNow(task.id, job, assigned, update);
  }

  /** Việc chỉ đọc chạy luôn lần đầu và hiện từng bước đang làm. */
  async function runNow(
    taskId: string,
    check: Extract<AiJob, { kind: 'check' }>,
    head: string,
    update: (patch: Partial<Turn>) => void,
  ) {
    const controller = new AbortController();
    job.current = controller;
    const steps = ['Tạo lịch'];
    const finish = (tail: string) => update({ answer: `${head}\n\n${tail}`, steps: [...steps] });
    try {
      const text = await collect(check, sourceSnapshot()?.() ?? [], controller.signal, (name) => {
        steps.push(name);
        setProgress(name + '…');
        update({ steps: [...steps] });
      });
      if (controller.signal.aborted) return;
      report(taskId, text);
      finish(text);
    } catch (error) {
      finish(controller.signal.aborted ? 'Đã dừng.' : error instanceof Error ? error.message : String(error));
    } finally {
      job.current = null;
      setProgress('');
    }
  }

  /** Dọn ô nhập ngay khi bắt đầu chờ AI, để gõ tiếp được tin kế tiếp. */
  function takeComposer() {
    if (taken.current) return;
    const entry = composerDraft(session, selectedRef.current);
    taken.current = { text: entry.text, sourceId: entry.sourceId, tag: entry.tag };
    fillComposer({ text: '', sourceId: '', tag: '' });
  }
  function fillComposer(value: Omit<Queued, 'key'>) {
    setSourceId(value.sourceId);
    setTag(value.tag);
    replaceDraft(value.text);
  }
  function enqueue() {
    if (!plain.trim()) return;
    if (staging.staged.length) return setWarning('Tệp chưa xếp hàng được. Hãy đợi trả lời xong rồi gửi.');
    if (queue.length >= 5) return setWarning('Đã có 5 tin chờ.');
    setQueue([...queue, { key: crypto.randomUUID(), text: draft, sourceId, tag }]);
    fillComposer({ text: '', sourceId: '', tag: '' });
  }
  async function send() {
    if (job.current || processing.current) return enqueue();
    processing.current = true;
    setSending(true);
    try {
      await handle();
    } finally {
      const unsent = taken.current;
      taken.current = undefined;
      // Chưa gửi được thì trả câu về ô nhập, trừ khi người dùng đang gõ câu khác.
      if (unsent && !unsent.done && !composerDraft(session, selectedRef.current).text) fillComposer(unsent);
      processing.current = false;
      setSending(false);
    }
  }
  async function handle() {
    if (command.name === 'clear') {
      // Đoạn cũ vẫn nằm trong lịch sử; chỉ bắt đầu lại ngữ cảnh.
      replaceDraft('');
      setSourceId('');
      setTag('');
      staging.staged.forEach(() => staging.remove(0));
      return newChatIn(project);
    }
    if (parseMention(plain) || (sourceId && (!source || start < 0))) {
      setWarning('Chọn lại hồ sơ hoặc nhóm trong danh sách @.');
      return;
    }
    if (command.name === 'message' && !source) {
      replaceDraft('/message @' + (command.task ? ' ' + command.task : ''), '/message @'.length);
      return;
    }
    if (command.name === 'message' && !source?.send) {
      setWarning('Chọn hội thoại có thể nhắn tin.');
      return;
    }
    if (command.local) {
      if (!source) replaceDraft('/' + command.name + ' @');
      return;
    }
    if (command.name && !command.instruction) {
      setWarning('Gõ / để xem các lệnh hỗ trợ.');
      return;
    }
    const files = staging.staged;
    const typed = source || command.name ? undefined : typedTarget(plain, sourceSnapshot()?.() ?? []);
    const to = source ?? typed?.row;
    const said = typed?.rest ?? plain;
    const intent = command.name || files.length ? undefined : readIntent(said, !!to, new Date());
    if (intent) return assign(intent, said, to);
    // Nói thêm về việc vừa giao (“không trùng câu”, “đổi sang 7h”): sửa luôn việc đó.
    const picked = pickJob(plain, chat?.turns ?? []);
    if (picked) {
      const tasks = aiTasks();
      const task = tasks[picked.index];
      if (!task) return setWarning('Không có số đó trong danh sách.');
      const next = await editedJob(task.ai!, task.title, picked.change, writeSkill);
      if (next) applyJob(task, next.ai, picked.change, next.title);
      return;
    }
    const changed = !command.name && !files.length ? amendment(plain, chat?.turns ?? []) : undefined;
    if (changed && (await amend(changed))) return;
    // “gửi đi” sau một bản nháp: mở xác nhận gửi đúng bản nháp đó, không soạn lại.
    const drafted = chat?.turns.at(-1);
    if (drafted?.writing && drafted.answer && !drafted.error && !files.length && asksToRun(plain)) {
      const target = sourceSnapshot()?.().find((row) => row.id === drafted.targetId);
      if (!target?.send) return setWarning('Không còn thấy người nhận của bản nháp. Hãy chọn lại bằng @.');
      replaceDraft('');
      return setReview({ turn: drafted, target });
    }
    // Câu nói tiếp (“rồi”, “tạo công việc đi”…): app tự làm lại yêu cầu trước, không để AI trả lời hướng dẫn.
    const again = !command.name && !files.length ? followUp(plain, chat?.turns ?? []) : undefined;
    const repeated = again && readIntent(again.asked, !!again.reference, new Date());
    if (again && repeated) {
      const rows = sourceSnapshot()?.() ?? [];
      const target = source ?? rows.find((row) => '@' + row.name + ' · ' + row.owner === again.reference);
      return assign(repeated, again.asked, target);
    }
    // Câu giao việc viết kiểu khác: cho AI chọn sự kiện và hành động trong danh mục của app.
    if (!command.name && !files.length && looksLikeAutomation(said) && ((ready && option) || google)) {
      takeComposer();
      const planning = new AbortController();
      job.current = planning;
      setProgress('Đang hiểu yêu cầu…');
      try {
        const answer = await askModel(planJob(said, to?.name, new Date()), planning.signal);
        const planned = parseJob(answer, said);
        if (planned) return assign(planned, said, to);
      } catch {
        /* AI không trả lời được thì xử lý như câu thường. */
      } finally {
        job.current = null;
        setProgress('');
      }
      if (planning.signal.aborted) return;
    }
    if (!command.name && !files.length && isRetry(plain))
      return setWarning('Chưa thấy yêu cầu nào để làm lại. Ví dụ: @người lên lịch 6h sáng hàng ngày chúc…');
    if (!command.name && !files.length && !source && asksPlace(plain)) {
      takeComposer();
      try {
        const coords = parseCoords(plain) ?? (await locate());
        const place = { ...savedPlace(), address: savedPlace()?.address ?? '', ...coords };
        savePlace(place);
        return answerAsWork(plain, undefined, `Đã lưu vị trí ${placeText(place)}. Mình dùng nó khi mua sắm.`);
      } catch (error) {
        return answerAsWork(plain, undefined, error instanceof Error ? error.message : 'Không lấy được vị trí.');
      }
    }
    const compose = !!source?.send && !command.name && asksToCompose(plain);
    const instruction = compose ? 'write' : command.instruction;
    if (!command.task && !files.length && !(source && instruction)) {
      setWarning('Nhập yêu cầu cần soạn.');
      return;
    }
    // Dựng prompt trước (CLI kiểm tra cả độ dài); giữ chỗ để không gửi hai lần trong lúc chờ.
    const controller = new AbortController();
    job.current = controller;
    let prompt: string;
    let reference = source && '@' + source.name + ' · ' + source.owner;
    let question: string;
    let images: string[] = [];
    let shopping = false;
    try {
      // Quyền đọc theo tài khoản rồi tới hội thoại. @ đọc một hội thoại, không @ thì AI chọn hàm truy vấn.
      if (source && !canRead(localStorage, source)) {
        setWarning('AI chưa được đọc hội thoại này. Hãy bật trong Cài đặt tài khoản hoặc hội thoại.');
        return;
      }
      const reading = source && readOne(source, command.task);
      let task = command.task || (files.length ? 'Đọc tệp đính kèm và tóm tắt.' : '');
      const attached = await readAttachments(files);
      images = attached.images;
      if (images.length && (google || option?.provider !== 'codex')) {
        setWarning('Ảnh chỉ đính kèm được khi chọn ChatGPT (Codex).');
        return;
      }
      if (project) {
        const todo = work.tasks.filter((item) => item.project === project && !item.done).map((item) => item.title);
        task +=
          `\n\nĐang làm việc trong project “${project}”.` +
          (todo.length ? `\nViệc chưa xong: ${todo.slice(0, 30).join('; ')}` : '');
      }
      const shop = !command.name && !source && !files.length ? shoppingRequest(plain) : undefined;
      if (shop) {
        shopping = true;
        task += shoppingNote(shop.shops, shop.compare, appsOff());
        const place = savedPlace();
        if (place) task += `\n(Vị trí giao hàng: ${placeText(place)}.)`;
      }
      if (!shop && !command.name && !source && !files.length && asksRide(plain)) {
        shopping = true;
        const place = savedPlace();
        task += rideNote(place ? placeText(place) : '');
      }
      const last = chat?.turns.at(-1);
      const followUp = !!last?.reference && /^(Đọc|Xem danh sách) /.test(last.reference);
      if (!source && !shopping && ((ready && option) || google) && (followUp || needsData(plain))) {
        setProgress('Đang tìm dữ liệu…');
        const previous = followUp ? `${last.question}\n${last.answer}` : '';
        const call = parseCall(await askModel(planPrompt(plain, previous), controller.signal));
        const found = runRead(call, snapshot?.() ?? [], localStorage);
        if (found) {
          reference = found.label;
          task += found.text;
        }
      }
      // Lịch và việc gửi tin do app làm; AI trong chat không được nhận là đã làm.
      if (!command.name) task += '\n\n(Câu này chưa tạo lịch và chưa gửi gì: đừng nói là đã làm.)';
      task += attached.text;
      if (!command.name) task += ABILITIES + personaNote(agent);
      if (asksForFile(plain)) task += FILE_HINT;
      question = [reference, plain.trim(), ...files.map((file) => `📎 ${file.name || 'ảnh'}`)]
        .filter(Boolean)
        .join(' ');
      prompt = await buildPrompt({
        kind: 'workspace_chat',
        history: (chat?.turns ?? []).map(({ question, answer, error }) => ({ question, answer, error })),
        command: instruction,
        task,
        ...(reading && {
          source: { name: reading.name, group: reading.group, info: reading.info, lines: reading.lines },
        }),
      });
    } catch (error) {
      setWarning(error instanceof Error ? error.message : 'Không gửi được yêu cầu tới AI.');
      return;
    } finally {
      job.current = null;
      setProgress('');
    }
    if (controller.signal.aborted) return;
    if (!ready || (!option && !google)) {
      connect.current?.showModal();
      return;
    }
    const id = chat?.id ?? crypto.randomUUID();
    const request = crypto.randomUUID();
    job.current = controller;
    const turn: Turn = {
      targetId: source?.id,
      reference,
      writing: compose || command.name === 'message' || command.name === 'write',
      question,
      answer: '',
      model: option?.label ?? 'Gemini',
      time: Date.now(),
    };
    const next = (answer: string, error?: string) => [
      { id, turns: [...(chat?.turns ?? []), { ...turn, answer, error }], ...(project && { project }) },
      ...chats.filter((chat) => chat.id !== id),
    ];
    if (!chat) moveComposerDraft(session, selectedRef.current, id);
    select(id);
    takeComposer();
    setWarning('');
    setProgress('Đang gửi…');
    files.forEach(() => staging.remove(0));
    setChats(next(''));
    let answer = '';
    const steps = reference ? [`Đọc dữ liệu: ${reference}`] : [];
    const record = (name: string) => {
      if (steps.at(-1) === name) return;
      steps.push(name);
      turn.steps = [...steps];
      setChats(next(answer));
    };
    // Chỉ mở web khi câu cần, và đoạn chat chưa chứa tin nhắn hay dữ liệu riêng nào.
    const clean = !reference && !(chat?.turns ?? []).some((old) => old.reference || old.model === 'Công việc');
    const web = clean && (shopping || [plain, ...(chat?.turns ?? []).map((old) => old.question)].some(wantsWeb));
    try {
      if (google) {
        setProgress('Đang suy nghĩ…');
        answer = await googleChat(google, prompt, controller.signal);
      } else if (option) {
        await startChat(request, option, ai.effort, prompt, images, web);
        const stop = () => {
          void cancelChat(request).catch(() => undefined);
        };
        if (controller.signal.aborted) stop();
        else controller.signal.addEventListener('abort', stop, { once: true });
        while (!controller.signal.aborted) {
          const result = await pollChat(request);
          if (controller.signal.aborted) break;
          if (result.text && result.text !== answer) {
            answer = result.text;
            setChats(next(answer));
          }
          if (result.status === 'done') break;
          if (result.status !== 'running') throw new Error(result.error || 'Đã dừng phản hồi.');
          const known = result.activity?.startsWith('Đang ') ? result.activity.replace('…', '') : '';
          record(known || (answer ? 'Viết câu trả lời' : 'Suy nghĩ'));
          setProgress(known ? `${known}…` : answer ? 'Đang trả lời…' : 'Đang suy nghĩ…');
          await new Promise((resolve) => setTimeout(resolve, 450));
        }
      }
      if (!answer.trim()) throw new Error('AI chưa trả về nội dung.');
      if (!controller.signal.aborted) {
        const done = next(answer);
        save(done);
        // Người dùng đã ra lệnh gửi: mở sẵn hộp xác nhận, không đợi họ bấm hay nhắn “làm đi”.
        if (compose && source && asksToSendNow(plain) && selectedRef.current === id)
          setReview({ turn: done[0]!.turns.at(-1)!, target: source });
        if (taken.current) taken.current.done = true;
      }
    } catch (error) {
      if (!controller.signal.aborted) save(next(answer, error instanceof Error ? error.message : String(error)));
    } finally {
      if (controller.signal.aborted) save(next(answer, 'Đã dừng phản hồi.'));
      job.current = null;
      setProgress('');
    }
  }

  useEffect(() => {
    if (!spoken || draft !== spoken) return;
    setSpoken('');
    void send();
  }, [spoken, draft]);

  useEffect(() => {
    const next = queue[0];
    // Chỉ gửi khi đã rảnh và ô nhập trống, để không đè lên câu đang gõ.
    if (!next || sending || busy || job.current || spoken || draft || review || staging.staged.length) return;
    setQueue(queue.slice(1));
    fillComposer(next);
    setSpoken(next.text);
  }, [queue, sending, busy, spoken, draft, review, staging.staged.length]);

  function continueWriting(turn: Turn) {
    const row = turn.targetId ? byId.get(turn.targetId) : undefined;
    if (turn.targetId && !row) {
      setWarning('Hãy kết nối lại tài khoản của hội thoại này.');
      return;
    }
    const token = row ? '@' + row.name : '';
    setSourceId(row?.id ?? '');
    setTag(token);
    replaceDraft('/write ' + (token ? token + ' ' : '') + 'Viết tiếp bản nháp sau:\n' + turn.answer + '\n');
  }
  const found = useMemo(() => {
    const list = searchChats(chats, search);
    return search.trim() ? list : list.slice(0, 6);
  }, [chats, search]);
  const hit = found.length ? Math.min(pick, found.length - 1) : -1;
  function closeSearch() {
    setSearching(false);
    setSearch('');
    setPick(0);
  }
  function openFound(id: string) {
    if (busy) return;
    closeSearch();
    if (!history) setHistory(true);
    open(id);
  }
  const chatRow = (chat: Chat) => (
    <div
      key={chat.id}
      className={
        'group/row relative flex min-h-[52px] flex-none items-center rounded-[10px] pr-1 ' +
        (chat.id === selected
          ? "bg-(--blue-soft) before:absolute before:inset-y-2.5 before:left-0 before:w-[3px] before:rounded-[3px] before:bg-(--blue) before:content-['']"
          : 'bg-transparent hover:bg-[color-mix(in_srgb,var(--ink)_5%,transparent)]')
      }
    >
      <button
        className={
          btn +
          ' min-w-0 flex-1 flex-col items-start justify-center gap-0.5 py-2 pr-2 pl-3.5 text-left focus-visible:outline-2 focus-visible:outline-(--blue) focus-visible:-outline-offset-2'
        }
        disabled={busy}
        title={chat.turns[0]!.question}
        aria-current={chat.id === selected ? 'true' : undefined}
        onClick={() => open(chat.id)}
      >
        <span
          className={'block w-full truncate ' + (chat.id === selected ? 'font-semibold text-(--blue)' : 'font-medium')}
        >
          {chat.turns[0]!.question}
        </span>
        <em className="block w-full truncate text-xs not-italic text-(--muted)">
          {new Date(chat.turns[chat.turns.length - 1]!.time).toLocaleString('vi-VN', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })}{' '}
          · {chat.turns.length} lượt
        </em>
      </button>
      <button
        className={
          btn +
          ' relative z-1 size-8 min-w-8 flex-none px-0 py-0 text-(--muted) hover:enabled:bg-[color-mix(in_srgb,var(--danger,#d93025)_12%,transparent)] hover:enabled:text-[var(--danger,#d93025)] group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:outline-2 focus-visible:outline-(--blue) focus-visible:-outline-offset-2 ' +
          (chat.id === selected ? 'opacity-75' : 'opacity-50')
        }
        disabled={busy}
        title={busy ? 'Đang trả lời, hãy dừng trước khi xóa' : 'Xóa cuộc trò chuyện'}
        aria-label={'Xóa cuộc trò chuyện: ' + chat.turns[0]!.question}
        onClick={() => setConfirming(chat.id)}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  );
  return (
    <main className="relative flex h-dvh bg-(--surface) text-sm text-(--ink) [--soft:#f2f5fa] [--composer:min(800px,calc(100%_-_48px))] max-[600px]:[--composer:calc(100%_-_28px)] dark:[--soft:#1d1d20]">
      {history && (
        <aside className="flex w-[clamp(236px,20vw,272px)] flex-none flex-col border-r border-(--line) bg-[color-mix(in_srgb,var(--soft)_68%,var(--surface))] px-3.5 pb-3.5 max-[800px]:absolute max-[800px]:inset-y-0 max-[800px]:left-0 max-[800px]:z-[36] max-[800px]:shadow-[5px_0_22px_#0001]">
          <header className={panelHeader}>
            <strong>{agent.name}</strong>
            <button className={headerBtn} aria-label="Ẩn lịch sử" onClick={() => setHistory(false)}>
              <Icon name="panel" />
            </button>
          </header>
          <div className="flex items-stretch gap-2">
            <button
              className={
                reset +
                ' inline-flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border-0 bg-(--blue-soft) px-2.5 py-1 text-[13px]! font-semibold text-(--blue) hover:enabled:bg-[color-mix(in_srgb,var(--blue)_16%,var(--surface))] disabled:opacity-50'
              }
              disabled={busy}
              onClick={() => newChatIn('')}
            >
              <Icon name="plus" size={15} />
              Cuộc trò chuyện mới
            </button>
            <button
              className={
                reset +
                ' inline-flex min-h-9 w-9 flex-none items-center justify-center rounded-lg border border-(--line) bg-(--surface) p-0 text-(--muted) hover:enabled:bg-[color-mix(in_srgb,var(--ink)_7%,var(--surface))] hover:enabled:text-(--ink) ' +
                focusRing
              }
              aria-label="Tìm cuộc trò chuyện"
              title="Tìm cuộc trò chuyện (Ctrl/⌘ K)"
              aria-haspopup="dialog"
              onClick={() => setSearching(true)}
            >
              <Icon name="search" size={15} />
            </button>
          </div>
          <button
            className={
              btn +
              ' ' +
              tint +
              ' mt-3 min-h-10 justify-start aria-[current=page]:bg-(--blue-soft) aria-[current=page]:font-semibold aria-[current=page]:text-(--blue)'
            }
            aria-current={showTasks ? 'page' : undefined}
            onClick={() => {
              setShowTasks(true);
              if (window.innerWidth <= 800) setHistory(false);
            }}
          >
            <Icon name="tasks" />
            Công việc
          </button>
          <nav className="flex flex-1 flex-col gap-1 overflow-auto border-b border-(--line)">
            <div className="flex items-center justify-between pr-1">
              <small className="mt-3 mb-1 ml-2.5 text-[13px] font-semibold text-(--muted)">Projects</small>
              <button
                className={headerBtn}
                aria-label="Project mới"
                title="Project mới"
                onClick={() => setNaming(true)}
              >
                <Icon name="plus" size={15} />
              </button>
            </div>
            {work.projects.map((name) => (
              <div key={name} className="flex flex-none flex-col gap-1">
                <div className="group/project flex items-center">
                  <button
                    className={
                      btn +
                      ' ' +
                      tint +
                      ' min-h-9 min-w-0 flex-1 justify-start' +
                      (name === project && !showTasks ? ' font-semibold text-(--blue)' : '')
                    }
                    disabled={busy}
                    aria-expanded={name === project}
                    onClick={() => newChatIn(name)}
                  >
                    <Icon name="content" size={16} />
                    <span className="truncate">{name}</span>
                  </button>
                  <button
                    className={
                      btn +
                      ' flex-none text-(--muted) opacity-50 group-hover/project:opacity-100 focus-visible:opacity-100'
                    }
                    disabled={busy}
                    aria-label={'Xóa project: ' + name}
                    onClick={() => void removeProject(name)}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
                {name === project && (
                  <div className="flex flex-col gap-1 pl-4">
                    {chats.filter((item) => item.project === name).map(chatRow)}
                  </div>
                )}
              </div>
            ))}
            <small className="mt-3 mb-1 ml-2.5 text-[13px] font-semibold text-(--muted)">Gần đây</small>
            {chats.filter((item) => !item.project || !work.projects.includes(item.project)).map(chatRow)}
          </nav>
          <button
            className={btn + ' ' + tint + ' mt-3 min-h-10 justify-start'}
            disabled={busy}
            onClick={() => connect.current?.showModal()}
          >
            <Icon name="settings" />
            Kết nối AI
          </button>
        </aside>
      )}
      {naming && <NewProjectDialog onCreate={createProject} onCancel={() => setNaming(false)} />}
      {showTasks && (
        <WorkPanel work={work} onSave={saveWork} onShowHistory={history ? undefined : () => setHistory(true)} />
      )}
      <section
        {...drop.handlers}
        data-dragging={drop.dragging || undefined}
        className="relative flex min-w-0 flex-1 flex-col"
        hidden={showTasks}
        style={showTasks ? { display: 'none' } : undefined}
      >
        <header className={panelHeader + ' justify-start px-[18px] max-[600px]:px-1.5'}>
          {!history && (
            <button className={headerBtn} aria-label="Hiện lịch sử" onClick={() => setHistory(true)}>
              <Icon name="panel" />
            </button>
          )}
          {google ? (
            <button className={headerBtn} onClick={() => connect.current?.showModal()}>
              Gemini · API
            </button>
          ) : (
            <fieldset className="m-0 min-w-0 border-0 p-0" disabled={busy}>
              <ModelPicker workspace onConnect={() => connect.current?.showModal()} />
            </fieldset>
          )}
          {project && <strong className="ml-2 min-w-0 truncate">{project}</strong>}
          <div className="ml-auto flex gap-1">
            {!history && (
              <button
                className={headerBtn}
                aria-label="Mở cuộc trò chuyện mới"
                title="Cuộc trò chuyện mới"
                disabled={busy}
                onClick={() => newChatIn(project)}
              >
                <Icon name="plus" />
              </button>
            )}
            <button
              className={headerBtn}
              aria-label="Thông tin cuộc trò chuyện"
              aria-expanded={details}
              onClick={() => setDetails(!details)}
            >
              <Icon name="info" />
            </button>
          </div>
        </header>
        <div
          className={
            'flex min-h-0 flex-1 flex-col ' +
            (chat
              ? 'pb-6'
              : '@container overflow-auto pt-6 pb-[clamp(48px,12vh,128px)] bg-[radial-gradient(ellipse_480px_250px_at_50%_39%,color-mix(in_srgb,var(--blue)_5%,transparent),transparent)]')
          }
        >
          {!chat ? (
            <div className="mx-auto mt-auto mb-[30px] px-4 text-center">
              <img className="mx-auto block size-[88px] @max-[720px]:size-[68px]" src={agent.avatar} alt="" />
              <h1 className="m-0 mt-[15px] text-[clamp(25px,4.4cqi,38px)] leading-[1.25] font-semibold tracking-[-.035em] text-balance text-(--ink)">
                {agent.greeting}
              </h1>
            </div>
          ) : (
            <div ref={log} className="flex-1 overflow-y-auto px-5" role="log" aria-label="Nội dung trò chuyện">
              {chat.turns.map((turn) => {
                const target = turn.targetId ? byId.get(turn.targetId) : undefined;
                const reference = turn.reference ?? turn.question.match(/^@.+? · .+? · .+?(?= \/\w+\b)/)?.[0];
                const question = reference ? turn.question.slice(reference.length).trimStart() : turn.question;
                const cmd = question.match(/^\/\w+\b/)?.[0] ?? '';
                return (
                  <article key={turn.time} className="mx-auto mb-[26px] flex max-w-[780px] flex-col gap-3">
                    <time className="self-center text-xs text-(--muted)">{clock.format(turn.time)}</time>
                    <div
                      className={
                        bubble +
                        ' max-w-[82%] self-end bg-[#087fe5] text-white [&_strong]:rounded-[5px] [&_strong]:bg-[#ffffff24] [&_strong]:px-1 [&_strong]:py-0.5 [&_strong]:font-semibold'
                      }
                    >
                      {reference && (
                        <>
                          <strong>{reference}</strong>{' '}
                        </>
                      )}
                      {cmd && <strong>{cmd}</strong>}
                      {question.slice(cmd.length)}
                    </div>
                    <div className="flex max-w-[95%] items-start gap-2.5 self-start">
                      <img className="mt-2 size-6 flex-none object-contain" src={agent.avatar} alt="" />
                      <div className="min-w-0 py-2 text-[15px] leading-[1.6] wrap-anywhere whitespace-pre-wrap empty:hidden">
                        {turn.steps && turn.steps.length > 0 && (
                          <TurnSteps steps={turn.steps} running={busy && turn === last} />
                        )}
                        {turn.answer ? (
                          <>
                            <TypedAnswer id={turn.time} text={agentReplyText(turn.answer)} />
                            <TurnQr question={turn.question} answer={turn.answer} />
                          </>
                        ) : (
                          turn === last && progress && <ThinkingDots label={progress} />
                        )}
                      </div>
                    </div>
                    {turn.error && (
                      <p className={alertText} role="alert">
                        {turn.error}
                      </p>
                    )}
                    <footer className="flex flex-wrap items-center gap-1 pl-[34px] text-xs text-(--muted)">
                      {turn.writing && turn.answer && !turn.error && !busy && (
                        <>
                          {turn.sent ? (
                            <span>Đã gửi</span>
                          ) : (
                            target?.send && (
                              <button className={draftAction} onClick={() => setReview({ turn: turn, target })}>
                                Gửi
                              </button>
                            )
                          )}
                          <button
                            className={draftAction}
                            disabled={!!turn.targetId && !target}
                            onClick={() => continueWriting(turn)}
                          >
                            Viết tiếp
                          </button>
                        </>
                      )}
                      {turn.error && (
                        <button
                          className={btn + ' ' + tint}
                          disabled={busy}
                          onClick={() => {
                            setSourceId('');
                            setDraft(turn.question);
                            input.current?.focus();
                          }}
                        >
                          Soạn lại
                        </button>
                      )}
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
          {warning && (
            <p className={alertText} role="alert">
              {warning}
            </p>
          )}
          <QueuedMessages
            queue={queue}
            onRemove={(key) => setQueue(queue.filter((item) => item.key !== key))}
            onEdit={(item) => {
              if (draft) return setWarning('Ô nhập đang có chữ, gửi hoặc xóa trước khi sửa tin chờ.');
              setQueue(queue.filter((other) => other.key !== item.key));
              fillComposer(item);
              input.current?.focus();
            }}
          />
          <form
            className={
              'relative mx-auto mb-0 flex flex-wrap items-center gap-x-2.5 w-(--composer) flex-none cursor-text rounded-[23px] border border-[color-mix(in_srgb,var(--ink)_8%,var(--line))] bg-(--surface) p-2.5 shadow-[0_8px_30px_#1939670a,0_2px_6px_#19396709] dark:bg-(--raised) ' +
              (chat ? 'mt-2.5' : 'mt-0')
            }
            onClick={(event) => {
              // Bấm vào phần trống của khung cũng đưa con trỏ vào ô nhập.
              if (!(event.target as HTMLElement).closest('button, input, textarea, a, [role="option"]'))
                input.current?.focus();
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) dismiss(true);
            }}
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <div className="w-full empty:hidden">
              <StagedFilesBar files={staging.staged} onRemove={staging.remove} />
            </div>
            {drop.dragging && <p className="m-0 mb-2 w-full text-sm text-(--blue)">Thả tệp vào đây để đính kèm</p>}
            {sourceId && command.local && (
              <div className="mb-3 w-full rounded-[13px] bg-(--soft) px-3 pt-2 pb-3 wrap-anywhere">
                <div className="flex items-center justify-between">
                  <strong>
                    {source
                      ? '@' +
                        (source.channel === 'mail'
                          ? 'email'
                          : source.channel === 'messenger'
                            ? 'message'
                            : source.channel) +
                        ' ' +
                        source.name
                      : 'Nguồn không còn khả dụng'}
                  </strong>
                  <button
                    type="button"
                    className={btn}
                    aria-label="Bỏ nguồn"
                    onClick={() => {
                      setSourceId('');
                      replaceDraft(plain.trimEnd() + ' ');
                    }}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
                {source && (
                  <>
                    <small className="text-[13px] text-(--muted)">
                      {[
                        source.channel === 'mail' ? 'Thư' : source.group ? 'Nhóm' : 'Cá nhân',
                        source.owner,
                        source.info,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    {command.name === 'read' && (
                      <details open>
                        <summary className="mt-2 cursor-pointer text-[13px] font-medium">
                          Chỉ xem trên máy · {source.lines.length}{' '}
                          {source.channel === 'mail' ? 'thư đã tải' : 'dòng gần nhất'}
                        </summary>
                        <pre className="mb-0 max-h-[20vh] overflow-auto leading-[1.6] [font:inherit] whitespace-pre-wrap">
                          {source.lines.join('\n') || 'Chưa có tin văn bản đã tải.'}
                        </pre>
                      </details>
                    )}
                  </>
                )}
              </div>
            )}
            {!dismissed && (mention || choosePlatform || !!actions.length) && (
              <div
                data-ai-commands=""
                className={
                  'absolute inset-x-0 z-4 m-0 grid max-h-[min(230px,30vh)] grid-cols-[minmax(0,1fr)] gap-0.5 overflow-auto overscroll-contain rounded-[13px] border border-(--line) bg-(--surface) p-[7px] shadow-[0_8px_32px_#0002] ' +
                  (chat ? 'top-auto bottom-[calc(100%+8px)]' : 'top-[calc(100%+8px)] bottom-auto')
                }
                onMouseDown={(event) => event.preventDefault()}
              >
                {(mention || choosePlatform) && (
                  <div className="sticky top-[-7px] z-1 flex flex-wrap gap-1 border-b border-(--line) bg-(--surface) pb-1">
                    {(command.name === 'message'
                      ? ['message', 'zalo']
                      : ['email', 'message', 'zalo', 'linkedin', 'discord']
                    ).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className={
                          btn +
                          ' px-2.5 py-1.5 text-[13px]! hover:bg-(--blue-soft) hover:text-(--blue) aria-pressed:bg-(--blue-soft) aria-pressed:text-(--blue)'
                        }
                        aria-pressed={
                          mention?.channel === (tag === 'email' ? 'mail' : tag === 'message' ? 'messenger' : tag)
                        }
                        onClick={() =>
                          replaceDraft(
                            prefix.slice(0, mention?.start ?? cursor) + '@' + tag + ' ' + draft.slice(cursor),
                            (mention?.start ?? cursor) + tag.length + 2,
                          )
                        }
                      >
                        {tag === 'message'
                          ? 'Messenger'
                          : tag === 'zalo'
                            ? 'Zalo'
                            : tag === 'linkedin'
                              ? 'LinkedIn'
                              : tag === 'discord'
                                ? 'Discord'
                                : 'Email'}
                      </button>
                    ))}
                  </div>
                )}
                {actions.map(([name, label], index) => (
                  <button
                    key={name}
                    type="button"
                    className={commandBtn}
                    data-active={index === active}
                    onClick={() => choose(index)}
                  >
                    <b>{name}</b>
                    {label}
                  </button>
                ))}
                {matches.map((row, index) => (
                  <button
                    key={row.id}
                    type="button"
                    className={commandBtn}
                    data-active={index === active}
                    onClick={() => choose(index)}
                  >
                    <img className="size-5 flex-none object-contain" src={SOURCE_LOGOS[row.channel]} alt="" />
                    <b>{row.name}</b>
                    <small>
                      {row.channel === 'mail' ? row.info : row.group ? 'Nhóm' : 'Cá nhân'} · {row.owner}
                    </small>
                  </button>
                ))}
                {!count && mention && (
                  <small className="text-[13px] text-(--muted)">Không tìm thấy trong các cuộc trò chuyện đã tải.</small>
                )}
              </div>
            )}
            <div className="relative order-2 min-w-0 flex-1">
              {(start >= 0 || commandText) && (
                <div
                  ref={mirror}
                  className={
                    'pointer-events-none absolute inset-0 overflow-hidden pt-0.5 pr-1.5 pb-1 pl-0 leading-6 break-words whitespace-pre-wrap [&_span]:rounded-sm [&_span]:bg-(--blue-soft) [&_span]:text-(--blue) ' +
                    (chat ? 'text-base' : 'text-[17px]')
                  }
                  aria-hidden="true"
                >
                  {commandText && <span>{commandText}</span>}
                  {draft.slice(commandText.length, start < 0 ? undefined : start)}
                  {start >= 0 && (
                    <>
                      <span>{tag}</span>
                      {draft.slice(end)}
                    </>
                  )}
                  {'\u200b'}
                </div>
              )}
              <textarea
                className={
                  'block max-h-40 w-full resize-none border-0 bg-transparent pt-0.5 pr-1.5 pb-1 pl-0 leading-6! text-inherit caret-(--ink) outline-0 focus-visible:outline-0! placeholder:text-(--muted) placeholder:opacity-85 ' +
                  (chat ? 'text-base!' : 'text-[17px]!') +
                  (start >= 0 || commandText ? ' relative text-transparent! caret-(--ink)' : '')
                }
                ref={input}
                title={source?.owner}
                onFocus={() => dismiss(false)}
                onScroll={(event) => {
                  if (mirror.current) mirror.current.scrollTop = event.currentTarget.scrollTop;
                }}
                rows={1}
                maxLength={20000}
                aria-label="Tin nhắn"
                placeholder={busy ? 'Gõ tin tiếp theo, Enter để xếp hàng…' : `Hỏi ${agent.name}…`}
                value={draft}
                onChange={(event) => {
                  const text = event.target.value;
                  if (sourceId) {
                    const pos = text.indexOf(tag);
                    if (
                      pos < 0 ||
                      (pos && !/\s/.test(text[pos - 1]!)) ||
                      !/^(?:\s|[,.!?]|$)/.test(text.slice(pos + tag.length))
                    )
                      setSourceId('');
                  }
                  setDraft(text);
                  setCursor(event.target.selectionStart);
                  highlight(0);
                  dismiss(false);
                  setWarning('');
                }}
                onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Escape') {
                    dismiss(true);
                    return;
                  }
                  if (count && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
                    event.preventDefault();
                    highlight((active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
                    requestAnimationFrame(() =>
                      input.current?.form
                        ?.querySelector('[data-ai-commands] [data-active=true]')
                        ?.scrollIntoView({ block: 'nearest' }),
                    );
                    return;
                  }
                  if (count && (event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
                    event.preventDefault();
                    choose(active);
                    return;
                  }
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
            </div>
            <div className="contents">
              <div className="order-1 flex gap-[5px]">
                <button
                  type="button"
                  className={shortcut}
                  aria-label="Tải tệp lên"
                  title="Tải tệp lên"
                  onClick={() => picker.current?.click()}
                >
                  <Icon name="plus" size={16} />
                </button>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  hidden
                  onChange={(event) => {
                    takeFiles(Array.from(event.target.files ?? []));
                    // Cho phép chọn lại đúng tệp vừa bỏ.
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className={shortcut}
                  aria-label="Chọn hồ sơ hoặc nhóm"
                  onClick={() => {
                    setSourceId('');
                    replaceDraft(plain.trimEnd() + (plain.trim() ? ' @' : '@'));
                  }}
                >
                  @
                </button>
              </div>
              {ready && (google || option?.hint === 'API key') && (
                <small className={hintText + ' order-4 w-full'}>API · Có thể phát sinh phí</small>
              )}
              <div className="order-3 flex-none">
                {busy ? (
                  <button
                    className={sendBtn}
                    type="button"
                    aria-label="Dừng trả lời"
                    onClick={() => job.current?.abort()}
                  >
                    ■
                  </button>
                ) : command.local && source ? (
                  <button type="button" className={link} onClick={() => replaceDraft('/write ' + tag + ' ')}>
                    Soạn nháp
                  </button>
                ) : (
                  <button
                    type="button"
                    className={sendBtn}
                    aria-label="Nói chuyện"
                    title="Nói chuyện (gõ xong nhấn Enter để gửi)"
                    onClick={() => setTalking(Date.now())}
                  >
                    <Icon name="mic" />
                  </button>
                )}
              </div>
            </div>
          </form>
          {!chat && (
            <div className="mx-auto mt-[22px] mb-auto grid w-(--composer) flex-none grid-cols-3 gap-3 @max-[720px]:mt-4 @max-[720px]:grid-cols-1 @max-[720px]:gap-2">
              {suggestions.map(({ label, icon, hint, prompt }) => (
                <button
                  key={icon}
                  className={
                    reset +
                    ' group/s relative flex flex-col items-start justify-start gap-3.5 rounded-2xl border border-(--line) bg-transparent px-[18px] py-4 text-left text-[15px]! leading-[1.4]! font-semibold hover:enabled:border-(--blue-line) hover:enabled:bg-(--blue-soft) @max-[720px]:flex-row @max-[720px]:items-center @max-[720px]:rounded-[13px] @max-[720px]:px-4 @max-[720px]:py-[13px]'
                  }
                  aria-label={label}
                  onClick={() => {
                    const prefix = suggestions.find((item) => draft.startsWith(item.prompt));
                    setDraft((prompt + draft.slice(prefix?.prompt.length ?? 0)).slice(0, 20000));
                    input.current?.focus();
                  }}
                >
                  <Icon name={icon} size={19} className="text-(--blue)" />
                  <span>
                    {label}
                    <small className="mt-[3px] block text-[13px] font-normal text-(--muted) @max-[720px]:hidden">
                      {hint}
                    </small>
                  </span>
                  <svg
                    className="absolute top-4 right-4 text-(--muted) group-hover/s:text-(--blue) @max-[720px]:static @max-[720px]:ml-auto"
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M4 12 12 4M4 4h8v8"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </div>
        {talking > 0 && (
          <VoiceMode
            busy={busy}
            progress={progress}
            answer={chat?.turns.at(-1) && chat.turns.at(-1)!.time >= talking ? chat.turns.at(-1)!.answer : ''}
            files={<StagedFilesBar files={staging.staged} onRemove={staging.remove} />}
            onSay={(text) => {
              setSourceId('');
              replaceDraft(text);
              setSpoken(text);
            }}
            onAttach={() => picker.current?.click()}
            onClose={() => setTalking(0)}
          />
        )}
      </section>
      {details && !showTasks && (
        <aside className="flex w-[clamp(236px,20vw,272px)] flex-none flex-col overflow-auto border-x border-(--line) bg-(--surface) px-5 pb-3.5 wrap-anywhere max-[1050px]:absolute max-[1050px]:inset-y-0 max-[1050px]:right-0 max-[1050px]:left-auto max-[1050px]:z-[35] max-[1050px]:shadow-[-5px_0_22px_#0001]">
          <header className={panelHeader}>
            <strong>Thông tin</strong>
            <button className={headerBtn} aria-label="Đóng thông tin" onClick={() => setDetails(false)}>
              <Icon name="close" />
            </button>
          </header>
          <h3 className="line-clamp-3 text-[15px]">{chat?.turns[0]?.question || 'Cuộc trò chuyện mới'}</h3>
          <p className={detailText}>{last?.model || option?.label || (google ? 'Gemini' : 'Chưa kết nối')}</p>
          <strong className="mt-3 border-t border-(--line) pt-5">Tiến độ</strong>
          <p className={detailText} role="status">
            {progress || last?.error || (last ? 'Đã hoàn thành' : 'Chưa có yêu cầu')}
          </p>
          <p className={detailText}>{chat?.turns.length ?? 0} lượt trao đổi</p>
        </aside>
      )}
      {searching && (
        <div
          className="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 px-4 pt-[13vh] pb-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeSearch();
          }}
        >
          <div
            data-ai-search=""
            className="flex max-h-[min(460px,76vh)] w-[min(640px,92vw)] flex-col overflow-hidden rounded-[14px] border border-(--line) bg-(--surface) text-(--ink) shadow-[0_18px_50px_#0004]"
            role="dialog"
            aria-modal="true"
            aria-label="Tìm cuộc trò chuyện"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeSearch();
              } else if (found.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                setPick((hit + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
                requestAnimationFrame(() =>
                  document.querySelector('[data-ai-search] [aria-selected=true]')?.scrollIntoView({ block: 'nearest' }),
                );
              } else if (event.key === 'Enter' && hit >= 0) {
                event.preventDefault();
                openFound(found[hit]!.id);
              }
            }}
          >
            <label className="flex min-h-[52px] items-center gap-2 border-b border-(--line) px-3.5 text-(--muted) focus-within:outline-none!">
              <Icon name="search" size={16} />
              <input
                className="min-w-0 flex-1 border-0 bg-transparent text-[15px]! text-(--ink) outline-none focus-visible:outline-none!"
                autoFocus
                role="combobox"
                aria-expanded="true"
                aria-controls="ai-search-list"
                aria-activedescendant={hit >= 0 ? 'ai-search-' + found[hit]!.id : undefined}
                placeholder="Tìm theo tiêu đề hoặc nội dung"
                aria-label="Tìm cuộc trò chuyện"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPick(0);
                }}
              />
            </label>
            <ul
              className="m-0 list-none overflow-auto p-1.5 empty:hidden"
              id="ai-search-list"
              role="listbox"
              aria-label="Kết quả"
            >
              {found.map((chat, index) => (
                <li
                  key={chat.id}
                  className="group flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 aria-selected:bg-(--blue-soft)"
                  id={'ai-search-' + chat.id}
                  role="option"
                  aria-selected={index === hit}
                  onMouseMove={() => index !== pick && setPick(index)}
                  onClick={() => openFound(chat.id)}
                >
                  <span className="min-w-0 flex-1 truncate font-medium group-aria-selected:text-(--blue)">
                    {chat.turns[0]!.question}
                  </span>
                  <em className="flex-none text-xs not-italic text-(--muted)">
                    {new Date(chat.turns[chat.turns.length - 1]!.time).toLocaleString('vi-VN', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </em>
                </li>
              ))}
            </ul>
            {!found.length && (
              <p className="m-0 px-3.5 py-[18px] text-center text-[13px] text-(--muted)">
                {search.trim() ? 'Không có kết quả' : 'Nhập để tìm trong các cuộc trò chuyện'}
              </p>
            )}
          </div>
        </div>
      )}
      {review && (
        <DraftReview
          target={review.target}
          answer={review.turn.answer}
          close={() => setReview(undefined)}
          sent={() => {
            save(
              chats.map((item) =>
                item === chat
                  ? {
                      ...item,
                      turns: item.turns.map((turn) => (turn === review.turn ? { ...turn, sent: true } : turn)),
                    }
                  : item,
              ),
            );
            setReview(undefined);
          }}
        />
      )}
      {chats
        .filter((item) => item.id === confirming)
        .map((item) => (
          <DeleteChatDialog
            key={item.id}
            title={item.turns[0]!.question}
            onConfirm={() => remove(item.id)}
            onCancel={() => setConfirming('')}
          />
        ))}
      <dialog
        className="w-[min(720px,92vw)] rounded-[20px] border border-(--line) bg-(--surface) px-6 pt-2 pb-7 text-(--ink) backdrop:bg-[#0005]"
        ref={connect}
      >
        <header className={panelHeader}>
          <strong>Kết nối AI</strong>
          <button className={btn + ' ' + tint} aria-label="Đóng" onClick={() => connect.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        <ProviderKeys />
      </dialog>
    </main>
  );
}
