import { googleChat } from "@/features/chat/googleChat";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/Icon";
import type { AspectRatio, ReferenceAsset, ReferenceRole, SceneClip, VideoProject, VideoType } from "@/project";
import { genProviders, generateMedia, imageProvider, type GenProviders } from "@/features/media/gen";
import { cancelChat, getBrowserGoogleKey, isModelReady, modelOption, pollChat, refreshProviders, startChat, useAi, type ChatPoll } from "@/features/ai/aiCli";
import { DRAFT_LABELS, DURATIONS, RATIOS, VIDEO_TYPE_LABELS, draftPrompt, formatScenes, parseScenes, type DraftStage, type Stage } from "@/features/chat/flow";
import { ModelPicker } from "@/features/chat/ModelPicker";

type MessageStatus = "done" | "thinking" | "error" | "cancelled";
type Choice = { id: string; label: string; primary?: boolean };

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  status: MessageStatus;
  requestId?: string;
  phase?: ChatPoll["phase"];
  activity?: string | null;
  elapsedMs?: number;
  thinkingMs?: number;
  modelLabel?: string;
  connectAction?: boolean;
  /** Bản nháp của một bước; có nút Đồng ý / Chỉnh sửa khi là bản nháp mới nhất. */
  draftStage?: DraftStage;
  scenes?: SceneClip[];
  /** Hiện bộ chọn khung hình / loại / thời lượng. */
  format?: boolean;
  /** Hiện bộ thêm ảnh mẫu nhân vật / bối cảnh. */
  images?: boolean;
  choices?: Choice[];
}

interface Conversation { messages: ChatMessage[]; stage: Stage }

const GREETING: ChatMessage = {
  id: "greeting",
  role: "assistant",
  status: "done",
  text: "Chào bạn! Hãy nhập yêu cầu video bạn muốn tạo: chủ đề, nội dung chính, người xem. Mình sẽ cùng bạn đi qua các bước: chọn khung hình, viết kịch bản, nhân vật, bối cảnh rồi chia thành các video đưa vào Media.",
};

/** Giữ hội thoại theo project trong phiên, để đóng/mở khung chat không mất nội dung. */
const conversations = new Map<string, Conversation>();

const newId = () => crypto.randomUUID();
const seconds = (ms: number | undefined) => `${Math.max(0, Math.round((ms ?? 0) / 1000))}s`;

function initial(project: VideoProject): Conversation {
  const saved = conversations.get(project.id);
  if (saved) return saved;
  if (project.scenes?.length) {
    return { stage: "done", messages: [{ ...GREETING, text: `Project này đã có ${project.scenes.length} video trong Media. Bạn muốn chỉnh gì thêm, cứ nhắn cho mình.` }] };
  }
  return { stage: "brief", messages: [GREETING] };
}

function freeChatPrompt(project: VideoProject, history: ChatMessage[]): string {
  const lines = history.filter((m) => m.status === "done" && m.text.trim() && !m.connectAction && m.id !== "greeting").map((m) => `${m.role === "user" ? "Người dùng" : "Trợ lý"}: ${m.text.trim()}`);
  let transcript = lines.join("\n\n");
  if (transcript.length > 16000) transcript = "…" + transcript.slice(-16000);
  return `Bạn là trợ lý làm video AI trong Lumina Veyra. Trả lời tiếng Việt, ngắn gọn, không dùng công cụ.\nProject: ${project.title} · ${project.aspectRatio} · ${project.scenes?.length ?? 0} video trong Media.\n\n--- Hội thoại ---\n${transcript}\n\nTrợ lý:`;
}

function applyPoll(message: ChatMessage, poll: ChatPoll): ChatMessage {
  const base: ChatMessage = { ...message, phase: poll.phase, activity: poll.activity, elapsedMs: poll.elapsedMs, text: poll.text };
  if (poll.text && base.thinkingMs === undefined) base.thinkingMs = poll.elapsedMs;
  if (poll.status === "done") {
    if (message.draftStage === "split") {
      const scenes = parseScenes(poll.text);
      if (!scenes) return { ...base, status: "error", text: "", activity: "AI trả về sai định dạng danh sách video. Nhấn Thử lại hoặc nhắn để yêu cầu lại." };
      return { ...base, status: "done", scenes, text: formatScenes(scenes) };
    }
    return { ...base, status: "done" };
  }
  if (poll.status === "cancelled") return { ...base, status: "cancelled" };
  if (poll.status === "error") return { ...base, status: "error", text: poll.text, activity: poll.error };
  return { ...base, status: "thinking" };
}

function ThinkingProgress({ message, onStop }: { message: ChatMessage; onStop: () => void }) {
  const steps = ["Gửi yêu cầu", "Suy nghĩ", "Viết trả lời"];
  const current = message.phase === "writing" ? 2 : message.phase === "thinking" ? 1 : 0;
  return (
    <div className="thinking" role="status" aria-live="polite">
      <div className="thinking-head">
        <span className="thinking-spinner" aria-hidden="true" />
        <strong>{current === 2 ? "Đang viết trả lời" : "Đang suy nghĩ"}…</strong>
        <span className="thinking-time">{seconds(message.elapsedMs)}</span>
        <button type="button" className="thinking-stop" onClick={onStop}>Dừng</button>
      </div>
      <ol className="thinking-steps">
        {steps.map((label, index) => <li key={label} className={index < current ? "done" : index === current ? "active" : ""}><span aria-hidden="true">{index < current ? "✓" : index === current ? "●" : "○"}</span>{label}</li>)}
      </ol>
      {message.activity ? <p className="thinking-activity" title={message.activity}>{message.activity}</p> : null}
    </div>
  );
}

interface FormatValue { ratio: AspectRatio; type: VideoType; duration: number; audience: string; style: string }

function FormatPicker({ value, onChange, onConfirm }: { value: FormatValue; onChange: (value: FormatValue) => void; onConfirm: () => void }) {
  return (
    <div className="format-picker">
      <div className="format-group"><span>Khung hình</span><div className="chip-row">{RATIOS.map((ratio) => <button key={ratio} type="button" className={"chip" + (value.ratio === ratio ? " active" : "")} onClick={() => onChange({ ...value, ratio })}>{ratio}</button>)}</div></div>
      <div className="format-group"><span>Loại video</span><div className="chip-row">{(Object.keys(VIDEO_TYPE_LABELS) as VideoType[]).map((type) => <button key={type} type="button" className={"chip" + (value.type === type ? " active" : "")} onClick={() => onChange({ ...value, type })}>{VIDEO_TYPE_LABELS[type]}</button>)}</div></div>
      <div className="format-group"><span>Thời lượng</span><div className="chip-row">{DURATIONS.map((duration) => <button key={duration} type="button" className={"chip" + (value.duration === duration ? " active" : "")} onClick={() => onChange({ ...value, duration })}>{duration}s</button>)}</div></div>
      <label className="format-group"><span>Người xem (tùy chọn)</span><input value={value.audience} maxLength={120} onChange={(event) => onChange({ ...value, audience: event.currentTarget.value })} placeholder="Ví dụ: người trẻ 18–30 tuổi" /></label>
      <label className="format-group"><span>Phong cách (tùy chọn)</span><input value={value.style} maxLength={120} onChange={(event) => onChange({ ...value, style: event.currentTarget.value })} placeholder="Ví dụ: hoạt hình 3D ấm áp" /></label>
      <button type="button" className="bubble-action" onClick={onConfirm}>Xác nhận và tạo kịch bản</button>
    </div>
  );
}

function ImagePicker({ assets, configured, busyRole, error, onPick, onGenerate }: { assets: ReferenceAsset[]; configured: boolean; busyRole: ReferenceRole | null; error: string | null; onPick: (role: ReferenceRole, files: FileList | null) => void; onGenerate: (role: ReferenceRole) => void }) {
  const rows: { role: ReferenceRole; label: string }[] = [{ role: "character", label: "Ảnh nhân vật" }, { role: "setting", label: "Ảnh bối cảnh" }];
  const [confirm, setConfirm] = useState<ReferenceRole | null>(null);
  return (
    <div className="format-picker">
      {rows.map((row) => (
        <div className="format-group" key={row.role}>
          <span>{row.label} · {assets.filter((asset) => asset.role === row.role).length} ảnh</span>
          {busyRole === row.role ? <p className="scene-busy"><span className="thinking-spinner" aria-hidden="true" /> Đang tạo ảnh…</p> : confirm === row.role ? (
            <div className="scene-confirm"><span>Tính phí theo bảng giá nhà cung cấp ảnh (OpenAI hoặc Google) và gửi mô tả {row.role === "character" ? "nhân vật" : "bối cảnh"} cho Google. Tạo 1 ảnh?</span><div className="draft-actions"><button type="button" className="bubble-action" onClick={() => { setConfirm(null); onGenerate(row.role); }}>Xác nhận tạo</button><button type="button" className="bubble-ghost" onClick={() => setConfirm(null)}>Hủy</button></div></div>
          ) : (
            <div className="draft-actions">
              <label className="bubble-ghost image-add">+ Thêm ảnh<input type="file" accept="image/*" multiple onChange={(event) => { onPick(row.role, event.currentTarget.files); event.currentTarget.value = ""; }} /></label>
              <button type="button" className="bubble-ghost" disabled={!configured || !!busyRole} title={configured ? undefined : "Cần key ChatGPT hoặc Google trong Kết nối AI"} onClick={() => setConfirm(row.role)}>Tạo bằng AI</button>
            </div>
          )}
        </div>
      ))}
      {!configured ? <small className="scene-note">Tạo ảnh bằng AI cần key ChatGPT hoặc Google: nhập trong Kết nối AI.</small> : null}
      {error ? <p className="scene-error" role="alert">{error}</p> : null}
    </div>
  );
}

export function AIChatPanel({ project, onUpdate, onOpenConnect }: {
  project: VideoProject;
  onUpdate: (changes: Partial<VideoProject>) => Promise<void>;
  onOpenConnect: () => void;
}) {
  const ai = useAi();
  const start = useRef(initial(project)).current;
  const [messages, setMessages] = useState<ChatMessage[]>(start.messages);
  const [stage, setStage] = useState<Stage>(start.stage);
  const [prompt, setPrompt] = useState("");
  const [validation, setValidation] = useState<string | null>(null);
  const [format, setFormat] = useState<FormatValue>({ ratio: project.aspectRatio, type: project.videoType ?? "story", duration: project.durationSeconds ?? 60, audience: project.audience ?? "", style: project.style ?? "" });
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [providers, setProviders] = useState<GenProviders>({ google: false, openai: false });
  const genReady = imageProvider(providers) !== null;
  const [genBusy, setGenBusy] = useState<ReferenceRole | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const googleRequest = useRef<AbortController | null>(null);
  const activeRequestId = messages.find((message) => message.status === "thinking")?.requestId;
  const option = modelOption(ai.model);
  const ready = isModelReady(ai.providers, option);

  useEffect(() => { void refreshProviders(); void genProviders().then(setProviders); }, []);
  useEffect(() => { void genProviders().then(setProviders); }, [ai.secretSources]);
  useEffect(() => { conversations.set(project.id, { messages, stage }); }, [project.id, messages, stage]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages]);

  useEffect(() => {
    if (!activeRequestId || activeRequestId.startsWith("google-web-")) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const poll = await pollChat(activeRequestId);
        if (!alive) return;
        setMessages((current) => current.map((message) => message.requestId === activeRequestId ? applyPoll(message, poll) : message));
        if (poll.status === "running") timer = window.setTimeout(tick, 350);
      } catch {
        if (!alive) return;
        setMessages((current) => current.map((message) => message.requestId === activeRequestId ? { ...message, status: "error", activity: "Mất kết nối với tiến trình AI." } : message));
      }
    };
    void tick();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [activeRequestId]);

  const add = (...added: ChatMessage[]) => setMessages((current) => [...current, ...added]);
  const say = (text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: newId(), role: "assistant", status: "done", text, ...extra });
  const userSays = (text: string): ChatMessage => ({ id: newId(), role: "user", status: "done", text });

  /** Gửi một yêu cầu tới AI và thêm bong bóng trả lời đang chạy. */
  async function ask(text: string, extra: Partial<ChatMessage> = {}, lead: ChatMessage[] = []) {
    const key = getBrowserGoogleKey();
    if (key && !ready) {
      const requestId = `google-web-${newId()}`;
      const bubble: ChatMessage = { id: newId(), role: "assistant", text: "", status: "thinking", requestId, phase: "starting", elapsedMs: 0, modelLabel: "Gemini", ...extra };
      const controller = new AbortController();
      googleRequest.current = controller;
      add(...lead, bubble);
      try {
        const answer = await googleChat(key, text, controller.signal);
        setMessages((current) => current.map((item) => item.id !== bubble.id ? item : extra.draftStage === "split" ? (() => { const scenes = parseScenes(answer); return scenes ? { ...item, status: "done", scenes, text: formatScenes(scenes) } : { ...item, status: "error", activity: "AI trả về sai định dạng danh sách video." }; })() : { ...item, status: "done", text: answer }));
      } catch (error) {
        setMessages((current) => current.map((item) => item.id !== bubble.id ? item : { ...item, status: controller.signal.aborted ? "cancelled" : "error", activity: error instanceof Error ? error.message : "Không kết nối được Google." }));
      } finally { if (googleRequest.current === controller) googleRequest.current = null; }
      return;
    }
    if (!ready || !option) {
      add(...lead, say("Chưa kết nối AI nên mình chưa trả lời được. Hãy nhập API key Claude hoặc ChatGPT trong mục Kết nối AI.", { connectAction: true }));
      return;
    }
    const requestId = newId();
    const bubble: ChatMessage = { id: newId(), role: "assistant", text: "", status: "thinking", requestId, phase: "starting", elapsedMs: 0, modelLabel: option.label, ...extra };
    add(...lead, bubble);
    try {
      await startChat(requestId, option, ai.effort, text);
    } catch (error: unknown) {
      const reason = typeof error === "string" ? error : "Không gửi được yêu cầu tới AI.";
      setMessages((current) => current.map((message) => message.id === bubble.id ? { ...message, status: "error", activity: reason } : message));
    }
  }

  const latestDraft = (target: DraftStage) => [...messages].reverse().find((message) => message.draftStage === target && message.status === "done" && message.text.trim());

  function generate(target: DraftStage, projectView: VideoProject, lead: ChatMessage[] = [], previous?: string, feedback?: string) {
    const notes: Record<DraftStage, string> = { script: "Mình đang viết kịch bản chi tiết…", characters: "Mình đang tạo nhân vật…", setting: "Mình đang tạo bối cảnh…", split: "Mình đang chia kịch bản thành các video cần tạo…" };
    return ask(draftPrompt(target, projectView, previous, feedback), { draftStage: target }, [...lead, ...(previous ? [] : [say(notes[target])])]);
  }

  async function confirmFormat() {
    const changes: Partial<VideoProject> = { aspectRatio: format.ratio, videoType: format.type, durationSeconds: format.duration, audience: format.audience.trim() || undefined, style: format.style.trim() || undefined };
    await onUpdate(changes);
    setStage("script");
    setMessages((current) => current.map((message) => message.format ? { ...message, format: false, text: `Khung ${format.ratio} · ${VIDEO_TYPE_LABELS[format.type]} · ${format.duration}s${format.audience.trim() ? ` · Người xem: ${format.audience.trim()}` : ""}${format.style.trim() ? ` · Phong cách: ${format.style.trim()}` : ""}` } : message));
    void generate("script", { ...project, ...changes }, [userSays("Đã chốt khung hình và thời lượng.")]);
  }

  async function confirmDraft(target: DraftStage, text: string, scenes?: SceneClip[]) {
    setEditing(null);
    if (target === "script") {
      await onUpdate({ script: text });
      setStage("characters");
      add(userSays("Đồng ý kịch bản."), say("Video có nhân vật cần tạo không?", { choices: [{ id: "make-characters", label: "Tạo nhân vật", primary: true }, { id: "skip-characters", label: "Bỏ qua" }] }));
    } else if (target === "characters") {
      await onUpdate({ characterDescription: text });
      setStage("setting");
      add(userSays("Đồng ý nhân vật."), say("Tiếp theo là bối cảnh. Bạn muốn mình tạo không?", { choices: [{ id: "make-setting", label: "Tạo bối cảnh", primary: true }, { id: "skip-setting", label: "Bỏ qua" }] }));
    } else if (target === "setting") {
      const updated = { ...project, settingDescription: text };
      await onUpdate({ settingDescription: text });
      setStage("split");
      void generate("split", updated, [userSays("Đồng ý bối cảnh.")]);
    } else if (scenes) {
      await onUpdate({ scenes });
      setStage("images");
      add(userSays("Đồng ý danh sách video."), say(`Đã đưa ${scenes.length} video vào Media và timeline. Bước cuối: thêm ảnh mẫu nhân vật và bối cảnh để giữ hình ảnh đồng nhất khi tạo video (tùy chọn).`, { images: true, choices: [{ id: "images-done", label: "Xác nhận, hoàn tất", primary: true }, { id: "images-skip", label: "Bỏ qua" }] }));
    }
  }

  function onChoice(id: string) {
    setMessages((current) => current.map((message) => message.choices ? { ...message, choices: undefined } : message));
    if (id === "confirm-brief") { setStage("format"); add(userSays("Đồng ý yêu cầu."), say("Chọn khung hình, loại video và thời lượng cần tạo nhé:", { format: true })); }
    else if (id === "images-done" || id === "images-skip") {
      setStage("done");
      setMessages((current) => current.map((message) => message.images ? { ...message, images: false } : message));
      add(userSays(id === "images-done" ? "Xác nhận ảnh mẫu." : "Bỏ qua ảnh mẫu."), say("Hoàn tất chuẩn bị. Kịch bản, nhân vật, bối cảnh, ảnh mẫu và danh sách video đã nằm trong project. Bạn có thể nhắn thêm nếu muốn chỉnh."));
    }
    else if (id === "edit-brief") { add(userSays("Nhập lại yêu cầu."), say("Bạn nhập lại yêu cầu video nhé.")); }
    else if (id === "make-characters") { void generate("characters", project, [userSays("Tạo nhân vật.")]); }
    else if (id === "skip-characters") { setStage("setting"); add(userSays("Bỏ qua nhân vật."), say("Tiếp theo là bối cảnh. Bạn muốn mình tạo không?", { choices: [{ id: "make-setting", label: "Tạo bối cảnh", primary: true }, { id: "skip-setting", label: "Bỏ qua" }] })); }
    else if (id === "make-setting") { void generate("setting", project, [userSays("Tạo bối cảnh.")]); }
    else if (id === "skip-setting") { setStage("split"); void generate("split", project, [userSays("Bỏ qua bối cảnh.")]); }
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = prompt.trim();
    if (!text || activeRequestId) return;
    setValidation(null);
    setPrompt("");
    const message = userSays(text);

    if (stage === "brief") {
      const firstLine = text.split(/\r?\n/)[0]?.trim() ?? "";
      const changes: Partial<VideoProject> = { brief: text };
      const ratio = text.match(/\b(16:9|9:16|1:1)\b/)?.[1] as AspectRatio | undefined;
      const duration = Number(text.match(/(?:thời lượng\s*)?(\d+)\s*(?:giây|seconds?)/i)?.[1]);
      setFormat((current) => ({ ...current, ratio: ratio ?? current.ratio, duration: DURATIONS.includes(duration) ? duration : current.duration }));
      if (project.title === "Project video mới" && firstLine) changes.title = firstLine.length > 42 ? firstLine.slice(0, 39) + "…" : firstLine;
      await onUpdate(changes);
      setMessages((current) => current.map((item) => item.choices ? { ...item, choices: undefined } : item));
      add(message, say("Mình đã ghi nhận yêu cầu trên. Bạn xác nhận để chuyển sang chọn khung hình chứ?", { choices: [{ id: "confirm-brief", label: "Đồng ý", primary: true }, { id: "edit-brief", label: "Nhập lại yêu cầu" }] }));
      return;
    }
    if (stage === "format") {
      add(message, say("Hãy chọn khung hình, loại và thời lượng ở khối phía trên rồi nhấn Xác nhận."));
      return;
    }
    if (stage === "done" || stage === "images") {
      void ask(freeChatPrompt(project, [...messages, message]), {}, [message]);
      return;
    }
    const target = stage as DraftStage | "characters";
    const draft = latestDraft(target as DraftStage);
    if (draft) { void generate(target as DraftStage, project, [message], draft.text, text); return; }
    if (stage === "script") { void generate("script", project, [message], undefined, text); return; }
    add(message, say("Hãy chọn một trong các nút ở trên để tiếp tục, hoặc nhắn nếu muốn đổi yêu cầu."));
  }

  async function addRoleImages(role: ReferenceRole, files: FileList | null) {
    const images = Array.from(files ?? []).filter((file) => file.type.startsWith("image/"));
    if (!images.length) { setValidation("Chỉ nhận tệp ảnh."); return; }
    const additions: ReferenceAsset[] = images.map((file) => ({ id: newId(), name: file.name, type: file.type, role, data: file }));
    try { await onUpdate({ referenceAssets: [...(project.referenceAssets ?? []), ...additions] }); }
    catch { setValidation("Không lưu được ảnh vào project."); }
  }

  async function genRoleImage(role: ReferenceRole) {
    if (genBusy) return;
    setGenBusy(role);
    setGenError(null);
    const description = role === "character" ? project.characterDescription : project.settingDescription;
    const prompt = `Ảnh tham chiếu ${role === "character" ? "nhân vật" : "bối cảnh"} cho video${project.style ? `, phong cách ${project.style}` : ""}. ${(description ?? project.brief ?? "").slice(0, 1500)}`;
    try {
      const blob = await generateMedia({ kind: "image", prompt, aspectRatio: project.aspectRatio, provider: imageProvider(providers) ?? "google" });
      const asset: ReferenceAsset = { id: newId(), name: `ai-${role}-${Date.now()}.jpg`, type: blob.type || "image/jpeg", role, data: blob };
      await onUpdate({ referenceAssets: [...(project.referenceAssets ?? []), asset] });
    } catch (error: unknown) {
      setGenError(error instanceof Error ? error.message : "Tạo ảnh không thành công.");
    } finally {
      setGenBusy(null);
    }
  }

  async function stop() {
    if (!activeRequestId) return;
    if (activeRequestId.startsWith("google-web-")) { googleRequest.current?.abort(); return; }
    try { await cancelChat(activeRequestId); } catch { /* đã kết thúc */ }
  }

  function retry(message: ChatMessage) {
    if (!message.draftStage) return;
    setMessages((current) => current.filter((item) => item.id !== message.id));
    void generate(message.draftStage, project);
  }

  async function attach(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    const text = list.find((file) => file.name.toLowerCase().endsWith(".txt"));
    const images = list.filter((file) => file.type.startsWith("image/"));
    if (!text && !images.length) { setValidation("Chỉ nhận tệp .txt (tối đa 5 MB) hoặc ảnh."); return; }
    if (text) {
      if (text.size > 5 * 1024 * 1024) setValidation("Tệp .txt tối đa 5 MB.");
      else { try { setPrompt((await text.text()).slice(0, 12000)); } catch { setValidation("Không đọc được tệp TXT."); } }
    }
    if (images.length) {
      const additions: ReferenceAsset[] = images.map((file) => ({ id: newId(), name: file.name, type: file.type, role: "setting", data: file }));
      try {
        await onUpdate({ referenceAssets: [...(project.referenceAssets ?? []), ...additions] });
        add(userSays(`Đã đính kèm ${images.length} ảnh tham chiếu: ${images.map((file) => file.name).join(", ")}.`));
      } catch { setValidation("Không lưu được ảnh tham chiếu vào project."); }
    }
  }

  const lastMessage = messages[messages.length - 1];

  return (
    <aside className="ai-chat-panel" aria-label="Chat AI của project">
      <div className="chat-transcript">
        {messages.map((message) => {
          const isCurrentDraft = !!message.draftStage && message.draftStage === stage && message.status === "done" && message === lastMessage && !activeRequestId;
          return (
            <div key={message.id} className={"chat-row " + message.role}>
              {message.role === "assistant" ? <span className="chat-avatar" aria-hidden="true">✦</span> : null}
              <div className="chat-col">
                {message.status === "thinking" ? <ThinkingProgress message={message} onStop={() => { void stop(); }} /> : null}
                {message.role === "assistant" && message.status === "done" && message.thinkingMs !== undefined ? <div className="thought-note">Đã suy nghĩ {seconds(message.thinkingMs)}{message.modelLabel ? ` · ${message.modelLabel}` : ""}</div> : null}
                {message.draftStage && message.status === "done" ? <div className="draft-label">Bản nháp {DRAFT_LABELS[message.draftStage]}</div> : null}
                {editing?.id === message.id ? (
                  <div className="draft-editor">
                    <textarea value={editing.text} onChange={(event) => setEditing({ id: message.id, text: event.currentTarget.value })} rows={10} />
                    <div className="draft-actions">
                      <button type="button" className="bubble-action" onClick={() => { setMessages((current) => current.map((item) => item.id === message.id ? { ...item, text: editing.text } : item)); setEditing(null); }}>Lưu chỉnh sửa</button>
                      <button type="button" className="bubble-ghost" onClick={() => setEditing(null)}>Hủy</button>
                    </div>
                  </div>
                ) : message.text || message.status === "error" || message.status === "cancelled" || message.connectAction || message.format ? (
                  <div className={"chat-bubble" + (message.status === "error" ? " is-error" : "") + (message.status === "thinking" ? " streaming" : "")}>
                    {message.status === "error" ? <strong className="bubble-error-title">AI chưa trả lời được</strong> : null}
                    {message.text ? <span className="bubble-text">{message.text}</span> : null}
                    {message.status === "error" && message.activity ? <span className="bubble-text">{message.activity}</span> : null}
                    {message.status === "error" && message.draftStage ? <button type="button" className="bubble-action" onClick={() => retry(message)}>Thử lại</button> : null}
                    {message.status === "cancelled" ? <span className="bubble-text muted">{message.text ? "\n" : ""}Đã dừng.</span> : null}
                    {message.connectAction ? <button type="button" className="bubble-action" onClick={onOpenConnect}>Kết nối AI</button> : null}
                    {message.images && stage === "images" ? <ImagePicker assets={project.referenceAssets ?? []} configured={genReady} busyRole={genBusy} error={genError} onPick={(role, files) => { void addRoleImages(role, files); }} onGenerate={(role) => { void genRoleImage(role); }} /> : null}
                    {message.format && stage === "format" ? <FormatPicker value={format} onChange={setFormat} onConfirm={() => { void confirmFormat(); }} /> : null}
                  </div>
                ) : null}
                {message.choices ? <div className="draft-actions">{message.choices.map((choice) => <button key={choice.id} type="button" className={choice.primary ? "bubble-action" : "bubble-ghost"} onClick={() => onChoice(choice.id)}>{choice.label}</button>)}</div> : null}
                {isCurrentDraft && !editing ? (
                  <div className="draft-actions">
                    <button type="button" className="bubble-action" onClick={() => { void confirmDraft(message.draftStage as DraftStage, message.text, message.scenes); }}>{message.draftStage === "split" ? "Đưa vào Media" : "Đồng ý"}</button>
                    {message.draftStage !== "split" ? <button type="button" className="bubble-ghost" onClick={() => setEditing({ id: message.id, text: message.text })}>Chỉnh sửa</button> : null}
                    <span className="draft-hint">hoặc nhắn yêu cầu sửa bên dưới</span>
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <form className="chat-composer" onSubmit={(event) => { void send(event); }} noValidate>
        <div className="composer-box">
          <label className="sr-only" htmlFor="chat-prompt">Nhắn tin cho Chat AI</label>
          <textarea id="chat-prompt" className="chat-prompt" value={prompt} onChange={(event) => { setPrompt(event.currentTarget.value); setValidation(null); }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} placeholder={stage === "brief" ? "Nhập yêu cầu video của bạn…" : "Nhắn tin cho Chat AI…"} rows={2} maxLength={12000} />
          <div className="composer-toolbar">
            <label className="composer-icon" title="Đính kèm ảnh tham chiếu hoặc brief .txt"><span aria-hidden="true">+</span><input type="file" multiple accept=".txt,text/plain,image/*" aria-label="Đính kèm tệp" onChange={(event) => { void attach(event.currentTarget.files); event.currentTarget.value = ""; }} /></label>
            <ModelPicker onConnect={onOpenConnect} />
            <span className="composer-spacer" />
            {activeRequestId ? (
              <button className="composer-send is-stop" type="button" onClick={() => { void stop(); }} aria-label="Dừng" title="Dừng"><span aria-hidden="true">■</span></button>
            ) : (
              <button className="composer-send" type="submit" disabled={!prompt.trim()} aria-label="Gửi" title="Gửi (Enter)"><Icon name="send" /></button>
            )}
          </div>
        </div>
        {validation ? <p className="composer-error" role="alert">{validation}</p> : null}
      </form>
    </aside>
  );
}
