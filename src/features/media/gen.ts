import { invoke, isTauri } from "@tauri-apps/api/core";
import { getBrowserGoogleKey } from "@/features/ai/aiCli";
import type { AspectRatio, ReferenceAsset } from "@/project";

interface GenPoll {
  status: "running" | "done" | "error";
  error: string | null;
  mimeType: string | null;
  data: string | null;
  elapsedMs: number;
}

export interface GenProviders { google: boolean; openai: boolean }

export async function genProviders(): Promise<GenProviders> {
  if (!isTauri()) return { google: !!getBrowserGoogleKey(), openai: false };
  try { return await invoke<GenProviders>("media_gen_providers"); } catch { return { google: false, openai: false }; }
}

/** Ảnh dùng OpenAI nếu có OPENAI_API_KEY, không thì Google; video chỉ có Google. */
export function imageProvider(providers: GenProviders): "openai" | "google" | null {
  return providers.openai ? "openai" : providers.google ? "google" : null;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function base64ToBlob(data: string, mime: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Video chỉ hỗ trợ 9:16 và 16:9; khung vuông được đổi sang 16:9. */
export function videoRatio(ratio: AspectRatio): "9:16" | "16:9" {
  return ratio === "9:16" ? "9:16" : "16:9";
}

/** Chọn tối đa 3 ảnh tham chiếu (nhân vật trước, rồi bối cảnh), chỉ PNG/JPEG/WEBP. */
export function pickRefs(assets: ReferenceAsset[]): ReferenceAsset[] {
  const ok = assets.filter((asset) => ["image/png", "image/jpeg", "image/webp"].includes(asset.type));
  return [...ok.filter((asset) => asset.role === "character"), ...ok.filter((asset) => asset.role !== "character")].slice(0, 3);
}

export async function generateMedia(options: { provider?: "openai" | "google"; kind: "image" | "video"; prompt: string; aspectRatio: string; durationSeconds?: number; refs?: ReferenceAsset[] }): Promise<Blob> {
  if (!isTauri()) return generateBrowserMedia(options);
  const requestId = crypto.randomUUID();
  const refs = await Promise.all((options.provider === "openai" ? [] : options.refs ?? []).map(async (asset) => ({ mimeType: asset.type, data: await blobToBase64(asset.data) })));
  try {
    await invoke("media_gen_start", { requestId, kind: options.kind, prompt: options.prompt, aspectRatio: options.aspectRatio, durationSeconds: options.durationSeconds ?? null, refs, provider: options.provider ?? "google" });
  } catch (error: unknown) {
    throw new Error(typeof error === "string" ? error : "Không gửi được yêu cầu tạo.");
  }
  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const poll = await invoke<GenPoll>("media_gen_poll", { requestId });
    if (poll.status === "error") throw new Error(poll.error ?? "Tạo không thành công.");
    if (poll.status === "done" && poll.data) return base64ToBlob(poll.data, poll.mimeType ?? (options.kind === "video" ? "video/mp4" : "image/jpeg"));
  }
  throw new Error("Quá thời gian chờ Google trả kết quả.");
}

async function generateBrowserMedia(options: { provider?: "openai" | "google"; kind: "image" | "video"; prompt: string; aspectRatio: string; durationSeconds?: number; refs?: ReferenceAsset[] }): Promise<Blob> {
  const key = getBrowserGoogleKey();
  if (!key || options.provider === "openai") throw new Error("Hãy nhập key Google trong Kết nối AI.");
  const refs = await Promise.all((options.refs ?? []).map(async (asset) => ({ type: "image", mime_type: asset.type, data: await blobToBase64(asset.data) })));
  const input = refs.length ? [...refs, { type: "text", text: options.prompt }] : options.prompt;
  const responseFormat = options.kind === "video"
    ? { type: "video", aspect_ratio: options.aspectRatio, resolution: "720p", duration: `${Math.max(3, Math.min(15, options.durationSeconds ?? 6))}s` }
    : { type: "image", aspect_ratio: options.aspectRatio, image_size: "1K", mime_type: "image/jpeg" };
  let response: Response;
  try {
    response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", { method: "POST", redirect: "error", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify({ model: options.kind === "video" ? "gemini-omni-1.2-flash" : "gemini-nano-banana-3", input, response_format: responseFormat }) });
  } catch { throw new Error("Không kết nối được Google từ trình duyệt. Kiểm tra mạng hoặc thử ứng dụng desktop."); }
  if (!response.ok) throw new Error(`Google từ chối yêu cầu (HTTP ${response.status}). Kiểm tra key, quyền model và thanh toán API.`);
  const value: unknown = await response.json();
  function findMedia(item: unknown): { data?: string; uri?: string; mime_type?: string } | null {
    if (!item || typeof item !== "object") return null;
    if (Array.isArray(item)) { for (const child of item) { const found = findMedia(child); if (found) return found; } return null; }
    const record = item as Record<string, unknown>;
    if (record.type === options.kind && (typeof record.data === "string" || typeof record.uri === "string")) return { data: typeof record.data === "string" ? record.data : undefined, uri: typeof record.uri === "string" ? record.uri : undefined, mime_type: typeof record.mime_type === "string" ? record.mime_type : undefined };
    for (const child of Object.values(record)) { const found = findMedia(child); if (found) return found; }
    return null;
  }
  const media = findMedia(value);
  if (media?.data) return base64ToBlob(media.data, media.mime_type ?? (options.kind === "video" ? "video/mp4" : "image/jpeg"));
  if (media?.uri) {
    const url = new URL(media.uri);
    if (url.protocol !== "https:" || url.host !== "generativelanguage.googleapis.com") throw new Error("Google trả liên kết không hợp lệ.");
    url.searchParams.set("alt", "media");
    const file = await fetch(url, { headers: { "x-goog-api-key": key }, redirect: "error" });
    if (!file.ok) throw new Error(`Không tải được tệp từ Google (HTTP ${file.status}).`);
    return file.blob();
  }
  throw new Error("Google không trả nội dung tạo ra.");
}
