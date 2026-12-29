import { Icon } from '@/components/Icon';
import { SHOPS } from '@/features/chat/shopping';
import { removeFromCart, setCartOption, useCart } from '@/features/shopping/cart';
import { CARTS } from '@/features/shopping/qr';
import { OrderForm } from '@/features/shopping/OrderForm';
import { fillCart, useShopping } from '@/features/shopping/runner';
import { CartQr } from '@/features/shopping/ShopQr';
import { openExternalLink } from '@/shared/external-link';
import { useRef } from 'react';

const ICON_BUTTON =
  'grid size-8 flex-none cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--blue-soft) hover:text-(--ink)';

/** Nút giỏ hàng nổi: số món đã chọn; bấm vào xem tất cả và đưa lên giỏ của sàn. */
export function CartButton() {
  const items = useCart();
  const popup = useRef<HTMLDialogElement>(null);
  const { run } = useShopping();
  if (!items.length) return null;
  const shops = [...new Set(items.map((item) => item.shop))].filter((shop) => CARTS[shop]);
  return (
    <>
      <button
        type="button"
        className="fixed right-6 bottom-28 z-40 grid size-12 cursor-pointer place-items-center rounded-full border-0 bg-(--blue) text-white shadow-lg"
        aria-label={`Giỏ hàng, ${items.length} món`}
        onClick={() => popup.current?.showModal()}
      >
        <Icon name="cart" size={20} />
        <span className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-[#e5484d] px-1 text-xs font-bold">
          {items.length}
        </span>
      </button>
      <dialog
        ref={popup}
        className="m-auto max-h-[90vh] w-[min(460px,92vw)] overflow-auto rounded-2xl border border-(--line) bg-(--surface) p-4 text-(--ink) backdrop:bg-black/50"
      >
        <header className="mb-3 flex items-center justify-between">
          <b>Giỏ trong Lumina · {items.length} món</b>
          <button type="button" className={ICON_BUTTON} aria-label="Đóng" onClick={() => popup.current?.close()}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <ul className="m-0 flex max-h-[50vh] list-none flex-col gap-2 overflow-auto p-0">
          {items.map((item) => (
            <li key={item.link} className="flex flex-wrap items-center gap-2 rounded-lg border border-(--line) p-2 text-sm">
              <a
                className="min-w-0 flex-1 truncate text-(--blue)"
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  popup.current?.close();
                  openExternalLink(event, item.link);
                }}
              >
                {item.name}
              </a>
              <small className="text-(--muted)">{SHOPS[item.shop].name}</small>
              <button
                type="button"
                className={ICON_BUTTON}
                aria-label={`Xoá ${item.name}`}
                title="Xoá khỏi giỏ"
                onClick={() => removeFromCart(item.link)}
              >
                <Icon name="close" size={14} />
              </button>
              <input
                className="min-h-9 w-full rounded-lg border border-(--line) bg-transparent px-2 text-sm text-(--ink)"
                aria-label={`Phân loại của ${item.name}`}
                placeholder="Phân loại: size, màu, số lượng…"
                maxLength={120}
                value={item.option ?? ''}
                onChange={(event) => setCartOption(item.link, event.target.value)}
              />
            </li>
          ))}
        </ul>
        {shops.map((shop) => {
          const names = items
            .filter((item) => item.shop === shop)
            .map((item) => (item.option ? `${item.name} (phân loại: ${item.option})` : item.name));
          return (
            <section key={shop} className="mt-4 grid gap-2 border-t border-(--line) pt-3">
              <b className="text-sm">Giao đến</b>
              <OrderForm
                disabled={!!run?.running}
                label={`Đặt luôn trên ${SHOPS[shop].name}`}
                onOrder={(to) => void fillCart(shop, names, to)}
              />
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent py-1 text-sm font-semibold text-(--blue) disabled:opacity-50"
                disabled={run?.running}
                onClick={() => void fillCart(shop, names)}
              >
                Chỉ thêm vào giỏ {SHOPS[shop].name}
              </button>
            </section>
          );
        })}
        {run && (
          <div role="status">
            <p className="text-sm whitespace-pre-wrap">
              {run.running ? (run.lines.at(-1) ?? 'Đang mở giỏ…') : run.result}
            </p>
            {run.cart && <CartQr shop={run.cart} />}
          </div>
        )}
      </dialog>
    </>
  );
}
