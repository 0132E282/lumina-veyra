import { ui } from '@/components/ui';
import { saveAddress, savedAddresses, type Address } from '@/features/shopping/addresses';
import { useState, type FormEvent } from 'react';

const FIELDS = [
  ['name', 'Người nhận', 'text'],
  ['phone', 'Số điện thoại', 'tel'],
  ['address', 'Địa chỉ giao hàng', 'text'],
] as const;
const blank = (): Address => ({ id: crypto.randomUUID(), name: '', phone: '', address: '' });

/** Chọn địa chỉ đã lưu hoặc nhập mới, rồi đặt. Bấm đặt là lưu vào sổ. */
export function OrderForm({
  disabled,
  label,
  onOrder,
}: {
  disabled: boolean;
  label: string;
  onOrder: (to: Address) => void;
}) {
  const [book, setBook] = useState(savedAddresses);
  const [entry, setEntry] = useState(() => book[0] ?? blank());
  function submit(event: FormEvent) {
    event.preventDefault();
    saveAddress(entry);
    setBook(savedAddresses());
    onOrder(entry);
  }
  return (
    <form className="grid gap-2" onSubmit={submit}>
      <select
        className={ui.input + ' min-h-10 w-full'}
        aria-label="Địa chỉ đã lưu"
        value={book.some((item) => item.id === entry.id) ? entry.id : ''}
        onChange={(event) => setEntry(book.find((item) => item.id === event.target.value) ?? blank())}
      >
        <option value="">+ Địa chỉ mới</option>
        {book.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} · {item.address}
          </option>
        ))}
      </select>
      {FIELDS.map(([key, title, type]) => (
        <input
          key={key}
          className={ui.input + ' min-h-10 w-full'}
          type={type}
          aria-label={title}
          placeholder={title}
          required
          maxLength={200}
          value={entry[key]}
          onChange={(event) => setEntry({ ...entry, [key]: event.target.value })}
        />
      ))}
      <button type="submit" className={ui.btnPrimary + ' min-h-11'} disabled={disabled}>
        {label}
      </button>
    </form>
  );
}
