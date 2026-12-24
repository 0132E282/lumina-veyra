import type { AspectRatio, SceneClip, VideoProject, VideoType } from '@/project';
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

const RULES =
  'Trả lời bằng tiếng Việt. Chỉ trả về nội dung được yêu cầu, không chào hỏi, không giải thích thêm, không dùng công cụ.';

function context(project: VideoProject): string {
  const type = project.videoType ? VIDEO_TYPE_LABELS[project.videoType] : 'Kể chuyện';
  return `Yêu cầu của người dùng: ${project.brief ?? ''}\nKhung hình: ${project.aspectRatio}. Loại video: ${type}. Tổng thời lượng: tự chọn phù hợp nội dung (khoảng 30–90 giây).${project.audience ? `\nNgười xem: ${project.audience}.` : ''}${project.style ? `\nPhong cách: ${project.style}.` : ''}`;
}

const INSTRUCTIONS: Record<DraftStage, (project: VideoProject) => string> = {
  script: () =>
    `Viết kịch bản nội dung CHI TIẾT cho video. Chia theo cảnh đánh số; mỗi cảnh có: hành động/hình ảnh, lời dẫn hoặc thoại, thời lượng gợi ý. Tự chọn tổng thời lượng phù hợp nội dung (khoảng 30–90 giây).`,
  characters: () =>
    'Dựa trên kịch bản, liệt kê các nhân vật cần xuất hiện. Mỗi nhân vật: tên, vai trò, ngoại hình, trang phục, tính cách. Chỉ nêu nhân vật thật sự cần.',
  setting: () =>
    'Dựa trên kịch bản, mô tả các bối cảnh cần dựng: địa điểm, thời gian trong ngày, ánh sáng, không khí, đạo cụ chính.',
  split: () =>
    `Chia kịch bản thành các video ngắn cần tạo, mỗi video 4–10 giây, tổng thời lượng đúng như kịch bản, theo đúng thứ tự cảnh; mỗi video chỉ tập trung MỘT hành động chính để dễ tạo và chỉnh sửa. Chỉ trả về MỘT mảng JSON hợp lệ, không kèm chữ nào khác và không dùng khối mã, mỗi phần tử có dạng {"title":"tên ngắn","durationSeconds":số,"description":"mô tả hình ảnh và hành động để tạo video, nhắc nhân vật và bối cảnh liên quan"}.`,
};

export function draftPrompt(stage: DraftStage, project: VideoProject, previous?: string, feedback?: string): string {
  const parts = [RULES, context(project)];
  if (stage !== 'script' && project.script) parts.push(`Kịch bản đã chốt:\n${project.script}`);
  if (stage === 'split' || stage === 'setting')
    if (project.characterDescription) parts.push(`Nhân vật đã chốt:\n${project.characterDescription}`);
  if (stage === 'split' && project.settingDescription) parts.push(`Bối cảnh đã chốt:\n${project.settingDescription}`);
  parts.push(INSTRUCTIONS[stage](project));
  if (previous && feedback)
    parts.push(`Bản hiện tại:\n${previous}\n\nHãy chỉnh sửa theo yêu cầu sau rồi trả về bản mới đầy đủ: ${feedback}`);
  return parts.join('\n\n');
}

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
