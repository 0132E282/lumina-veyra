import type { SelectHTMLAttributes } from "react";
import { Icon } from "@/components/Icon";

/**
 * Ô chọn dùng chung cho toàn app. Bọc `<select>` gốc để giữ bàn phím, ARIA,
 * danh sách chọn của hệ điều hành (không bị cắt bởi overflow trong dialog) và
 * hành vi `<option disabled>`. Giao diện thống nhất nằm ở `.ui-select` (theme.css).
 * `className` áp dụng cho vỏ ngoài; mọi thuộc tính khác chuyển cho `<select>`.
 */
export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={className ? `ui-select ${className}` : "ui-select"}>
      <select className="ui-select-control" {...props}>{children}</select>
      <Icon name="chevron" size={18} />
    </span>
  );
}
