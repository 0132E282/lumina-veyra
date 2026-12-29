(() => {
  if (window.top !== window || !/(^|\.)(facebook|messenger)\.com$/.test(location.hostname)) return;
  // Đã đăng nhập xong (có cookie c_user) nhưng đang ở bảng tin/trang khác: chuyển sang hộp thư, mỗi lần cách nhau 15 giây để không lặp.
  if (
    /(^|\.)facebook\.com$/.test(location.hostname) &&
    /(^|;\s*)c_user=/.test(document.cookie) &&
    !/^\/(messages|login|checkpoint|two_step_verification|recover|device-based|privacy|policies|help)/.test(
      location.pathname,
    )
  ) {
    try {
      const last = Number(sessionStorage.getItem('__luminaToMessages') || 0);
      if (Date.now() - last > 15000) {
        sessionStorage.setItem('__luminaToMessages', String(Date.now()));
        location.replace(__FACEBOOK_MESSAGES_URL__);
        return;
      }
    } catch {
      /* storage unavailable */
    }
  }
  // Cửa sổ chạy nền (ẩn) bị WebKit báo là "không hiển thị" nên Facebook ngừng cập nhật tin mới. Báo luôn là đang hiển thị và có tiêu điểm.
  try {
    Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
    document.hasFocus = () => true;
    for (const target of [document, window])
      target.addEventListener('visibilitychange', (event) => event.stopImmediatePropagation(), true);
  } catch {
    /* trang không cho đổi: bỏ qua */
  }
  const NONCE = '__NONCE__';
  // Tin mới của Messenger đi qua WebSocket (gateway.facebook.com/ws/lightspeed, edge-chat.facebook.com/chat), không qua GraphQL.
  // Mỗi khung dữ liệu đến là dấu hiệu có thay đổi: gọi quét ngay (giới hạn 1 lần mỗi 0,6 giây) thay vì chờ chu kỳ.
  let poked = 0;
  window.__luminaPoke = () => {
    const now = Date.now();
    if (now - poked < 600) return;
    poked = now;
    setTimeout(() => window.__luminaScan?.(), 120);
  };
  try {
    const NativeSocket = window.WebSocket;
    window.WebSocket = function (url, ...options) {
      const socket = new NativeSocket(url, ...options);
      try {
        if (/\/(ws\/lightspeed|ws\/realtime|chat)(\?|$)/.test(String(url)))
          socket.addEventListener('message', () => window.__luminaPoke?.());
      } catch {
        /* bỏ qua */
      }
      return socket;
    };
    window.WebSocket.prototype = NativeSocket.prototype;
    for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) window.WebSocket[k] = NativeSocket[k];
  } catch {
    /* trang không cho đổi: bỏ qua */
  }
  let last = '',
    busy = false,
    rescan = false,
    listed = [];
  const loadingAvatars = new Set(),
    retryAvatar = new Map();
  const SEL =
    'a[href*="/messages/t/"],a[href*="/messages/e2ee/t/"],a[href*="/messages/requests/t/"],a[href*="/messages/requests/e2ee/t/"]';
  const clip = (t, n) =>
    String(t || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, n);
  const units = {
    giây: 1,
    s: 1,
    phút: 60,
    m: 60,
    giờ: 3600,
    h: 3600,
    ngày: 86400,
    d: 86400,
    tuần: 604800,
    w: 604800,
    tháng: 2592000,
    năm: 31536000,
    y: 31536000,
  };
  const cache = new Map(),
    sentAvatar = new Map(); // avatars are sent once; the app keeps them
  async function avatar(u) {
    if (!u || !/^https:\/\/[^/]+\.(fbcdn\.net|facebook\.com)\//.test(u)) return '';
    if (cache.has(u)) return cache.get(u);
    let data = '';
    try {
      const bmp = await createImageBitmap(await (await fetch(u, { signal: AbortSignal.timeout(6000) })).blob());
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 112;
      canvas.getContext('2d').drawImage(bmp, 0, 0, 112, 112);
      data = canvas.toDataURL('image/jpeg', 0.85);
    } catch (e) {
      /* no avatar: the app shows initials */
    }
    if (data) {
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(u, data);
    }
    return data;
  }
  const imgUrl = (el) => {
    const im = el && el.querySelector('img,image');
    return im
      ? im.currentSrc || im.getAttribute('src') || im.getAttribute('xlink:href') || im.getAttribute('href') || ''
      : '';
  };
  function selfId() {
    for (const sc of document.querySelectorAll('script')) {
      const t = sc.textContent || '';
      const i = t.indexOf('CurrentUserInitialData');
      if (i < 0) continue;
      const m = t.slice(i, i + 800).match(/"USER_ID":"(\d{1,30})"/);
      if (m) return m[1];
    }
    return '';
  }
  function selfName() {
    for (const sc of document.querySelectorAll('script')) {
      const t = sc.textContent || '';
      const i = t.indexOf('CurrentUserInitialData');
      if (i < 0) continue;
      const m = t.slice(i, i + 800).match(/"NAME":("(?:[^"\\]|\\.)*")/);
      if (m) {
        try {
          return JSON.parse(m[1]);
        } catch (e) {
          return '';
        }
      }
    }
    return '';
  }
  const DOW = { 'chủ nhật': 0, 'thứ hai': 1, 'thứ ba': 2, 'thứ tư': 3, 'thứ năm': 4, 'thứ sáu': 5, 'thứ bảy': 6 };
  function hoursOf(hm) {
    let h = +hm[1];
    const tag = (hm[3] || '').toLowerCase();
    if ((tag === 'ch' || tag === 'pm') && h < 12) h += 12;
    else if ((tag === 'sáng' || tag === 'am') && h === 12) h = 0;
    return h;
  }
  function parseWhen(s) {
    const hm = s.match(/(\d{1,2}):(\d{2})\s*(ch|sáng|pm|am)?/i);
    if (!hm) return Date.now();
    const h = hoursOf(hm);
    const d = new Date();
    d.setHours(h, +hm[2], 0, 0);
    const full = s.match(/(\d{1,2}) (?:[Tt]háng|[Tt]hg) (\d{1,2}), (\d{4})/);
    if (full) {
      d.setFullYear(+full[3], +full[2] - 1, +full[1]);
      return d.getTime();
    }
    const low = s.toLowerCase(),
      w = Object.keys(DOW).find((k) => low.includes(k));
    if (w) {
      d.setDate(d.getDate() - ((d.getDay() - DOW[w] + 7) % 7));
      if (d.getTime() > Date.now()) d.setDate(d.getDate() - 7);
    }
    return d.getTime();
  }
  // Messages of the conversation that is open in the window; each text cell carries "Lúc <time>, <sender>: <text>" as its label.
  // Photos are cells without a label (or with a "Có một hình ảnh…" label) that contain a large <img>/<canvas>; the newest few are shrunk and sent.
  const MEDIA_RX = /^Có một (hình ảnh|ảnh|nhãn dán|gif|video)/i;
  const stickerLabel =
    /^(?:(?:Có một |Đã gửi (?:một )?)?nhãn dán|(?:sent )?(?:a )?sticker|contains a sticker|\[Nhãn dán\])/i;
  // Stickers are an <img>/<canvas>, or a <div> that paints the picture as a CSS background (no <img> inside).
  const bgUrl = (e) => /url\(["']?(.+?)["']?\)/.exec(getComputedStyle(e).backgroundImage || '')?.[1] || '';
  function stickerMedia(el, text) {
    if (text && !stickerLabel.test(text)) return;
    const fits = (e) => e.clientWidth >= 40 && e.clientHeight >= 40 && !e.closest('a');
    const named = (e) => /sticker|nhãn dán/i.test(e.alt || e.getAttribute('aria-label') || '');
    return (
      [...el.querySelectorAll('img,canvas')].find(
        (e) => fits(e) && !/đã xem|seen by/i.test(e.alt || '') && (text || named(e)),
      ) || [...el.querySelectorAll('div,span')].find((e) => fits(e) && bgUrl(e) && (text || named(e)))
    );
  }
  // The page describes attachments in a sentence ("Có một file đính kèm, tên là a.pdf"); show them like the other channels do.
  const FILE_RX =
    /^(?:Có một|Đã gửi một|Sent a|Sent an) (?:file|tệp|tập tin|attachment)[^,:]*?(?:,|:)? ?(?:tên là|named|name is)\s*(.+)$/i;
  function attachmentText(text, el) {
    if (stickerLabel.test(text)) return '[Nhãn dán]';
    if (text === 'Có một file đính kèm nội dung phong phú') return 'Cuộc gọi nhỡ';
    const file = FILE_RX.exec(text);
    if (!file) return text;
    // The card shows the size next to the name ("22,97 KB").
    const size = /(?:^|\s)(\d{1,4}(?:[.,]\d{1,2})?\s?(?:KB|MB|GB|B))(?:\s|$)/i.exec(
      (el.innerText || '').replace(/\u00a0/g, ' '),
    )?.[1];
    return '[Tệp: ' + file[1].trim().slice(0, 120) + (size ? ' (' + size.replace(/\s+/g, ' ') + ')' : '') + ']';
  }
  const bigMedia = (el) =>
    [...el.querySelectorAll('img,canvas')].find(
      (e) => e.clientWidth >= 100 && e.clientHeight >= 60 && !/đã xem/i.test(e.alt || ''),
    );
  const shrunk = new Map();
  function encodeMedia(src, w, h, sticker) {
    const k = Math.min(1, (sticker ? 192 : 800) / Math.max(w, h)),
      canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    canvas.getContext('2d').drawImage(src, 0, 0, canvas.width, canvas.height);
    return sticker ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.78);
  }
  const hashOf = (text) => {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + text.length.toString(36);
  };
  const sentImages = new Set(); // each photo is sent once; the app remembers it by key
  // Preserve the original animation when the page can read a small sticker.
  const STICKER_MAX = 900000; // an animated sticker is sent whole; static fallback only when it is bigger
  let animLeft = 1500000; // bytes of animated stickers still allowed in this scan (the bridge message has a size limit)
  async function stickerData(key) {
    try {
      const url = new URL(key);
      if (
        !['blob:', 'data:'].includes(url.protocol) &&
        !(url.protocol === 'https:' && /\.(fbcdn\.net|fbsbx\.com|facebook\.com)$/.test(url.hostname))
      )
        return '';
      const res = await fetch(key, { credentials: 'omit', signal: AbortSignal.timeout(1800) });
      if (!res.ok || Number(res.headers.get('content-length')) > Math.min(STICKER_MAX, animLeft)) return '';
      const blob = await res.blob();
      if (blob.size > Math.min(STICKER_MAX, animLeft) || !/^image\/(gif|webp|png)$/.test(blob.type)) return '';
      animLeft -= blob.size;
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result || '');
        reader.readAsDataURL(blob);
      });
    } catch {
      return '';
    }
  }
  async function readMediaUrl(e, sticker, key) {
    let data = sticker ? await stickerData(key) : '';
    // Photos already decoded in the page (data:/blob: URLs, which fetch() may not read) can be drawn directly.
    if (!data && e.tagName === 'IMG' && e.complete && e.naturalWidth > 0) {
      try {
        data = encodeMedia(e, e.naturalWidth, e.naturalHeight, sticker);
      } catch (err) {
        data = '';
      }
    }
    if (!data) {
      const bmp = await createImageBitmap(await (await fetch(key)).blob());
      data = encodeMedia(bmp, bmp.width, bmp.height, sticker);
    }
    return data;
  }
  async function mediaData(e, sticker) {
    try {
      if (e.tagName === 'CANVAS') return { key: '', data: encodeMedia(e, e.width, e.height, sticker) };
      const key = e.tagName === 'IMG' ? e.currentSrc || e.src : bgUrl(e);
      const cacheKey = hashOf(sticker ? 'sticker:' + key : key);
      if (shrunk.has(cacheKey)) return { key: cacheKey, data: shrunk.get(cacheKey) };
      const data = await readMediaUrl(e, sticker, key);
      shrunk.set(cacheKey, data);
      return { key: cacheKey, data };
    } catch (err) {
      return { key: '', data: '' };
    }
  }
  function diagFor(el) {
    const out = { cell: { w: el.clientWidth, h: el.clientHeight }, up: [], near: [] };
    let e = el;
    for (let i = 0; i < 6 && e.parentElement; i++) {
      e = e.parentElement;
      out.up.push({
        tag: e.tagName.toLowerCase(),
        role: e.getAttribute('role') || '',
        scope: e.getAttribute('data-scope') || '',
        w: e.clientWidth,
        h: e.clientHeight,
        kids: e.children.length,
      });
    }
    const top = el.getBoundingClientRect().top;
    for (const n of document.querySelectorAll(
      '[role="main"] img,[role="main"] canvas,[role="main"] video,[role="main"] [role="img"],[role="main"] [style*="background-image"]',
    )) {
      const b = n.getBoundingClientRect();
      if (b.width < 80 || b.height < 50 || Math.abs(b.top - top) > 700) continue;
      const cell = n.closest('[data-scope="messages_table"]');
      out.near.push({
        tag: n.tagName.toLowerCase(),
        w: Math.round(b.width),
        h: Math.round(b.height),
        dy: Math.round(b.top - top),
        inCell: !!cell,
        cellLabelled: !!(cell && cell.getAttribute('aria-label')),
        src:
          n.tagName === 'IMG' ? (n.src.startsWith('blob:') ? 'blob' : n.src.startsWith('data:') ? 'data' : 'url') : '',
        nat: n.naturalWidth || 0,
      });
      if (out.near.length > 12) break;
    }
    return out;
  }
  const routeId = () => location.pathname.match(/\/messages\/(?:requests\/)?(?:e2ee\/)?t\/([^/?#]+)/)?.[1];
  const visible = (el) =>
    el.getClientRects().length &&
    !el.closest('[hidden],[inert],[aria-hidden="true"],[role="dialog"]') &&
    getComputedStyle(el).visibility === 'visible';
  const owners = new WeakMap(),
    reactionTargets = new Map(),
    replyTargets = new Map();
  let nextTarget = 0;
  const targetSession = Date.now().toString(36);
  let observedId,
    routeSince = 0;
  // Two conversations can share a name (the header cannot tell them apart), so such a pane is trusted only once the address
  // has stayed on this conversation for a moment; before, a stale pane of the previous conversation could still be on screen.
  const ambiguous = (rows, row) => rows.some((r) => r.id !== row.id && r.name === row.name);
  const settled = (id) => observedId === id && Date.now() - routeSince > 1500;
  function activePane(row) {
    if (routeId() !== row.id) return null;
    const panes = [...document.querySelectorAll('[role="main"]')].filter((main) => {
      if (!visible(main)) return false;
      const titles = main.querySelectorAll('h1,h2,h3,[role="heading"],[role="grid"][aria-label]');
      return [main, ...titles].some((el) => {
        if (!visible(el) || el.closest('[role="main"]') !== main || el.closest('[data-scope="messages_table"]'))
          return false;
        const label = clip(el.getAttribute('aria-label'), 200);
        const title = label.replace(
          /^(?:tin nhắn (?:trong (?:đoạn|cuộc) chat )?với|đoạn chat với|cuộc trò chuyện với|messages (?:in (?:the )?chat )?with|chat with)\s+/i,
          '',
        );
        return (
          label === row.name ||
          title === row.name ||
          (el.matches('h1,h2,h3,[role="heading"]') && clip(el.innerText, 80) === row.name)
        );
      });
    });
    return panes.length === 1 ? panes[0] : null;
  }
  function threadPane(rows, id) {
    if (routeId() !== id) {
      soon();
      return null;
    }
    if (observedId !== id) {
      observedId = id;
      routeSince = Date.now();
      setTimeout(scan, 450);
      return null;
    }
    const row = rows.find((r) => r.id === id);
    if (!row) return null;
    if (ambiguous(rows, row) && !settled(id)) {
      setTimeout(scan, 600);
      return null;
    }
    const main = activePane(row);
    return { row, main };
  }
  function readLabeledCell(el, x) {
    const self = /^(Bạn|You|Bạn đã gửi|You sent)$/i.test(x[2].trim());
    const msg = { sender: self ? 'Bạn' : clip(x[2], 80), text: x[3].trim().slice(0, 4000), at: parseWhen(x[1]), self };
    if (
      msg.self &&
      el
        .closest('[role="row"]')
        ?.querySelector(
          '[aria-label^="Không gửi được"],[aria-label^="Không thể gửi"],[aria-label^="Failed to send"],[aria-label^="Couldn’t send"]',
        )
    )
      return null;
    const sticker = stickerMedia(el, msg.text);
    if (sticker) msg.text = '[Nhãn dán]';
    else msg.text = attachmentText(msg.text, el);
    return { msg, el, sticker, media: sticker || (MEDIA_RX.test(msg.text) && bigMedia(el)) };
  }
  function readBareCell(el, mid, last) {
    const sticker = stickerMedia(el, '');
    const media = sticker || bigMedia(el);
    if (!media) return null;
    const r = el.getBoundingClientRect(),
      self = !!mid && r.left + r.width / 2 > mid.left + mid.width * 0.5;
    return {
      msg: { sender: self ? 'Bạn' : last.sender, text: sticker ? '[Nhãn dán]' : '', at: last.at, self },
      el,
      sticker,
      media,
    };
  }
  function ownCell(el, id, main) {
    if (!visible(el) || el.closest('[role="main"]') !== main) return null;
    const label = el.getAttribute('aria-label') || '';
    const previous = owners.get(el);
    if (previous && previous.id !== id && previous.label === label) return null;
    if (!previous || previous.id !== id || previous.label !== label)
      owners.set(el, { id, label, token: targetSession + '-' + ++nextTarget });
    return label;
  }
  function readChatCells(main, id) {
    const mid = main.getBoundingClientRect();
    const items = [];
    let last = { sender: '', at: Date.now() };
    for (const el of main.querySelectorAll('[data-scope="messages_table"]')) {
      const label = ownCell(el, id, main);
      if (label === null) continue;
      const x = label.match(
        /^(?:Lúc|At) ((?:\d{1,2}:\d{2}\S*\s+\d{1,2} (?:[Tt]háng|[Tt]hg) \d{1,2}, \d{4})|[^,]+?), (.+?): ([\s\S]*)$/,
      );
      if (isSystemNotice(x)) continue;
      if (x && x[3].trim()) {
        const item = readLabeledCell(el, x);
        if (!item) continue;
        items.push(item);
        last = { sender: item.msg.sender, at: item.msg.at };
      } else if (!label) {
        addBareCell(items, el, mid, last);
      }
    }
    return items;
  }
  function isSystemNotice(match) {
    return (
      match &&
      match[3].includes('Tin nhắn và cuộc gọi mới được bảo mật') &&
      match[3].includes('mã hóa đầu cuối') &&
      /^\d{4},?$/.test(match[2].trim())
    );
  }
  function trimChatCells(items, main) {
    // The same sticker can appear twice (its described cell, then the bare picture cell): keep the first.
    for (let i = items.length - 1; i > 0; i--) {
      if (
        items[i].sticker &&
        items[i - 1].sticker &&
        !owners.get(items[i].el)?.label &&
        owners.get(items[i - 1].el)?.label
      )
        items.splice(i, 1);
    }
    if (
      !items.length &&
      (main.querySelector('[data-scope="messages_table"]') ||
        !main.querySelector('[role="textbox"][contenteditable="true"]'))
    )
      return false;
    // The page keeps hundreds of cells in the DOM; the newest 80 are the ones to report, not the first 80.
    if (items.length > 80) items.splice(0, items.length - 80);
    return true;
  }
  async function attachMedia(items, id) {
    let budget = 8;
    animLeft = 1500000;
    for (let i = items.length - 1; i >= 0 && budget > 0; i--) {
      if (!items[i].media) continue;
      budget--;
      const { key, data } = await mediaData(items[i].media, !!items[i].sticker);
      if (!data) continue;
      if (key) {
        items[i].msg.imageKey = key;
        if (sentImages.has(id + ':' + key)) continue;
      }
      items[i].msg.image = data;
    }
  }
  function sameChatPane(main, row, items) {
    return (
      activePane(row) === main &&
      !items.some(
        ({ el }) =>
          !main.contains(el) || !visible(el) || owners.get(el).label !== (el.getAttribute('aria-label') || ''),
      )
    );
  }
  function setSenderId(el, row, msg, id) {
    // Only an avatar link outside the message body can identify a private thread.
    if (!msg.self && row !== el) {
      const links = [...row.querySelectorAll('a[href*="/t/"]')].filter(
        (a) => !el.contains(a) && !a.contains(el) && a.origin === location.origin && a.querySelector('img,svg image'),
      );
      const peer = links.length === 1 && links[0].pathname.match(/^\/(?:messages\/)?t\/([0-9]+)\/?$/);
      if (peer && peer[1] !== id) msg.senderId = peer[1];
    }
  }
  function setReactionIcons(el, row, msg) {
    const badges = row.querySelectorAll('[aria-label*="reaction" i],[aria-label*="cảm xúc" i]');
    const icons = new Set();
    for (const badge of badges) {
      if (badge === el || !visible(badge)) continue;
      const summary = [
        badge.getAttribute('aria-label'),
        badge.innerText,
        ...[...badge.querySelectorAll('img[alt]')].map((img) => img.alt),
      ].join(' ');
      for (const emoji of summary.match(/👍|❤️?|😂|😆|😮|😢|😡/gu) || []) icons.add(emoji === '❤' ? '❤️' : emoji);
    }
    if (icons.size) msg.reactionIcons = [...icons].join('');
  }
  function registerMessageActions(items, id) {
    reactionTargets.clear();
    replyTargets.clear();
    for (const { el, msg } of items) {
      const owner = owners.get(el);
      // Any cell (also a bare picture or sticker) can be answered with the page's own reply button.
      msg.replyToken = owner.token;
      replyTargets.set(owner.token, { el, owner });
      if (!owner.label) continue;
      msg.reactionToken = owner.token;
      const row = el.closest('[role="row"]') || el;
      setSenderId(el, row, msg, id);
      setReactionIcons(el, row, msg);
      reactionTargets.set(owner.token, { el, owner });
    }
  }
  function chatResult(items, id) {
    rememberImageKeys(items, id);
    // Temporary diagnostics: a photo message whose picture could not be found (structure and sizes only, no content).
    const missed = [...items].reverse().find((it) => MEDIA_RX.test(it.msg.text) && !it.msg.image);
    registerMessageActions(items, id);
    return {
      id,
      messages: items.map((it) => it.msg).filter((msg) => msg.text || msg.image || msg.imageKey),
      ...(missed ? { diag: diagFor(missed.el) } : {}),
    };
  }
  function addBareCell(items, el, mid, last) {
    const item = readBareCell(el, mid, last);
    if (item) items.push(item);
  }
  function rememberImageKeys(items, id) {
    for (const { msg } of items) if (msg.imageKey) sentImages.add(id + ':' + msg.imageKey);
  }
  async function chat(rows, id) {
    const pane = threadPane(rows, id);
    if (!pane?.main) return null;
    const { main, row } = pane;
    const items = readChatCells(main, id);
    if (!trimChatCells(items, main)) return null;
    await attachMedia(items, id);
    if (!sameChatPane(main, row, items)) return null;
    return chatResult(items, id);
  }
  window.__luminaPane = (id) => {
    const row = listed.find((r) => r.id === id);
    return row && (!ambiguous(listed, row) || settled(id)) ? activePane(row) : null;
  };
  let reacting = false;
  // The address a file card links to, handed to the app (which downloads it itself); the page never sends file contents.
  window.__luminaFile = (id, token, request) => {
    const done = (url) => {
      void window.__luminaBridge('file', NONCE, JSON.stringify({ request, url: url || '' }));
    };
    const target = reactionTargets.get(token);
    if (
      !target ||
      target.owner.id !== id ||
      owners.get(target.el) !== target.owner ||
      !window.__luminaPane(id)?.contains(target.el)
    )
      return done('');
    const row = target.el.closest('[role="row"]') || target.el;
    const links = (root) =>
      [...root.querySelectorAll('a[href]')].filter((a) => /^https:\/\//.test(a.href) && !/\/t\/\d+/.test(a.pathname));
    done((links(target.el)[0] || links(row)[0])?.href);
  };
  // Presses the page's own "Reply" button on a message, so the next message sent is a real reply (quoted by Messenger itself).
  window.__luminaReplyTo = async (id, token) => {
    const target = replyTargets.get(token);
    if (!target) return;
    const { el, owner } = target;
    const valid = () =>
      owner.id === id && owners.get(el) === owner && window.__luminaPane(id)?.contains(el) && visible(el);
    if (!valid()) return;
    const row = el.closest('[role="row"]') || el;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const label = (b) => (b.getAttribute('aria-label') || b.innerText || '').trim();
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    for (let i = 0; i < 6 && valid(); i++) {
      await wait(120);
      const buttons = [...row.querySelectorAll('button,[role="button"]')].filter(
        (b) =>
          b.getClientRects().length &&
          !b.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') &&
          /^(reply|trả lời)(?:$| to | cho )/i.test(label(b)),
      );
      if (buttons.length === 1) {
        buttons[0].click();
        return;
      }
    }
  };
  // Types the recovery PIN the app hands over into the page's own PIN dialog. The PIN is never stored or reported back; only ok/reason leave the page.
  let pinning = false;
  window.__luminaPin = async (pin) => {
    const done = (ok, reason) => {
      void window.__luminaBridge('pin', NONCE, JSON.stringify({ ok, reason: reason || '' }));
    };
    if (pinning) return;
    pinning = true;
    try {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const shown = (el) =>
        el.getClientRects().length &&
        !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
        getComputedStyle(el).visibility === 'visible';
      const pinWords = /pin|mã pin|khôi phục|restore/i;
      const findDialog = () => {
        const roots = [...document.querySelectorAll('[role="dialog"]')].filter(shown);
        for (const root of roots.length ? roots : [document.body]) {
          const inputs = [...root.querySelectorAll('input')].filter(
            (i) =>
              shown(i) &&
              !i.disabled &&
              !i.readOnly &&
              (['password', 'tel', 'text', 'number'].includes(i.type) || /numeric/i.test(i.inputMode || '')),
          );
          if (inputs.length && pinWords.test(root.innerText || '')) return { root, inputs };
        }
        return null;
      };
      const found = findDialog();
      if (!found) return done(false, 'no-dialog');
      const { root, inputs } = found;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const fill = (input, value) => {
        input.focus();
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      await submitPinInputs(inputs, root, pin, fill, shown, wait);
      await wait(5000);
      const stuck = !!findDialog();
      done(!stuck, stuck ? 'rejected' : '');
    } catch (_) {
      done(false, 'rejected');
    } finally {
      pinning = false;
    }
  };
  function fillPinCells(inputs, pin, fill) {
    const cells = inputs.filter((i) => i.maxLength === 1);
    if (cells.length >= 4) [...pin].slice(0, cells.length).forEach((digit, i) => fill(cells[i], digit));
    else fill(inputs[0], pin);
    return cells;
  }
  async function submitPinInputs(inputs, root, pin, fill, shown, wait) {
    const cells = fillPinCells(inputs, pin, fill);
    await wait(300);
    const label = (b) => (b.getAttribute('aria-label') || b.innerText || '').trim();
    const buttons = [...root.querySelectorAll('button,[role="button"]')].filter(
      (b) =>
        shown(b) &&
        !b.disabled &&
        b.getAttribute('aria-disabled') !== 'true' &&
        /^(xác nhận|tiếp tục|gửi|confirm|continue|submit|next|ok|done|xong)/i.test(label(b)),
    );
    if (buttons.length) buttons[0].click();
    else {
      const target = cells.length >= 4 ? cells[cells.length - 1] : inputs[0];
      for (const type of ['keydown', 'keypress', 'keyup'])
        target.dispatchEvent(
          new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }),
        );
    }
  }
  function reactionOptions(choices, names, emoji, label) {
    return choices.filter((b) => {
      const name = label(b).toLowerCase();
      return (
        names[emoji]?.includes(name) ||
        (emoji === '😂' && name === '😆') ||
        (emoji && [name, b.querySelector('img')?.alt].includes(emoji)) ||
        (!emoji && (b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true'))
      );
    });
  }
  async function pressReaction(before, buttons, emoji, label, valid, wait) {
    const names = {
      '👍': ['like', 'thích'],
      '❤️': ['love', 'yêu thích', 'yêu'],
      '😂': ['haha', 'ha ha'],
      '😮': ['wow', 'ngạc nhiên'],
      '😢': ['sad', 'buồn'],
      '😡': ['angry', 'phẫn nộ'],
      '': ['remove reaction', 'gỡ cảm xúc', 'xóa cảm xúc'],
    };
    const known = new Set([...Object.keys(names), ...Object.values(names).flat(), '😆']);
    known.delete('');
    for (let i = 0; i < 12; i++) {
      await wait();
      if (!valid() || !navigator.onLine) return false;
      const fresh = buttons(document).filter((b) => !before.has(b));
      const choices = fresh.filter((b) => known.has(label(b).toLowerCase()) || known.has(b.querySelector('img')?.alt));
      if (choices.length < 3) continue;
      const options = reactionOptions(choices, names, emoji, label);
      if (options.length === 1) {
        options[0].click();
        return true;
      }
    }
    return false;
  }
  window.__luminaReact = async (id, token, emoji, request) => {
    const done = (ok) => {
      void window.__luminaBridge('reaction', NONCE, JSON.stringify({ request, ok }));
    };
    if (reacting || !navigator.onLine) return done(false);
    const target = reactionTargets.get(token);
    if (!target) return done(false);
    const { el, owner } = target;
    const valid = () =>
      owner.id === id &&
      owners.get(el) === owner &&
      el.getAttribute('aria-label') === owner.label &&
      window.__luminaPane(id)?.contains(el) &&
      visible(el);
    if (!valid()) return done(false);
    reacting = true;
    let ok = false;
    try {
      const row = el.closest('[role="row"]') || el;
      const buttons = (root) =>
        [...root.querySelectorAll('button,[role="button"],[role="menuitem"],[role="menuitemradio"]')].filter(
          (b) =>
            b.getClientRects().length &&
            !b.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') &&
            getComputedStyle(b).visibility === 'visible',
        );
      const label = (b) => (b.getAttribute('aria-label') || b.querySelector('img')?.alt || b.innerText || '').trim();
      const wait = () => new Promise((resolve) => setTimeout(resolve, 75));
      row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await wait();
      const triggers = buttons(row).filter((b) =>
        /^(react( to message)?|bày tỏ cảm xúc|thả cảm xúc)(?:$| với | to )/i.test(label(b)),
      );
      if (triggers.length !== 1 || !valid()) return;
      const before = new Set(buttons(document));
      triggers[0].click();
      ok = await pressReaction(before, buttons, emoji, label, valid, wait);
    } finally {
      reacting = false;
      done(ok);
    }
  };
  // Unsends one of the account's own messages for everyone through the page's own "More" menu. Every step acts only on an element it found.
  let unsending = false;
  async function openUnsendDialog(row, poll, pick, wait, shown) {
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const more = await poll(() => pick(row, 'button,[role="button"]', /^(thêm|more)/i));
    if (!more) return null;
    const before = new Set(document.querySelectorAll('[role="menuitem"],[role="menu"] [role="button"]'));
    more.click();
    const item = await poll(() =>
      pick(document, '[role="menuitem"],[role="menu"] [role="button"]', /^(gỡ|xóa|remove|unsend|thu hồi)/i).filter(
        (b) => !before.has(b),
      ),
    );
    if (!item) return null;
    item.click();
    let dialog = null;
    for (let i = 0; i < 12 && !dialog; i++) {
      await wait(150);
      dialog = [...document.querySelectorAll('[role="dialog"]')].filter(shown).pop() || null;
    }
    return dialog;
  }
  async function confirmUnsend(dialog, pick, wait) {
    const choices = pick(dialog, 'input[type="radio"],[role="radio"],label', /(thu hồi|unsend).*(mọi người|everyone)/i);
    if (choices.length > 1) return false;
    if (choices.length === 1) choices[0].click();
    else if (pick(dialog, 'input[type="radio"],[role="radio"]', /./).length) return false;
    await wait(200);
    const confirms = pick(dialog, 'button,[role="button"]', /^(gỡ|xóa|thu hồi|remove|unsend)/i);
    if (confirms.length !== 1) return false;
    confirms[0].click();
    return true;
  }
  async function waitForRemoval(el, owner, wait) {
    for (let i = 0; i < 20; i++) {
      await wait(150);
      if (!el.isConnected || !visible(el) || el.getAttribute('aria-label') !== owner.label) return true;
    }
    return false;
  }
  window.__luminaUnsend = async (id, token, request) => {
    const done = (ok, reason) => {
      void window.__luminaBridge('unsend', NONCE, JSON.stringify({ request, ok, reason: reason || '' }));
    };
    if (unsending) return done(false, 'busy');
    const target = reactionTargets.get(token);
    if (!target) return done(false, 'not-found');
    const { el, owner } = target;
    const valid = () =>
      owner.id === id &&
      owners.get(el) === owner &&
      el.getAttribute('aria-label') === owner.label &&
      window.__luminaPane(id)?.contains(el) &&
      visible(el);
    if (!window.__luminaPane(id) || !valid()) return done(false, 'no-chat');
    unsending = true;
    let ok = false,
      reason = 'not-found';
    try {
      const row = el.closest('[role="row"]') || el;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const shown = (b) =>
        b.getClientRects().length &&
        !b.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') &&
        getComputedStyle(b).visibility === 'visible';
      const label = (b) => (b.getAttribute('aria-label') || b.innerText || '').trim();
      const pick = (root, selector, rx) =>
        [...root.querySelectorAll(selector)].filter((b) => shown(b) && rx.test(label(b)));
      const poll = async (find) => {
        for (let i = 0; i < 12; i++) {
          if (!valid()) return null;
          const found = find();
          if (found.length === 1) return found[0];
          await wait(150);
        }
        return null;
      };
      const dialog = await openUnsendDialog(row, poll, pick, wait, shown);
      if (!dialog || !(await confirmUnsend(dialog, pick, wait))) return;
      reason = 'failed';
      ok = await waitForRemoval(el, owner, wait);
      if (ok) reason = '';
    } finally {
      unsending = false;
      done(ok, reason);
    }
  };
  window.__luminaScan = () => {
    void scan();
  };
  // Chats older than a week show a date instead of "3 ngày": "20 thg 12", "20/12", "20/12/2025" or a weekday. Returns seconds ago, or null.
  const WEEKDAYS = {
    'chủ nhật': 0,
    cn: 0,
    'thứ hai': 1,
    t2: 1,
    'thứ ba': 2,
    t3: 2,
    'thứ tư': 3,
    t4: 3,
    'thứ năm': 4,
    t5: 4,
    'thứ sáu': 5,
    t6: 5,
    'thứ bảy': 6,
    t7: 6,
  };
  function labelDateAge(m, now, since) {
    const day = +m[1],
      month = +m[2];
    if (day < 1 || day > 31 || month < 1 || month > 12) return null;
    let year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : now.getFullYear();
    let d = new Date(year, month - 1, day, 12, 0, 0);
    if (!m[3] && d.getTime() > now.getTime()) d = new Date(year - 1, month - 1, day, 12, 0, 0);
    return since(d);
  }
  function ageOfDateLabel(raw) {
    const text = raw.replace(/^[·•\s]+|[·•\s]+$/g, '').toLowerCase();
    const now = new Date();
    const since = (d) => Math.max(0, Math.round((now.getTime() - d.getTime()) / 1000));
    let m =
      text.match(/^(\d{1,2})\s*(?:thg|th|tháng)\s*(\d{1,2})(?:\s*,?\s*(\d{4}))?$/) ||
      text.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
    if (m) return labelDateAge(m, now, since);
    if (text in WEEKDAYS) {
      const d = new Date(now);
      d.setHours(12, 0, 0, 0);
      let back = (d.getDay() - WEEKDAYS[text] + 7) % 7;
      if (back === 0) back = 7;
      d.setDate(d.getDate() - back);
      return since(d);
    }
    return null;
  }
  // Only provider controls and status labels count. Message text and previews
  // are user-controlled and cannot establish friendship or first contact.
  function firstRequest(link, pane) {
    return classifyContactTags(collectContactLabels(link, pane).map((t) => clip(t, 200)));
  }
  function collectContactLabels(link, pane) {
    const labels = [link.getAttribute('aria-label') || ''];
    for (const root of [link, pane]) {
      if (!root) continue;
      for (const el of root.querySelectorAll('[aria-label],[role="status"],[role="button"],button')) {
        if (!visible(el) || el.closest('[data-scope="messages_table"],[contenteditable="true"]')) continue;
        labels.push(el.getAttribute('aria-label') || '');
        if (el.matches('[role="status"],[role="button"],button')) labels.push(el.innerText);
      }
    }
    return labels;
  }
  function classifyContactTags(tags) {
    if (
      tags.some((t) =>
        /^(friends|bạn bè|unfriend|hủy kết bạn|you are friends on facebook|các bạn là bạn bè trên facebook)[.!]?$/i.test(
          t,
        ),
      )
    )
      return false;
    const outside = tags.some((t) =>
      /^(add friend|thêm bạn bè|kết bạn|not friends|chưa kết bạn|(?:các bạn|bạn và .+) (?:không|chưa) (?:phải )?là bạn bè trên facebook|you (?:and .+ )?(?:are not|aren’t|aren't) friends on facebook)[.!]?$/i.test(
        t,
      ),
    );
    const first = tags.some((t) =>
      /^(new message request|tin nhắn đang chờ mới|lời mời nhắn tin mới|tin nhắn đầu tiên từ .+|first message from .+)(?:[,:] .+)?$/i.test(
        t,
      ),
    );
    return outside && first;
  }
  // Conversations known to be groups (several people spoke in them); the app keeps the flag once it has seen it.
  const groupIds = new Set();
  // A group row shows several small portraits left of its title; a private chat shows one. Seen-receipt avatars sit right of the text and are ignored.
  function stackedPortraits(link) {
    const title = link.querySelector('span[dir="auto"]');
    if (!title) return false;
    const edge = title.getBoundingClientRect().left + 2,
      sources = new Set();
    for (const picture of link.querySelectorAll('img:not([alt]),img[alt=""],svg image')) {
      const box = picture.getBoundingClientRect();
      if (box.width < 20 || box.width > 64 || box.right > edge) continue;
      const source =
        picture.currentSrc ||
        picture.getAttribute('src') ||
        picture.getAttribute('xlink:href') ||
        picture.getAttribute('href') ||
        '';
      if (source) sources.add(source);
    }
    return sources.size >= 2;
  }
  // The preview of a group names who wrote it ("Bình: ok"); it counts only when that name is one of the people in the default title ("An, Bình và Chi").
  function namedSpeaker(title, preview) {
    const speaker = /^([^:]{1,40}): /.exec(preview)?.[1].trim().toLowerCase();
    if (!speaker || /^(bạn|you)$/.test(speaker)) return false;
    const people = title
      .split(/,\s*|\s+(?:và|and)\s+/)
      .map((person) => person.trim().toLowerCase())
      .filter(Boolean);
    return people.length > 1 && people.includes(speaker);
  }
  function appendPreviewText(line, state, parts) {
    if (/^Tin nhắn chưa đọc:?/i.test(line)) state.unread = true;
    const text = line.replace(/^Tin nhắn chưa đọc:?\s*/i, '').replace(/^[·•\s]+|[·•\s]+$/g, '');
    if (text) parts.push(text);
  }
  function previewLine(line, state, parts) {
    if (/^[·•\s]+$/.test(line) || /^(Trả lời|Trao đổi thêm|Reply|Chat)\?$/i.test(line)) return;
    if (/^[·•\s]*(vừa xong|vừa mới|just now|now)$/i.test(line)) {
      state.hasTime = true;
      return;
    }
    const t = line
      .replace(/^[·•\s]+|[·•\s]+$/g, '')
      .match(/^(\d+)\s*(giây|phút|giờ|ngày|tuần|tháng|năm|s|m|h|d|w|y)$/i);
    if (t) {
      state.age = Number(t[1]) * units[t[2].toLowerCase()];
      state.hasTime = true;
      return;
    }
    const since = ageOfDateLabel(line);
    if (since !== null) {
      state.age = since;
      state.hasTime = true;
      return;
    }
    appendPreviewText(line, state, parts);
  }
  function threadPreview(lines) {
    const state = { age: 0, unread: false, hasTime: false };
    const parts = [];
    for (const line of lines.slice(1)) previewLine(line, state, parts);
    return { ...state, preview: clip(parts.join(' '), 160) };
  }
  function listThreads() {
    const seen = new Set(),
      rows = [],
      links = new Map();
    for (const a of document.querySelectorAll(SEL)) {
      const m = (a.getAttribute('href') || '').match(/\/messages\/(?:requests\/)?(?:e2ee\/)?t\/([^/?#]+)/);
      if (!m || seen.has(m[1])) continue;
      const lines = a.innerText
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !/^(Đang hoạt động|Active now|Hoạt động .+ trước)$/i.test(l));
      if (!lines.length) continue;
      seen.add(m[1]);
      links.set(m[1], a);
      // Row text is: name, preview, "· time", plus noise such as "Trả lời?" and the unread prefix.
      const { age, unread, hasTime, preview } = threadPreview(lines);
      const name = clip(lines[0], 80);
      rows.push({
        id: m[1],
        name,
        preview,
        age,
        hasTime,
        unread,
        img: imgUrl(a),
        group: groupIds.has(m[1]) || stackedPortraits(a) || namedSpeaker(name, preview),
      });
      if (rows.length >= 40) break;
    }
    return { rows, links };
  }
  function emptyList() {
    // Trang đã đăng nhập nhưng đang ở chỗ khác (bảng tin, video…) do chuyển trang trong Facebook không nạp lại script, hoặc kẹt ở trang một thread (kể cả E2EE) không có hàng hội thoại: quay về hộp thư, mỗi lần cách nhau 15 giây.
    if (
      /(^|\.)facebook\.com$/.test(location.hostname) &&
      /(^|;\s*)c_user=/.test(document.cookie) &&
      (!/^\/(messages|login|checkpoint|two_step_verification|recover|device-based|privacy|policies|help)/.test(
        location.pathname,
      ) ||
        /^\/messages\/(?:e2ee\/|requests\/)*t\//.test(location.pathname))
    ) {
      try {
        const lastBack = Number(sessionStorage.getItem('__luminaToMessages') || 0);
        if (Date.now() - lastBack > 15000) {
          sessionStorage.setItem('__luminaToMessages', String(Date.now()));
          location.replace(__FACEBOOK_MESSAGES_URL__);
          return;
        }
      } catch {
        /* storage unavailable */
      }
    }
    // Không đọc được hàng hội thoại nào (chưa đăng nhập, bị Facebook chặn hoặc giao diện đổi): báo về để app ghi log, tối đa mỗi 60 giây.
    if (Date.now() - (window.__luminaEmptyAt || 0) > 60000) {
      window.__luminaEmptyAt = Date.now();
      void window.__luminaBridge(
        'empty',
        NONCE,
        JSON.stringify({
          path: location.pathname.slice(0, 40),
          title: document.title.slice(0, 40),
          hidden: document.hidden,
          w: innerWidth,
          links: document.querySelectorAll('a[href*="/messages/"]').length,
          rows: document.querySelectorAll(SEL).length,
          dialog: clip(document.querySelector('[role="dialog"]')?.innerText, 60),
          main: clip(document.querySelector('[role="main"]')?.innerText, 60),
        }),
      );
    }
  }
  function profileSlug(a, r) {
    if (
      !visible(a) ||
      a.closest('[data-scope="messages_table"]') ||
      clip(a.innerText || a.getAttribute('aria-label'), 80) !== r.name
    )
      return null;
    let link;
    try {
      link = new URL(a.getAttribute('href'), location.href);
    } catch {
      return null;
    }
    if (!['https://www.facebook.com', 'https://facebook.com', 'https://m.facebook.com'].includes(link.origin))
      return null;
    const slug =
      link.pathname === '/profile.php'
        ? link.searchParams.get('id')?.match(/^[0-9]+$/)?.[0]
        : link.pathname.match(/^[/]([a-zA-Z0-9.]+)[/]?$/)?.[1];
    return slug ?? null;
  }
  function roomDetails(pane, r) {
    const profiles = new Set();
    for (const a of pane.querySelectorAll(
      'header a[href], h1 a[href], h2 a[href], h3 a[href], [role="banner"] a[href], [role="heading"] a[href], a[href]:has([role="heading"]), a[href]:has(h2)',
    )) {
      const slug = profileSlug(a, r);
      if (slug) profiles.add(slug);
    }
    if (profiles.size === 1) r.profile = [...profiles][0];
    const head = pane.querySelector('header,[role="banner"],[role="toolbar"]');
    const total =
      head && visible(head) && !head.closest('[data-scope="messages_table"]')
        ? /(\d{1,4})\s*(?:thành viên|members?)\b/i.exec(head.innerText)
        : null;
    if (total) r.members = Number(total[1]);
  }
  function fillThread(r, id, rows, links, portrait) {
    const pane = r.id === id && (!ambiguous(rows, r) || settled(id)) ? activePane(r) : null;
    r.firstRequest = firstRequest(links.get(r.id), pane);
    if (pane) {
      roomDetails(pane, r);
    }
    const url = r.img;
    delete r.img;
    r.avatar = portrait(r.id, url);
    if ((!url || retryAvatar.has(url)) && pane) {
      const header = pane.querySelector('header,[role="banner"],[role="toolbar"]');
      if (header && visible(header) && !header.closest('[data-scope="messages_table"]')) {
        r.avatar = portrait(r.id, imgUrl(header.querySelector('svg[role="img"]')));
      }
    }
  }
  function trackOpenedGroup(opened, rows, id) {
    // Two different people other than the user writing in one conversation make it a group.
    if (
      id &&
      new Set((opened?.messages || []).filter((item) => !item.self && item.sender).map((item) => item.sender)).size >= 2
    )
      groupIds.add(id);
    for (const r of rows) if (groupIds.has(r.id)) r.group = true;
  }
  function reportThreadScan(rows, opened, selfAvatar, pending) {
    const json = JSON.stringify({
      self: { id: selfId(), name: clip(selfName(), 80), avatar: selfAvatar },
      threads: rows,
      chat: opened,
    });
    if (json === last) return;
    last = json;
    window.__luminaChangedAt = Date.now();
    for (const [k, v] of pending) sentAvatar.set(k, v);
    void window.__luminaBridge('threads', NONCE, json);
  }
  async function scan() {
    if (busy) {
      rescan = true;
      return;
    }
    busy = true;
    try {
      const id = routeId(),
        { rows, links } = listThreads();
      listed = rows;
      if (!rows.length) {
        emptyList();
        return;
      }
      const selfUrl = imgUrl(document.querySelector('[role="banner"] svg[role="img"]'));
      const pending = new Map();
      // Fetch list portraits independently of chat navigation and unread status.
      // A slow CDN must not delay the message snapshot.
      function portrait(key, url) {
        if (!url || sentAvatar.get(key) === url) return '';
        if (cache.has(url)) {
          pending.set(key, url);
          return cache.get(url);
        }
        if (loadingAvatars.size < 4 && !loadingAvatars.has(url) && !(retryAvatar.get(url) > Date.now())) {
          loadingAvatars.add(url);
          avatar(url).then((data) => {
            loadingAvatars.delete(url);
            if (!data) retryAvatar.set(url, Date.now() + 60000);
            else retryAvatar.delete(url);
            soon();
          });
        }
        return '';
      }
      const selfAvatar = portrait('self', selfUrl);
      for (const row of rows) fillThread(row, id, rows, links, portrait);
      const opened = await chat(rows, id);
      // Temporary diagnostics: a thread is open but no message was read from it; report at most every 30 seconds.
      if (id && !(opened?.messages || []).length && Date.now() - (window.__luminaChatDiagAt || 0) > 30000) {
        window.__luminaChatDiagAt = Date.now();
        void window.__luminaBridge(
          'chatdiag',
          NONCE,
          JSON.stringify({
            path: location.pathname.slice(0, 40),
            rows: (opened?.messages || []).length,
            dialog: clip(document.querySelector('[role="dialog"]')?.innerText, 80),
            main: clip(document.querySelector('[role="main"]')?.innerText, 80),
          }),
        );
      }
      trackOpenedGroup(opened, rows, id);
      reportThreadScan(rows, opened, selfAvatar, pending);
    } finally {
      busy = false;
      if (rescan) {
        rescan = false;
        soon();
      }
    }
  }
  // Scan as soon as the page changes (debounced), with a slow timer as a safety net.
  let timer = 0,
    lastRun = 0;
  const soon = () => {
    if (timer) return;
    timer = setTimeout(
      () => {
        timer = 0;
        lastRun = Date.now();
        void scan();
      },
      Math.max(50, 250 - (Date.now() - lastRun)),
    );
  };
  new MutationObserver(soon).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributeFilter: ['aria-hidden', 'aria-label', 'hidden', 'src', 'href'],
  });
  setInterval(scan, 4000);
  // Chốt an toàn: nếu bản đọc được không đổi trong 10 phút (trang có thể đã ngừng nhận tin mới), nạp lại trang hộp thư; tối đa mỗi 10 phút một lần.
  const startedAt = Date.now();
  setInterval(() => {
    try {
      if (
        !/(^|\.)facebook\.com$/.test(location.hostname) ||
        !/^\/messages/.test(location.pathname) ||
        !/(^|;\s*)c_user=/.test(document.cookie)
      )
        return;
      const quiet = Date.now() - (window.__luminaChangedAt || startedAt);
      const lastReload = Number(sessionStorage.getItem('__luminaReloaded') || 0);
      if (quiet > 600000 && Date.now() - lastReload > 600000) {
        sessionStorage.setItem('__luminaReloaded', String(Date.now()));
        location.reload();
      }
    } catch {
      /* storage unavailable */
    }
  }, 60000);
  soon();
})();
