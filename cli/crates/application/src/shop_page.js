(() => {
  // Bước chốt đơn/trả tiền chỉ người dùng được bấm. Chặn ngay trong trang nên AI không lách được.
  const FINAL =
    /đặt hàng|đặt đơn|đặt mua|đặt món ngay|place\s*(my\s*)?order|xác nhận (đặt|thanh toán|mua|đơn)|thanh toán ngay|pay\s*now|confirm (order|payment|and pay)|tôi đã (chuyển|thanh toán)/i;
  const CHECKOUT = /checkout|payment|thanh-toan/i;
  const isFinal = (label, url) =>
    FINAL.test(label) || (CHECKOUT.test(url) && /^\s*(thanh toán|xác nhận|pay|confirm)\s*$/i.test(label));
  const SECRET = /pass|otp|cvv|cvc|card|thẻ|mật khẩu|mã xác/i;
  const PICK =
    'a[href],button,input,select,textarea,label,[role=button],[role=radio],[role=checkbox],[role=option],[role=tab],[onclick]';
  let refs = [];
  let note = '';
  const clean = (text) =>
    String(text || '')
      .replace(/\s+/g, ' ')
      .trim();
  // Số dài (điện thoại, thẻ, tài khoản) không gửi cho mô hình.
  const mask = (text) =>
    text.replace(/\+?\d[\d .-]{7,}\d/g, (found) =>
      found.replace(/\D/g, '').length >= 9 && !/[.]\d{3}/.test(found) ? '[số đã ẩn]' : found,
    );
  const labelOf = (node) =>
    clean(
      node.getAttribute('aria-label') ||
        node.innerText ||
        node.placeholder ||
        node.value ||
        node.title ||
        node.alt ||
        node.querySelector?.('img[alt]')?.alt,
    );
  const shown = (node) => {
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return (
      box.width > 4 &&
      box.height > 4 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      box.bottom > -200 &&
      box.top < innerHeight * 2
    );
  };
  const elements = () => {
    const found = [...document.querySelectorAll('body *')].filter(
      (node) =>
        (node.matches(PICK) ||
          (getComputedStyle(node).cursor === 'pointer' && getComputedStyle(node.parentElement).cursor !== 'pointer')) &&
        shown(node),
    );
    const inView = (node) => {
      const box = node.getBoundingClientRect();
      return box.top >= 0 && box.top < innerHeight ? 0 : 1;
    };
    // Nút và chữ bên trong nút là một: chỉ giữ cái ngoài cùng, để không gửi trùng cho mô hình.
    const set = new Set(found);
    const repeated = (node) => {
      for (let up = node.parentElement; up; up = up.parentElement)
        if (set.has(up) && labelOf(up) === labelOf(node)) return true;
      return false;
    };
    return found
      .filter((node) => !repeated(node))
      .sort((a, b) => inView(a) - inView(b))
      .slice(0, 80);
  };
  const report = (id) => {
    refs = elements();
    const list = refs.map((node, ref) => {
      const typing = node.matches(
        'input:not([type=radio]):not([type=checkbox]):not([type=submit]):not([type=button]),textarea',
      );
      const picked =
        node.checked || node.getAttribute('aria-checked') === 'true' || node.getAttribute('aria-selected') === 'true';
      return {
        ref,
        kind: typing ? 'ô nhập' : node.tagName === 'A' ? 'link' : 'nút',
        label: mask(labelOf(node).slice(0, 70)),
        ...(picked && { picked }),
      };
    });
    const data = JSON.stringify({
      id,
      url: location.origin + location.pathname,
      title: document.title.slice(0, 120),
      text: mask(clean(document.body?.innerText).slice(0, 1800)),
      elements: list.filter((item) => item.label || item.kind === 'ô nhập'),
      note,
    });
    note = '';
    void window.__luminaBridge('shop', '__NONCE__', data);
  };
  const nodeActions = {
    click(node, target) {
      if (isFinal(labelOf(node), location.href) || isFinal(labelOf(target), location.href))
        return (note = 'CHỐT ĐƠN: nút này do người dùng tự bấm.');
      return node.click();
    },
    type(node, _target, text) {
      if (node.type === 'password' || SECRET.test(`${node.name} ${node.placeholder} ${node.autocomplete}`))
        return (note = 'Ô này do người dùng tự nhập.');
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')?.set;
      node.focus();
      setter ? setter.call(node, String(text)) : (node.value = String(text));
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    },
  };
  const act = ({ action, ref, text }) => {
    if (action === 'scroll') return scrollBy(0, innerHeight * 0.8);
    if (action === 'back') return history.back();
    const node = refs[ref];
    if (!node || !node.isConnected) return (note = 'Phần tử không còn trên trang. Đọc lại danh sách.');
    node.scrollIntoView({ block: 'center' });
    const target = node.closest('button,a,[role=button],label') || node;
    if (Object.hasOwn(nodeActions, action)) return nodeActions[action](node, target, text);
  };
  // Trang hỏi vị trí thì trả đúng vị trí người dùng đã lưu.
  const locate = (lat, lng) => {
    const position = () => ({ coords: { latitude: lat, longitude: lng, accuracy: 30 }, timestamp: Date.now() });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (done) => setTimeout(() => done(position())),
        watchPosition: (done) => (setTimeout(() => done(position())), 1),
        clearWatch: () => {},
      },
    });
  };
  Object.defineProperty(window, '__veyraShop', { value: Object.freeze({ report, act, locate }) });
})();
