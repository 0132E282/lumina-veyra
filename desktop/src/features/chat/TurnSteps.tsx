// “Đã làm N bước” phía trên câu trả lời.
import { Icon } from '@/components/Icon';

// Chỉ hiện bước do app đặt tên; lịch sử cũ còn lẫn log thô thì bỏ qua.
const NAMED = /^(Tạo lịch|Tìm trên web|Đang tìm trên web|Tìm trong tin nhắn|Đọc dữ liệu:|Suy nghĩ|Viết câu trả lời)/;
const ROUTINE = /^(Suy nghĩ|Viết câu trả lời)$/;

export function TurnSteps({ steps: all, running }: { steps: string[]; running: boolean }) {
  const steps = all.filter((step) => NAMED.test(step));
  // “Suy nghĩ, viết” không cần kể, kể cả lúc đang chạy (đã có ba chấm chờ): chỉ hiện khi có việc đáng xem.
  if (!steps.length || steps.every((step) => ROUTINE.test(step))) return null;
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

/** Ba chấm nhấp nhô trong lúc chờ câu trả lời. */
export function ThinkingDots({ label }: { label: string }) {
  return (
    <span role="status" aria-label={label} className="inline-flex items-center gap-1.5 py-2">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="size-2 animate-bounce rounded-full bg-(--muted) motion-reduce:animate-pulse"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}
