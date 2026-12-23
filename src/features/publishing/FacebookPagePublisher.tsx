import { invoke, isTauri } from "@tauri-apps/api/core";
import { useState } from "react";

export function FacebookPagePublisher({ message }: { message: string }) {
  const [pageId, setPageId] = useState("");
  const [token, setToken] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function publish() {
    if (!window.confirm("Đăng nội dung hiện tại lên Facebook Page này?")) return;
    setBusy(true); setStatus("");
    try {
      const id = await invoke<string>("facebook_publish_page", { pageId, token, message });
      setToken(""); setStatus(`Facebook đã nhận bài đăng: ${id}`);
    } catch (error) { setStatus(String(error)); }
    finally { setBusy(false); }
  }
  return <section aria-label="Đăng Facebook Page"><h2>Đăng lên Facebook Page</h2>
    <p>Chỉ hỗ trợ bài viết văn bản trên Page. Cần Page access token có quyền đăng; token chỉ dùng cho lần này.</p>
    <label>ID Page <input value={pageId} onChange={e => setPageId(e.target.value)} inputMode="numeric" /></label>{" "}
    <label>Page access token <input type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} /></label>{" "}
    <button type="button" disabled={!isTauri() || busy || !message.trim() || !pageId.trim() || !token.trim()} onClick={() => void publish()}>{busy ? "Đang gửi…" : "Đăng lên Page"}</button>
    {!isTauri() && <p>Đăng qua API yêu cầu ứng dụng desktop.</p>}
    <p role="status">{status}</p><p>Facebook cá nhân: sao chép nội dung và mở Facebook để đăng thủ công.</p>
  </section>;
}
