(() => {
  const { owner, text, nonce, origin, expires, pageName } = __POST_CONFIG__;
  let attempted = false;
  let finished = false;
  let reason = 'page';
  const finish = (state) => {
    if (finished) return;
    finished = true;
    void window.__luminaBridge('personal-post-result', nonce, JSON.stringify({ state, reason }));
  };
  // Chỉ phản hồi tạo bài của chính Facebook, sau khi ta bấm Đăng, mới chứng minh bài đã đăng.
  let clicked = false;
  const creating = (url, body) => {
    try {
      const target = new URL(typeof url === 'string' ? url : url.url, location.href);
      if (!clicked || target.origin !== origin || target.pathname !== '/api/graphql/') return false;
      const params = typeof body === 'string' ? new URLSearchParams(body) : body;
      return params?.get?.('fb_api_req_friendly_name') === 'ComposerStoryCreateMutation';
    } catch {
      return false;
    }
  };
  const confirmPost = (body) => {
    try {
      // Phản hồi có thể gồm nhiều dòng JSON; dòng đầu là kết quả tạo bài.
      const value = JSON.parse(body.replace(/^for\s*\(;;\);\s*/, '').split('\n')[0]);
      if (!value.errors?.length && value.data?.story_create?.story) {
        reason = 'confirmed';
        finish('published');
      }
    } catch {}
  };
  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const watched = creating(input, init?.body);
    const result = originalFetch.apply(this, arguments);
    if (watched)
      result
        .then((response) => response.clone().text())
        .then(confirmPost)
        .catch(() => {});
    return result;
  };
  const urls = new WeakMap();
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    urls.set(this, String(url));
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (creating(urls.get(this), body))
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status >= 200 && this.status < 300) confirmPost(this.responseText);
          } catch {}
        },
        { once: true },
      );
    return originalSend.apply(this, arguments);
  };
  const visible = (element) =>
    !!element && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  const identity = () => {
    for (const script of document.scripts) {
      const source = script.textContent || '';
      const index = source.indexOf('CurrentUserInitialData');
      if (index < 0) continue;
      const snippet = source.slice(index, index + 1500);
      const user = snippet.match(/"USER_ID"\s*:\s*"(\d{1,30})"/)?.[1];
      const account = snippet.match(/"ACCOUNT_ID"\s*:\s*"(\d{1,30})"/)?.[1];
      if (!user || !account) continue;
      if (account !== owner) return false;
      if (!pageName) return user === owner;
      // Đăng bằng Trang: tài khoản vẫn là owner, danh tính đang dùng là Trang có đúng tên đã nhập.
      let name = '';
      try {
        name = JSON.parse(snippet.match(/"NAME"\s*:\s*("(?:[^"\\]|\\.)*")/)?.[1] || '""');
      } catch {
        return false;
      }
      reason = 'page_mismatch';
      return user !== owner && name.trim() === pageName;
    }
    return false;
  };
  // Trang cá nhân không có /post/create (chỉ Trang mới có): soạn trong hộp "Tạo bài viết" mở từ bảng feed.
  const path = () => location.pathname.replace(/\/$/, '');
  const atHome = () => !pageName && path() === '';
  const composer = () =>
    atHome()
      ? [...document.querySelectorAll('[role="dialog"]')].find(
          (dialog) =>
            visible(dialog) &&
            /tạo bài viết|create post/i.test(
              `${dialog.getAttribute('aria-label') || ''} ${dialog.querySelector('h1,h2,[role="heading"]')?.textContent || ''}`,
            ),
        ) || null
      : document;
  const loadedAt = Date.now();
  let opened = false;
  // Đưa về đúng khung soạn; trả về true khi còn đang chuyển.
  const open = () => {
    if (pageName) return false;
    if (path() === '/post/create') {
      if (Date.now() - loadedAt < 8000 || document.querySelector('[role="textbox"][contenteditable="true"]'))
        return false;
      location.assign(`${origin}/`);
      return true;
    }
    if (!atHome() || composer()) return false;
    const trigger = [...document.querySelectorAll('[role="button"]')].find(
      (button) =>
        visible(button) &&
        /bạn đang nghĩ gì|what's on your mind|what’s on your mind/i.test(
          button.innerText || button.getAttribute('aria-label') || '',
        ),
    );
    reason = 'editor';
    if (trigger && !opened) {
      opened = true;
      trigger.click();
    }
    return true;
  };
  const authorImages = (editor) => {
    let region = editor;
    let images = [];
    for (let i = 0; i < 15 && region.parentElement; i++) {
      region = region.parentElement;
      images = [...region.querySelectorAll('img[alt*="Ảnh đại diện"], img[alt*="profile picture" i]')].filter(visible);
      if (images.length) break;
    }
    return images;
  };
  const verify = () => {
    reason = 'page';
    if (
      !Number.isSafeInteger(expires) ||
      Date.now() >= expires ||
      location.origin !== origin ||
      (path() !== '/post/create' && !atHome())
    )
      return null;
    reason = 'identity';
    if (!identity()) return null;
    reason = 'editor';
    const editors = [...(composer()?.querySelectorAll('[role="textbox"][contenteditable="true"]') || [])];
    if (editors.length !== 1 || !visible(editors[0])) return null;
    const editor = editors[0];
    // Trình soạn bài của Trang không có liên kết tác giả; danh tính đã được đối chiếu ở identity().
    if (pageName) return editor;
    reason = 'author';
    return verifiedAuthorEditor(editor);
  };
  const verifiedAuthorEditor = (editor) => {
    const images = authorImages(editor);
    // Khung soạn mới có thể không gắn liên kết vào ảnh tác giả; identity() đã xác nhận phiên đang dùng đúng tài khoản.
    // Chỉ chặn khi có liên kết và liên kết đó trỏ sang người khác.
    reason = 'author_mismatch';
    for (const author of images.map((image) => image.closest('a[href]')).filter(Boolean)) {
      let href;
      try {
        href = new URL(author.href, location.href);
      } catch {
        return null;
      }
      if (
        href.origin !== origin ||
        !(
          (href.pathname === '/profile.php' && href.searchParams.get('id') === owner) ||
          href.pathname.replace(/\/$/, '') === `/${owner}`
        )
      )
        return null;
    }
    return editor;
  };
  // Trình soạn của Facebook tách mỗi dòng thành một đoạn: bỏ khác biệt về dòng trống và khoảng trắng không ngắt.
  const normalize = (value) =>
    value
      .replace(/\r\n/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]*\n\s*/g, '\n')
      .trim();
  const content = (element) => normalize(element.innerText);
  const paste = (element) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  };
  const retryContent = (editor, current, tries, pasted, again) => {
    if (!tries) {
      reason = current ? 'content' : 'insert';
      return finish('failed');
    }
    if (!current && !pasted && tries <= 17) {
      paste(editor);
      return again(true);
    }
    return again(pasted);
  };
  const press = (editor, expected, tries, pasted) => {
    if (finished) return;
    try {
      const again = (next) => void setTimeout(() => press(editor, expected, tries - 1, next), 300);
      reason = 'content';
      if (verify() !== editor) return finish('failed');
      const current = content(editor);
      // Chữ hiện chậm một nhịp: chờ; gõ không vào thì dán một lần (chỉ khi ô vẫn trống, để không bị lặp chữ).
      if (current !== expected) {
        return retryContent(editor, current, tries, pasted, again);
      }
      const buttons = [...composer().querySelectorAll('button, [role="button"]')].filter(
        (button) =>
          /^(đăng|post)$/i.test((button.getAttribute('aria-label') || button.innerText || '').trim()) &&
          visible(button),
      );
      reason = 'button';
      if (buttons.length !== 1 || buttons[0].disabled || buttons[0].getAttribute('aria-disabled') === 'true') {
        return tries ? again(pasted) : finish('failed');
      }
      // Record before clicking; navigation or process loss must never trigger an automatic retry.
      sessionStorage.setItem(`lumina-post-${nonce}`, 'attempted');
      clicked = true;
      buttons[0].click();
      // Cửa sổ đóng ngay khi báo kết quả: chờ đủ lâu để Facebook gửi xong bài.
      setTimeout(() => {
        reason = 'clicked';
        finish('unknown');
      }, 20000);
    } catch {
      reason = 'press_error';
      finish('unknown');
    }
  };
  const insertContent = (editor) => {
    editor.focus();
    reason = 'insert';
    // Đặt con trỏ vào trong ô soạn, nếu không lệnh chèn chữ không có chỗ để ghi.
    const range = document.createRange();
    range.selectNodeContents(editor.querySelector('p') || editor);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.execCommand('insertText', false, text);
  };
  const replayPending = () => {
    try {
      // Trang tải lại sau khi bấm Đăng: chưa đóng cửa sổ ngay, để yêu cầu đăng kịp hoàn tất.
      if (sessionStorage.getItem(`lumina-post-${nonce}`)) {
        attempted = true;
        setTimeout(() => {
          reason = 'reloaded';
          finish('unknown');
        }, 12000);
        return true;
      }
    } catch {
      finish('unknown');
      return true;
    }
    return false;
  };
  const run = () => {
    if (finished || attempted || replayPending()) return;
    try {
      if (open()) return;
      const editor = verify();
      if (!editor) return;
      reason = 'editor_not_empty';
      if (content(editor)) return finish('failed');
      insertContent(editor);
      // Nút Đăng chỉ sáng sau khi Facebook cập nhật giao diện: chờ vài giây; chưa bấm thì chắc chắn chưa đăng.
      attempted = true;
      press(editor, normalize(text), 20, false);
    } catch {
      reason = 'other';
      finish(attempted ? 'unknown' : 'failed');
    }
  };
  const timer = setInterval(() => {
    if (finished) clearInterval(timer);
    else run();
  }, 300);
  setTimeout(() => {
    clearInterval(timer);
    if (!attempted) finish('failed');
  }, 30000);
})();
