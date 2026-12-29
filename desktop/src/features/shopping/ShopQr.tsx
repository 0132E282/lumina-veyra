import { useEffect, useState } from 'react';
import { toDataURL } from 'qrcode';
import { ui } from '@/components/ui';
import { SHOPS } from '@/features/chat/shopping';
import { CARTS } from '@/features/shopping/qr';
import { fillCart, useShopping, type Run } from '@/features/shopping/runner';
import type { Pick } from '@/features/shopping/suggest';

function Qr({ link, label, note }: { link: string; label: string; note: string }) {
  const [image, setImage] = useState('');
  useEffect(() => {
    let live = true;
    void toDataURL(link, { margin: 1, width: 360 }).then((url) => live && setImage(url));
    return () => {
      live = false;
    };
  }, [link]);
  if (!image) return null;
  return (
    <figure className="m-0 flex w-48 flex-col items-center gap-1 text-center">
      <img className="size-48 rounded-lg bg-white" src={image} alt={`Mã QR ${label}`} />
      <figcaption className="text-xs text-(--muted)">{note}</figcaption>
    </figure>
  );
}

/** Mã mở giỏ sau khi trợ lý gom xong. */
export function CartQr({ shop }: { shop: keyof typeof SHOPS }) {
  const link = CARTS[shop];
  return link ? (
    <Qr link={link} label={`giỏ ${SHOPS[shop].name}`} note="Điện thoại cùng tài khoản quét để mở giỏ." />
  ) : null;
}

/** Bấm một món để lấy mã QR, hoặc cho trợ lý bỏ vào giỏ rồi quét mã giỏ. */
export function PickQr({ picks }: { picks: Pick[] }) {
  const [chosen, setChosen] = useState<Pick>();
  const [adding, setAdding] = useState(false);
  const { run } = useShopping();
  return (
    <div className="flex flex-col gap-2 whitespace-normal">
      <small className="text-(--muted)">Bấm một món để lấy mã QR.</small>
      <div className="flex flex-col items-start gap-1.5">
        {picks.map((pick) => (
          <button
            type="button"
            key={pick.link}
            className={(chosen?.link === pick.link ? ui.btnPrimary : ui.btnSecondary) + ' max-w-full text-left'}
            aria-pressed={chosen?.link === pick.link}
            onClick={() => {
              setChosen(pick);
              setAdding(false);
            }}
          >
            {pick.label}
          </button>
        ))}
      </div>
      {chosen && !adding && (
        <>
          <Qr
            key={chosen.link}
            link={chosen.link}
            label={chosen.label}
            note={chosen.direct ? 'Quét để mở món này.' : 'Quét để mở trang tìm món này.'}
          />
          {CARTS[chosen.shop] && (
            <button
              type="button"
              className={ui.btnSecondary + ' self-start'}
              disabled={run?.running}
              onClick={() => {
                setAdding(true);
                void fillCart(chosen.shop, [chosen.name]);
              }}
            >
              Bỏ vào giỏ {SHOPS[chosen.shop].name}
            </button>
          )}
        </>
      )}
      {adding && run && renderPurchaseStatus(run)}
    </div>
  );
}

function renderPurchaseStatus(run: Run) {
  return (
    <div role="status">
      <p className="m-0 text-sm whitespace-pre-wrap">
        {run.running ? (run.lines.at(-1) ?? 'Đang mở giỏ…') : run.result}
      </p>
      {run.cart && <CartQr shop={run.cart} />}
    </div>
  );
}

export function ProductQr({ pick }: { pick: Pick }) {
  return <Qr link={pick.link} label={pick.name} note="Quét để mở sản phẩm đã chọn." />;
}
