import { appConfig } from '../../shared/config.ts';
import { getBrowserGoogleKey } from '@/features/ai/aiCli';
import { requestLuminaCli } from '@/shared/luminaCli';
import type { AspectRatio, ReferenceAsset } from '@/project';
import type { JsonValue } from '@/shared/json';
import { isTauri } from '@tauri-apps/api/core';

interface GenPoll {
  status: 'running' | 'done' | 'error';
  error: string | null;
  mimeType: string | null;
  data: string | null;
  elapsedMs: number;
}

export interface GenProviders {
  google: boolean;
  openai: boolean;
}

export async function genProviders(): Promise<GenProviders> {
  if (!isTauri()) return { google: !!getBrowserGoogleKey(), openai: false };
  try {
    return await requestLuminaCli<GenProviders>('media_gen_providers', {});
  } catch {
    return { google: false, openai: false };
  }
}

/** Ảnh dùng OpenAI nếu có OPENAI_API_KEY, không thì Google; video chỉ có Google. */
export function imageProvider(providers: GenProviders): 'openai' | 'google' | null {
  return providers.openai ? 'openai' : providers.google ? 'google' : null;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

function base64ToBlob(data: string, mime: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

/** Video API chỉ hỗ trợ 9:16 và 16:9; khung dọc (4:5) đổi sang 9:16, còn lại sang 16:9. */
export function videoRatio(ratio: AspectRatio): '9:16' | '16:9' {
  return ratio === '9:16' || ratio === '4:5' ? '9:16' : '16:9';
}

/** Chọn tối đa 3 ảnh tham chiếu (nhân vật trước, rồi bối cảnh), chỉ PNG/JPEG/WEBP. */
export function pickRefs(assets: ReferenceAsset[]): ReferenceAsset[] {
  const ok = assets.filter((asset) => ['image/png', 'image/jpeg', 'image/webp'].includes(asset.type));
  return [
    ...ok.filter((asset) => asset.role === 'character'),
    ...ok.filter((asset) => asset.role !== 'character'),
  ].slice(0, 3);
}

type MediaOptions = {
  provider?: 'openai' | 'google';
  kind: 'image' | 'video';
  prompt: string;
  aspectRatio: string;
  durationSeconds?: number;
  refs?: ReferenceAsset[];
};

const MEDIA_FORMATS = {
  video: { mime: 'video/mp4', model: 'gemini-omni-1.2-flash' },
  image: { mime: 'image/jpeg', model: 'gemini-nano-banana-3' },
};

export async function generateMedia(options: MediaOptions): Promise<Blob> {
  if (!isTauri()) return generateBrowserMedia(options);
  const requestId = crypto.randomUUID();
  const refs = await Promise.all(
    (options.provider === 'openai' ? [] : (options.refs ?? [])).map(async (asset) => ({
      mimeType: asset.type,
      data: await blobToBase64(asset.data),
    })),
  );
  try {
    await requestLuminaCli('media_gen_start', {
      requestId,
      kind: options.kind,
      prompt: options.prompt,
      aspectRatio: options.aspectRatio,
      durationSeconds: options.durationSeconds ?? null,
      refs,
      provider: options.provider ?? 'google',
    });
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'Không gửi được yêu cầu tạo.');
  }
  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const poll = await requestLuminaCli<GenPoll>('media_gen_poll', { requestId });
    if (poll.status === 'error') throw new Error(poll.error ?? 'Tạo không thành công.');
    if (poll.status === 'done' && poll.data)
      return base64ToBlob(poll.data, poll.mimeType ?? MEDIA_FORMATS[options.kind].mime);
  }
  throw new Error('Quá thời gian chờ Google trả kết quả.');
}

async function generateBrowserMedia(options: MediaOptions): Promise<Blob> {
  const key = getBrowserGoogleKey();
  if (!key || options.provider === 'openai') throw new Error('Hãy nhập key Google trong Kết nối AI.');
  const refs = await Promise.all(
    (options.refs ?? []).map(async (asset) => ({
      type: 'image',
      mime_type: asset.type,
      data: await blobToBase64(asset.data),
    })),
  );
  const input = refs.length ? [...refs, { type: 'text', text: options.prompt }] : options.prompt;
  const responseFormat =
    options.kind === 'video'
      ? {
          type: 'video',
          aspect_ratio: options.aspectRatio,
          resolution: '720p',
          duration: `${Math.max(3, Math.min(15, options.durationSeconds ?? 6))}s`,
        }
      : { type: 'image', aspect_ratio: options.aspectRatio, image_size: '1K', mime_type: 'image/jpeg' };
  let response: Response;
  try {
    response = await fetch(appConfig.urls.googleInteractions, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model: MEDIA_FORMATS[options.kind].model,
        input,
        response_format: responseFormat,
      }),
    });
  } catch {
    throw new Error('Không kết nối được Google từ trình duyệt. Kiểm tra mạng hoặc thử ứng dụng desktop.');
  }
  if (!response.ok)
    throw new Error(`Google từ chối yêu cầu (HTTP ${response.status}). Kiểm tra key, quyền model và thanh toán API.`);
  const value: JsonValue = await response.json();
  function findMedia(item: JsonValue): { data?: string; uri?: string; mime_type?: string } | null {
    if (!item || typeof item !== 'object') return null;
    if (Array.isArray(item)) {
      for (const child of item) {
        const found = findMedia(child);
        if (found) return found;
      }
      return null;
    }
    const record = item;
    if (record.type === options.kind && (typeof record.data === 'string' || typeof record.uri === 'string'))
      return {
        ...(typeof record.data === 'string' && { data: record.data }),
        ...(typeof record.uri === 'string' && { uri: record.uri }),
        ...(typeof record.mime_type === 'string' && { mime_type: record.mime_type }),
      };
    for (const child of Object.values(record)) {
      const found = findMedia(child);
      if (found) return found;
    }
    return null;
  }
  return downloadBrowserMedia(findMedia(value), options, key);
}

async function downloadBrowserMedia(
  media: { data?: string; uri?: string; mime_type?: string } | null,
  options: MediaOptions,
  key: string,
): Promise<Blob> {
  if (media?.data) return base64ToBlob(media.data, media.mime_type ?? MEDIA_FORMATS[options.kind].mime);
  if (media?.uri) {
    const url = new URL(media.uri);
    if (url.protocol !== 'https:' || url.host !== 'generativelanguage.googleapis.com')
      throw new Error('Google trả liên kết không hợp lệ.');
    url.searchParams.set('alt', 'media');
    const file = await fetch(url, { headers: { 'x-goog-api-key': key }, redirect: 'error' });
    if (!file.ok) throw new Error(`Không tải được tệp từ Google (HTTP ${file.status}).`);
    return file.blob();
  }
  throw new Error('Google không trả nội dung tạo ra.');
}

// ---- Remotion: agent CLI (Claude/Codex) viết cảnh, app render ra MP4; không cần key API video ----
export interface RemotionProviders {
  claude: boolean;
  codex: boolean;
  node: boolean;
}
export type VideoEngine = 'claude' | 'codex' | 'api';
export type RemotionPhase = 'setup' | 'agent' | 'render' | 'finished';
export const REMOTION_PHASE_LABEL: Record<RemotionPhase, string> = {
  setup: 'Chuẩn bị Remotion (lần đầu có thể mất vài phút)…',
  agent: 'Agent đang viết cảnh…',
  render: 'Đang render video…',
  finished: '',
};

export async function remotionProviders(): Promise<RemotionProviders> {
  if (!isTauri()) return { claude: false, codex: false, node: false };
  try {
    return await requestLuminaCli<RemotionProviders>('remotion_gen_providers', {});
  } catch {
    return { claude: false, codex: false, node: false };
  }
}

export async function generateRemotionVideo(options: {
  agent: 'claude' | 'codex';
  description: string;
  aspectRatio: string;
  durationSeconds: number;
  references?: ReferenceAsset[];
  style?: string;
  font?: string;
  narration?: string;
  voice?: string;
  onPhase?: (phase: RemotionPhase) => void;
}): Promise<Blob> {
  const requestId = crypto.randomUUID();
  const references = await Promise.all(
    pickRefs(options.references ?? [])
      .filter((asset) => asset.data.size <= 6 * 1024 * 1024)
      .map(async (asset) => ({ mimeType: asset.type, data: await blobToBase64(asset.data) })),
  );
  try {
    await requestLuminaCli('remotion_gen_start', {
      requestId,
      provider: options.agent,
      description: options.description,
      aspectRatio: options.aspectRatio,
      durationSeconds: options.durationSeconds,
      references,
      style: options.style ?? null,
      font: options.font ?? null,
      narration: options.narration ?? null,
      voice: options.voice ?? null,
    });
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'Không gửi được yêu cầu tạo.');
  }
  const deadline = Date.now() + 45 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const poll = await requestLuminaCli<GenPoll & { phase: RemotionPhase }>('remotion_gen_poll', { requestId });
    options.onPhase?.(poll.phase);
    if (poll.status === 'error') throw new Error(poll.error ?? 'Tạo không thành công.');
    if (poll.status === 'done' && poll.data) return base64ToBlob(poll.data, poll.mimeType ?? 'video/mp4');
  }
  throw new Error('Quá thời gian chờ dựng video.');
}
