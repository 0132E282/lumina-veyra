import { useRef, useState, type DragEvent } from 'react';

const MAX_SCANNED = 200;
const MAX_DEPTH = 4;

async function walk(entry: FileSystemEntry, out: File[], depth: number): Promise<void> {
  if (out.length >= MAX_SCANNED) return;
  if (entry.isFile) {
    await new Promise<void>((resolve) =>
      (entry as FileSystemFileEntry).file(
        (file) => {
          out.push(file);
          resolve();
        },
        () => resolve(),
      ),
    );
  } else if (entry.isDirectory && depth < MAX_DEPTH) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, out, depth + 1);
    }
  }
}

/** Files of a drop, with dropped folders opened (the entries must be taken before the first await: the event data expires). */
async function filesOf(data: DataTransfer): Promise<File[]> {
  const entries = Array.from(data.items ?? []).map((item) =>
    item.kind === 'file' ? (item.webkitGetAsEntry?.() ?? null) : null,
  );
  const loose = Array.from(data.files);
  if (!entries.some(Boolean)) return loose;
  const out: File[] = [];
  for (const entry of entries) if (entry) await walk(entry, out, 0);
  return out.length ? out : loose;
}

// Drag-and-drop target for files and folders. `props` go on the element that should accept drops.
export function useFileDrop(onFiles: (files: File[]) => void, enabled: boolean) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const props = {
    onDragEnter: (event: DragEvent) => {
      if (!enabled || !hasFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      setOver(true);
    },
    onDragOver: (event: DragEvent) => {
      if (!enabled || !hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (event: DragEvent) => {
      if (!enabled || !hasFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      if (!enabled || !hasFiles(event)) return;
      event.preventDefault();
      depth.current = 0;
      setOver(false);
      void filesOf(event.dataTransfer).then((files) => {
        if (files.length) onFiles(files);
      });
    },
  };
  return { over, props };
}
