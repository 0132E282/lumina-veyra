import { Icon } from '@/components/Icon';
import { useDropPaste } from '@/components/useDropPaste';
import { askAgent } from '@/features/agent/agent-context';
import { draftChatNote } from '@/features/agent/chatAssist';
import type { VeyraThreadContext } from '@/features/agent/thread-context';
import { parseSchedule, type ParsedSchedule } from '@/features/agent/scheduleWithAI';
import { aiSourceLabel, suggestReplies } from '@/features/agent/suggestReplies';
import { createVeyraDebounce } from '@/features/agent/veyraDebounce';
import { alternativeSuggestionRequest, autoMessageReviewText, replyReviewRequest, composerSuggestionRequest, matchingVeyraCommands, mergeSuggestionDraft, mergeSuggestionOptions, suggestionFromDraft, veyraIntent, type VeyraCommand } from '@/features/agent/veyraCommands';
import { parseCommand, parseMention } from '@/features/chat/ai-commands';
import { showChatNotice } from '@/features/inbox/ChatNotice';
import { addChatNote } from '@/features/inbox/ChatOrganizer';
import { ComposerVeyraActive } from '@/features/inbox/ComposerPopupContext';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { RegisterQuick } from '@/features/inbox/ConversationTools';
import { MediaContext } from '@/features/inbox/ReactionPicker';
import { ReplyComposerPreview } from '@/features/inbox/ReplyComposerPreview';
import { StagedFilesBar, useStagedFiles } from '@/features/inbox/StagedFiles';
import { OpenAIChat, findSources, sourceSnapshot, subscribeSources, type Source } from '@/features/inbox/ai-sources';
import { emoticonsEnabled } from '@/features/inbox/emoticon-setting';
import { replaceEmoticon } from '@/features/inbox/emoticons';
import { learnSentText, suggestNextWord, useNextWordEnabled } from '@/features/inbox/next-word-store';
import { SpellMenu } from '@/features/inbox/SpellMenu';
import {
  addPersonalWord,
  pickTypoForTab,
  suggestionsFor,
  useSpeller,
  useVietnameseTypos,
  type Typo,
} from '@/features/inbox/spellcheck';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';

// Kiểu dùng chung cho khung soạn tin (ConversationChatInput và RichTextComposer).
// Dấu "!" ở nút để thắng quy tắc nút toàn cục (chưa nằm trong layer). Nút công cụ gắn vào khung soạn dùng toolButton (VoiceRecorder).
export const composerStyle = {
  form: 'shrink-0 [&_button:focus-visible]:-outline-offset-2 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-[#0068ff] border-t border-t-[#d9dde3] bg-white p-0 dark:border-t-(--line) dark:bg-(--surface) dark:text-(--ink)',
  box: 'relative rounded-none border-0 bg-white p-0 dark:bg-(--surface)',
  toolbar:
    'group/toolbar @container flex flex-none flex-nowrap items-center gap-1 overflow-x-clip border-b border-b-[#eef0f4] px-4 py-1.5 has-[[data-media-hints]]:relative has-[[data-media-hints]]:border-b-0 dark:border-b-(--line) dark:text-(--ink)',
  row: (hasHint: boolean) => 'flex items-center gap-2 px-4 pt-2 ' + (hasHint ? 'pb-0.5' : 'pb-2.5'),
  send: 'grid size-9 min-h-9! flex-none cursor-pointer place-items-center rounded-full! border-0! bg-(--blue)! p-0! text-[14px]! font-semibold! text-white! shadow-[0_2px_6px_rgba(26,98,232,.3)] enabled:hover:opacity-90 disabled:bg-transparent! disabled:text-[#98a2b3]! disabled:opacity-100 disabled:shadow-none dark:disabled:text-[#98a2b3]!',
  hint: '-mt-0.5 block px-4 pb-1.5 text-right text-[11px] text-[#98a2b3] max-[600px]:hidden [&[hidden]]:hidden',
};

type Props = {
  media?: () => (string | undefined)[];
  aiContext: VeyraThreadContext | null;
  accountKey?: string;
  threadKey?: string;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  inputId: string;
  hintId: string;
  label?: string;
  placeholder: string;
  hint: ReactNode;
  disabled: boolean;
  canSend: boolean;
  sending: boolean;
  overLimit: boolean;
  maxLength: number;
  /** Channel-specific tools (emoji, attachments...). */
  toolbar?: ReactNode;
  reply: { sender: string; text: string } | null;
  onCancelReply: () => void;
  /** Files (screenshots, copied files) pasted with Ctrl/Cmd+V; plain text pastes as usual. */
  onPasteFiles?: (files: File[]) => void;
  /** Người trong hội thoại đang mở (nhóm: thành viên; chat 1-1: hai người trong cuộc): gõ @ chỉ gợi ý những người này để tag. Lệnh như /read vẫn dùng danh sách nguồn của Lumina AI. */
  groupMembers?: { id: string; name: string; avatar?: string }[];
};

const SHORTCUT_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
export function ConversationChatInput({
  media,
  aiContext,
  accountKey,
  threadKey,
  draft: savedDraft,
  onDraftChange: saveDraft,
  onSubmit,
  inputRef,
  inputId,
  hintId,
  label = 'Tin nhắn',
  placeholder,
  hint,
  disabled,
  canSend,
  sending,
  overLimit,
  maxLength,
  toolbar,
  reply,
  onCancelReply,
  onPasteFiles,
  groupMembers,
}: Props) {
  const register = useContext(RegisterQuick);
  const openAI = useContext(OpenAIChat);
  const scopeKey = JSON.stringify([accountKey, threadKey]);
  const staging = useStagedFiles(onPasteFiles, scopeKey);
  const drop = useDropPaste({ ...(onPasteFiles ? { onFiles: staging.add } : {}) });
  // Phương án trả lời do AI chạy nền soạn, hiện ngay trên ô soạn tin (không mở khung Agent, không gửi cho người chat).
  const suggestOwner = useRef(scopeKey);
  const [suggestState, setSuggest] = useState<{
    label: string;
    status: 'loading' | 'ready' | 'error';
    options: string[];
    message?: string;
    alternative?: boolean;
    autoReview?: boolean;
    request: string;
    kind?: 'schedule' | 'note';
    schedule?: ParsedSchedule;
    text?: string;
  } | null>(null);
  const suggest = suggestOwner.current === scopeKey ? suggestState : null;
  const [suggestInput, setSuggestInput] = useState('');
  const suggestMode = !!suggest && !suggest.kind && !suggest.autoReview;
  const draft = suggestMode ? suggestInput : savedDraft;
  const onDraftChange = suggestMode ? setSuggestInput : saveDraft;
  const [index, setIndex] = useState(0);
  const [dismissed, dismiss] = useState(false);
  const [veyraIndex, setVeyraIndex] = useState(0);
  const [veyraDismissed, dismissVeyra] = useState('');
  const commands = useMemo(() => (disabled || suggestMode ? null : matchingVeyraCommands(draft)) ?? [], [draft, disabled, suggestMode]);
  const veyraOpen = commands.length > 0 && veyraDismissed !== draft;
  useEffect(() => {
    setVeyraIndex(0);
  }, [draft]);
  const suggestAbort = useRef<AbortController | null>(null);
  const reviewDebounce = useMemo(() => createVeyraDebounce(), []);
  const automaticRequest = useRef<string | null>(null);
  const dismissedAutomatic = useRef<string | null>(null);
  const currentAutomaticKey = JSON.stringify([scopeKey, savedDraft]);
  const latestAutomatic = useRef({ key: currentAutomaticKey, enabled: false });
  latestAutomatic.current = { key: currentAutomaticKey, enabled: !disabled && !!aiContext && !suggestMode };
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [reviewText, setReviewText] = useState('');
  // Nguồn AI chốt ở lần gợi ý gần nhất (cùng logic chọn với askModel); đổi nền tảng thì lần gợi ý kế tiếp cập nhật.
  const [suggestSource, setSuggestSource] = useState<string | null>(null);
  function applyOption(option: string) {
    const merged = mergeSuggestionDraft(savedDraft, option, maxLength);
    if (merged === null) {
      showChatNotice('Bản nháp và phương án vượt giới hạn. Hãy rút ngắn bản nháp trước khi chọn.');
      return;
    }
    saveDraft(merged);
    closeSuggest();
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  function resetSuggest() {
    automaticRequest.current = null;
    suggestAbort.current?.abort();
    suggestAbort.current = null;
    setSuggest(null);
    setSuggestInput('');
    setReviewText('');
  }
  function closeSuggest() {
    dismissedAutomatic.current = currentAutomaticKey;
    reviewDebounce.cancel();
    resetSuggest();
  }
  function runSuggest(request: string, previous: readonly string[] = [], autoReview = false) {
    suggestOwner.current = scopeKey;
    suggestAbort.current?.abort();
    const controller = new AbortController();
    suggestAbort.current = controller;
    setSuggestSource(aiSourceLabel());
    const label = request.split(':')[0]!;
    const alternative = previous.length > 0;
    const prompt = alternative ? alternativeSuggestionRequest(request, previous) : request;
    setSuggestIndex(0);
    setSuggest({ label, status: 'loading', options: [...previous], request, alternative, autoReview });
    suggestReplies(prompt, controller.signal, reply, aiContext)
      .then((options) => {
        if (!controller.signal.aborted) {
          const merged = mergeSuggestionOptions(previous, options);
          setSuggest({
            label,
            status: 'ready',
            options: merged,
            request,
            alternative,
            autoReview,
            ...(alternative && merged.length === previous.length ? { message: 'Chưa có phương án mới. Bạn có thể thử lại.' } : {}),
          });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setSuggest({
            label,
            status: 'error',
            options: [...previous],
            message: error instanceof Error ? error.message : 'Không lấy được gợi ý.',
            request,
            alternative,
            autoReview,
          });
      });
  }
  function startSuggest(instruction: string, review = false) {
    reviewDebounce.cancel();
    automaticRequest.current = null;
    const { reviewText: source, request } = suggestionFromDraft(savedDraft, instruction, review);
    setReviewText(source);
    setSuggestInput('');
    runSuggest(request);
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  // "/đặt lịch …": AI đọc thời gian và việc, hiện thẻ xác nhận; người dùng bấm xác nhận mới tạo nhắc hẹn (chỉ lưu trong Lumina).
  function runSchedule(request: string) {
    suggestOwner.current = scopeKey;
    suggestAbort.current?.abort();
    const controller = new AbortController();
    suggestAbort.current = controller;
    setSuggestSource(aiSourceLabel());
    setSuggest({ label: 'Đặt lịch', status: 'loading', options: [], request, kind: 'schedule' });
    parseSchedule(request, controller.signal, aiContext)
      .then((schedule) => {
        if (!controller.signal.aborted)
          setSuggest({ label: 'Đặt lịch', status: 'ready', options: [], request, kind: 'schedule', schedule });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setSuggest({
            label: 'Đặt lịch',
            status: 'error',
            options: [],
            message: error instanceof Error ? error.message : 'Không đặt được lịch.',
            request,
            kind: 'schedule',
          });
      });
  }
  // Câu hỏi về hội thoại ("/hỏi có ai hỏi tôi không?") và ghi chú bằng AI: kết quả là văn bản hiện ngay trên ô soạn tin, chỉ lưu khi người dùng bấm.
  function runText(kind: 'note', label: string, request: string, job: (signal: AbortSignal) => Promise<string>) {
    suggestOwner.current = scopeKey;
    suggestAbort.current?.abort();
    const controller = new AbortController();
    suggestAbort.current = controller;
    setSuggestSource(aiSourceLabel());
    setSuggest({ label, status: 'loading', options: [], request, kind });
    job(controller.signal)
      .then((text) => {
        if (!controller.signal.aborted) setSuggest({ label, status: 'ready', options: [], request, kind, text });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setSuggest({
            label,
            status: 'error',
            options: [],
            message: error instanceof Error ? error.message : 'AI chưa trả lời được.',
            request,
            kind,
          });
      });
  }
  const runNote = (request: string) => runText('note', 'Ghi chú', request, (signal) => draftChatNote(request, signal, aiContext));
  function saveNote(text: string) {
    const scope = JSON.stringify([accountKey, threadKey]);
    if (accountKey && threadKey && addChatNote(scope, text, 'Veyra AI')) {
      showChatNotice('Đã lưu ghi chú');
      closeSuggest();
    }
  }
  function confirmSchedule(schedule: ParsedSchedule) {
    window.dispatchEvent(
      new CustomEvent('lumina:new-reminder', {
        detail: { scope: JSON.stringify([accountKey, threadKey]), reminder: schedule },
      }),
    );
    closeSuggest();
  }
  useEffect(() => {
    reviewDebounce.cancel();
    resetSuggest();
  }, [accountKey, threadKey]);
  useEffect(() => {
    const text = autoMessageReviewText(savedDraft);
    if (!text || disabled || !aiContext || suggestMode || dismissedAutomatic.current === currentAutomaticKey || automaticRequest.current === currentAutomaticKey) return;
    reviewDebounce.schedule(() => {
      if (latestAutomatic.current.key !== currentAutomaticKey || !latestAutomatic.current.enabled) return;
      automaticRequest.current = currentAutomaticKey;
      setReviewText(text);
      runSuggest(replyReviewRequest(text, ''), [], true);
    });
    return () => reviewDebounce.cancel();
  }, [savedDraft, scopeKey, disabled, aiContext?.id, suggestMode, reviewDebounce]);
  useEffect(() => () => { reviewDebounce.cancel(); suggestAbort.current?.abort(); }, [reviewDebounce]);
  function runIntent(intent: NonNullable<ReturnType<typeof veyraIntent>>): boolean {
    if ((intent.kind === 'schedule' || intent.kind === 'note') && (!accountKey || !threadKey)) {
      showChatNotice('Chưa xác định tài khoản và hội thoại cho thao tác này.');
      return false;
    }
    if (intent.kind === 'schedule') runSchedule(intent.text);
    else if (intent.kind === 'note') runNote(intent.text);
    else if (intent.kind === 'ask') {
      if (!aiContext || !askAgent(intent.text, aiContext.id)) {
        showChatNotice('Chưa xác định đúng hội thoại cho AI. Hãy chọn lại hội thoại rồi thử lại.');
        return false;
      }
    } else if (!(intent.mode === 'review' && automaticRequest.current === currentAutomaticKey && suggest?.autoReview && suggest.status !== 'error')) {
      startSuggest(intent.text, intent.mode === 'review');
    }
    return true;
  }
  function pickVeyra(command: VeyraCommand) {
    dismissVeyra('');
    setVeyraIndex(0);
    if (command.now) {
      const intent = veyraIntent(command.now)!;
      if (runIntent(intent) && intent.kind !== 'reply') onDraftChange('');
      return;
    }
    onDraftChange(command.fill);
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  const [tagIndex, setTagIndex] = useState(0);
  const [tagDismissed, dismissTag] = useState('');
  const fold = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .toLowerCase();
  const typedCommand = parseCommand(draft);
  const tag =
    groupMembers && !suggestMode && !veyraOpen && !disabled && !(typedCommand.local || typedCommand.instruction)
      ? /(^|\s)@([^\s@]{0,40})$/.exec(draft)
      : null;
  // "@" chỉ dùng để tag người trong cuộc; lệnh AI dùng dấu "/".
  // Trợ lý AI cũng là một "người" có thể tag: @veyra rồi gõ yêu cầu.
  const aiTag = { id: '__veyra__', name: 'Veyra AI', ai: true as const };
  const tagMatches = tag
    ? [
        ...(!tag[2] || fold('veyra veray ai tro ly').includes(fold(tag[2]!)) ? [aiTag] : []),
        ...groupMembers!.filter((member) => fold(member.name).includes(fold(tag[2]!))).slice(0, 8),
      ]
    : [];
  const tagOpen = !!tag && tagMatches.length > 0 && tagDismissed !== draft;
  const tagActive = tagIndex < tagMatches.length ? tagIndex : 0;
  function pickMember(member: { id: string; name: string; avatar?: string; ai?: boolean }) {
    if (!tag) return;
    if (member.ai) {
      const before = draft.slice(0, tag.index + tag[1]!.length);
      onDraftChange(before + '@veyra ');
      setTagIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    onDraftChange(draft.slice(0, tag.index + tag[1]!.length) + '@' + member.name + ' ');
    setTagIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  const mention =
    accountKey &&
    openAI &&
    !suggestMode &&
    !dismissed &&
    !veyraOpen &&
    !veyraIntent(draft) &&
    (!groupMembers || !!(typedCommand.local || typedCommand.instruction))
      ? parseMention(draft)
      : undefined;
  const command = parseCommand(draft);
  const isCommand = !!(command.local || command.instruction);
  const snapshot = useSyncExternalStore(subscribeSources, sourceSnapshot);
  const reserved = !!(!suggestMode && accountKey && openAI && (isCommand || mention));
  const listing = reserved && !dismissed;
  const sources = useMemo(() => (listing ? (snapshot?.() ?? []) : []), [snapshot, listing]);
  const pool = mention ? sources : sources.filter((row) => row.threadKey === threadKey);
  const matches = listing
    ? findSources(pool, mention ?? { start: draft.length, query: '', channel: undefined }, command.name, accountKey)
    : [];
  const active = index < matches.length ? index : 0;
  const spellOn = !disabled && !isCommand && !mention;
  const foundTypos = useVietnameseTypos(draft, spellOn);
  const spell = useSpeller(spellOn);
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const typos = useMemo(
    () => (ignored.size ? foundTypos.filter((typo) => !ignored.has(typo.word.toLowerCase())) : foundTypos),
    [foundTypos, ignored],
  );
  const [caret, setCaret] = useState(0);
  const [composing, setComposing] = useState(false);
  const [ghostOff, setGhostOff] = useState('');
  const nextWordOn = useNextWordEnabled();
  const [spellMenu, setSpellMenu] = useState<{ typo: Typo; anchor: DOMRect; suggestions: string[] } | null>(null);
  useEffect(() => setSpellMenu(null), [draft, threadKey]);
  // Lần đổi ký tự biểu cảm gần nhất, để Backspace ngay sau đó khôi phục ký tự gốc.
  const emoticonUndo = useRef<{ after: string; caret: number; before: string; restoreCaret: number } | null>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  // Gợi ý từ tiếp theo (học cục bộ từ tin đã gửi): chỉ hiện khi con trỏ ở cuối văn bản và không có popup/IME/sửa chính tả nào đang dùng phím Tab.
  const nextWord = useMemo(
    () => (nextWordOn && !disabled && draft.length < maxLength ? suggestNextWord(draft) : null),
    [draft, nextWordOn, disabled, maxLength],
  );
  const field = inputRef.current;
  const ghost =
    nextWord &&
    !composing &&
    !isCommand &&
    !mention &&
    !reserved &&
    !veyraOpen &&
    !tagOpen &&
    !suggest &&
    !spellMenu &&
    ghostOff !== draft &&
    !draft.trimStart().startsWith('/') &&
    field &&
    document.activeElement === field &&
    field.selectionStart === draft.length &&
    field.selectionEnd === draft.length &&
    caret >= 0 &&
    !pickTypoForTab(typos, draft.length)?.suggestion
      ? nextWord
      : null;
  const openSpellMenu = (typo: Typo | undefined) => {
    if (!typo || !spell) return false;
    const mark = mirrorRef.current?.querySelector(`mark[data-typo-start="${typo.start}"]`);
    if (!mark) return false;
    const rects = [...mark.getClientRects()];
    const anchor = rects[rects.length - 1] ?? mark.getBoundingClientRect();
    setSpellMenu({ typo, anchor, suggestions: suggestionsFor(spell, typo.word, 5) });
    return true;
  };
  const closeSpellMenu = () => {
    setSpellMenu(null);
    inputRef.current?.focus();
  };
  const applySpell = (typo: Typo, replacement: string) => {
    const end = typo.start + typo.word.length;
    if (draft.slice(typo.start, end).normalize('NFC') !== typo.word) return closeSpellMenu();
    const next = typo.start + replacement.length;
    onDraftChange(draft.slice(0, typo.start) + replacement + draft.slice(end));
    setCaret(next);
    setSpellMenu(null);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(next, next);
    });
  };
  function choose(row: Source) {
    if (!openAI) return;
    const before = mention ? draft.slice(0, mention.start) : draft;
    openAI({ name: row.name, sourceId: row.id, draft: before.trim() ? before : '/read ' });
    onDraftChange('');
  }
  // Grow with the text so Shift+Enter line breaks stay visible (CSS caps the height).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, inputRef]);
  const syncMirror = () => {
    if (mirrorRef.current && inputRef.current) mirrorRef.current.scrollTop = inputRef.current.scrollTop;
  };
  useLayoutEffect(syncMirror, [draft, typos, ghost]);
  // Typos are computed after a debounce: only underline words that still match the current draft.
  const marks: ReactNode[] = [];
  let cursor = 0;
  // "/lệnh" ở đầu ô hiện thành nhãn xanh (nền vẽ phía sau chữ, không làm lệch vị trí con trỏ).
  const veyraToken =
    /^(\s*)(@(?:veyra|veray)|\/(?:đặt lịch|dat lich|datlich|note|ghi chú|ghi chu))(?![\p{L}\d])/iu.exec(draft);
  const tokStart = veyraToken ? veyraToken[1]!.length : -1;
  const tokEnd = veyraToken ? tokStart + veyraToken[2]!.length : -1;
  const pushText = (from: number, to: number) => {
    if (tokStart >= 0 && from < tokEnd && to > tokStart) {
      const a = Math.max(from, tokStart),
        b = Math.min(to, tokEnd);
      if (a > from) marks.push(draft.slice(from, a));
      marks.push(
        <span key={`veyra-${a}`} className="text-[#1d5fd1] dark:text-[#9dbcf5]">
          {draft.slice(a, b)}
        </span>,
      );
      if (b < to) marks.push(draft.slice(b, to));
    } else if (to > from) marks.push(draft.slice(from, to));
  };
  for (const typo of typos) {
    if (typo.start < cursor || draft.slice(typo.start, typo.start + typo.word.length).normalize('NFC') !== typo.word)
      continue;
    pushText(cursor, typo.start);
    marks.push(
      <mark key={typo.start} data-typo-start={typo.start}>
        {draft.slice(typo.start, typo.start + typo.word.length)}
      </mark>,
    );
    cursor = typo.start + typo.word.length;
  }
  pushText(cursor, draft.length);
  if (ghost)
    marks.push(
      <span key="ghost" data-next-word className="text-[#98a2b3] dark:text-(--muted)">
        {ghost}
      </span>,
    );
  marks.push('\n');
  function requestComposerSuggestion() {
    const intent = veyraIntent(draft);
    if (intent?.needsText && !intent.text) {
      showChatNotice('Hãy nhập nội dung yêu cầu trước khi gửi cho Veyra.');
      return;
    }
    runSuggest(composerSuggestionRequest(draft, reviewText));
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (suggestMode) {
      requestComposerSuggestion();
      return;
    }
    if (reserved) return;
    const intent = veyraIntent(draft);
    if (intent) {
      if (intent.kind === 'ask' && !aiContext) {
        showChatNotice('Chưa xác định tài khoản và hội thoại để hỏi AI.');
        return;
      }
      // Lệnh cần nội dung (đặt lịch, câu hỏi) mà chưa gõ gì thì giữ nguyên ô để người dùng gõ tiếp.
      if (intent.needsText && !intent.text) return;
      if (runIntent(intent) && intent.kind !== 'reply') onDraftChange('');
      return;
    }
    const sentFiles = staging.flush();
    if (canSend || !sentFiles) {
      learnSentText(draft);
      onSubmit();
    }
  };
  // Dán tệp vào ô soạn tin được giữ chờ gửi; kéo thả tệp do khung chat bên ngoài (useFileDrop) xử lý nên không xử lý lại ở đây.
  return (
    <form className={composerStyle.form} onSubmit={submit} onPaste={suggestMode ? undefined : drop.handlers.onPaste}>
      <label className="sr-only" htmlFor={inputId}>
        {suggestMode ? 'Yêu cầu cho Veyra' : label}
      </label>
      <div
        data-composer-box
        className={
          composerStyle.box + (listing || veyraOpen || suggest || tagOpen || !!veyraIntent(draft) ? ' relative' : '')
        }
      >
        <StagedFilesBar files={staging.staged} onRemove={staging.remove} />
        {toolbar && (
          <div className={composerStyle.toolbar + (suggestMode ? ' opacity-50' : '')} inert={suggestMode}>
            <ComposerVeyraActive.Provider value={!!suggest || veyraOpen || !!veyraIntent(draft)}>
              <MediaContext.Provider
                key={JSON.stringify([accountKey, threadKey])}
                value={
                  accountKey && threadKey && onPasteFiles && /^(zalo:|messenger:personal:)/.test(accountKey)
                    ? {
                        account: accountKey,
                        media,
                        scope: JSON.stringify([accountKey, threadKey]),
                        draft: reserved || suggest || veyraIntent(draft) ? '' : draft,
                        send: onPasteFiles,
                      }
                    : null
                }
              >
                {toolbar}
              </MediaContext.Provider>
            </ComposerVeyraActive.Provider>
            {register && (
              <div
                className="chat-quick-actions ml-auto flex flex-none items-center gap-1.5 empty:hidden"
                ref={register}
              />
            )}
          </div>
        )}
        {reply && <ReplyComposerPreview sender={reply.sender} text={reply.text} onCancel={onCancelReply} />}
        {suggest && (
          <div
            data-veyra-options
            role="region"
            aria-label="Gợi ý Veyra AI"
            className="absolute bottom-full left-2 z-[8] mb-3.5 max-h-[min(340px,46vh)] w-[min(520px,calc(100%-16px))] overflow-y-auto rounded-2xl border border-(--line) bg-(--surface) p-1.5 text-(--ink) shadow-[0_12px_36px_#10182826]"
          >
            <div className="flex items-center gap-2 px-2.5 py-1.5 text-[13px] opacity-80">
              <span>
                Veyra AI · {suggestSource ?? 'Chưa kết nối AI'} ·{' '}
                {suggest.kind === 'note'
                  ? suggest.status === 'loading'
                    ? 'Đang viết ghi chú'
                    : suggest.status === 'ready'
                      ? 'Ghi chú đề xuất'
                      : 'Chưa viết được ghi chú'
                  : suggest.kind === 'schedule'
                    ? suggest.status === 'loading'
                      ? 'Đang đọc yêu cầu đặt lịch'
                      : suggest.status === 'ready'
                        ? 'Xác nhận đặt lịch'
                        : 'Chưa đặt được lịch'
                    : suggest.status === 'loading'
                      ? 'Đang tạo phương án'
                      : suggest.status === 'ready'
                        ? 'Chọn một phương án để đưa vào ô soạn tin'
                        : 'Chưa lấy được gợi ý'}
              </span>
              {suggest.status === 'loading' && (
                <span className="flex gap-0.5" aria-hidden="true">
                  {[0, 150, 300].map((delay) => (
                    <i
                      key={delay}
                      className="size-1.5 animate-bounce rounded-full bg-current motion-reduce:animate-none"
                      style={{ animationDelay: `${delay}ms` }}
                    />
                  ))}
                </span>
              )}
              <button
                type="button"
                className="ml-auto cursor-pointer border-0 bg-transparent p-0 text-base leading-none text-inherit hover:text-(--blue)"
                aria-label="Đóng gợi ý"
                onClick={closeSuggest}
              >
                ×
              </button>
            </div>
            {!suggest.kind && reviewText && (
              <p className="mx-2.5 my-2 text-sm text-(--ink) [overflow-wrap:anywhere]">
                <strong>Văn bản cần kiểm tra:</strong> {reviewText}
              </p>
            )}
            {!suggest.kind && (
              <p className="mx-2.5 my-2 text-xs text-(--muted)">
                {suggest.autoReview ? 'Chọn phương án để đưa vào bản nháp. Không gửi cho người chat.' : 'Nhập yêu cầu hoặc đoạn văn ở ô bên dưới, rồi nhấn Enter để gửi cho Veyra. Không gửi cho người chat.'}
              </p>
            )}
            {suggest.status === 'error' && (
              <div className="px-2.5 pb-2 text-sm">
                <p className="m-0 mb-2 text-[#b42318]" role="alert">
                  {suggestSource ? suggest.message : 'Chưa kết nối AI. Vào Cài đặt → Kết nối → AI Agents để kết nối.'}
                </p>
                <button
                  type="button"
                  className="cursor-pointer rounded-lg border border-(--blue-line) bg-transparent px-2.5 py-1 text-xs font-semibold text-(--blue)"
                  onClick={() =>
                    suggest.kind === 'schedule'
                      ? runSchedule(suggest.request)
                      : suggest.kind === 'note'
                        ? runNote(suggest.request)
                        : runSuggest(suggest.request, suggest.alternative ? suggest.options : [], !!suggest.autoReview)
                  }
                >
                  Thử lại
                </button>
              </div>
            )}
            {suggest.text && (
              <div className="mx-1 mb-1 rounded-xl border border-(--blue-line) bg-(--blue-soft) p-3">
                <p className="m-0 max-h-[220px] overflow-y-auto text-[14px] leading-normal whitespace-pre-wrap">
                  {suggest.text}
                </p>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    className="cursor-pointer rounded-lg border border-(--line) bg-(--surface) px-3 py-1.5 text-sm font-medium text-(--ink)"
                    onClick={closeSuggest}
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    className="cursor-pointer rounded-lg border border-(--blue) bg-(--blue) px-3 py-1.5 text-sm font-semibold text-white"
                    onClick={() => saveNote(suggest.text!)}
                  >
                    {suggest.kind === 'note' ? 'Lưu ghi chú' : 'Lưu thành ghi chú'}
                  </button>
                </div>
                <p className="m-0 mt-2 text-[11px] text-(--muted)">
                  Ghi chú chỉ lưu trong Lumina, không gửi cho người chat.
                </p>
              </div>
            )}
            {suggest.schedule && (
              <div className="mx-1 mb-1 rounded-xl border border-(--blue-line) bg-(--blue-soft) p-3">
                <div className="flex items-start gap-3">
                  <span className="text-xl" aria-hidden="true">
                    📅
                  </span>
                  <div className="min-w-0">
                    <strong className="block text-[14px] leading-snug">{suggest.schedule.text}</strong>
                    <span className="mt-0.5 block text-[13px] text-(--muted)">
                      {new Date(suggest.schedule.at).toLocaleString('vi-VN', {
                        weekday: 'long',
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {suggest.schedule.repeat
                        ? ' · ' + (suggest.schedule.repeat === 'DAILY' ? 'Hằng ngày' : 'Hằng tuần')
                        : ''}
                    </span>
                  </div>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    className="cursor-pointer rounded-lg border border-(--line) bg-(--surface) px-3 py-1.5 text-sm font-medium text-(--ink)"
                    onClick={closeSuggest}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    className="cursor-pointer rounded-lg border border-(--blue) bg-(--blue) px-3 py-1.5 text-sm font-semibold text-white"
                    onClick={() => confirmSchedule(suggest.schedule!)}
                  >
                    Tạo nhắc hẹn <kbd className="ml-1 font-[inherit] text-[11px] opacity-80">Enter</kbd>
                  </button>
                </div>
                <p className="m-0 mt-2 text-[11px] text-(--muted)">
                  Nhắc hẹn chỉ lưu trong Lumina, không gửi cho người chat.
                </p>
              </div>
            )}
            {suggest.options.length > 0 && (
              <div role="listbox" aria-label="Phương án trả lời">
            {suggest.options.map((option, optionIndex) => (
              <button
                type="button"
                role="option"
                aria-selected={optionIndex === suggestIndex}
                key={optionIndex}
                className={
                  'mb-1 flex w-full cursor-pointer items-start gap-2.5 rounded-xl! border! p-[9px_10px]! text-left text-[14px]! font-normal! leading-normal text-inherit! last:mb-0 hover:bg-(--blue-soft)! ' +
                  (optionIndex === suggestIndex
                    ? 'border-(--blue)! bg-(--blue-soft)!'
                    : 'border-(--blue-line)! bg-transparent!')
                }
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setSuggestIndex(optionIndex)}
                onClick={() => applyOption(option)}
              >
                <kbd
                  className={
                    'mt-0.5 grid size-5 flex-none place-items-center rounded-md font-[inherit] text-[11px] font-semibold ' +
                    (optionIndex === suggestIndex ? 'bg-(--blue) text-white' : 'bg-(--raised) text-(--muted)')
                  }
                >
                  {optionIndex + 1}
                </kbd>
                <span className="min-w-0">{option}</span>
              </button>
            ))}
              </div>
            )}
            {suggest.status === 'ready' && !suggest.kind && suggest.message && (
              <p className="m-0 px-2.5 py-1.5 text-xs text-(--muted)" role="status">{suggest.message}</p>
            )}
            {suggest.status === 'ready' && !suggest.kind && suggest.options.length > 0 && (
              <button
                type="button"
                className="mx-1 mb-1 min-h-10 cursor-pointer rounded-lg border border-(--blue-line) bg-transparent px-3 text-sm font-semibold text-(--blue)"
                onClick={() => runSuggest(suggest.request, suggest.options, !!suggest.autoReview)}
              >
                Gợi ý khác
              </button>
            )}
            {suggest.status === 'ready' && (
              <p className="m-0 px-2.5 pt-1.5 pb-1 text-[11px] text-(--muted)">
                Enter gửi yêu cầu cho Veyra · Chọn phương án để đưa vào bản nháp · Esc đóng
              </p>
            )}
          </div>
        )}
        {tagOpen && (
          <div
            data-tags
            role="listbox"
            aria-label="Thành viên nhóm"
            className="absolute bottom-full left-2 z-[8] mb-3.5 max-h-[min(280px,40vh)] w-[min(340px,calc(100%-16px))] overflow-y-auto rounded-2xl border border-(--line) bg-(--surface) p-1.5 text-(--ink) shadow-[0_12px_36px_#10182826]"
          >
            <small className="block px-2.5 pt-1 pb-1.5 text-xs text-(--muted)">
              Trợ lý AI và người trong hội thoại này
            </small>
            {tagMatches.map((member, memberIndex) => (
              <button
                type="button"
                role="option"
                aria-selected={memberIndex === tagActive}
                key={member.id}
                className={
                  'flex w-full cursor-pointer items-center gap-2.5 rounded-xl! border-0! p-[7px_10px]! text-left text-[14px]! font-medium! text-inherit! hover:bg-(--blue-soft)! ' +
                  (memberIndex === tagActive ? 'bg-(--blue-soft)!' : 'bg-transparent!')
                }
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setTagIndex(memberIndex)}
                onClick={() => pickMember(member)}
              >
                {'ai' in member ? (
                  <span
                    className="grid size-9 flex-none place-items-center rounded-full bg-gradient-to-br from-[#dbe8ff] to-[#ecdcff] text-(--blue) shadow-[0_2px_8px_rgba(56,131,245,.22)] dark:from-[#194473] dark:to-[#2d1f4d]"
                    aria-hidden="true"
                  >
                    <Icon name="ai" size={21} />
                  </span>
                ) : (
                  <span className="flex-none [&>span]:size-8! [&>span]:text-xs!" aria-hidden="true">
                    <ConversationAvatar
                      key={(member as { avatar?: string }).avatar ?? member.id}
                      name={member.name}
                      image={(member as { avatar?: string }).avatar}
                    />
                  </span>
                )}
                <span className="truncate">{member.name}</span>
                {'ai' in member && (
                  <span className="ml-auto flex-none rounded-full bg-(--blue-soft) px-2 py-0.5 text-[11px] font-semibold text-(--blue)">
                    Trợ lý AI
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {!veyraOpen &&
          !tagOpen &&
          !suggest &&
          (() => {
            const intent = veyraIntent(draft);
            return (!!intent && !intent.text && (intent.kind !== 'ask' || !!intent.needsText)) ||
              (!!autoMessageReviewText(draft) && dismissedAutomatic.current !== currentAutomaticKey);
          })() && (
            <div
              data-veyra-hint
              className="pointer-events-none absolute bottom-full left-2 z-[8] mb-3.5 max-w-[min(420px,calc(100%-16px))] rounded-xl border border-(--line) bg-(--surface) px-3 py-2 text-[13px] text-(--ink) shadow-[0_8px_24px_#10182826]"
            >
              <span className="text-(--blue)" aria-hidden="true">
                ✦{' '}
              </span>
              <strong>Veyra AI</strong> ·{' '}
              {(() => {
                const intent = veyraIntent(draft);
                const kind = intent?.kind;
                return autoMessageReviewText(draft) ? (
                  aiContext ? <>Ngừng gõ 2 giây để Veyra tự tạo phương án; Enter để tạo ngay.</> : <>Chưa xác định hội thoại cho AI. Hãy chọn lại hội thoại.</>
                ) : kind === 'schedule' ? (
                  <>
                    Gõ thời gian và việc (ví dụ: <em>ngày mai 9h gọi lại khách</em>) rồi Enter để AI đặt lịch.
                  </>
                ) : kind === 'note' ? (
                  <>Gõ điều cần ghi (hoặc để trống) rồi Enter để AI viết ghi chú.</>
                ) : kind === 'ask' ? (
                  <>
                    Gõ câu hỏi (ví dụ: <em>có ai hỏi tôi không?</em>) rồi Enter.
                  </>
                ) : kind === 'reply' && veyraIntent(draft)?.needsText ? (
                  <>Gõ đoạn tin nhắn cần rà soát; Veyra tự tạo phương án sau 2 giây ngừng gõ, hoặc nhấn Enter để tạo ngay.</>
                ) : (
                  <>
                    Gõ yêu cầu (ví dụ: <em>từ chối khéo</em>) hoặc Enter ngay để gợi ý trả lời.
                  </>
                );
              })()}
            </div>
          )}
        {veyraOpen && (
          <div
            data-veyra
            role="listbox"
            aria-label="Gợi ý Veyra AI"
            className="absolute bottom-full left-2 z-[8] mb-3.5 w-[min(380px,calc(100%-16px))] overflow-hidden rounded-2xl border border-(--line) bg-(--surface) p-1.5 text-(--ink) shadow-[0_12px_36px_#10182826]"
          >
            <div className="flex items-center gap-2 px-2.5 pt-1.5 pb-2">
              <span
                className="grid size-7 place-items-center rounded-lg bg-(--blue-soft) text-(--blue)"
                aria-hidden="true"
              >
                <Icon name="ai" size={17} />
              </span>
              <strong className="text-[13px] font-semibold">Veyra AI</strong>
              <span className="text-xs text-(--muted)">Hỏi AI, không gửi cho người chat</span>
            </div>
            {commands.map((command, optionIndex) => (
              <button
                type="button"
                role="option"
                aria-selected={optionIndex === veyraIndex}
                key={command.label}
                className={
                  'flex w-full cursor-pointer items-center gap-3 rounded-xl! border-0! p-[8px_10px]! text-left text-inherit! hover:bg-(--blue-soft)! ' +
                  (optionIndex === veyraIndex ? 'bg-(--blue-soft)!' : 'bg-transparent!')
                }
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setVeyraIndex(optionIndex)}
                onClick={() => pickVeyra(command)}
              >
                <span
                  className={
                    'grid size-9 flex-none place-items-center rounded-[10px] text-lg ' +
                    (optionIndex === veyraIndex
                      ? 'bg-white text-(--blue) shadow-sm dark:bg-(--raised)'
                      : 'bg-(--raised) text-(--muted)')
                  }
                  aria-hidden="true"
                >
                  {command.icon}
                </span>
                <span className="grid min-w-0 gap-0.5">
                  <span
                    className={
                      'text-[14px] leading-tight ' + (optionIndex === veyraIndex ? 'font-semibold' : 'font-medium')
                    }
                  >
                    {command.label}
                  </span>
                  <span className="truncate text-xs leading-tight text-(--muted)">{command.hint}</span>
                </span>
                <kbd className="ml-auto flex-none rounded-md border border-(--line) px-1.5 py-0.5 font-[inherit] text-[11px] text-(--muted)">
                  {optionIndex === veyraIndex ? 'Enter' : optionIndex + 1}
                </kbd>
              </button>
            ))}
            <p className="m-0 px-2.5 pt-1.5 pb-1 text-[11px] text-(--muted)">
              ↑ ↓ di chuyển · Enter chọn · 1–{Math.min(commands.length, 9)} chọn nhanh · Esc đóng · {SHORTCUT_KEY}J gợi
              ý ngay
            </p>
          </div>
        )}
        {listing && (
          <div
            data-mentions
            className="absolute inset-[auto_8px_100%] z-[8] mb-3.5 max-h-[min(240px,34vh)] overflow-y-auto rounded-[14px] border border-(--line) bg-(--surface) p-1.5 text-(--ink) shadow-[0_6px_24px_#0002]"
          >
            <small className="block px-2.5 py-1.5 text-[13px] opacity-80">
              Lumina AI ·{' '}
              {matches.length
                ? mention
                  ? 'Chọn người hoặc nhóm'
                  : 'Dùng hội thoại này hoặc gõ @ để chọn'
                : mention
                  ? 'Không tìm thấy trong tài khoản này'
                  : 'Gõ @ để chọn người hoặc nhóm'}
            </small>
            {matches.map((row, index) => (
              <button
                type="button"
                key={row.id}
                data-active={index === active}
                className="flex min-h-[38px]! w-full cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg! border-0! bg-transparent! p-[9px_10px]! text-left text-[14px]! font-semibold! text-inherit! hover:bg-[#3883f524]! data-[active=true]:bg-[#3883f524]! dark:text-(--muted)!"
                onClick={() => choose(row)}
              >
                <strong>{row.name}</strong>
                <small className="text-[13px] opacity-80">
                  {row.group ? 'Nhóm' : 'Cá nhân'} · {row.owner}
                </small>
              </button>
            ))}
          </div>
        )}
        {spellMenu && (
          <SpellMenu
            anchor={spellMenu.anchor}
            suggestions={spellMenu.suggestions}
            onPick={(suggestion) => applySpell(spellMenu.typo, suggestion)}
            onIgnore={() => {
              setIgnored((prev) => new Set(prev).add(spellMenu.typo.word.toLowerCase()));
              closeSpellMenu();
            }}
            onAdd={() => {
              addPersonalWord(spellMenu.typo.word);
              closeSpellMenu();
            }}
            onClose={closeSpellMenu}
          />
        )}
        <div className={composerStyle.row(!!hint && !suggestMode)}>
          <div className="relative flex min-w-0 flex-1">
            {(typos.length > 0 || tokStart >= 0 || !!ghost) && (
              <div
                className={`pointer-events-none absolute inset-0 z-0 box-border overflow-x-hidden overflow-y-auto border-0 px-0 py-2 text-base leading-[1.45] [font:inherit] whitespace-pre-wrap ${tokStart >= 0 ? 'text-[#101828] dark:text-(--ink)' : 'text-transparent'} [overflow-wrap:break-word] [scrollbar-color:transparent_transparent] [word-break:normal] [&::-webkit-scrollbar-thumb]:bg-transparent [&_mark]:bg-transparent ${tokStart >= 0 ? '[&_mark]:text-inherit' : '[&_mark]:text-transparent'} [&_mark]:underline [&_mark]:decoration-[#d92d20] [&_mark]:decoration-wavy [&_mark]:[text-decoration-skip-ink:none] [&_mark]:underline-offset-2`}
                aria-hidden
                ref={mirrorRef}
              >
                {marks}
              </div>
            )}
            <textarea
              className={`relative z-[1] block max-h-[140px] min-h-9 w-full min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-0 py-2 text-base leading-[1.45] outline-0! dark:bg-transparent! ${tokStart >= 0 ? 'text-transparent caret-[#101828] dark:caret-(--ink)' : 'text-[#101828] dark:text-(--ink)'}`}
              onScroll={syncMirror}
              ref={inputRef}
              id={inputId}
              aria-describedby={hintId}
              aria-invalid={suggestMode ? false : overLimit}
              rows={1}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              data-gramm="false"
              placeholder={suggestMode ? 'Nhập yêu cầu cho Veyra…' : placeholder}
              value={draft}
              onChange={(event) => {
                dismiss(false);
                setIndex(0);
                const value = event.target.value;
                if (!suggestMode && automaticRequest.current && value !== savedDraft) {
                  reviewDebounce.cancel();
                  resetSuggest();
                }
                const at = event.target.selectionStart;
                emoticonUndo.current = null;
                const composing = (event.nativeEvent as InputEvent).isComposing;
                const swap = !suggestMode && !composing && emoticonsEnabled() ? replaceEmoticon(value, at) : null;
                if (swap) {
                  emoticonUndo.current = {
                    after: swap.text,
                    caret: swap.caret,
                    before: value,
                    restoreCaret: at - 1,
                  };
                  onDraftChange(swap.text);
                  setCaret(swap.caret);
                  const input = event.target;
                  requestAnimationFrame(() => input.setSelectionRange(swap.caret, swap.caret));
                  return;
                }
                onDraftChange(value);
                setCaret(at);
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onBlur={() => setCaret(-1)}
              onFocus={(event) => setCaret(event.currentTarget.selectionStart)}
              onContextMenu={(event) => {
                // Only a misspelled word gets the spelling menu; elsewhere the native menu stays.
                const hit = [...(mirrorRef.current?.querySelectorAll<HTMLElement>('mark[data-typo-start]') ?? [])].find(
                  (mark) =>
                    [...mark.getClientRects()].some(
                      (r) =>
                        event.clientX >= r.left &&
                        event.clientX <= r.right &&
                        event.clientY >= r.top &&
                        event.clientY <= r.bottom,
                    ),
                );
                const typo = hit && typos.find((item) => item.start === Number(hit.dataset.typoStart));
                if (typo && openSpellMenu(typo)) event.preventDefault();
              }}
              disabled={disabled}
              maxLength={maxLength}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (suggestMode && event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                  return;
                }
                const undo = emoticonUndo.current;
                if (undo && event.key === 'Backspace' && !event.metaKey && !event.ctrlKey && !event.altKey) {
                  const input = event.currentTarget;
                  if (
                    draft === undo.after &&
                    input.selectionStart === undo.caret &&
                    input.selectionEnd === undo.caret
                  ) {
                    // Bỏ ký tự kết thúc vừa gõ, trả lại ký tự biểu cảm gốc.
                    event.preventDefault();
                    emoticonUndo.current = null;
                    const restored = undo.before.slice(0, undo.restoreCaret) + undo.before.slice(undo.restoreCaret + 1);
                    onDraftChange(restored);
                    setCaret(undo.restoreCaret);
                    requestAnimationFrame(() => input.setSelectionRange(undo.restoreCaret, undo.restoreCaret));
                    return;
                  }
                }
                emoticonUndo.current = null;
                if ((event.key === 'F7' || (event.key === 'Enter' && event.altKey)) && !event.shiftKey) {
                  const at = event.currentTarget.selectionStart;
                  const typo = typos.find((item) => item.start <= at && at <= item.start + item.word.length);
                  if (openSpellMenu(typo)) {
                    event.preventDefault();
                    return;
                  }
                }
                if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'j') {
                  event.preventDefault();
                  if (suggestMode) requestComposerSuggestion();
                  else if (!suggest?.autoReview) startSuggest('');
                  return;
                }
                if (tagOpen) {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    dismissTag(draft);
                    return;
                  }
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    setTagIndex(
                      (tagActive + (event.key === 'ArrowDown' ? 1 : -1) + tagMatches.length) % tagMatches.length,
                    );
                    return;
                  }
                  if (!event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
                    event.preventDefault();
                    pickMember(tagMatches[tagActive]!);
                    return;
                  }
                }
                if (suggest && event.key === 'Escape') {
                  event.stopPropagation();
                  closeSuggest();
                  return;
                }
                if (
                  suggest?.status === 'ready' &&
                  suggest.schedule &&
                  !draft &&
                  !event.shiftKey &&
                  (event.key === 'Enter' || event.key === 'Tab')
                ) {
                  event.preventDefault();
                  confirmSchedule(suggest.schedule);
                  return;
                }
                if (suggest?.status === 'ready' && suggest.options.length && (!suggestMode || !draft)) {
                  const count = suggest.options.length;
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    setSuggestIndex((suggestIndex + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
                    return;
                  }
                  if (!event.shiftKey && (event.key === 'Enter' || event.key === 'Tab') && !draft) {
                    event.preventDefault();
                    applyOption(suggest.options[suggestIndex] ?? suggest.options[0]!);
                    return;
                  }
                  if (event.key === 'Home' || event.key === 'End') {
                    event.preventDefault();
                    setSuggestIndex(event.key === 'Home' ? 0 : count - 1);
                    return;
                  }
                  if (!draft && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'r') {
                    event.preventDefault();
                    runSuggest(suggest.request);
                    return;
                  }
                  const digit = Number(event.key);
                  if (
                    !draft &&
                    Number.isInteger(digit) &&
                    digit >= 1 &&
                    digit <= count &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey
                  ) {
                    event.preventDefault();
                    applyOption(suggest.options[digit - 1]!);
                    return;
                  }
                }
                if (veyraOpen) {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    dismissVeyra(draft);
                    return;
                  }
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    setVeyraIndex(
                      (veyraIndex + (event.key === 'ArrowDown' ? 1 : -1) + commands.length) % commands.length,
                    );
                    return;
                  }
                  if (!event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
                    event.preventDefault();
                    pickVeyra(commands[veyraIndex]!);
                    return;
                  }
                  const digit = Number(event.key);
                  if (
                    Number.isInteger(digit) &&
                    /^\s*[@/]\p{L}*\s*$/u.test(draft) &&
                    digit >= 1 &&
                    digit <= Math.min(commands.length, 9) &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey
                  ) {
                    event.preventDefault();
                    pickVeyra(commands[digit - 1]!);
                    return;
                  }
                }
                if (event.key === 'Escape' && reserved) {
                  event.stopPropagation();
                  dismiss(true);
                  return;
                }
                if (matches.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
                  event.preventDefault();
                  setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
                  requestAnimationFrame(() =>
                    inputRef.current?.form
                      ?.querySelector('[data-mentions] [data-active=true]')
                      ?.scrollIntoView({ block: 'nearest' }),
                  );
                  return;
                }
                if (matches[active] && !event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
                  event.preventDefault();
                  choose(matches[active]);
                  return;
                }
                if (
                  event.key === 'Tab' &&
                  !event.shiftKey &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.altKey &&
                  !disabled &&
                  !isCommand &&
                  !mention
                ) {
                  const typo = pickTypoForTab(typos, event.currentTarget.selectionStart);
                  const end = typo ? typo.start + typo.word.length : 0;
                  if (typo?.suggestion && draft.slice(typo.start, end).normalize('NFC') === typo.word) {
                    event.preventDefault();
                    const next = typo.start + typo.suggestion.length;
                    onDraftChange(draft.slice(0, typo.start) + typo.suggestion + draft.slice(end));
                    setCaret(next);
                    requestAnimationFrame(() => inputRef.current?.setSelectionRange(next, next));
                    return;
                  }
                }
                if (ghost) {
                  const input = event.currentTarget;
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setGhostOff(draft);
                    return;
                  }
                  const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
                  if (
                    plain &&
                    (event.key === 'Tab' || event.key === 'ArrowRight') &&
                    input.selectionStart === draft.length &&
                    input.selectionEnd === draft.length
                  ) {
                    // Từ kế tiếp thì thêm khoảng trắng; phần còn lại của từ đang gõ thì nối thẳng.
                    const next = draft + ghost + (/\s$/u.test(draft) ? ' ' : '');
                    if (next.length <= maxLength) {
                      event.preventDefault();
                      onDraftChange(next);
                      setCaret(next.length);
                      requestAnimationFrame(() => input.setSelectionRange(next.length, next.length));
                      return;
                    }
                  }
                }
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
          </div>
          <button
            type="submit"
            className={composerStyle.send}
            disabled={suggestMode ? disabled : (!canSend && !staging.staged.length) || reserved}
            aria-label={suggestMode ? 'Gửi yêu cầu cho Veyra' : sending ? 'Đang gửi' : 'Gửi'}
            title={suggestMode ? 'Gửi yêu cầu cho Veyra (Enter)' : sending ? 'Đang gửi…' : 'Gửi (Enter) · Shift+Enter xuống dòng'}
          >
            <Icon name="plane" size={22} />
          </button>
        </div>
        <span
          id={hintId}
          className={
            composerStyle.hint + ' data-[over-limit=true]:text-[#b42318] max-[600px]:data-[over-limit=true]:block'
          }
          data-over-limit={overLimit}
          hidden={suggestMode || !hint}
        >
          {hint}
        </span>
      </div>
    </form>
  );
}
