import { MediaContext } from '@/features/inbox/ReactionPicker';
import { OpenAIChat, findSources, sourceSnapshot, subscribeSources, type Source } from '@/features/inbox/ai-sources';
import { parseMention, parseCommand } from '@/features/chat/ai-commands';
import { RegisterQuick } from '@/features/inbox/ConversationTools';
import { useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Icon } from '@/components/Icon';
import { ReplyComposerPreview } from '@/features/inbox/ReplyComposerPreview';
import { useVietnameseTypos } from '@/features/inbox/spellcheck';

type Props = {
  media?: () => (string | undefined)[];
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
};

export function ConversationChatInput({ media, accountKey, threadKey, draft, onDraftChange, onSubmit, inputRef, inputId, hintId, label = 'Tin nhắn', placeholder, hint, disabled, canSend, sending, overLimit, maxLength, toolbar, reply, onCancelReply, onPasteFiles }: Props) {
  const register = useContext(RegisterQuick);
  const openAI = useContext(OpenAIChat);
  const [index, setIndex] = useState(0);
  const [dismissed, dismiss] = useState(false);
  const mention = accountKey && openAI && !dismissed ? parseMention(draft) : undefined;
  const command = parseCommand(draft);
  const isCommand = !!(command.local || command.instruction);
  const snapshot = useSyncExternalStore(subscribeSources, sourceSnapshot);
  const reserved = !!(accountKey && openAI && (isCommand || mention));
  const listing = reserved && !dismissed;
  const sources = useMemo(() => listing ? snapshot?.() ?? [] : [], [snapshot, listing]);
  const pool = mention ? sources : sources.filter(row => row.threadKey === threadKey);
  const matches = listing ? findSources(pool, mention ?? { start: draft.length, query: '', channel: undefined }, command.name, accountKey) : [];
  const active = index < matches.length ? index : 0;
  const typos = useVietnameseTypos(draft, !disabled && !isCommand && !mention);
  function choose(row: Source) {
    if (!openAI) return;
    const before = mention ? draft.slice(0, mention.start) : draft;
    openAI({ name: row.name, sourceId: row.id, draft: before.trim() ? before : '/read ' });
    onDraftChange('');
  }
  // Grow with the text so Shift+Enter line breaks stay visible (CSS caps the height).
  useLayoutEffect(() => { const el = inputRef.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; }, [draft, inputRef]);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const syncMirror = () => { if (mirrorRef.current && inputRef.current) mirrorRef.current.scrollTop = inputRef.current.scrollTop; };
  useLayoutEffect(syncMirror, [draft, typos]);
  // Typos are computed after a debounce: only underline words that still match the current draft.
  const marks: ReactNode[] = [];
  let cursor = 0;
  for (const typo of typos) {
    if (typo.start < cursor || draft.slice(typo.start, typo.start + typo.word.length).normalize('NFC') !== typo.word) continue;
    marks.push(draft.slice(cursor, typo.start), <mark key={typo.start}>{draft.slice(typo.start, typo.start + typo.word.length)}</mark>);
    cursor = typo.start + typo.word.length;
  }
  marks.push(draft.slice(cursor), '\n');
  const submit = (event: FormEvent) => { event.preventDefault(); if (!reserved) onSubmit(); };
  return <form className="conversation-chat-input" onSubmit={submit}>
    <label htmlFor={inputId}>{label}</label>
    <div className="conversation-chat-input-box">
      {toolbar && <div className="conversation-chat-input-toolbar">
        <MediaContext.Provider key={JSON.stringify([accountKey,threadKey])} value={accountKey && threadKey && onPasteFiles && /^(zalo:|messenger:personal:)/.test(accountKey)
          ? {account:accountKey,media,scope:JSON.stringify([accountKey,threadKey]),draft:reserved?'':draft,send:onPasteFiles} : null}>
          {toolbar}
        </MediaContext.Provider>
        {register && <div className="chat-quick-actions" ref={register} />}
      </div>}
      {reply && <ReplyComposerPreview sender={reply.sender} text={reply.text} onCancel={onCancelReply} />}
      {listing && <div className="chat-mentions">
        <small>Lumina AI · {matches.length ? (mention ? 'Chọn người hoặc nhóm' : 'Dùng hội thoại này hoặc gõ @ để chọn') : mention ? 'Không tìm thấy trong tài khoản này' : 'Gõ @ để chọn người hoặc nhóm'}</small>
        {matches.map((row, i) => <button type="button" key={row.id} data-active={i === active}
          onClick={() => choose(row)}><strong>{row.name}</strong><small>{row.group ? 'Nhóm' : 'Cá nhân'} · {row.owner}</small></button>)}
      </div>}
      {typos.length > 0 && <div className="chat-typos" role="status" aria-label="Gợi ý chính tả">
        <small>Chính tả:</small>
        {typos.slice(0, 8).map(typo => <button type="button" key={`${typo.start}-${typo.word}`} disabled={!typo.suggestion}
          onClick={() => typo.suggestion && onDraftChange(draft.slice(0, typo.start) + typo.suggestion + draft.slice(typo.start + typo.word.length))}>
          <s>{typo.word}</s>{typo.suggestion && <> → <strong>{typo.suggestion}</strong></>}</button>)}
      </div>}
      <div className="conversation-chat-input-row">
        <div className="chat-typo-field">
        {typos.length > 0 && <div className="chat-typo-mirror" aria-hidden ref={mirrorRef}>{marks}</div>}
        <textarea onScroll={syncMirror} ref={inputRef} id={inputId} aria-describedby={hintId} aria-invalid={overLimit} rows={1} placeholder={placeholder} value={draft} onChange={(event) => { dismiss(false); setIndex(0); onDraftChange(event.target.value); }} disabled={disabled} maxLength={maxLength} onPaste={(event) => { const files = Array.from(event.clipboardData.files); if (files.length && onPasteFiles) { event.preventDefault(); onPasteFiles(files); } }} onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && reserved) { event.stopPropagation(); dismiss(true); return; }
          if (matches.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault();
            setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
            requestAnimationFrame(() => inputRef.current?.form?.querySelector('.chat-mentions [data-active=true]')?.scrollIntoView({ block: 'nearest' }));
            return;
          }
          if (matches[active] && !event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
            event.preventDefault();
            choose(matches[active]);
            return;
          }
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
        </div>
        <button type="submit" className="conversation-chat-input-send" disabled={!canSend || reserved} aria-label={sending ? 'Đang gửi' : 'Gửi'} title={sending ? 'Đang gửi…' : 'Gửi (Enter) · Shift+Enter xuống dòng'}><Icon name="plane" size={22} /></button>
      </div>
      <span id={hintId} className="conversation-chat-input-hint" data-over-limit={overLimit} hidden={!hint}>{hint}</span>
    </div>
  </form>;
}
