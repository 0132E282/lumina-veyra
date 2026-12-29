import { useEffect, useRef, useState } from 'react';
import { toDataURL } from 'qrcode';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { ui } from '@/components/ui';
import { SHOPS } from '@/features/chat/shopping';
import { CARTS } from '@/features/shopping/qr';
import { toggleCart, useCart } from '@/features/shopping/cart';
import type { Pick } from '@/features/shopping/suggest';
import { openExternalLink } from '@/shared/external-link';

/** Mã QR nhỏ trong thẻ; bấm vào thì hiện cỡ lớn giữa màn hình để quét. */
function Qr({ link, label, note }: { link: string; label: string; note: string }) {
  const [image, setImage] = useState('');
  const large = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let live = true;
    void toDataURL(link, { margin: 1, width: 720 }).then((url) => live && setImage(url));
    return () => {
      live = false;
    };
  }, [link]);
  if (!image) return null;
  return (
    <>
      <button
        type="button"
        className="flex flex-none cursor-zoom-in flex-col items-center gap-1 self-start rounded-xl border border-(--line) bg-white p-1.5 text-[11px] font-medium text-[#475467] hover:border-(--blue) hover:text-(--blue)"
        aria-label={`Phóng to mã QR ${label}`}
        onClick={() => large.current?.showModal()}
      >
        <img className="size-18" src={image} alt={`Mã QR ${label}`} />
        <span aria-hidden="true">Quét mã</span>
      </button>
      <dialog
        ref={large}
        className="m-auto rounded-2xl border border-(--line) bg-(--surface) p-5 text-center text-(--ink) backdrop:bg-black/50"
        onClick={() => large.current?.close()}
      >
        <b className="mx-auto mb-3 block max-w-80 text-base">{label}</b>
        <img className="mx-auto size-80 rounded-lg bg-white" src={image} alt={`Mã QR ${label}`} />
        <p className="mt-3 mb-0 text-sm text-(--muted)">{note} Bấm để đóng.</p>
      </dialog>
    </>
  );
}

/** Mã mở giỏ sau khi trợ lý gom xong. */
export function CartQr({ shop }: { shop: keyof typeof SHOPS }) {
  const link = CARTS[shop];
  return link ? (
    <Qr link={link} label={`giỏ ${SHOPS[shop].name}`} note="Điện thoại cùng tài khoản quét để mở giỏ." />
  ) : null;
}

/** Dải thẻ trượt ngang của các món. */
export const GALLERY = 'flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2';
export const GALLERY_CARD =
  'flex w-[calc(50%-6px)] min-w-52 flex-none snap-start flex-col gap-2 rounded-2xl border border-(--line) bg-(--surface) p-3 shadow-[0_1px_3px_rgba(28,32,29,.08)]';

type LinkMeta = { title: string | null; image: string | null };
const metas = new Map<string, Promise<LinkMeta | null>>();
const loadMeta = (url: string) => {
  const known = metas.get(url) ?? invoke<LinkMeta | null>('link_image', { url }).catch(() => null);
  metas.set(url, known);
  return known;
};

/** Ảnh và tên thật lấy từ trang của món; trang không cho thì không chiếm chỗ. */
export function PickImage({ link }: { link: string }) {
  const [meta, setMeta] = useState<LinkMeta | null>(null);
  useEffect(() => {
    let live = true;
    if (isTauri()) void loadMeta(link).then((found) => live && setMeta(found));
    return () => {
      live = false;
    };
  }, [link]);
  if (!meta) return null;
  return (
    <>
      {meta.image && <img className="block h-40 w-full rounded-xl bg-white object-contain" src={meta.image} alt="" />}
      {meta.title && <span className="line-clamp-2 text-xs text-(--muted)">{meta.title}</span>}
    </>
  );
}

/** Nút mở trang cho link không thuộc sàn nào Lumina đặt được. */
export function ViewLink({ link }: { link: string }) {
  return (
    <a
      className={ui.btnSecondary + ' mt-auto inline-flex items-center justify-center no-underline'}
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => openExternalLink(event, link)}
    >
      Xem trang
    </a>
  );
}

/** Mã QR nhỏ ở đầu thẻ. */
export function PickCode({ pick }: { pick: Pick }) {
  return (
    <Qr
      link={pick.link}
      label={pick.name}
      note={pick.direct ? 'Quét để mở món này.' : 'Quét để mở trang tìm món này.'}
    />
  );
}

/** Hai nút của thẻ: thêm vào giỏ trong Lumina, hoặc mở trang của món. */
export function PickCart({ pick }: { pick: Pick }) {
  const added = useCart().some((item) => item.link === pick.link);
  return (
    <span className="mt-auto flex gap-2">
      <button
        type="button"
        className={(added ? ui.btnSecondary : ui.btnPrimary) + ' flex-1'}
        aria-pressed={added}
        onClick={() => toggleCart(pick)}
      >
        {added ? 'Đã thêm ✓' : 'Thêm vào giỏ'}
      </button>
      <a
        className={ui.btnSecondary + ' inline-flex flex-1 items-center justify-center no-underline'}
        href={pick.link}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => openExternalLink(event, pick.link)}
      >
        Xem trang
      </a>
    </span>
  );
}

/** Các món không nằm trong thẻ nào của câu trả lời (ví dụ trang tìm trên sàn). */
export function PickQr({ picks }: { picks: Pick[] }) {
  return (
    <div className={GALLERY + ' mt-3 whitespace-normal'}>
      {picks.map((pick) => (
        <article key={pick.link} className={GALLERY_CARD}>
          <PickImage link={pick.link} />
          <span className="flex items-start justify-between gap-2">
            <b className="line-clamp-3 min-w-0 text-sm">{pick.label}</b>
            <PickCode pick={pick} />
          </span>
          <PickCart pick={pick} />
        </article>
      ))}
    </div>
  );
}

export function ProductQr({ pick }: { pick: Pick }) {
  return <Qr link={pick.link} label={pick.name} note="Quét để mở sản phẩm đã chọn." />;
}
