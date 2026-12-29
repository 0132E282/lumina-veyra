// Trạng thái gửi tệp dùng chung cho các kênh: một tin tạm trong khung chat cho tới khi kênh xác nhận đã gửi.
import { useEffect, useRef, useState } from 'react';

type Item = { id: number; thread: string; name: string; size: number; preview?: string };

// Kênh không báo tiến độ tải lên, nên đây là ước lượng theo dung lượng: chậm dần tới 95% rồi nhường chỗ cho tin thật.
function Progress({ size }: { size: number }) {
  const [percent, setPercent] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const expected = 1200 + size / 500;
    const timer = setInterval(
      () => setPercent(Math.round(95 * (1 - Math.exp(-(Date.now() - started) / expected)))),
      150,
    );
    return () => clearInterval(timer);
  }, [size]);
  return (
    <span className="flex items-center gap-2">
      <span
        role="progressbar"
        aria-label="Tiến độ gửi (ước lượng)"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-(--blue-soft)"
      >
        <span className="block h-full rounded-full bg-(--blue) transition-[width]" style={{ width: percent + '%' }} />
      </span>
      <span className="w-9 text-right text-xs tabular-nums">{percent}%</span>
    </span>
  );
}

export function useFileSendStatus() {
  const [items, setItems] = useState<Item[]>([]);
  const next = useRef(0);
  const urls = useRef(new Set<string>());
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  /** Bắt đầu một tệp; gọi hàm trả về khi kênh đã trả lời. Tin thật (hoặc báo lỗi) thay chỗ tin tạm ngay, không hiện hai lần. */
  function track(thread: string, file: File | { name: string; size: number }) {
    const id = ++next.current;
    const preview = file instanceof File && file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
    if (preview) urls.current.add(preview);
    setItems((all) => [...all, { id, thread, name: file.name, size: file.size, ...(preview && { preview }) }]);
    return (_ok?: boolean) => {
      setItems((all) => all.filter((item) => item.id !== id));
      if (preview && urls.current.delete(preview)) URL.revokeObjectURL(preview);
    };
  }

  /** Chỉ hiện tệp của đúng hội thoại đang mở. */
  const view = (thread: string) =>
    items
      .filter((item) => item.thread === thread)
      .map((item) => (
        <div key={item.id} role="status" className="mt-2 flex justify-end">
          <div className="flex w-[min(280px,80%)] flex-col gap-1.5 rounded-lg bg-[#e5efff] p-2 text-[13px] text-[#344054] shadow-[0_1px_1px_rgb(16_24_40/8%)] dark:bg-[#194473] dark:text-(--ink)">
            {item.preview && (
              <img src={item.preview} alt="" className="max-h-[220px] w-full rounded-md object-cover opacity-60" />
            )}
            <span className="truncate">Đang gửi {item.name}</span>
            <Progress size={item.size} />
          </div>
        </div>
      ));

  return { track, view };
}
