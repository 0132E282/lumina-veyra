import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { Icon } from "@/components/Icon";
import { cancelChat, getBrowserGoogleKey, isModelReady, modelOption, pollChat, refreshProviders, startChat, supportsAgentApps, useAi, type ChatPoll } from "@/features/ai/aiCli";
import { useAgentApps } from "@/features/ai/agentApps";
import { googleChat } from "@/features/chat/googleChat";
import { ModelPicker } from "@/features/chat/ModelPicker";
import { sanitizeContext, useActiveAgentContext, type AgentAction } from "@/features/agent/agent-context";

/**
 * Khung chat Agent theo ngữ cảnh ở cạnh phải.
 * Nguồn dữ liệu: ngữ cảnh do trang đang hiển thị đăng ký (agent-context). Nơi lưu: trạng thái mở/rộng nằm trong localStorage của thiết bị;
 * cuộc trò chuyện chỉ giữ trong bộ nhớ phiên, tách theo khóa ngữ cảnh (kênh/tài khoản/hội thoại). Agent chỉ gợi ý; chỉ chèn/áp dụng khi người dùng bấm nút.
 */
const OPEN_KEY = "lumina.contextAgent.open";
const WIDTH_KEY = "lumina.contextAgent.width";
const MIN_W = 320;
const MAX_W = 440;
const DEFAULT_W = 360;
const NARROW = "(max-width: 1100px)";
const GENERIC_PROMPTS = ["Tóm tắt nội dung đang hiển thị", "Gợi ý bước tiếp theo"];

type Status = "done" | "thinking" | "error" | "cancelled";
interface Msg { id: string; role: "user" | "assistant"; text: string; status: Status; requestId?: string; phase?: ChatPoll["phase"]; elapsedMs?: number; activity?: string | null; modelLabel?: string; at: number }

const newId = () => crypto.randomUUID();
const clampWidth = (width: number) => Math.min(Math.max(MIN_W, Math.min(MAX_W, window.innerWidth - 240)), Math.max(MIN_W, Math.round(width)));
function loadWidth() { try { const saved = Number(localStorage.getItem(WIDTH_KEY)); if (saved > 0) return clampWidth(saved); } catch { /* dùng mặc định */ } return clampWidth(DEFAULT_W); }
function loadOpen() { try { return localStorage.getItem(OPEN_KEY) !== "0"; } catch { return true; } }

function applyPoll(message: Msg, poll: ChatPoll): Msg {
  const base: Msg = { ...message, phase: poll.phase, activity: poll.activity, elapsedMs: poll.elapsedMs, text: poll.text };
  if (poll.status === "done") return { ...base, status: "done" };
  if (poll.status === "cancelled") return { ...base, status: "cancelled" };
  if (poll.status === "error") return { ...base, status: "error", activity: poll.error };
  return { ...base, status: "thinking" };
}

function buildPrompt(title: string, summary: string, history: Msg[], request: string) {
  const lines = history.filter((m) => m.status === "done" && m.text.trim()).slice(-8).map((m) => `${m.role === "user" ? "Người dùng" : "Trợ lý"}: ${m.text.trim().slice(0, 2000)}`).join("\n\n");
  return `Bạn là agent gợi ý trong ứng dụng Lumina Veyra. Chỉ gợi ý, không thực hiện hành động nào thay người dùng, không dùng công cụ. Trả lời tiếng Việt trừ khi người dùng yêu cầu ngôn ngữ khác. Khi được nhờ viết hoặc sửa nội dung, chỉ trả về chính nội dung đó, không lời dẫn.\nMàn hình: ${title}\n\n--- Ngữ cảnh đang hiển thị ---\n${summary || "(không có)"}\n\n--- Hội thoại ---\n${lines ? lines + "\n\n" : ""}Người dùng: ${request}\n\nTrợ lý:`;
}

export function ContextAgentPanel({ screen, onOpenConnect }: { screen: string; onOpenConnect: () => void }) {
  const ai = useAi();
  const ctx = useActiveAgentContext(screen);
  const [open, setOpen] = useState(loadOpen);
  const [width, setWidth] = useState(loadWidth);
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  const [threads, setThreads] = useState<Record<string, Msg[]>>({});
  const [prompt, setPrompt] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const googleRequest = useRef<AbortController | null>(null);
  const option = modelOption(ai.model);
  const ready = isModelReady(ai.providers, option);
  const browserKey = getBrowserGoogleKey();
  const enabledApps = useAgentApps().apps.filter((app) => app.enabled && app.confirmed);
  const appsSupported = !!option && ready && supportsAgentApps(option.provider);
  const attachedApps = appsSupported ? enabledApps : [];
  const unsupportedApps = !!option && ready && !appsSupported && enabledApps.length > 0;
  const connected = ready || !!browserKey;
  const key = ctx?.id ?? "none";
  const messages = threads[key] ?? [];
  const active = Object.values(threads).flat().find((m) => m.status === "thinking");
  const activeRequestId = active?.requestId;
  const [narrowOpen, setNarrowOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);

  useEffect(() => { void refreshProviders(); }, []);
  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const onChange = () => setNarrow(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length, messages[messages.length - 1]?.text]);

  const patch = (threadKey: string, id: string, change: (m: Msg) => Msg) => setThreads((current) => ({ ...current, [threadKey]: (current[threadKey] ?? []).map((m) => m.id === id ? change(m) : m) }));
  const threadOf = (requestId: string) => Object.entries(threads).find(([, list]) => list.some((m) => m.requestId === requestId))?.[0];

  useEffect(() => {
    if (!activeRequestId || activeRequestId.startsWith("google-web-")) return;
    const owner = threadOf(activeRequestId);
    if (!owner) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const poll = await pollChat(activeRequestId);
        if (!alive) return;
        setThreads((current) => ({ ...current, [owner]: (current[owner] ?? []).map((m) => m.requestId === activeRequestId ? applyPoll(m, poll) : m) }));
        if (poll.status === "running") timer = window.setTimeout(tick, 350);
      } catch {
        if (!alive) return;
        setThreads((current) => ({ ...current, [owner]: (current[owner] ?? []).map((m) => m.requestId === activeRequestId ? { ...m, status: "error", activity: "Mất kết nối với tiến trình AI." } : m) }));
      }
    };
    void tick();
    return () => { alive = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRequestId]);

  function changeOpen(next: boolean) {
    if (narrow) { setNarrowOpen(next); return; }
    setOpen(next);
    try { localStorage.setItem(OPEN_KEY, next ? "1" : "0"); } catch { /* bỏ qua */ }
  }
  function saveWidth(next: number) { setWidth(next); try { localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* bỏ qua */ } }
  function onGrip(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX, startW = width;
    let last = width;
    const move = (e: globalThis.PointerEvent) => { last = clampWidth(startW + startX - e.clientX); setWidth(last); };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); saveWidth(last); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  async function send(text: string) {
    const request = text.trim();
    if (!request || active || !ctx || !connected) return;
    const owner = ctx.id;
    const summary = sanitizeContext(ctx.summary());
    const full = buildPrompt(ctx.title, summary, threads[owner] ?? [], request);
    const userMsg: Msg = { id: newId(), role: "user", text: request, status: "done", at: Date.now() };
    setPrompt("");
    if (!ready && browserKey) {
      const bubble: Msg = { id: newId(), role: "assistant", text: "", status: "thinking", requestId: `google-web-${newId()}`, phase: "starting", elapsedMs: 0, modelLabel: "Gemini", at: Date.now() };
      const controller = new AbortController();
      googleRequest.current = controller;
      setThreads((current) => ({ ...current, [owner]: [...(current[owner] ?? []), userMsg, bubble] }));
      try {
        const answer = await googleChat(browserKey, full, controller.signal);
        patch(owner, bubble.id, (m) => ({ ...m, status: "done", text: answer }));
      } catch (error) {
        patch(owner, bubble.id, (m) => ({ ...m, status: controller.signal.aborted ? "cancelled" : "error", activity: error instanceof Error ? error.message : "Không kết nối được Google." }));
      } finally { if (googleRequest.current === controller) googleRequest.current = null; }
      return;
    }
    if (!option) return;
    const requestId = newId();
    const bubble: Msg = { id: newId(), role: "assistant", text: "", status: "thinking", requestId, phase: "starting", elapsedMs: 0, modelLabel: option.label, at: Date.now() };
    setThreads((current) => ({ ...current, [owner]: [...(current[owner] ?? []), userMsg, bubble] }));
    try { await startChat(requestId, option, ai.effort, full, true); }
    catch (error: unknown) { patch(owner, bubble.id, (m) => ({ ...m, status: "error", activity: typeof error === "string" ? error : "Không gửi được yêu cầu tới AI." })); }
  }

  async function stop() {
    if (!activeRequestId) return;
    if (activeRequestId.startsWith("google-web-")) { googleRequest.current?.abort(); return; }
    try { await cancelChat(activeRequestId); } catch { /* đã kết thúc */ }
  }

  const actions: AgentAction[] = ctx?.actions() ?? [];
  const prompts = ctx && ctx.quickPrompts.length ? ctx.quickPrompts : GENERIC_PROMPTS;
  const shown = narrow ? narrowOpen : open;
  const chips = <div className="ctx-agent-chips">{prompts.map((item) => <button key={item} type="button" className="chip" disabled={!connected || !!active} onClick={() => { void send(item); }}>{item}</button>)}</div>;

  if (!shown) {
    return <button type="button" className="ctx-agent-tab" onClick={() => changeOpen(true)} aria-label="Mở Agent" title="Mở Agent theo ngữ cảnh"><Icon name="ai" size={18} /><span>Agent</span></button>;
  }

  return (
    <aside className={"ctx-agent" + (narrow ? " is-overlay" : "")} style={{ width: narrow ? Math.min(width, window.innerWidth - 64) : width }} aria-label="Agent theo ngữ cảnh">
      <div className="ctx-agent-grip" role="separator" aria-orientation="vertical" aria-label="Đổi độ rộng khung Agent" tabIndex={0} onPointerDown={onGrip}
        onKeyDown={(event) => { if (event.key === "ArrowLeft") saveWidth(clampWidth(width + 24)); if (event.key === "ArrowRight") saveWidth(clampWidth(width - 24)); }} />
      <header className="ctx-agent-head">
        <span className="ctx-agent-logo" aria-hidden="true"><Icon name="ai" size={18} /></span>
        <div className="ctx-agent-heading">
          <strong>Agent</strong>
          <span className="ctx-agent-page" title={ctx?.title}>{ctx?.title ?? "Trang hiện tại"}</span>
        </div>
        <div className="ctx-agent-privacy">
          <button type="button" className="ctx-agent-icon-btn" aria-expanded={noteOpen} aria-controls="ctx-agent-note" aria-label="Thông tin riêng tư của Agent" title="Thông tin riêng tư" onClick={() => setNoteOpen((value) => !value)} onKeyDown={(event) => { if (event.key === "Escape") setNoteOpen(false); }}><Icon name="info" size={16} /></button>
          {noteOpen ? <div id="ctx-agent-note" className="ctx-agent-note" role="note">Agent chỉ nhận phần ngữ cảnh đang hiển thị (tối đa 6.000 ký tự, không gồm key/mật khẩu) và chỉ gửi khi bạn bấm gửi, tới {option?.label ?? (browserKey ? "Gemini" : "model đã chọn")}. Agent chỉ gợi ý; nội dung chỉ được áp dụng khi bạn bấm nút.</div> : null}
        </div>
        <button type="button" className="ctx-agent-icon-btn ctx-agent-close" onClick={() => changeOpen(false)} aria-label="Thu gọn Agent" title="Thu gọn"><Icon name="close" size={16} /></button>
      </header>
      <div className="chat-transcript ctx-agent-transcript">
        {messages.length === 0 ? (
          <div className="ctx-agent-empty">
            <span className="ctx-agent-empty-icon" aria-hidden="true"><Icon name="ai" size={26} /></span>
            <h3>Hỏi Agent về trang này</h3>
            <p>Hỏi về nội dung đang xem hoặc chọn một gợi ý nhanh.</p>
            {chips}
          </div>
        ) : null}
        {messages.map((message) => (
          <div key={message.id} className={"chat-row " + message.role}>
            <div className="chat-col">
              {message.status === "thinking" ? (
                <div className="thinking" role="status" aria-live="polite"><div className="thinking-head"><span className="thinking-spinner" aria-hidden="true" /><strong>{message.phase === "writing" ? "Đang viết trả lời" : "Đang suy nghĩ"}…</strong><span className="thinking-time">{Math.round((message.elapsedMs ?? 0) / 1000)}s</span><button type="button" className="thinking-stop" onClick={() => { void stop(); }}>Dừng</button></div></div>
              ) : null}
              {message.text || message.status === "error" || message.status === "cancelled" ? (
                <div className={"chat-bubble" + (message.status === "error" ? " is-error" : "")}>
                  {message.status === "error" ? <strong className="bubble-error-title">AI chưa trả lời được</strong> : null}
                  {message.text ? <span className="bubble-text">{message.text}</span> : null}
                  {message.status === "error" && message.activity ? <span className="bubble-text">{message.activity}</span> : null}
                  {message.status === "cancelled" ? <span className="bubble-text muted">{message.text ? "\n" : ""}Đã dừng.</span> : null}
                </div>
              ) : null}
              {message.status !== "thinking" ? <time className="ctx-agent-time" dateTime={new Date(message.at).toISOString()}>{new Date(message.at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</time> : null}
              {message.role === "assistant" && message.status === "done" && message.text.trim() && actions.length ? (
                <div className="draft-actions">{actions.map((action) => <button key={action.label} type="button" className="bubble-ghost" onClick={() => action.run(message.text.trim())}>{action.label}</button>)}</div>
              ) : null}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="chat-composer" onSubmit={(event: FormEvent) => { event.preventDefault(); void send(prompt); }} noValidate>
        {!connected ? <div className="ctx-agent-connect" role="status"><span>Chưa kết nối AI nên Agent chưa trả lời được.</span><button type="button" className="bubble-action" onClick={onOpenConnect}>Kết nối AI</button></div> : null}
        {attachedApps.length > 0 ? <div className="ctx-agent-apps" role="note"><strong>Agent đang dùng: {attachedApps.map((app) => app.name).join(", ")}</strong><span>Agent có thể đọc và ghi dữ liệu trong các ứng dụng này theo quyền của máy chủ MCP. Tắt trong Cài đặt → Kết nối nếu không muốn.</span></div> : null}
        {unsupportedApps ? <div className="ctx-agent-apps" role="note"><span>Có ứng dụng đang bật nhưng model này chưa hỗ trợ agent này; chọn Claude Code để dùng chúng.</span></div> : null}
        {messages.length > 0 ? chips : null}
        <div className="composer-box">
          <label className="sr-only" htmlFor="ctx-agent-prompt">Nhắn tin cho Agent</label>
          <textarea id="ctx-agent-prompt" className="chat-prompt" value={prompt} rows={2} maxLength={4000} placeholder="Nhắn cho Agent…" onChange={(event) => setPrompt(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(prompt); } }} />
          <div className="composer-toolbar">
            <ModelPicker onConnect={onOpenConnect} />
            <span className="composer-spacer" />
            {active ? <button className="composer-send is-stop" type="button" onClick={() => { void stop(); }} aria-label="Dừng" title="Dừng"><span aria-hidden="true">■</span></button> : <button className="composer-send" type="submit" disabled={!prompt.trim() || !connected} aria-label="Gửi" title="Gửi (Enter)"><Icon name="send" /></button>}
          </div>
        </div>
      </form>
    </aside>
  );
}
