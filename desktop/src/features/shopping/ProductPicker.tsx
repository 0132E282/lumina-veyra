import { useId, useState } from 'react';
import { ui } from '@/components/ui';
import { invoke } from '@/features/ai/cliBridge';
import { SHOPS, type Shop } from '@/features/chat/shopping';
import type { Pick } from '@/features/shopping/suggest';
import { ProductQr } from '@/features/shopping/ShopQr';

type Product = { name: string; price: string | null; link: string; shop: Shop; source: 'Network API' };
type SearchResult = {
  shop: Shop;
  query: string;
  source: 'network-api' | 'search-link';
  fallbackUrl: string;
  products: Product[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isShop(value: unknown): value is Shop {
  return typeof value === 'string' && Object.hasOwn(SHOPS, value);
}

function isProduct(value: unknown): value is Product {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.link === 'string' &&
    isShop(value.shop) &&
    value.source === 'Network API' &&
    (value.price === null || typeof value.price === 'string')
  );
}

function isSearchResult(value: unknown): value is SearchResult {
  if (!isRecord(value) || !Array.isArray(value.products)) return false;
  if (value.source !== 'network-api' && value.source !== 'search-link') return false;
  return (
    isShop(value.shop) &&
    typeof value.query === 'string' &&
    typeof value.fallbackUrl === 'string' &&
    value.products.every(isProduct)
  );
}

const SUPPORTED: Shop[] = ['shopee', 'tiktokshop'];

export function ProductPicker({ shops, query }: { shops: Shop[]; query: string }) {
  const targets = shops.filter((shop) => SUPPORTED.includes(shop));
  const id = useId();
  const [selectedShop, setSelectedShop] = useState<Shop>(targets[0] ?? 'shopee');
  const [result, setResult] = useState<SearchResult>();
  const [picked, setPicked] = useState<Product>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function search() {
    if (!targets.includes(selectedShop) || !query.trim() || loading) return;
    setLoading(true);
    setError('');
    setResult(undefined);
    setPicked(undefined);
    try {
      const raw = await invoke<unknown>('shop_products_search', { shop: selectedShop, query });
      if (!isSearchResult(raw)) throw new Error('Dữ liệu tìm sản phẩm không hợp lệ.');
      setResult(raw);
    } catch (problem) {
      setError(
        typeof problem === 'string'
          ? problem
          : problem instanceof Error
            ? problem.message
            : 'Chưa lấy được dữ liệu sản phẩm.',
      );
    } finally {
      setLoading(false);
    }
  }

  async function openLogin() {
    setError('');
    try {
      await invoke('shop_mcp_open', { shop: selectedShop });
    } catch (problem) {
      setError(
        typeof problem === 'string'
          ? problem
          : problem instanceof Error
            ? problem.message
            : 'Chưa mở được trình duyệt.',
      );
    }
  }

  if (!targets.length) return null;

  return (
    <section
      className="mt-3 flex flex-col gap-2 rounded-xl border border-(--line) bg-(--surface) p-3"
      aria-label="Chọn sản phẩm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <b className="mr-auto text-sm">Chọn sản phẩm</b>
        <label className="sr-only" htmlFor={`product-shop-${id}`}>
          Sàn mua sắm
        </label>
        <select
          id={`product-shop-${id}`}
          className="rounded-lg border border-(--line) bg-(--surface) px-2 py-1.5 text-sm text-(--ink)"
          value={selectedShop}
          disabled={loading}
          onChange={(event) => {
            const nextShop = event.target.value;
            if (!isShop(nextShop) || !targets.includes(nextShop)) return;
            setSelectedShop(nextShop);
            setResult(undefined);
            setPicked(undefined);
          }}
        >
          {targets.map((shop) => (
            <option key={shop} value={shop}>
              {SHOPS[shop].name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={ui.btnPrimary}
          disabled={loading || !query.trim()}
          onClick={() => void search()}
        >
          {loading ? 'Đang lấy dữ liệu…' : 'Tìm sản phẩm'}
        </button>
        <button type="button" className={ui.btnSecondary} disabled={loading} onClick={() => void openLogin()}>
          Mở sàn / đăng nhập
        </button>
      </div>
      {error && (
        <p role="alert" className="m-0 text-sm text-(--muted)">
          {error}
        </p>
      )}
      {result && (
        <>
          <p className="m-0 text-xs text-(--muted)" role="status">
            {result.source === 'network-api'
              ? 'Thông tin đọc từ phản hồi API của sàn.'
              : 'Chưa chuẩn hóa được sản phẩm từ API; đây là liên kết tìm kiếm trên sàn.'}
          </p>
          {result.products.length ? (
            <div className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(190px,1fr))]">
              {result.products.map((product) => (
                <article
                  key={product.link}
                  className="flex min-w-0 flex-col gap-2 rounded-lg border border-(--line) p-3"
                >
                  <b className="line-clamp-3 text-sm">{product.name}</b>
                  {product.price && <span className="text-sm">Giá từ API: {product.price}</span>}
                  <small className="text-(--muted)">{SHOPS[product.shop].name} · dữ liệu API</small>
                  <button
                    type="button"
                    className={ui.btnSecondary + ' self-start'}
                    aria-pressed={picked?.link === product.link}
                    onClick={() => setPicked(product)}
                  >
                    {picked?.link === product.link ? 'Đã chọn' : 'Chọn sản phẩm'}
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-(--muted)">Không có mục API nào chuẩn hóa được.</span>
              <a className="text-sm text-(--blue) underline" href={result.fallbackUrl} target="_blank" rel="noreferrer">
                Mở kết quả tìm trên {SHOPS[result.shop].name}
              </a>
            </div>
          )}
          {picked && (
            <div className="border-t border-(--line) pt-2">
              <span className="text-xs text-(--muted)">Đã chọn từ Network API: </span>
              <ProductQr
                pick={
                  {
                    name: picked.name,
                    shop: picked.shop,
                    label: picked.name,
                    link: picked.link,
                    direct: true,
                  } satisfies Pick
                }
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
