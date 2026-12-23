import type { MediaAsset, Timeline } from "@/features/editor/timelineModel.ts";

export type AspectRatio = "9:16" | "16:9" | "1:1";

export type ReferenceRole = "character" | "setting" | "activity";
export type VideoType = "story" | "product-review" | "place-intro";

export interface SceneClip {
  id: string;
  title: string;
  durationSeconds: number;
  description: string;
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
  durationMinutes?: number;
  createdAt: number;
  updatedAt: number;
}

const DB_NAME = "lumina-veyra-ai-video";
const STORE_NAME = "projects";
const DB_VERSION = 1;

function openProjectDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.addEventListener("upgradeneeded", () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    });
    request.addEventListener("success", () => resolve(request.result), {
      once: true,
    });
    request.addEventListener("error", () => {
      reject(request.error ?? new Error("Không mở được kho project local."));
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

      request.addEventListener("success", () => {
        requestResult = request.result;
      }, { once: true });
      request.addEventListener("error", () => {
        rejectOnce(request.error ?? new Error("Không lưu được project local."));
      }, { once: true });
      transaction.addEventListener("complete", () => {
        database.close();
        if (settled) return;
        settled = true;
        resolve(requestResult);
      }, { once: true });
      transaction.addEventListener("error", () => {
        rejectOnce(transaction.error ?? new Error("Không hoàn tất được giao dịch."));
      }, { once: true });
      transaction.addEventListener("abort", () => {
        database.close();
        rejectOnce(transaction.error ?? new Error("Không hoàn tất được giao dịch."));
      }, { once: true });
    } catch (error) {
      database.close();
      rejectOnce(error instanceof Error ? error : new Error("Không bắt đầu được giao dịch project."));
    }
  });
}

export async function listProjects(): Promise<VideoProject[]> {
  const projects = await runProjectTransaction("readonly", (store) =>
    store.getAll(),
  );
  return projects.sort((left, right) => right.updatedAt - left.updatedAt);
}

export function saveProject(project: VideoProject): Promise<IDBValidKey> {
  return runProjectTransaction("readwrite", (store) => store.put(project));
}

export function removeProject(projectId: string): Promise<undefined> {
  return runProjectTransaction("readwrite", (store) => store.delete(projectId));
}
