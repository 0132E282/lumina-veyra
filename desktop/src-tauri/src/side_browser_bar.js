// Thanh điều hướng nổi của trình duyệt nhúng. Dựng bằng DOM thuần để chạy được cả khi trang bật Trusted Types.
(() => {
  if (window.top !== window) return;
  const node = (tag, css, props) => {
    const element = Object.assign(document.createElement(tag), props);
    element.style.cssText = css;
    return element;
  };
  const button = (label, title, onclick) =>
    node(
      'button',
      'all:unset;cursor:pointer;width:32px;height:32px;text-align:center;border-radius:8px;font-size:18px',
      { textContent: label, title, onclick },
    );
  const target = (text) => {
    if (/^https?:\/\//i.test(text)) return text;
    if (/^[^\s]+\.[^\s]{2,}$/.test(text)) return `https://${text}`;
    return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
  };
  // Một khung duy nhất cho mọi trang: chọn trang để chuyển, đăng nhập dùng chung kho cookie.
  const sites = {
    Google: 'https://www.google.com/',
    Facebook: 'https://www.facebook.com/',
    Messenger: 'https://www.messenger.com/',
    Instagram: 'https://www.instagram.com/',
    TikTok: 'https://www.tiktok.com/',
    X: 'https://x.com/',
    YouTube: 'https://www.youtube.com/',
    LinkedIn: 'https://www.linkedin.com/',
    Zalo: 'https://chat.zalo.me/',
    Shopee: 'https://shopee.vn/',
    Lazada: 'https://www.lazada.vn/',
    Tiki: 'https://tiki.vn/',
  };
  const picker = () => {
    const select = node('select', 'height:32px;max-width:110px;border:0;border-radius:8px;background:#f1f3f7;color:#1c201d', {
      title: 'Chuyển trang',
      onchange: () => (location.href = sites[select.value]),
    });
    select.append(node('option', '', { value: '', textContent: 'Trang…', disabled: true }));
    Object.keys(sites).forEach((name) => select.append(node('option', '', { value: name, textContent: name })));
    const here = Object.keys(sites).find((name) => new URL(sites[name]).hostname === location.hostname);
    select.value = here ?? '';
    return select;
  };
  const mount = () => {
    const host = node('div', 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647');
    const bar = node(
      'div',
      'display:flex;gap:4px;align-items:center;padding:6px;background:#fff;color:#1c201d;border:1px solid #d5dae3;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,.18);font:14px -apple-system,sans-serif',
    );
    const address = node(
      'input',
      'all:unset;flex:1;min-width:0;height:32px;padding:0 10px;background:#f1f3f7;border-radius:8px',
      { value: location.href, placeholder: 'Tìm kiếm hoặc nhập địa chỉ' },
    );
    address.onfocus = () => address.select();
    address.onkeydown = (event) => {
      event.stopPropagation();
      const text = address.value.trim();
      if (event.key === 'Enter' && text) location.href = target(text);
    };
    bar.append(
      button('‹', 'Lùi', () => history.back()),
      button('›', 'Tiến', () => history.forward()),
      button('⟳', 'Tải lại', () => location.reload()),
      picker(),
      address,
    );
    host.attachShadow({ mode: 'closed' }).append(bar);
    const edge = node(
      'div',
      'position:fixed;left:0;top:0;bottom:0;width:1px;background:#d5dae3;pointer-events:none;z-index:2147483647',
    );
    document.documentElement.append(edge, host);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', mount);
  else mount();
})();
