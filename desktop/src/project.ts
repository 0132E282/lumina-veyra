import type { MediaAsset, Timeline } from '@/features/editor/timelineModel.ts';
import { isTauri } from '@tauri-apps/api/core';
import { downloadLuminaBlob, requestLuminaCli, uploadLuminaBlob } from '@/features/ai/luminaCli';

export type AspectRatio = '9:16' | '4:5' | '16:9' | '4:3' | '1:1';

export type ReferenceRole = 'character' | 'setting' | 'activity';
export type VideoType = 'story' | 'product-review' | 'place-intro';

export interface SceneClip {
  id: string;
  title: string;
  durationSeconds: number;
  description: string;
  /** Lời dẫn đọc to (lồng tiếng) cho video này. */
  narration?: string;
  video?: Blob;
}

export interface ReferenceAsset {
  id: string;
  name: string;
  type: string;
  role: ReferenceRole;
  data: Blob;
}

export interface VideoProject {
  id: string;
  title: string;
  script: string;
  brief?: string;
  briefAttachment?: Blob;
  videoType?: VideoType;
  durationSeconds?: number;
  characterDescription?: string;
  settingDescription?: string;
  activityDescription?: string;
  aspectRatio: AspectRatio;
  batchSize: number;
  referenceImage?: Blob;
  referenceVideo?: Blob;
  referenceMediaName?: string;
  referenceMediaType?: string;
  referenceAssets?: ReferenceAsset[];
  scenes?: SceneClip[];
  timeline?: Timeline;
  mediaAssets?: MediaAsset[];
  audience?: string;
  style?: string;
  /** Phông chữ trong video (chữ hệ thống); trống thì AI chọn theo phong cách. */
  font?: string;
  /** Giọng lồng tiếng (tên giọng hệ thống, ví dụ "Linh"); "off" là tắt; trống là dùng giọng mặc định. */
  voice?: string;
  durationMinutes?: number;
  createdAt: number;
  updatedAt: number;
}

const DB_NAME = 'lumina-veyra-ai-video';
const STORE_NAME = 'projects';
const DB_VERSION = 1;

function openProjectDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    });
    request.addEventListener('success', () => resolve(request.result), {
      once: true,
    });
    request.addEventListener('error', () => {
      reject(request.error ?? new Error('Không mở được kho project local.'));
    });
  });
}

async function runProjectTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openProjectDatabase();

  return new Promise((resolve, reject) => {
    let settled = false;
    let requestResult: T;
    const rejectOnce = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    try {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = operation(transaction.objectStore(STORE_NAME));

      request.addEventListener(
        'success',
        () => {
          requestResult = request.result;
        },
        { once: true },
      );
      request.addEventListener(
        'error',
        () => {
          rejectOnce(request.error ?? new Error('Không lưu được project local.'));
        },
        { once: true },
      );
      transaction.addEventListener(
        'complete',
        () => {
          database.close();
          if (settled) return;
          settled = true;
          resolve(requestResult);
        },
        { once: true },
      );
      transaction.addEventListener(
        'error',
        () => {
          rejectOnce(transaction.error ?? new Error('Không hoàn tất được giao dịch.'));
        },
        { once: true },
      );
      transaction.addEventListener(
        'abort',
        () => {
          database.close();
          rejectOnce(transaction.error ?? new Error('Không hoàn tất được giao dịch.'));
        },
        { once: true },
      );
    } catch (error) {
      database.close();
      rejectOnce(error instanceof Error ? error : new Error('Không bắt đầu được giao dịch project.'));
    }
  });
}

// ---- Lưu trên đĩa (trong app): project.json + mỗi Blob một tệp; xem src-tauri/src/project_store.rs ----
const BLOB_MARKER = '$blob';
interface BlobRef {
  [BLOB_MARKER]: string;
  type: string;
  name?: string;
}
const blobNames = new WeakMap<Blob, string>();
// Blob đã nằm trên đĩa, kèm "thế hệ" của project: xóa project rồi hoàn tác thì phải ghi lại tệp.
const storedAt = new WeakMap<Blob, number>();
const generations = new Map<string, number>();
const generationOf = (projectId: string) => generations.get(projectId) ?? 0;
let diskQueue: Promise<unknown> = Promise.resolve();
const inQueue = <T>(task: () => Promise<T>): Promise<T> => {
  const run = diskQueue.then(task, task);
  diskQueue = run.catch(() => undefined);
  return run;
};

const isBlobRef = (value: unknown): value is BlobRef =>
  typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>)[BLOB_MARKER] === 'string';

async function packBlobs(projectId: string, value: unknown, keep: Set<string>): Promise<unknown> {
  if (value instanceof Blob) {
    const name = blobNames.get(value) ?? crypto.randomUUID();
    blobNames.set(value, name);
    keep.add(name);
    if (storedAt.get(value) !== generationOf(projectId)) {
      const bytes = new Uint8Array(await value.arrayBuffer());
      await uploadLuminaBlob(projectId, name, bytes);
      storedAt.set(value, generationOf(projectId));
    }
    const ref: BlobRef = { [BLOB_MARKER]: name, type: value.type };
    if (value instanceof File && value.name) ref.name = value.name;
    return ref;
  }
  if (Array.isArray(value)) return Promise.all(value.map((item) => packBlobs(projectId, item, keep)));
  if (typeof value === 'object' && value !== null) {
    const entries = await Promise.all(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(async ([key, item]) => [key, await packBlobs(projectId, item, keep)] as const),
    );
    return Object.fromEntries(entries);
  }
  return value;
}

async function unpackBlobs(projectId: string, value: unknown): Promise<unknown> {
  if (isBlobRef(value)) {
    const name = value[BLOB_MARKER];
    // Thiếu một tệp (bị xóa tay, ổ đĩa lỗi): bỏ riêng tệp đó, không làm mất cả project.
    const bytes = await downloadLuminaBlob(projectId, name).catch(() => null);
    if (!bytes) return undefined;
    const blob = value.name
      ? new File([bytes], value.name, { type: value.type })
      : new Blob([bytes], { type: value.type });
    blobNames.set(blob, name);
    storedAt.set(blob, generationOf(projectId));
    return blob;
  }
  if (Array.isArray(value)) return Promise.all(value.map((item) => unpackBlobs(projectId, item)));
  if (typeof value === 'object' && value !== null) {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, item]) => [key, await unpackBlobs(projectId, item)] as const),
    );
    return Object.fromEntries(entries);
  }
  return value;
}

function saveToDisk(project: VideoProject): Promise<void> {
  return inQueue(async () => {
    const keep = new Set<string>();
    const packed = await packBlobs(project.id, project, keep);
    await requestLuminaCli('project_store_save', {
      id: project.id,
      json: JSON.stringify(packed),
      keep: [...keep],
    });
  });
}

async function listFromDisk(): Promise<VideoProject[]> {
  const texts = (await requestLuminaCli('project_store_list', {})) as string[];
  const projects: VideoProject[] = [];
  for (const text of texts) {
    try {
      const parsed = JSON.parse(text) as { id?: unknown };
      if (typeof parsed.id !== 'string') continue;
      projects.push((await unpackBlobs(parsed.id, parsed)) as VideoProject);
    } catch {
      /* bỏ qua project hỏng, không làm mất các project khác */
    }
  }
  return projects;
}

/** Lần đầu chạy bản lưu trên đĩa: chép các project cũ trong kho trình duyệt sang đĩa (kho cũ được giữ nguyên). */
async function importLegacyProjects(): Promise<VideoProject[]> {
  try {
    const legacy = (await runProjectTransaction('readonly', (store) => store.getAll())) as VideoProject[];
    for (const project of legacy) await saveToDisk(project);
    return legacy;
  } catch {
    return [];
  }
}

export async function listProjects(): Promise<VideoProject[]> {
  let projects: VideoProject[];
  if (isTauri()) {
    projects = await listFromDisk();
    if (!projects.length) projects = await importLegacyProjects();
  } else {
    projects = await runProjectTransaction('readonly', (store) => store.getAll());
  }
  return projects.sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function saveProject(project: VideoProject): Promise<void> {
  if (isTauri()) return saveToDisk(project);
  await runProjectTransaction('readwrite', (store) => store.put(project));
}

export async function removeProject(projectId: string): Promise<void> {
  if (isTauri()) {
    generations.set(projectId, generationOf(projectId) + 1);
    return inQueue(async () => {
      await requestLuminaCli('project_store_remove', { id: projectId });
    });
  }
  await runProjectTransaction('readwrite', (store) => store.delete(projectId));
}
