import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react';

const carriesPayload = (event: DragEvent) =>
  Array.from(event.dataTransfer.types).some((type) => type === 'Files' || type === 'text/plain');

/**
 * Dán và kéo thả cho các ô nhập: tệp (ảnh chụp, tệp đã sao chép hoặc kéo vào) đi qua `onFiles`,
 * chữ kéo từ nơi khác (ví dụ tay nắm kéo của một tin nhắn) đi qua `onText`. Dùng chung cho ô soạn tin và ô nhập của Agent.
 * Gắn `handlers` vào phần tử bọc ô nhập; `dragging` bật khi đang kéo thứ gì đó lên trên nó.
 */
export function useDropPaste({
  onFiles,
  onText,
}: {
  onFiles?: (files: File[]) => void;
  onText?: (text: string) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const accepts = (event: DragEvent) => carriesPayload(event) && (!!onFiles || !!onText);
  const handlers = {
    onPaste: (event: ClipboardEvent<HTMLElement>) => {
      const files = Array.from(event.clipboardData.files);
      if (files.length && onFiles) {
        event.preventDefault();
        onFiles(files);
      }
    },
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (accepts(event)) {
        depth.current += 1;
        setDragging(true);
      }
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (accepts(event)) event.preventDefault();
    },
    onDragLeave: () => {
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      depth.current = 0;
      setDragging(false);
      const files = Array.from(event.dataTransfer.files);
      if (files.length && onFiles) {
        event.preventDefault();
        onFiles(files);
        return;
      }
      const text = event.dataTransfer.getData('text/plain');
      if (text && onText) {
        event.preventDefault();
        onText(text);
      }
    },
  };
  return { dragging, handlers };
}
