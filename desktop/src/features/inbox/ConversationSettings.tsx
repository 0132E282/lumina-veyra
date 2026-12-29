import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import {
  cancelChat,
  isModelReady,
  modelOption,
  pollChat,
  refreshProviders,
  startChat,
  useAi,
} from '@/features/ai/aiCli';
import { canWrite, useAccountAI } from '@/features/inbox/AccountChatSettings';
import { aiReplyRestrictions } from '@/features/inbox/ai-policy';
import { exactThreadScope, supportedZaloThread, threadGrant } from '@/features/inbox/ai-thread-grant';
import {
  AI_THREAD_PERMISSION_EVENT,
  getZaloPermissionSyncState,
  subscribeZaloPermissionSync,
  syncZaloReadOnly,
} from '@/features/inbox/read-only-sync';
import {
  saveThreadReadOnly,
  threadReadOnlyValue,
  useAccountReadOnly,
  useThreadReadOnly,
} from '@/features/inbox/read-only';
import { useOrganizer } from '@/features/inbox/ChatOrganizer';
import { QuickTarget } from '@/features/inbox/ConversationTools';
import {
  checkedCustomerReply,
  cleanPronoun,
  customerAddress,
  pronounLimit,
  requestedAddress,
  selves,
  titles,
  type Pronouns,
} from '@/features/inbox/customer-reply';
import { labelPrompt, labelsOf, useLabels } from '@/features/inbox/labels';
import type { Profile } from '@/features/inbox/ProfileAvatar';
import { allowsIcons, isCustomer, replyToneKey, stripIcons } from '@/features/inbox/reply-tone';
import { addressesAccount, hasNewIncoming, incomingText, type ReplyMessage } from '@/features/inbox/reply-trigger';
import { toolButton } from '@/features/inbox/VoiceRecorder';
import { buildPrompt, type ToneKey } from '@/prompts/build';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

type Options = Pronouns & {
  inherited?: boolean;
  model: string | null;
  auto: boolean;
  confirmedThread?: boolean;
  paused?: boolean;
  prompt: string;
};
export type ReplySettings = {
  typing?: () => Promise<void>;
  thread: string;
  messages: ReplyMessage[];
  blocked: boolean;
  draft: (text: string) => void;
  send: (text: string) => Promise<boolean>;
};

const replyDelaySeconds = 10;
const promptLimit = 1400;
const defaults: Options = { model: null, auto: false, prompt: '' };

function read(key: string): Options {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    // Keep an unavailable model ID so opening/saving settings cannot silently erase it.
    const model =
      typeof value?.model === 'string' && value.model.trim() && value.model.length <= 256 ? value.model : null;
    return {
      inherited:
        value === null ||
        (typeof value === 'object' &&
          !value.paused &&
          (value.inherited === true || (!('model' in value) && !('auto' in value)))),
      recipient: cleanPronoun(value?.recipient),
      selfName: cleanPronoun(value?.selfName),
      model,
      auto: !!model && value?.auto === true && !value.paused,
      paused: value?.paused === true,
      confirmedThread: value?.confirmedThread === true,
      // Merge the previous two fields without losing existing instructions.
      prompt: [value?.address, value?.prompt]
        .filter((value) => typeof value === 'string' && value)
        .join('\n')
        .slice(0, promptLimit),
    };
  } catch {
    return defaults;
  }
}

const field =
  'grid grid-cols-[minmax(0,1fr)] gap-2 border-0 px-1 pt-3.5 pb-1.5 text-sm font-medium focus-within:outline-none! [&_select]:text-[15px]! [&_select]:font-normal!';
const pronounInput =
  'm-0 block h-10 min-h-10 w-full min-w-0 rounded-lg border border-[#d0d5dd] bg-white px-3 text-[15px] text-(--ink) placeholder:text-(--muted) hover:border-(--blue-line) focus-visible:border-(--blue) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--blue) dark:border-(--line) dark:bg-(--raised)';
const fieldTitle = 'text-sm font-semibold';
const note = 'mx-0 mt-1.5 mb-2.5 text-sm leading-normal text-(--muted) [overflow-wrap:anywhere]';
const expand =
  'grid grid-rows-[1fr] [&>div]:min-h-0 [&>div]:overflow-hidden [&[inert]]:invisible [&[inert]]:grid-rows-[0fr] [&[inert]]:opacity-0 motion-safe:transition-[grid-template-rows,opacity,visibility] motion-safe:duration-[220ms,160ms,220ms] motion-safe:ease-out';

function ReplyIcon({ enabled }: { enabled: boolean }) {
  if (!enabled) return <Icon name="ai" size={19} />;
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      className="text-[#7541eb] drop-shadow-[0_0_3px_rgb(135_88_255/32%)] dark:text-[#bb9aff] motion-safe:[&_path]:origin-center motion-safe:[&_path]:animate-[reply-twinkle_1.25s_ease-in-out_3] motion-safe:[&_path]:[transform-box:fill-box] motion-safe:[&_path:nth-child(2)]:[animation-delay:.22s] motion-safe:[&_path:nth-child(3)]:[animation-delay:.44s] motion-safe:group-hover:[&_path]:animate-[reply-twinkle_.9s_ease-in-out_infinite] motion-safe:group-focus-visible:[&_path]:animate-[reply-twinkle_.9s_ease-in-out_infinite]"
      aria-hidden="true"
    >
      <path fill="currentColor" d="M10 2Q11 11 20 12Q11 13 10 22Q9 13 0 12Q9 11 10 2Z" />
      <path fill="#16bade" d="M19 0Q20 4 24 5Q20 6 19 10Q18 6 14 5Q18 4 19 0Z" />
      <path fill="#f35ca7" d="M19 15Q20 18 23 19Q20 20 19 23Q18 20 15 19Q18 18 19 15Z" />
    </svg>
  );
}

type AIAccount = { id: string; name: string };

export function ConversationSettings({
  scope,
  reply,
  target,
  labelKey,
  account,
  accounts,
  profile,
}: {
  profile?: Profile;
  /** Accounts of the channel, only used to look up the name of the conversation's own account (id = AI permission key). */
  accounts?: AIAccount[];
  account: string;
  labelKey: string;
  target?: HTMLElement | null;
  scope: string;
  reply: ReplySettings;
}) {
  const key = 'veyra.chat.ai.v1.' + scope;
  const assigned = labelsOf(useLabels(), labelKey);
  const names = assigned.map((label) => label.name);
  const customer = isCustomer(names);
  const last = reply.messages.at(-1);
  const incoming = incomingText(last);
  const { sender, organizerScope } = senderContext();
  const { nickname } = useOrganizer(organizerScope);
  function senderContext() {
    const sender = profile?.group ? (incoming?.senderId ? profile.members?.get(incoming.senderId) : null) : profile;
    return { sender, organizerScope: profile?.group ? sender?.scope : scope };
  }
  const [saved, setOptions] = useState(() => read(key));
  useEffect(() => {
    const update = (event: Event) => {
      if (event instanceof StorageEvent && event.key !== null && event.key !== key) return;
      const next = read(key);
      setOptions((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
    };
    window.addEventListener(AI_THREAD_PERMISSION_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(AI_THREAD_PERMISSION_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, [key]);
  const { address, instructions, tone, labelContext } = replyContext();
  function replyContext() {
    const address =
      saved.recipient ??
      requestedAddress(saved.prompt) ??
      (customer && sender
        ? customerAddress(sender.gender, sender.name, profile?.group ? (incoming?.sender ?? '') : nickname)
        : null);
    const instructions = assigned
      .filter((label) => !customer || isCustomer([label.name]))
      .map((label) => labelPrompt(label, account))
      .filter(Boolean);
    // Dữ liệu nhãn gửi kèm khi AI tự trả lời; chuỗi dùng để nhận ra hồ sơ hoặc nhãn đã đổi trong lúc chờ.
    const tone: ToneKey | '' = replyToneKey(names);
    const labelContext = JSON.stringify(names.length ? { names, tone, instructions } : null);
    return { address, instructions, tone, labelContext };
  }
  // Read the latest labels after the quiet period without resetting the timer.
  const context = useRef({ labelContext, names, tone, customer, address, instructions });
  useLayoutEffect(() => {
    context.current = { labelContext, names, tone, customer, address, instructions };
  });
  const [typing, setTyping] = useState(false);
  const [editing, setEditing] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nativeState, setNativeState] = useState<{ key: string; status: 'pending' | 'ready' | 'error' }>({
    key: '',
    status: 'pending',
  });
  const [permissionRetry, setPermissionRetry] = useState(0);
  const globalPermissionSync = useSyncExternalStore(subscribeZaloPermissionSync, getZaloPermissionSyncState);
  const quick = useContext(QuickTarget);
  const dialog = useRef<HTMLDialogElement>(null);
  const ai = useAi();
  const { write, defaultOn } = useAccountAI(account);
  const accountName = accounts?.find((item) => item.id === account)?.name;
  const options = useMemo(
    () => (saved.inherited ? { ...saved, model: defaultOn ? ai.model : null, auto: defaultOn } : saved),
    [saved, defaultOn, ai.model],
  );
  const enabled = options.inherited ? defaultOn : !!options.model;
  const accountReadOnly = useAccountReadOnly(account);
  const threadReadOnly = useThreadReadOnly(scope);
  const scopeValid = exactThreadScope(account, reply.thread, scope);
  const supportsThreadGrant = supportedZaloThread(account, reply.thread, scope);
  const grantedThread = supportsThreadGrant && threadGrant(localStorage, scope);
  const restrictions = aiReplyRestrictions(write || grantedThread, accountReadOnly && !grantedThread, threadReadOnly);
  const wantsReply = scopeValid && options.auto && restrictions.length === 0;
  const requiresNativePermission = account.startsWith('zalo:');
  const nativeKey = JSON.stringify([
    account,
    scope,
    saved.inherited,
    saved.auto,
    saved.confirmedThread,
    saved.model,
    saved.paused,
    write,
    defaultOn,
    accountReadOnly,
    threadReadOnly,
    permissionRetry,
  ]);
  // A background refresh must not cancel an in-flight reply; a failed refresh does.
  const nativePermission =
    nativeState.key !== nativeKey ? 'pending' : globalPermissionSync === 'error' ? 'error' : nativeState.status;
  useEffect(() => {
    if (!requiresNativePermission || !wantsReply) return;
    let active = true;
    setNativeState({ key: nativeKey, status: 'pending' });
    void syncZaloReadOnly()
      .then(() => {
        if (active) setNativeState({ key: nativeKey, status: 'ready' });
      })
      .catch(() => {
        if (active) setNativeState({ key: nativeKey, status: 'error' });
      });
    return () => {
      active = false;
    };
  }, [requiresNativePermission, wantsReply, nativeKey]);
  const replying = wantsReply && (!requiresNativePermission || nativePermission === 'ready');
  const mayWrite = () =>
    scopeValid &&
    ((supportsThreadGrant && threadGrant(localStorage, scope)) || canWrite(account, !!options.inherited)) &&
    !threadReadOnlyValue(localStorage, scope);
  const model = modelOption(options.model ?? ai.model);
  const ready = isModelReady(ai.providers, model);
  const previous = useRef(last);
  const job = useRef<string | null>(null);
  const lastSent = useRef(0);
  const pending = useRef<{ id: string; text: string; due: number; options: Options; customer: boolean } | null>(null);
  const [waiting, setWaiting] = useState(false);
  // In a group only a message that tags the account or answers one of its messages gets an AI reply.
  const addressed = !profile?.group || addressesAccount(incoming, reply.messages, accountName);
  const allowed = !!incoming && addressed && !reply.blocked && enabled && ready;
  useEffect(() => {
    if ((target || quick || enabled) && !ai.checked && !ai.checking) void refreshProviders();
  }, [target, quick, enabled, ai.checked, ai.checking]);

  function stop() {
    setTyping(false);
    const id = job.current;
    job.current = null;
    if (id) void cancelChat(id).catch(() => {});
  }
  function save(value: Options) {
    if (!scopeValid) {
      setError('Chưa xác định đúng tài khoản và hội thoại.');
      return false;
    }
    if (value.auto && !value.inherited && !supportsThreadGrant && !write) {
      setError('Chưa hỗ trợ cấp quyền AI riêng cho hội thoại trên kênh này.');
      return false;
    }
    // Choosing write and saving is the explicit grant for this conversation only.
    const grantThread = supportsThreadGrant && !value.inherited && value.auto && !!value.model;
    const { recipient, selfName, ...rest } = value;
    const cleanRecipient = cleanPronoun(recipient);
    const cleanSelfName = cleanPronoun(selfName);
    const next = {
      ...rest,
      confirmedThread: grantThread,
      ...(cleanRecipient && { recipient: cleanRecipient }),
      ...(cleanSelfName && { selfName: cleanSelfName }),
    };
    stop();
    setBusy(false);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      if (grantThread) saveThreadReadOnly(scope, false);
      window.dispatchEvent(new Event(AI_THREAD_PERMISSION_EVENT));
      setOptions(next);
      setError('');
      return true;
    } catch {
      setError('Không lưu được cài đặt AI trên máy.');
      return false;
    }
  }

  function pause() {
    pending.current = null;
    setWaiting(false);
    save({ ...options, inherited: false, auto: false, paused: true });
  }

  async function generate(auto: boolean, queued = '') {
    if (!mayWrite() || !allowed || !model || !incoming || job.current || document.hidden) return;
    if (!navigator.onLine) {
      setError('Mất kết nối mạng. Vui lòng thử lại.');
      return;
    }
    pending.current = null;
    setWaiting(false);
    const { labelContext: labels, names: labelNames, tone, customer, address, instructions } = context.current;
    const id = crypto.randomUUID();
    job.current = id;
    // Group messages never get icons, whatever the labels or instructions say.
    const icons = !profile?.group && allowsIcons(names, [options.prompt, ...instructions]);
    async function refreshZaloPermission() {
      try {
        await syncZaloReadOnly();
        return true;
      } catch {
        setError('Không thể xác minh quyền AI với Zalo.');
        return false;
      }
    }
    async function deliver(raw: string) {
      const text = icons ? raw : stripIcons(raw);
      if (!text) {
        pause();
        return;
      }
      if (account.startsWith('zalo:')) {
        if (!(await refreshZaloPermission()) || job.current !== id || !mayWrite()) return;
      }
      await deliverAfterTyping(text);
    }
    async function deliverAfterTyping(text: string) {
      if (auto && options.auto && reply.typing) {
        setTyping(true);
        void reply.typing().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (job.current !== id) return;
        setTyping(false);
        if (
          document.hidden ||
          !navigator.onLine ||
          labels !== context.current.labelContext ||
          address !== context.current.address
        )
          return;
      }
      await sendOrDraft(text);
    }
    async function sendOrDraft(text: string) {
      const permission = read(key);
      if (
        !mayWrite() ||
        permission.inherited !== saved.inherited ||
        permission.model !== saved.model ||
        permission.recipient !== saved.recipient ||
        permission.selfName !== saved.selfName ||
        permission.prompt !== saved.prompt ||
        permission.confirmedThread !== saved.confirmedThread ||
        permission.auto !== saved.auto
      )
        return;
      if (auto && options.auto && !document.hidden) {
        lastSent.current = Date.now();
        if (!(await reply.send(text))) setError('Không gửi được phản hồi AI. Hãy kiểm tra hội thoại.');
      } else {
        reply.draft(text);
      }
    }
    async function deliverCustomer(incomingText: string) {
      const text = checkedCustomerReply(address, incomingText, [options.prompt, ...instructions], options);
      if (!text) {
        pause();
        return;
      }
      try {
        await deliver(text);
      } catch {
        setError('Không gửi được phản hồi. Hãy kiểm tra hội thoại.');
      } finally {
        if (job.current === id) job.current = null;
      }
    }
    async function completeResult(result: Awaited<ReturnType<typeof pollChat>>) {
      const text = result.text.trim();
      if (result.status !== 'done' || !text || new TextEncoder().encode(text).length > 10000) throw Error();
      if (labels !== context.current.labelContext || address !== context.current.address) {
        setError('Hồ sơ hoặc nhãn đã thay đổi. AI đã dừng trả lời.');
        return;
      }
      if (text.includes('[DUNG]')) {
        job.current = null;
        pause();
        return;
      }
      await deliver(text);
    }
    async function pollReply() {
      const deadline = Date.now() + 90000;
      while (job.current === id) {
        const result = await pollChat(id);
        if (job.current !== id) return;
        if (!navigator.onLine) {
          setError('Mất kết nối mạng. Vui lòng thử lại.');
          return;
        }
        if (result.status === 'running') {
          if (Date.now() >= deadline) {
            await cancelChat(id);
            throw Error();
          }
          await new Promise((resolve) => window.setTimeout(resolve, 450));
          continue;
        }
        await completeResult(result);
        return;
      }
    }
    if (customer) {
      await deliverCustomer(incoming.text);
      return;
    }
    await generateReply(queued || incoming.text, model);
    async function generateReply(incomingText: string, model: Parameters<typeof startChat>[1]) {
      setBusy(true);
      setError('');
      try {
        const prompt = await buildPrompt({
          kind: 'auto_reply',
          names: labelNames,
          tone,
          instructions,
          custom: options.prompt,
          ...(options.recipient && { recipient: options.recipient }),
          ...(options.selfName && { selfName: options.selfName }),
          icons,
          incoming: incomingText,
        });
        if (job.current !== id) return;
        await startChat(id, model, 'low', prompt);
        if (job.current !== id) {
          await cancelChat(id);
          return;
        }
        await pollReply();
      } catch {
        if (job.current === id) setError('AI chưa thể trả lời. Kiểm tra kết nối và mô hình AI.');
      } finally {
        if (job.current === id) {
          job.current = null;
          setBusy(false);
        }
      }
    }
  }

  // Ignore initial history, switching threads and updates to the same message.
  useLayoutEffect(() => {
    setBusy(false);
    const prior = previous.current;
    previous.current = last;
    const now = Date.now();
    if (!replying || !incoming) {
      pending.current = null;
    } else if (hasNewIncoming(prior, reply.messages, now)) {
      // Two different messages may form one question. Never answer just the tail.
      if (
        customer &&
        (reply.messages.at(-2)?.id !== prior?.id ||
          (pending.current && (prior?.text !== incoming.text || prior?.senderId !== incoming.senderId)) ||
          (address && !checkedCustomerReply(address, incoming.text, [options.prompt, ...instructions], options)))
      ) {
        pause();
        return stop;
      }
      // Messages still waiting are answered together with the new one.
      const text = [pending.current?.text, incoming.text].filter(Boolean).join('\n');
      pending.current = { id: incoming.id, text, due: now + replyDelaySeconds * 1000, options, customer };
      setError('');
    } else if (pending.current?.id !== incoming.id || pending.current.options !== options) {
      pending.current = null;
    }
    const scheduled = pending.current;
    setWaiting(!!scheduled);
    if (!scheduled) return stop;
    // While paused the message stays queued; a zero due time restarts the delay afterwards.
    if (reply.blocked) {
      scheduled.due = 0;
      return stop;
    }
    scheduled.due ||= now + replyDelaySeconds * 1000;

    // Provider discovery and window visibility may change during the quiet period.
    function attempt() {
      if (!scheduled || pending.current !== scheduled || Date.now() < scheduled.due) return;
      if (Date.now() > scheduled.due + 80000) {
        pending.current = null;
        setWaiting(false);
        return;
      }
      if (scheduled.customer !== context.current.customer) {
        pause();
        return;
      }
      if (document.hidden || !ready) return;
      pending.current = null;
      setWaiting(false);
      void generate(Date.now() - lastSent.current > 30000, scheduled.text);
    }
    const timer = window.setTimeout(attempt, Math.max(0, scheduled.due - now));
    document.addEventListener('visibilitychange', attempt);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', attempt);
      stop();
    };
  }, [
    last?.id,
    last?.senderId,
    last?.text,
    last?.self,
    last?.kind,
    last?.unsupported,
    reply.blocked,
    ready,
    options,
    replying,
  ]);

  function activityStatus() {
    if (typing) return 'Đang gõ…';
    if (busy) return 'Đang soạn…';
    if (waiting) return 'Đang chờ…';
    return replying ? 'Đọc và nhắn tin' : 'Chỉ đọc';
  }
  function replyStatus() {
    if (wantsReply && requiresNativePermission && (nativePermission !== 'ready' || globalPermissionSync === 'pending'))
      return nativePermission === 'error' ? 'Chưa đồng bộ quyền' : 'Đang đồng bộ quyền…';
    if (replying && reply.blocked) return waiting ? 'Đang chờ…' : 'Tạm dừng';
    if (replying && customer && !address) return waiting ? 'Đang kiểm tra hồ sơ…' : 'Chưa rõ cách gọi';
    return activityStatus();
  }
  function settingsStatus() {
    if (error) return 'AI gặp lỗi';
    if (!enabled) return '';
    if (options.paused) return 'Cần kiểm tra';
    if (!ready) return ai.checking ? 'Đang kết nối…' : 'AI chưa kết nối';
    return replyStatus();
  }
  const status = settingsStatus();
  const openSettings = () => {
    setEditing(saved);
    dialog.current?.showModal();
  };
  const { editEnabled, editingModelId, editingModel, editingGrant, editWrite, wantsWrite } = draftPermissions();
  function draftPermissions() {
    const editEnabled = editing.inherited ? defaultOn : !!editing.model;
    const editingModelId = editing.inherited ? ai.model : editing.model;
    const editingModel = modelOption(editingModelId);
    const editingGrant = supportsThreadGrant && !editing.inherited && editing.auto && !!editing.model;
    const editWrite = (write || editingGrant) && (editing.inherited ? defaultOn : editing.auto);
    const wantsWrite = editEnabled && (editing.inherited ? defaultOn && write : editing.auto);
    return { editEnabled, editingModelId, editingModel, editingGrant, editWrite, wantsWrite };
  }
  const editRestrictions = aiReplyRestrictions(
    write || editingGrant,
    accountReadOnly && !editingGrant,
    threadReadOnly && !editingGrant,
  );
  const { restrictionText, statusRestrictions } = permissionNotices();
  function permissionNotices() {
    const restrictionMessage = (reason: (typeof restrictions)[number]) =>
      reason === 'account-permission'
        ? 'Tài khoản chưa cho phép AI đọc và nhắn tin.'
        : reason === 'account-read-only'
          ? 'Chế độ theo tài khoản hiện không cho phép AI trả lời.'
          : 'Hội thoại đang tắt quyền AI nhắn và trả lời. Thay đổi trong Thông tin hội thoại nếu bạn muốn AI trả lời.';
    const restrictionText: string[] = editRestrictions.map(restrictionMessage);
    const statusRestrictions: string[] = restrictions.map(restrictionMessage);
    if (!scopeValid) {
      const message = 'Chưa xác định đúng tài khoản và hội thoại; AI không thể tự trả lời.';
      restrictionText.unshift(message);
      statusRestrictions.unshift(message);
    }
    return { restrictionText, statusRestrictions };
  }
  if (!target && !quick) return null;
  function backup() {
    const messages = reply.messages.map(({ id, self, timestamp, text, kind }) => ({ id, self, timestamp, text, kind }));
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify({ scope, messages }, null, 2)], { type: 'application/json' }),
    );
    link.download = 'hoi-thoai-' + Date.now() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  function renderPermissionStatus() {
    return (
      quick &&
      status &&
      status !== 'Chưa đồng bộ quyền' &&
      createPortal(
        <span
          className="order-3 text-[13px] whitespace-nowrap text-(--muted) data-[error=true]:text-[#e05151] @max-[460px]:size-2 @max-[460px]:overflow-hidden @max-[460px]:rounded-full @max-[460px]:bg-[#f79009] @max-[460px]:text-[0px] @max-[460px]:data-[error=true]:bg-[#e05151]"
          role="status"
          data-error={!!error}
          title={
            error ||
            (status === 'Chỉ đọc' && options.auto && statusRestrictions.length ? statusRestrictions.join(' ') : status)
          }
        >
          {status}
        </span>,
        quick,
      )
    );
  }
  function renderQuickSettings() {
    return (
      quick &&
      createPortal(
        <button
          type="button"
          className={
            toolButton +
            ' group order-3 text-[22px]! text-[#1d2939]! data-[enabled=true]:bg-(--blue-soft)! data-[enabled=true]:text-(--blue)! data-[enabled=true]:hover:bg-[#eff6ff]! data-[enabled=true]:hover:text-[#0068ff]!'
          }
          data-enabled={enabled}
          title={enabled ? 'AI đang bật · Cài đặt trả lời' : 'Trả lời bằng AI'}
          aria-label="Trả lời bằng AI"
          aria-description={enabled ? 'Đang bật' : 'Đang tắt'}
          aria-haspopup="dialog"
          onClick={openSettings}
        >
          <ReplyIcon enabled={enabled} />
        </button>,
        quick,
      )
    );
  }
  function renderSidebarAction() {
    return (
      target &&
      createPortal(
        <>
          <button
            type="button"
            onClick={backup}
            disabled={!reply.messages.length}
            title="Tải nội dung tin đã tải dưới dạng JSON, không gồm tệp đính kèm"
          >
            <Icon name="file" size={18} />
            Sao lưu tin đã tải
          </button>
          <button
            type="button"
            className="group [&>span]:ml-auto [&>span]:rounded-md [&>span]:px-1.5 [&>span]:py-[3px] [&>span]:text-xs [&>span]:text-(--muted) [&>span[data-enabled=true]]:bg-(--blue-soft) [&>span[data-enabled=true]]:text-(--blue)"
            aria-haspopup="dialog"
            onClick={openSettings}
          >
            <ReplyIcon enabled={enabled} />
            Trả lời bằng AI
            <span data-enabled={enabled}>
              {busy ? 'Đang soạn…' : status || (replying ? 'Đọc và nhắn tin' : enabled ? 'Chỉ đọc' : 'Tắt')}
            </span>
            <Icon name="chevron" size={16} />
          </button>
        </>,
        target,
      )
    );
  }
  function editMode() {
    if (editing.inherited) return 'inherit';
    if (!editEnabled) return 'off';
    return editing.auto ? 'write' : 'read';
  }
  function renderPermissionSelect() {
    return (
      <label className={field}>
        <span className={fieldTitle}>Chế độ trả lời</span>
        <Select
          aria-label="Chế độ AI cho hội thoại này"
          value={editMode()}
          onChange={(event) => {
            const mode = event.target.value;
            if (mode === 'write' && !scopeValid) {
              setError('Chưa xác định đúng tài khoản và hội thoại.');
              return;
            }
            if (mode === 'write' && !supportsThreadGrant && !write) {
              setError('Chưa hỗ trợ cấp quyền AI riêng cho hội thoại trên kênh này.');
              return;
            }
            if (mode === 'inherit') {
              setEditing({
                ...editing,
                inherited: true,
                model: null,
                paused: false,
                auto: false,
                confirmedThread: false,
              });
              return;
            }
            setEditing({
              ...editing,
              paused: false,
              inherited: false,
              model: mode === 'off' ? null : (model?.id ?? null),
              auto: mode === 'write' && (write || supportsThreadGrant),
              confirmedThread: mode === 'write' && supportsThreadGrant,
              prompt: editing.prompt,
            });
          }}
        >
          <option value="inherit">
            Theo tài khoản ·{' '}
            {!defaultOn
              ? 'Tắt'
              : aiReplyRestrictions(write, accountReadOnly, threadReadOnly).length === 0
                ? 'Đọc và nhắn tin'
                : 'Chỉ đọc'}
          </option>
          <option value="off">Tắt</option>
          <option value="read" disabled={!model}>
            Chỉ đọc
          </option>
          <option value="write" disabled={!ready}>
            {!ready ? 'Đọc và nhắn tin (cần kết nối AI)' : 'Đọc và nhắn tin'}
          </option>
        </Select>
      </label>
    );
  }
  function renderInheritanceHint() {
    return (
      <p className={note}>
        {editing.inherited
          ? 'Chế độ và mô hình theo tài khoản; danh xưng và hướng dẫn đã lưu vẫn riêng cho hội thoại này.'
          : 'Chế độ, mô hình, danh xưng và hướng dẫn là cấu hình riêng của hội thoại này.'}{' '}
        Nhấn Lưu để áp dụng.
        {editingGrant && ' Sau khi lưu, AI được phép tự soạn và gửi tin trong hội thoại này khi mô hình sẵn sàng.'}
      </p>
    );
  }
  function renderReplyInstructions() {
    return (
      <div className={expand} inert={!editEnabled}>
        <div>
          {options.paused && (
            <p className={note}>AI đã tạm dừng vì thiếu thông tin. Kiểm tra tin nhắn trước khi chọn Đọc và nhắn tin.</p>
          )}
          <div className={expand} inert={!editWrite}>
            <div>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-0 min-[521px]:grid-cols-2 min-[521px]:gap-4">
                <label className={field}>
                  Danh xưng người nhận
                  <input
                    type="text"
                    className={pronounInput}
                    list="pronoun-recipient"
                    placeholder="Tự động"
                    aria-label="Danh xưng người nhận"
                    maxLength={pronounLimit}
                    autoComplete="off"
                    spellCheck={false}
                    value={editing.recipient ?? ''}
                    onChange={(event) =>
                      setEditing({ ...editing, recipient: event.target.value.replace(/\p{Cc}/gu, '') })
                    }
                    onBlur={() => setEditing({ ...editing, recipient: cleanPronoun(editing.recipient) })}
                  />
                  <datalist id="pronoun-recipient">
                    {titles.map((text) => (
                      <option key={text} value={text} />
                    ))}
                  </datalist>
                </label>
                <label className={field}>
                  AI tự xưng
                  <input
                    type="text"
                    className={pronounInput}
                    list="pronoun-selfName"
                    placeholder="Tự động"
                    aria-label="AI tự xưng"
                    maxLength={pronounLimit}
                    autoComplete="off"
                    spellCheck={false}
                    value={editing.selfName ?? ''}
                    onChange={(event) =>
                      setEditing({ ...editing, selfName: event.target.value.replace(/\p{Cc}/gu, '') })
                    }
                    onBlur={() => setEditing({ ...editing, selfName: cleanPronoun(editing.selfName) })}
                  />
                  <datalist id="pronoun-selfName">
                    {selves.map((text) => (
                      <option key={text} value={text} />
                    ))}
                  </datalist>
                </label>
              </div>
              <label className={field}>
                <span className={fieldTitle}>{customer ? 'Câu hỏi và trả lời mẫu' : 'Hướng dẫn riêng'}</span>
                <textarea
                  className="m-0 box-border max-h-[40dvh] min-h-[calc(8*1.5em+24px)] w-full resize-y rounded-[10px] border border-(--line) bg-(--surface) px-3.5 py-3 text-[15px]! leading-normal! font-normal! text-(--ink) placeholder:text-(--muted) focus:outline-2 focus:-outline-offset-2 focus:outline-(--blue)"
                  aria-label="Hướng dẫn trả lời"
                  rows={4}
                  maxLength={promptLimit}
                  value={editing.prompt}
                  placeholder={
                    customer ? 'Ví dụ: Có ai ở đó? => {xưng} đây, {khách} cần gì?' : 'Nhập hướng dẫn cho AI (tùy chọn)'
                  }
                  onChange={(event) => setEditing({ ...editing, prompt: event.target.value })}
                />
              </label>
            </div>
          </div>
        </div>
      </div>
    );
  }
  function renderModelStatus() {
    return (
      editEnabled &&
      (ai.checking ? (
        <p className={note}>Đang kiểm tra kết nối AI…</p>
      ) : (
        !ready && <p className={note}>Kết nối Claude hoặc ChatGPT trong Cài đặt → Kết nối → AI Agents.</p>
      ))
    );
  }
  function renderSettingsDialog() {
    return createPortal(
      <dialog
        ref={dialog}
        className={
          ui.dialog +
          ' box-border max-h-[min(90dvh,860px)] w-[min(680px,94vw)]! overflow-x-hidden overflow-y-auto bg-(--surface)! px-4! pt-[18px]! pb-5! text-base text-(--ink) motion-safe:open:animate-[reply-open_180ms_ease-out] min-[521px]:px-[26px]! min-[521px]:pt-[22px]! min-[521px]:pb-6!'
        }
        aria-label="Cài đặt trả lời bằng AI"
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="m-0! text-[19px]!">Trả lời bằng AI</h2>
          <button
            className="grid min-h-10 w-[34px] cursor-pointer place-items-center border-0 bg-transparent text-[15px]! text-(--muted)!"
            type="button"
            aria-label="Đóng"
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </header>
        {renderPermissionSelect()}
        {renderInheritanceHint()}
        {supportsThreadGrant && editingGrant && (threadReadOnly || (!grantedThread && (!write || accountReadOnly))) && (
          <p className={note} role="status">
            Quyền AI riêng chưa được áp dụng cho hội thoại này. Nhấn Lưu để áp dụng lựa chọn hiện tại.
          </p>
        )}
        <p className={note}>
          Mô hình: {editingModel?.label ?? editingModelId ?? 'Chưa chọn'}
          {editingModelId && !editingModel ? ' · Không còn khả dụng; AI chưa thể tự trả lời.' : ''}
        </p>
        {wantsWrite && restrictionText.length > 0 && (
          <div className={note} role="status">
            <p className="m-0">Lựa chọn đọc và nhắn tin chưa có hiệu lực:</p>
            <ul className="mt-1 mb-0 pl-5">
              {restrictionText.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        )}
        {renderModelStatus()}
        {renderReplyInstructions()}
        <div
          className={
            ui.dialogActions + ' mt-6 gap-3! pt-1 [&_button]:min-h-[42px]! [&_button]:px-5! [&_button]:text-[15px]!'
          }
        >
          <button type="button" className={ui.btnSecondary} onClick={() => dialog.current?.close()}>
            Hủy
          </button>
          <button
            type="button"
            className={ui.btnPrimary}
            onClick={() => {
              if (save(editing)) dialog.current?.close();
            }}
          >
            Lưu
          </button>
        </div>
        {error && (
          <p className={note + ' text-[#dc4949] dark:text-[#ff9595]'} role="alert">
            {error}
          </p>
        )}
      </dialog>,
      document.body,
    );
  }
  return (
    <>
      {quick &&
        status === 'Chưa đồng bộ quyền' &&
        createPortal(
          <button
            type="button"
            className="order-3 cursor-pointer border-0 bg-transparent p-0 text-[13px] text-[#b42318]"
            title="Thử đồng bộ lại quyền AI cho hội thoại"
            onClick={() => setPermissionRetry((value) => value + 1)}
          >
            Chưa đồng bộ quyền · Thử lại
          </button>,
          quick,
        )}
      {renderPermissionStatus()}
      {renderQuickSettings()}
      {renderSidebarAction()}
      {renderSettingsDialog()}
    </>
  );
}
