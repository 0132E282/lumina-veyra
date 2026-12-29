import { buildPrompt } from '@/prompts/build';
import { VIDEO_TYPE_LABELS } from '@/features/chat/flow';
import {
  FormatPicker,
  bubbleAction,
  bubbleGhost,
  chip,
  chipRow,
  confirmBox,
  spinner,
  type FormatValue,
} from '@/features/chat/FormatPicker';
import {
  genProviders,
  generateMedia,
  generateRemotionVideo,
  imageProvider,
  remotionProviders,
  videoRatio,
  type GenProviders,
  type RemotionProviders,
} from '@/features/media/gen';
import type { ReferenceAsset, ReferenceRole, VideoProject } from '@/project';
import { useEffect, useState } from 'react';

type Update = (changes: Partial<VideoProject>) => Promise<void>;
const formatOf = (project: VideoProject): FormatValue => ({
  ratio: project.aspectRatio,
  type: project.videoType ?? 'story',
  duration: project.durationSeconds ?? 60,
  audience: project.audience ?? '',
  style: project.style ?? '',
});

/** Mục thu gọn "Thiết lập video". Lưu vào project (IndexedDB) qua onUpdate. */
export function VideoSetup({
  project,
  onUpdate,
  autoOpen,
}: {
  project: VideoProject;
  onUpdate: Update;
  autoOpen?: boolean;
}) {
  const [format, setFormat] = useState<FormatValue>(() => formatOf(project));
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState(Boolean(autoOpen));
  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);
  useEffect(() => {
    setFormat(formatOf(project));
  }, [project.id, project.aspectRatio, project.videoType, project.durationSeconds, project.audience, project.style]);
  const saved = formatOf(project);
  const dirty =
    format.ratio !== saved.ratio ||
    format.type !== saved.type ||
    format.duration !== saved.duration ||
    format.audience.trim() !== saved.audience.trim() ||
    format.style.trim() !== saved.style.trim();
  useEffect(() => {
    if (note !== 'Đã lưu') return;
    const timer = window.setTimeout(() => setNote(null), 2500);
    return () => window.clearTimeout(timer);
  }, [note]);
  async function save() {
    try {
      await onUpdate({
        aspectRatio: format.ratio,
        videoType: format.type,
        durationSeconds: format.duration,
        audience: format.audience.trim(),
        style: format.style.trim(),
      });
      setNote('Đã lưu');
    } catch {
      setNote('Không lưu được thiết lập.');
    }
  }
  const summary = `${saved.ratio} · ${VIDEO_TYPE_LABELS[saved.type]} · ${saved.duration}s`;
  return (
    <section className="mx-3.5 mb-3 rounded-lg border border-(--line) bg-(--surface)" aria-label="Thiết lập video">
      <button
        type="button"
        className="flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-3 py-1.5 text-left text-(--ink) hover:bg-(--raised) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--blue)"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="min-w-0 truncate text-[13px] font-semibold">
          Thiết lập video <span className="font-normal text-(--muted)">· {summary}</span>
        </span>
        <span
          className={
            'shrink-0 text-xs text-(--muted) transition-transform motion-reduce:transition-none ' +
            (open ? 'rotate-90' : '')
          }
          aria-hidden="true"
        >
          ›
        </span>
      </button>
      {open ? (
        <div className="border-t border-(--line) px-3 pt-2.5 pb-2">
          <FormatPicker
            compact
            value={format}
            confirmDisabled={!dirty}
            confirmLabel={note === 'Đã lưu' && !dirty ? 'Đã lưu ✓' : 'Lưu thiết lập'}
            onChange={(next) => {
              setFormat(next);
              setNote(null);
            }}
            onConfirm={() => {
              void save();
            }}
          />
          {note && note !== 'Đã lưu' ? (
            <p role="status" className="mt-2 mb-0 text-xs text-(--muted)">
              {note}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Lấy một khung hình từ video (blob) thành ảnh JPEG. */
export async function frameFromVideo(video: Blob): Promise<Blob> {
  const url = URL.createObjectURL(video);
  try {
    const element = document.createElement('video');
    element.muted = true;
    element.preload = 'auto';
    element.src = url;
    await new Promise<void>((resolve, reject) => {
      element.onloadedmetadata = () => resolve();
      element.onerror = () => reject(new Error('Không đọc được video vừa tạo.'));
    });
    await new Promise<void>((resolve, reject) => {
      element.onseeked = () => resolve();
      element.onerror = () => reject(new Error('Không lấy được khung hình.'));
      element.currentTime = Math.min(1, Math.max(0, element.duration - 0.1));
    });
    const canvas = document.createElement('canvas');
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Không vẽ được khung hình.');
    context.drawImage(element, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Không tạo được ảnh.'))), 'image/jpeg', 0.92),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Nhập ảnh tham chiếu nhân vật/bối cảnh (tải lên hoặc tạo bằng AI). Lưu vào project.referenceAssets. */
function referenceAgent(agents: RemotionProviders) {
  if (!agents.node) return null;
  if (agents.claude) return 'claude';
  return agents.codex ? 'codex' : null;
}

export function ReferenceImages({
  project,
  onUpdate,
  initialRole,
}: {
  project: VideoProject;
  onUpdate: Update;
  initialRole?: Exclude<ReferenceRole, 'activity'>;
}) {
  const [providers, setProviders] = useState<GenProviders>({ google: false, openai: false });
  const [role, setRole] = useState<Exclude<ReferenceRole, 'activity'>>(initialRole ?? 'character');
  useEffect(() => {
    if (initialRole) setRole(initialRole);
  }, [initialRole]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agents, setAgents] = useState<RemotionProviders>({ claude: false, codex: false, node: false });
  const agent = referenceAgent(agents);
  const provider = imageProvider(providers);
  const canGenerate = Boolean(agent || provider);
  const roleName = role === 'character' ? 'nhân vật' : 'bối cảnh';
  const count = (project.referenceAssets ?? []).filter((asset) => asset.role === role).length;
  useEffect(() => {
    void genProviders().then(setProviders);
    void remotionProviders().then(setAgents);
  }, []);

  async function pick(files: FileList | null) {
    const images = Array.from(files ?? []).filter((file) => file.type.startsWith('image/'));
    if (!images.length) {
      setError('Chỉ nhận tệp ảnh.');
      return;
    }
    setError(null);
    const additions: ReferenceAsset[] = images.map((file) => ({
      id: crypto.randomUUID(),
      name: file.name,
      type: file.type,
      role,
      data: file,
    }));
    try {
      await onUpdate({ referenceAssets: [...(project.referenceAssets ?? []), ...additions] });
    } catch {
      setError('Không lưu được ảnh vào project.');
    }
  }

  async function generate() {
    if (busy || !canGenerate) return;
    setConfirming(false);
    setBusy(true);
    setError(null);
    const description = role === 'character' ? project.characterDescription : project.settingDescription;
    try {
      const prompt = await buildPrompt({
        kind: 'reference_image',
        roleName,
        style: project.style,
        description: description ?? project.brief ?? '',
        still: !!agent,
      });
      const blob = agent
        ? await frameFromVideo(
            await generateRemotionVideo({
              agent,
              description: prompt,
              aspectRatio: project.aspectRatio,
              durationSeconds: 2,
              references: (project.referenceAssets ?? []).filter((asset) => asset.role === role),
            }),
          )
        : await generateMedia({
            kind: 'image',
            prompt,
            aspectRatio: project.aspectRatio === '1:1' ? '1:1' : videoRatio(project.aspectRatio),
            provider: provider ?? 'google',
          });
      const asset: ReferenceAsset = {
        id: crypto.randomUUID(),
        name: `ai-${role}-${Date.now()}.jpg`,
        type: blob.type || 'image/jpeg',
        role,
        data: blob,
      };
      await onUpdate({ referenceAssets: [...(project.referenceAssets ?? []), asset] });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Tạo ảnh không thành công.');
    } finally {
      setBusy(false);
    }
  }

  function renderGenerationTerms() {
    return (
      <span>
        {agent
          ? `Dùng ${agent === 'claude' ? 'Claude' : 'Codex'} trên máy bạn để vẽ ảnh ${roleName} (tính vào hạn mức của họ, có thể mất vài phút). Tạo 1 ảnh?`
          : `Tính phí theo bảng giá nhà cung cấp ảnh (OpenAI hoặc Google) và gửi mô tả ${roleName} cho họ. Tạo 1 ảnh?`}
      </span>
    );
  }

  return (
    <div className="mx-3.5 mb-3 grid gap-2 rounded-lg border border-(--line) bg-(--surface) p-3">
      <strong className="text-[13px] text-(--ink)">Nhập ảnh tham chiếu</strong>
      <div className={chipRow} role="group" aria-label="Vai trò ảnh">
        {(['character', 'setting'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={chip(role === item)}
            aria-pressed={role === item}
            onClick={() => {
              setRole(item);
              setConfirming(false);
            }}
          >
            {item === 'character' ? 'Nhân vật' : 'Bối cảnh'}
          </button>
        ))}
      </div>
      <span className="text-xs text-(--muted)">
        Ảnh {roleName}: {count} ảnh
      </span>
      {busy ? (
        <p className="mx-0 mt-2 mb-0 flex items-center gap-2 text-[12.5px] text-(--muted)">
          <span className={spinner} aria-hidden="true" /> Đang tạo ảnh…
        </p>
      ) : confirming ? (
        <div className={confirmBox + ' mt-2'}>
          {renderGenerationTerms()}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={bubbleAction + ' mt-2'}
              onClick={() => {
                void generate();
              }}
            >
              Xác nhận tạo
            </button>
            <button type="button" className={bubbleGhost} onClick={() => setConfirming(false)}>
              Hủy
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label className={bubbleGhost + ' relative inline-block w-fit'}>
            + Thêm ảnh
            <input
              className="absolute inset-0 w-full cursor-pointer opacity-0"
              type="file"
              accept="image/*"
              multiple
              onChange={(event) => {
                void pick(event.currentTarget.files);
                event.currentTarget.value = '';
              }}
            />
          </label>
          <button
            type="button"
            className={bubbleGhost}
            disabled={!canGenerate}
            {...(!canGenerate && { title: 'Cần Claude Code/Codex (và Node) hoặc key ChatGPT/Google' })}
            onClick={() => setConfirming(true)}
          >
            Tạo bằng AI
          </button>
        </div>
      )}
      {!canGenerate ? (
        <small className="text-xs text-(--muted)">
          Tạo ảnh bằng AI cần Claude Code hoặc Codex (cùng Node) trên máy, hoặc key ChatGPT/Google trong Kết nối AI.
        </small>
      ) : null}
      {error ? (
        <p className="mx-0 mt-2 mb-0 text-[12.5px] text-[#a52a32]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
