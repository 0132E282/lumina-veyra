import { Icon } from '@/components/Icon';
import type { SelectHTMLAttributes } from 'react';

/**
 * Ô chọn dùng chung cho toàn app. Bọc `<select>` gốc để giữ bàn phím, ARIA,
 * danh sách chọn của hệ điều hành (không bị cắt bởi overflow trong dialog) và
 * hành vi `<option disabled>`. Giao diện dùng utility Tailwind.
 * `className` áp dụng cho vỏ ngoài; mọi thuộc tính khác chuyển cho `<select>`.
 */
const shell = 'relative block min-w-0 max-w-full';
const control =
  'm-0 block h-10 min-h-10 w-full min-w-0 cursor-pointer appearance-none rounded-lg border border-[#d0d5dd] bg-white py-0 pr-9 pl-3 text-sm text-(--ink) text-ellipsis hover:enabled:border-(--blue-line) focus-visible:border-(--blue) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--blue) disabled:cursor-not-allowed disabled:bg-[#f2f4f7] disabled:text-[#98a2b3] aria-invalid:border-[#d92d20] dark:border-(--line) dark:bg-(--raised)';

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`${shell}${className ? ` ${className}` : ''}`}>
      <select className={control} {...props}>
        {children}
      </select>
      <Icon
        name="chevron"
        size={18}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-(--muted) [:has(>select:disabled)>&]:opacity-50"
      />
    </span>
  );
}
