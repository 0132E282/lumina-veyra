import type { AspectRatio, SceneClip, VideoType } from '@/project';
import type { JsonValue } from '@/shared/json';

export type Stage = 'brief' | 'format' | 'script' | 'characters' | 'setting' | 'split' | 'images' | 'done';
export type DraftStage = 'script' | 'characters' | 'setting' | 'split';

export const VIDEO_TYPE_LABELS: Record<VideoType, string> = {
  story: 'Kể chuyện',
  'product-review': 'Review sản phẩm',
  'place-intro': 'Giới thiệu địa điểm',
};
export const RATIOS: AspectRatio[] = ['9:16', '4:5', '16:9', '4:3', '1:1'];
export const DURATIONS = [15, 30, 60, 90, 120];

export const DRAFT_LABELS: Record<DraftStage, string> = {
  script: 'kịch bản',
  characters: 'nhân vật',
  setting: 'bối cảnh',
  split: 'danh sách video',
};

export function parseScenes(text: string): SceneClip[] | null {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try {
    const data: JsonValue = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(data) || !data.length) return null;
    const scenes: SceneClip[] = [];
    for (const item of data) {
      if (
        !item ||
        typeof item !== 'object' ||
        Array.isArray(item) ||
        typeof item.title !== 'string' ||
        typeof item.description !== 'string'
      )
        return null;
      const seconds = Number(item.durationSeconds);
      scenes.push({
        id: crypto.randomUUID(),
        title: item.title.trim(),
        description: item.description.trim(),
        durationSeconds: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 6,
        ...(typeof item.narration === 'string' && item.narration.trim()
          ? { narration: item.narration.trim().slice(0, 700) }
          : {}),
      });
    }
    return scenes;
  } catch {
    return null;
  }
}

export function formatScenes(scenes: SceneClip[]): string {
  return scenes
    .map((scene, index) => `${index + 1}. ${scene.title} (${scene.durationSeconds}s)\n${scene.description}`)
    .join('\n\n');
}
