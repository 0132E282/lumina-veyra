import { useState, type MouseEvent } from "react";
import { FacebookPagePublisher } from "@/features/publishing/FacebookPagePublisher";
import { Select } from "@/components/Select";
import { useAgentContext } from "@/features/agent/agent-context";

type Destination = "profile" | "group" | "page" | "linkedin";
type Draft = { id: string; text: string; destination: Destination; status: string };
const destinations: { id: Destination; title: string; icon: string; description: string }[] = [
  { id: "profile", title: "Facebook cá nhân", icon: "f", description: "Chuẩn bị nội dung để đăng trên trang cá nhân." },
  { id: "group", title: "Nhóm Facebook", icon: "f", description: "Chuẩn bị nội dung để đăng trong nhóm." },
  { id: "page", title: "Facebook Page", icon: "f", description: "Đăng bài văn bản qua API của Page." },
  { id: "linkedin", title: "LinkedIn", icon: "in", description: "Chuẩn bị nội dung để đăng trên LinkedIn." },
];
const newDraft = (): Draft => ({ id: crypto.randomUUID(), text: "", destination: "profile", status: "Bản nháp" });
export function PublishingWorkspace({ onOpenService }: { onOpenService: (event: MouseEvent<HTMLAnchorElement>, service: string) => void }) {
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft()]);
  const update = (id: string, changes: Partial<Draft>) => setDrafts(items => items.map(item => item.id === id ? { ...item, ...changes } : item));
  // Agent nhận nơi đăng và nội dung các bài đang soạn trong phiên; chỉ chèn/thay khi người dùng bấm nút.
  const [focusId, setFocusId] = useState<string>("");
  const target = drafts.find(item => item.id === focusId) ?? drafts[0];
  useAgentContext({
    id: "content:drafts", title: "Nội dung · Bài đăng", scope: "content",
    quickPrompts: ["Viết lại hấp dẫn hơn", "Rút gọn", "Dịch sang tiếng Anh", "Gợi ý hashtag"],
    summary: () => drafts.map((item, index) => `Bài ${index + 1} (${destinations.find(d => d.id === item.destination)?.title}):\n${item.text.trim() || "(trống)"}`).join("\n\n"),
    actions: target ? [
      { label: `Thay nội dung Bài ${drafts.indexOf(target) + 1}`, run: text => update(target.id, { text, status: "Bản nháp" }) },
      { label: `Thêm vào cuối Bài ${drafts.indexOf(target) + 1}`, run: text => update(target.id, { text: target.text ? `${target.text}\n\n${text}` : text, status: "Bản nháp" }) },
    ] : [],
  });
  async function copy(draft: Draft) {
    try { await navigator.clipboard.writeText(draft.text); update(draft.id, { status: "Đã sao chép — chưa xác nhận đăng" }); }
    catch { update(draft.id, { status: "Không sao chép được; hãy sao chép thủ công" }); }
  }
  return <main className="projects-page publishing-workspace">
    <header><div className="eyebrow">NỘI DUNG</div><h1>Chuẩn bị bài đăng</h1><p>Soạn nhiều bài và chọn nơi đăng cho từng bài.</p></header>
    <div className="publishing-destinations">{destinations.map(destination => <article className="publishing-destination" key={destination.id}><div className="publishing-destination-heading"><span className="publishing-icon">{destination.icon}</span><strong>{destination.title}</strong></div><p>{destination.description}</p></article>)}</div>
    <div className="publishing-heading"><h2>Bản nháp</h2><button className="button" type="button" onClick={() => setDrafts(items => [...items, newDraft()])}>+ Thêm bài</button></div>
    <p>Bản nháp chỉ được giữ trong phiên. Bài cá nhân và nhóm cần được đăng thủ công trên Facebook.</p>
    {drafts.map((draft, index) => <article className="publishing-draft" key={draft.id} onFocusCapture={() => setFocusId(draft.id)}><div className="publishing-heading"><h3>Bài {index + 1}</h3><button type="button" className="button" disabled={drafts.length === 1} onClick={() => setDrafts(items => items.filter(item => item.id !== draft.id))}>Xóa bài</button></div>
      <label>Đăng đến <Select className="ui-select-inline" value={draft.destination} onChange={event => update(draft.id, { destination: event.target.value as Destination, status: "Bản nháp" })}>{destinations.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</Select></label>
      <label>Nội dung<textarea className="post-textarea" value={draft.text} onChange={event => update(draft.id, { text: event.target.value, status: "Bản nháp" })} placeholder="Viết nội dung của bạn…" /></label>
      <div className="post-actions"><button className="button" type="button" disabled={!draft.text.trim()} onClick={() => void copy(draft)}>Sao chép nội dung</button>{draft.destination !== "page" && <a className="button" href={draft.destination === "linkedin" ? "https://www.linkedin.com/feed/" : draft.destination === "group" ? "https://www.facebook.com/groups/" : "https://www.facebook.com/"} target="_blank" rel="noreferrer" onClick={event => onOpenService(event, draft.destination === "linkedin" ? "linkedin" : draft.destination === "group" ? "facebook_groups" : "facebook")}>Mở {draft.destination === "linkedin" ? "LinkedIn" : "Facebook"} ↗</a>}</div>
      <p role="status">{draft.status}</p>{draft.destination === "page" && <FacebookPagePublisher message={draft.text} />}
    </article>)}
  </main>;
}
