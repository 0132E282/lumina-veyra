import { PlaceCard } from '@/features/settings/AgentProfileSettings';
import { CartQr, PickQr } from '@/features/shopping/ShopQr';
import { parseSuggestions, suggestPrompt, type Pick } from '@/features/shopping/suggest';
import { askModel } from '@/features/agent/suggestReplies';
import { useState } from 'react';
import { ui } from '@/components/ui';
import { invoke } from '@/features/ai/cliBridge';
import { SHOPS, shopAccount, type Shop } from '@/features/chat/shopping';
import { DemoShop } from '@/features/shopping/DemoShop';
import { RichMessageText } from '@/features/inbox/RichMessageText';
import { collectVouchers, compareProducts, runTask, setHunts, stopRun, useShopping } from '@/features/shopping/runner';

const field =
  'rounded-[10px] border border-(--line) bg-(--surface) px-3 py-2.5 text-sm text-(--ink) outline-none focus:border-(--blue)';
const card = 'flex flex-col gap-3 rounded-2xl border border-(--line) p-4';
const icons: Record<Shop, string> = {
  shopee: 'shopee.svg',
  shopeefood: 'shopeefood.png',
  grab: 'grab.png',
  tiktokshop: 'tiktokshop.png',
  lazada: 'lazada.png',
  tiki: 'tiki.png',
};
const shops = Object.keys(SHOPS) as Shop[];

function CompareForm({ busy }: { busy: boolean }) {
  const linked = shops.filter((id) => shopAccount(localStorage, id));
  const [item, setItem] = useState('');
  const [criteria, setCriteria] = useState('');
  const [skipped, setSkipped] = useState<Shop[]>([]);
  const chosen = linked.filter((id) => !skipped.includes(id));
  return (
    <form
      className={card + ' mt-4'}
      onSubmit={(event) => {
        event.preventDefault();
        if (item.trim() && chosen.length) void compareProducts(item.trim(), chosen, criteria.trim());
      }}
    >
      <h2 className="m-0 text-base">Tìm và so sánh</h2>
      <div className="flex flex-wrap gap-2">
        <input
          className={field + ' min-w-[220px] flex-1'}
          aria-label="Sản phẩm cần tìm"
          placeholder="Sản phẩm, ví dụ: tai nghe Bluetooth dưới 300k"
          maxLength={100}
          value={item}
          onChange={(event) => setItem(event.target.value)}
        />
        <input
          className={field + ' min-w-[220px] flex-1'}
          aria-label="Tiêu chí so sánh"
          placeholder="Tiêu chí, bỏ trống: giá, sao, đánh giá, lượt bán"
          maxLength={200}
          value={criteria}
          onChange={(event) => setCriteria(event.target.value)}
        />
        <button type="submit" className={ui.btnPrimary} disabled={busy || !item.trim() || !chosen.length}>
          So sánh
        </button>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        {linked.map((id) => (
          <label key={id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={!skipped.includes(id)}
              onChange={() =>
                setSkipped(skipped.includes(id) ? skipped.filter((other) => other !== id) : [...skipped, id])
              }
            />
            {SHOPS[id].name}
          </label>
        ))}
        {!linked.length && <span className="text-(--muted)">Đăng nhập ít nhất một sàn ở trên để so sánh.</span>}
      </div>
    </form>
  );
}

function SuggestForm() {
  const [want, setWant] = useState('');
  const [picks, setPicks] = useState<Pick[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  async function suggest() {
    setBusy(true);
    setNote('');
    setPicks([]);
    try {
      const found = parseSuggestions(await askModel(suggestPrompt(want.trim()), new AbortController().signal, true));
      setPicks(found);
      if (!found.length) setNote('AI chưa gợi ý được. Ghi rõ món hơn rồi thử lại.');
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Chưa gợi ý được.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className={card + ' mb-4'}
      onSubmit={(event) => {
        event.preventDefault();
        if (want.trim() && !busy) void suggest();
      }}
    >
      <h2 className="m-0 text-base">Gợi ý và quét mã</h2>
      <div className="flex flex-wrap gap-2">
        <input
          className={field + ' min-w-[220px] flex-1'}
          aria-label="Bạn cần mua gì"
          placeholder="Bạn cần mua gì? Ví dụ: tai nghe Bluetooth dưới 300k"
          maxLength={200}
          value={want}
          onChange={(event) => setWant(event.target.value)}
        />
        <button type="submit" className={ui.btnPrimary} disabled={busy || !want.trim()}>
          {busy ? 'Đang tìm…' : 'Gợi ý'}
        </button>
      </div>
      {note && <p role="status">{note}</p>}
      {!!picks.length && <PickQr picks={picks} />}
    </form>
  );
}

export function ShoppingPage({ openSettings }: { openSettings: () => void }) {
  const { run, hunts } = useShopping();
  const [shop, setShop] = useState<Shop>('shopee');
  const [item, setItem] = useState('');
  const [at, setAt] = useState('');
  const [error, setError] = useState('');
  const busy = !!run?.running;
  const open = (target: Shop) => {
    const id = shopAccount(localStorage, target);
    if (!id) return openSettings();
    setError('');
    void invoke('shop_browser_open', { shop: target, id }).catch((problem) => setError(String(problem)));
  };
  return (
    <main className="box-border flex h-screen min-h-0 w-full flex-col overflow-auto bg-(--surface) px-6 py-5 text-(--ink)">
      <h1 className="m-0 text-[22px]">Mua sắm</h1>
      <p className="mt-1 mb-4 text-sm text-(--muted)">
        Trợ lý làm tới bước cuối, bạn kiểm tra rồi tự xác nhận hoặc quét QR.
      </p>
      {error && <p role="alert">{error}</p>}

      <SuggestForm />

      <div className="mb-4">
        <PlaceCard />
      </div>

      {run && (
        <section className={card + ' mb-4'} aria-live="polite">
          <div className="flex items-center gap-3">
            <b className="min-w-0 flex-1 truncate">{run.title}</b>
            {busy && (
              <button type="button" className={ui.btnSecondary} onClick={stopRun}>
                Dừng
              </button>
            )}
          </div>
          {!!run.lines.length && (
            <ol className="m-0 max-h-40 overflow-auto pl-5 text-sm text-(--muted)">
              {run.lines.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ol>
          )}
          {!busy && run.cart && <CartQr shop={run.cart} />}
          <div className="min-w-0 text-sm whitespace-pre-wrap">
            {busy ? 'Đang làm…' : <RichMessageText text={run.result} />}
          </div>
        </section>
      )}

      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(250px,1fr))]">
        {shops.map((id) => {
          const linked = !!shopAccount(localStorage, id);
          return (
            <section key={id} className={card}>
              <div className="flex items-center gap-3">
                <img className="size-9 rounded-lg object-contain" src={'/brand-icons/' + icons[id]} alt="" />
                <div>
                  <b className="block">{SHOPS[id].name}</b>
                  <small className="text-(--muted)">{linked ? 'Đã thêm tài khoản' : 'Chưa nối'}</small>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={ui.btnSecondary} onClick={() => open(id)}>
                  {linked ? 'Mở' : 'Đăng nhập'}
                </button>
                {linked && (
                  <button
                    type="button"
                    className={ui.btnSecondary}
                    disabled={busy}
                    onClick={() => void collectVouchers(id)}
                  >
                    Lấy voucher
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <CompareForm busy={busy} />

      <DemoShop />

      <section className={card + ' mt-4'}>
        <h2 className="m-0 text-base">Săn sale và đặt hàng</h2>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const time = at ? new Date(at).getTime() : 0;
            if (!item.trim()) return;
            const title = item.trim().replace(/\s*\n\s*/g, ', ');
            if (!time) return void runTask(shop, `Mua: ${title}`, `Tạo một đơn gồm:\n${item.trim()}`);
            if (time <= Date.now()) return setError('Giờ săn phải ở phía trước.');
            setError('');
            void window.Notification?.requestPermission();
            setHunts([...hunts, { id: crypto.randomUUID(), shop, item: item.trim(), at: time, status: 'chờ' }]);
            setItem('');
          }}
        >
          <select className={field} aria-label="Sàn" value={shop} onChange={(e) => setShop(e.target.value as Shop)}>
            {shops.map((id) => (
              <option key={id} value={id}>
                {SHOPS[id].name}
              </option>
            ))}
          </select>
          <textarea
            className={field + ' min-h-20 min-w-[220px] flex-1 resize-y'}
            aria-label="Các món cần mua"
            placeholder="Mỗi món một dòng: tên, loại, số lượng. Ghi thêm trả COD hay QR."
            maxLength={1000}
            value={item}
            onChange={(event) => setItem(event.target.value)}
          />
          <input
            className={field}
            type="datetime-local"
            aria-label="Giờ săn (bỏ trống để mua ngay)"
            value={at}
            onChange={(event) => setAt(event.target.value)}
          />
          <button type="submit" className={ui.btnPrimary} disabled={busy && !at}>
            {at ? 'Hẹn săn' : 'Mua ngay'}
          </button>
        </form>
        <p className="m-0 text-[13px] text-(--muted)">Lịch săn chỉ chạy khi app đang mở và máy không ngủ.</p>
        {hunts.map((hunt) => (
          <div key={hunt.id} className="flex items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 truncate">
              {SHOPS[hunt.shop].name} · {hunt.item} · {new Date(hunt.at).toLocaleString('vi-VN')}
            </span>
            <small className="text-(--muted)">{hunt.status}</small>
            <button
              type="button"
              className={ui.btnSecondary}
              onClick={() => setHunts(hunts.filter((other) => other.id !== hunt.id))}
            >
              Xóa
            </button>
          </div>
        ))}
      </section>
    </main>
  );
}
