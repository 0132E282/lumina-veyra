// “Đã làm N bước” phía trên câu trả lời.
import { Icon } from '@/components/Icon';

// Chỉ hiện bước do app đặt tên; lịch sử cũ còn lẫn log thô thì bỏ qua.
const NAMED = /^(Tạo lịch|Tìm trên web|Đang tìm trên web|Tìm trong tin nhắn|Đọc dữ liệu:|Suy nghĩ|Viết câu trả lời)/;
const ROUTINE = /^(Suy nghĩ|Viết câu trả lời)$/;

export function TurnSteps({ steps: all, running }: { steps: string[]; running: boolean }) {
  const steps = all.filter((step) => NAMED.test(step));
  // Câu trả lời thường không cần kể “suy nghĩ, viết”: chỉ hiện khi có việc đáng xem hoặc đang chạy.
  if (!steps.length || (!running && steps.every((step) => ROUTINE.test(step)))) return null;
  return (
    <details className="group mb-2.5 text-sm text-(--muted)" open={running || undefined}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-2 transition-colors hover:text-(--ink) [&::-webkit-details-marker]:hidden">
        <Icon name="tasks" size={16} />
        <span className={running ? 'animate-pulse' : ''}>
          {running ? `Đang làm: ${steps.at(-1)}` : `Đã làm ${steps.length} bước`}
        </span>
        <Icon name="chevron" size={14} className="-rotate-90 transition-transform group-open:rotate-0" />
      </summary>
      <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 border-l border-(--line) p-0 pl-4">
        {steps.map((step, index) => (
          <li key={index} className={running && index === steps.length - 1 ? 'animate-pulse' : ''}>
            {step}
          </li>
        ))}
      </ul>
    </details>
  );
}
