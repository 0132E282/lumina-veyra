import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { ui } from '@/components/ui';
import { invoke } from '@/shared/cliBridge';
import { SHOPS, isTikTokShop, shoppingProfiles, type Shop } from '@/features/chat/shopping';
import { ProductQr } from '@/features/shopping/ShopQr';

type Product = { name: string; price: string | null; link: string };
type Result = {
  source: 'visible-page' | 'network-api' | 'search-link';
  products: Product[];
  fallbackUrl: string;
  observedAt: number;
};
type SearchProps = { query: string; compare?: boolean; claimSearch?: (shop: Shop) => boolean };
const supported: Shop[] = ['shopee', 'tiktokshop', 'tiktok'];
const selectClass = 'rounded-lg border border-(--line) bg-(--surface) px-2 py-1.5 text-sm text-(--ink)';

function shopUrl(raw: unknown, shop: Shop): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const url = new URL(raw);
    const domain = shop === 'shopee' ? 'shopee.vn' : 'tiktok.com';
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.hostname === domain || url.hostname.endsWith('.' + domain))
    );
  } catch {
    return false;
  }
}

function resultFor(raw: unknown, shop: Shop, accountId: string | null, query: string): Result {
  const invalid = () => new Error('Dữ liệu sản phẩm không khớp với yêu cầu tìm kiếm.');
  if (!raw || typeof raw !== 'object') throw invalid();
  const r = raw as Record<string, unknown>;
  if (
    r.shop !== shop ||
    r.accountId !== (accountId ?? null) ||
    r.query !== query ||
    !shopUrl(r.fallbackUrl, shop) ||
    typeof r.observedAt !== 'number' ||
    !Number.isFinite(new Date(r.observedAt).getTime()) ||
    !Array.isArray(r.products) ||
    r.products.length > 24 ||
    (isTikTokShop(shop) && r.source !== 'search-link') ||
    (r.source !== 'visible-page' && r.source !== 'network-api' && r.source !== 'search-link') ||
    (r.source === 'search-link' && r.products.length)
  )
    throw invalid();
  const expected = r.source === 'visible-page' ? 'Visible page' : 'Network API';
  const products = r.products.map((p: unknown) => {
    if (!p || typeof p !== 'object') throw invalid();
    const item = p as Record<string, unknown>;
    if (
      item.shop !== shop ||
      item.source !== expected ||
      typeof item.name !== 'string' ||
      (item.price !== null && typeof item.price !== 'string') ||
      !shopUrl(item.link, shop)
    )
      throw invalid();
    return { name: item.name, price: item.price, link: item.link };
  });
  return { products, fallbackUrl: r.fallbackUrl, observedAt: r.observedAt, source: r.source };
}

export function ProductPicker({ shops, ...props }: SearchProps & { shops: Shop[] }) {
  const targets = shops.filter((shop) => supported.includes(shop));
  const [selected, select] = useState<Shop>();
  const shop = selected && targets.includes(selected) ? selected : targets[0];
  const id = useId();
  if (!shop) return null;
  return (
    <section
      className="mt-3 flex flex-col gap-2 rounded-xl border border-(--line) bg-(--surface) p-3"
      aria-label="Chọn sản phẩm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <b className="mr-auto text-sm">
          {isTikTokShop(shop) ? 'Liên kết tìm kiếm' : props.compare ? 'So sánh sản phẩm' : 'Chọn sản phẩm'}
        </b>
        <label className="sr-only" htmlFor={id}>
          Sàn mua sắm
        </label>
        <select
          id={id}
          className={selectClass}
          value={shop}
          onChange={(e) => select(targets.find((s) => s === e.target.value))}
        >
          {targets.map((s) => (
            <option key={s} value={s}>
              {SHOPS[s].name}
            </option>
          ))}
        </select>
      </div>
      <AccountSearch key={shop + props.query} {...props} shop={shop} />
    </section>
  );
}

function subscribeProfiles(refresh: () => void) {
  window.addEventListener('lumina-shopping-profiles-changed', refresh);
  window.addEventListener('storage', refresh);
  return () => {
    window.removeEventListener('lumina-shopping-profiles-changed', refresh);
    window.removeEventListener('storage', refresh);
  };
}

function AccountSearch({ shop, ...props }: SearchProps & { shop: Shop }) {
  const [selected, select] = useState('');
  useSyncExternalStore(subscribeProfiles, () => {
    try {
      return isTikTokShop(shop) ? localStorage.getItem('veyra.web.accounts.' + shop) : null;
    } catch {
      return null;
    }
  });
  const profiles = shoppingProfiles(localStorage, shop);
  const account = profiles.find((p) => p.id === selected) ?? (!selected && profiles.length === 1 ? profiles[0] : null);
  return (
    <>
      {isTikTokShop(shop) &&
        (profiles.length ? (
          <label className="flex items-center gap-2 text-sm">
            Hồ sơ
            <select className={selectClass} value={account?.id ?? ''} onChange={(e) => select(e.target.value)}>
              <option value="" disabled>
                Chọn hồ sơ
              </option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="text-sm">Đăng nhập {SHOPS[shop].name} trong Cài đặt → Kết nối để tìm sản phẩm.</span>
        ))}
      {(!isTikTokShop(shop) || account) && (
        <Search key={account?.id ?? shop} {...props} shop={shop} {...(account && { account })} />
      )}
    </>
  );
}

const resultSources: Record<Result['source'], string> = {
  'visible-page': 'Trang sản phẩm',
  'network-api': 'API của sàn',
  'search-link': 'Trang tìm kiếm',
};

function Search({
  shop,
  query,
  compare,
  claimSearch,
  account,
}: SearchProps & { shop: Shop; account?: { id: string; name: string } }) {
  const [result, setResult] = useState<Result | null>(null);
  const [picked, setPicked] = useState<Product | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(search: boolean, url?: string) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (account && !shoppingProfiles(localStorage, shop).some((p) => p.id === account.id)) {
        setResult(null);
        throw new Error('Hồ sơ đã đăng xuất. Mở Cài đặt để kết nối lại.');
      }
      const args = { shop, ...(account && { accountId: account.id }) };
      if (search) {
        setResult(null);
        setPicked(null);
        const raw = await invoke<unknown>('shop_products_search', { ...args, query });
        setResult(resultFor(raw, shop, account?.id ?? null, query));
      } else {
        await invoke('shop_mcp_open', { ...args, ...(url && { url }) });
      }
    } catch (e) {
      setError(typeof e === 'string' ? e : e instanceof Error ? e.message : 'Không đọc được dữ liệu của sàn.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (claimSearch?.(shop)) void run(true);
  });
  function renderSearchActions() {
    return (
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ui.btnPrimary} disabled={busy} onClick={() => void run(true)}>
          {busy ? 'Đang xử lý…' : account ? 'Lấy liên kết tìm kiếm' : 'Tìm sản phẩm'}
        </button>
        <button type="button" className={ui.btnSecondary} disabled={busy} onClick={() => void run(false)}>
          Mở sàn / đăng nhập
        </button>
      </div>
    );
  }

  function renderSearchLink(result: Result) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>
          {account
            ? 'Mở trang của sàn để xem sản phẩm và so sánh giá.'
            : 'Trang chưa cung cấp thông tin sản phẩm có thể đọc được.'}
        </span>
        {account ? (
          <button
            className="text-(--blue) underline"
            disabled={busy}
            onClick={() => void run(false, result.fallbackUrl)}
          >
            Mở trang tìm kiếm
          </button>
        ) : (
          <a className="text-(--blue) underline" href={result.fallbackUrl} target="_blank" rel="noreferrer">
            Mở trang tìm kiếm
          </a>
        )}
      </div>
    );
  }

  function renderProducts(result: Result) {
    return result.products.length ? (
      compare ? (
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              <th>Sản phẩm</th>
              <th>Giá hiển thị</th>
            </tr>
          </thead>
          <tbody>
            {result.products.map((p) => (
              <tr key={p.link}>
                <td>
                  <button
                    className="text-left text-(--blue) underline"
                    onClick={() => (account ? void run(false, p.link) : setPicked(p))}
                    disabled={busy}
                  >
                    {p.name}
                  </button>
                </td>
                <td>{p.price ?? 'Chưa rõ'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(190px,1fr))]">
          {result.products.map((p) => (
            <article key={p.link} className="flex min-w-0 flex-col gap-2 rounded-lg border border-(--line) p-3">
              <b className="line-clamp-3 text-sm">{p.name}</b>
              <span className="text-sm">{p.price ?? 'Chưa rõ giá'}</span>
              <button
                type="button"
                className={ui.btnSecondary + ' self-start'}
                disabled={busy}
                onClick={() => (account ? void run(false, p.link) : setPicked(p))}
              >
                {account ? 'Mở sản phẩm' : 'Chọn sản phẩm'}
              </button>
            </article>
          ))}
        </div>
      )
    ) : (
      renderSearchLink(result)
    );
  }

  return (
    <>
      {renderSearchActions()}
      {error && (
        <p role="alert" className="m-0 text-sm text-(--muted)">
          {error}
        </p>
      )}
      {result && (
        <>
          <small role="status">
            {SHOPS[shop].name} · {account && account.name + ' · '}
            {resultSources[result.source]} · {new Date(result.observedAt).toLocaleString('vi-VN')}
          </small>
          {renderProducts(result)}
          {picked && <ProductQr pick={{ ...picked, shop, label: picked.name, direct: true }} />}
        </>
      )}
    </>
  );
}
