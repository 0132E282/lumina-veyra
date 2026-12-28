import { confirmDialog } from '@/shared/confirm';
import { RETRY_STEP, useAgentContext } from '@/features/agent/agent-context';
import { VIDEO_TYPE_LABELS, formatScenes, parseScenes } from '@/features/chat/flow';
import { VIDEO_STYLES, parseStyle, styleByLabel } from '@/features/chat/video-styles';
import type { VideoProject } from '@/project';

/**
 * Ngữ cảnh Agent cho màn Video. Nguồn: project đang mở (IndexedDB qua onUpdate); chỉ gửi văn bản, không gửi dữ liệu nhị phân.
 * Agent chỉ gợi ý; nội dung chỉ được lưu vào project khi người dùng bấm nút dưới câu trả lời.
 */
const SPLIT_PROMPT = 'Chia kịch bản thành các video ngắn (JSON)';

/** What the Media panel can do with the list of videos: whether a video tool is set up, and start making all of them. */
export type VideoGenerator = { ready: boolean; start: () => void };

const attempts = { current: 0 };

export function useVideoAgentContext(
  project: VideoProject,
  onUpdate: (changes: Partial<VideoProject>) => Promise<void>,
  generator?: { current: VideoGenerator },
  drawer?: { current: (role: 'character' | 'setting') => Promise<string | void> },
) {
  const referenceNames = (role: 'character' | 'setting') =>
    (project.referenceAssets ?? []).filter((asset) => asset.role === role).map((asset) => asset.name);
  // Chưa chọn phong cách thì để AI chọn trong danh sách; đã chọn thì kịch bản và cảnh phải theo phong cách đó.
  const chosenStyle = styleByLabel(project.style);
  useAgentContext({
    id: 'video:' + project.id,
    scope: 'workspace',
    priority: 2,
    title: 'Video · ' + project.title,
    quickPrompts: ['Viết kịch bản chi tiết', 'Tạo nhân vật từ kịch bản', 'Tạo bối cảnh từ kịch bản', SPLIT_PROMPT],
    summary: () => {
      const parts = [`Dự án video: ${project.title}`];
      if (project.brief) parts.push(`Yêu cầu (brief): ${project.brief}`);
      parts.push(
        `Khung hình: ${project.aspectRatio}. Loại: ${VIDEO_TYPE_LABELS[project.videoType ?? 'story']}. Thời lượng: AI tự chọn phù hợp nội dung (khoảng 30–90 giây).${project.audience ? ` Người xem: ${project.audience}.` : ''}${project.style ? ` Phong cách: ${project.style}.` : ''}`,
      );
      if (project.script) parts.push(`Kịch bản đã chốt:\n${project.script}`);
      if (project.characterDescription) parts.push(`Nhân vật:\n${project.characterDescription}`);
      if (project.settingDescription) parts.push(`Bối cảnh:\n${project.settingDescription}`);
      if (project.scenes?.length)
        parts.push(`Danh sách video (${project.scenes.length}):\n${formatScenes(project.scenes)}`);
      parts.push(`Ảnh tham chiếu: ${project.referenceAssets?.length ?? 0}.`);
      return parts.join('\n\n');
    },
    guide: () => ({ kind: 'video_guide', durationSeconds: project.durationSeconds }),
    pipeline: {
      label: 'Chạy cả quy trình',
      fallbackIdea: () => project.brief ?? '',
      resume: () => {
        const outputs = [project.script ?? '', project.characterDescription ?? '', project.settingDescription ?? ''];
        const hasImage = (role: 'character' | 'setting') =>
          (project.referenceAssets ?? []).some((asset) => asset.role === role);
        const index = !project.script
          ? 0
          : !project.characterDescription
            ? 1
            : !project.settingDescription
              ? 2
              : !hasImage('character')
                ? 3
                : !hasImage('setting')
                  ? 4
                  : !project.scenes?.length
                    ? 5
                    : 6;
        return { index, outputs: [...outputs, '', '', ''].slice(0, index) };
      },
      steps: [
        {
          label: 'Viết kịch bản',
          prompt: (_, idea) => ({
            kind: 'video_script',
            idea,
            style: chosenStyle && { label: chosenStyle.label, direction: chosenStyle.direction },
            styleLabels: VIDEO_STYLES.map((style) => style.label),
          }),
          apply: async (answer) => {
            const picked = chosenStyle ? undefined : parseStyle(answer);
            await onUpdate({
              script: picked ? answer.replace(/^\s*(?:\*\*)?PHONG CÁCH[^\n]*\n?/i, '').trim() : answer,
              ...(picked ? { style: picked.label } : {}),
            });
          },
        },
        {
          label: 'Tạo nhân vật',
          hint: 'Nhập ảnh nhân vật ở khung bên dưới (nếu có), hoặc bấm Tiếp tục để AI tạo từ kịch bản. Có ảnh thì AI bám theo ảnh.',
          prompt: (outputs) => ({
            kind: 'video_characters',
            script: outputs[0]!,
            referenceNames: referenceNames('character'),
          }),
          apply: async (answer) => {
            await onUpdate({ characterDescription: answer });
          },
        },
        {
          label: 'Tạo bối cảnh',
          hint: 'Nhập ảnh bối cảnh ở khung bên dưới (nếu có), hoặc bấm Tiếp tục để AI tạo từ kịch bản.',
          prompt: (outputs) => ({
            kind: 'video_setting',
            script: outputs[0]!,
            referenceNames: referenceNames('setting'),
          }),
          apply: async (answer) => {
            await onUpdate({ settingDescription: answer });
          },
        },
        {
          label: 'Vẽ nhân vật',
          hint: 'AI vẽ ảnh nhân vật theo phong cách đã chọn (cần Codex hoặc Claude cùng Node); đã có ảnh nhân vật thì bỏ qua. Ảnh này được dùng làm mẫu cho mọi video.',
          apply: async () => (drawer ? await drawer.current('character') : undefined),
        },
        {
          label: 'Vẽ bối cảnh',
          hint: 'AI vẽ ảnh bối cảnh theo phong cách đã chọn; đã có ảnh bối cảnh thì bỏ qua.',
          apply: async () => (drawer ? await drawer.current('setting') : undefined),
        },
        {
          label: 'Chia thành các video',
          prompt: (outputs) => ({
            kind: 'video_split',
            script: outputs[0]!,
            styleLabel: chosenStyle?.label,
            characters: outputs[1]!,
            setting: outputs[2]!,
          }),
          apply: async (answer) => {
            const scenes = parseScenes(answer);
            if (!scenes)
              return attempts.current++ === 0
                ? RETRY_STEP
                : 'Không đọc được danh sách video từ câu trả lời (cần một mảng JSON). Kịch bản, nhân vật và bối cảnh đã được lưu; bấm "' +
                    SPLIT_PROMPT +
                    '" để thử lại bước này.';
            attempts.current = 0;
            await onUpdate({ scenes });
          },
        },
        {
          label: 'Tạo video bằng Remotion',
          apply: async () => {
            if (!generator?.current.ready)
              return 'Đã lưu kịch bản, nhân vật, bối cảnh và danh sách video. Chưa tạo được video bằng Remotion: máy cần có Node.js và Claude Code hoặc Codex.';
            // Starting the flow is the go-ahead: it runs from the idea to the finished videos without asking again.
            window.setTimeout(() => generator.current.start(), 600);
            return 'Đã lưu kịch bản, nhân vật, bối cảnh và danh sách video. Đang tạo các video bằng Remotion; theo dõi tiến độ ở khung Media.';
          },
        },
      ],
    },
    // A reply that is the list of videos is not shown as JSON: it goes straight into Media and appears as a short list.
    dataReply: (text) => {
      const scenes = parseScenes(text);
      if (!scenes) return null;
      const total = scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0);
      return {
        display:
          `**${scenes.length} video** (khoảng ${total} giây) đã đưa vào khung Media:\n` +
          scenes.map((scene, index) => `${index + 1}. **${scene.title}** · ${scene.durationSeconds}s`).join('\n'),
        save: async () => {
          await onUpdate({ scenes });
        },
      };
    },
    actions: [
      {
        label: 'Lưu làm kịch bản',
        run: async (text) => {
          await onUpdate({ script: text });
        },
      },
      {
        label: 'Lưu làm nhân vật',
        run: async (text) => {
          await onUpdate({ characterDescription: text });
        },
      },
      {
        label: 'Lưu làm bối cảnh',
        run: async (text) => {
          await onUpdate({ settingDescription: text });
        },
      },
      {
        label: 'Tạo video bằng Remotion',
        run: async (text) => {
          const scenes = parseScenes(text);
          if (!scenes)
            return (
              'Không đọc được danh sách video: câu trả lời cần là một mảng JSON các video. Hãy dùng gợi ý "' +
              SPLIT_PROMPT +
              '" rồi thử lại.'
            );
          const hasCast =
            Boolean(project.characterDescription) ||
            (project.referenceAssets ?? []).some((asset) => asset.role === 'character');
          const hasSetting =
            Boolean(project.settingDescription) ||
            (project.referenceAssets ?? []).some((asset) => asset.role === 'setting');
          if (!hasCast || !hasSetting) {
            await onUpdate({ scenes });
            return `Đã đưa ${scenes.length} video vào khung Media. Chưa có ${!hasCast ? 'nhân vật' : 'bối cảnh'}: bấm "Chạy cả quy trình" để nhập ảnh hoặc cho AI tạo ${!hasCast ? 'nhân vật' : 'bối cảnh'} trước, rồi mới tạo video.`;
          }
          // The list goes into Media first, so the videos land there (and on the timeline) as each one is made.
          await onUpdate({ scenes });
          if (!generator?.current.ready)
            return `Đã đưa ${scenes.length} video vào khung Media. Chưa tạo được bằng Remotion: máy cần có Node.js và Claude Code hoặc Codex. Cài xong, bấm "Tạo video" ở từng video trong Media.`;
          if (
            !(await confirmDialog(
              `Tạo ${scenes.length} video bằng Remotion? Agent sẽ viết từng cảnh rồi render; việc này dùng hạn mức của Claude/Codex và có thể mất vài phút mỗi video.`,
            ))
          )
            return `Đã đưa ${scenes.length} video vào khung Media; chưa tạo. Bấm "Tạo video" ở từng video khi cần.`;
          // The Media panel reads the saved list on its next render; start right after it.
          window.setTimeout(() => generator.current.start(), 600);
          return `Đã đưa ${scenes.length} video vào khung Media và đang tạo từng video bằng Remotion.`;
        },
      },
      {
        label: 'Đưa danh sách video vào Media',
        run: async (text) => {
          const scenes = parseScenes(text);
          if (!scenes)
            return (
              'Không đọc được danh sách video: câu trả lời cần là một mảng JSON các video. Hãy dùng gợi ý "' +
              SPLIT_PROMPT +
              '" rồi thử lại.'
            );
          await onUpdate({ scenes });
        },
      },
    ],
  });
}
