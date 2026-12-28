(() => {
  const { owner, text, nonce, origin, expires, pageName } = __POST_CONFIG__;
  let attempted = false;
  let finished = false;
  let reason = 'page';
  const finish = (state) => {
    if (finished) return;
    finished = true;
    void window.__luminaBridge('personal-post-result', nonce, JSON.stringify(state === 'failed' ? { state, reason } : { state }));
  };
  const visible = (element) => !!element && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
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
      try { name = JSON.parse(snippet.match(/"NAME"\s*:\s*("(?:[^"\\]|\\.)*")/)?.[1] || '""'); } catch { return false; }
      reason = 'page_mismatch';
      return user !== owner && name.trim() === pageName;
    }
    return false;
  };
  const verify = () => {
    reason = 'page';
    if (!Number.isSafeInteger(expires) || Date.now() >= expires || location.origin !== origin || location.pathname.replace(/\/$/, '') !== '/post/create') return null;
    reason = 'identity';
    if (!identity()) return null;
    reason = 'editor';
    const editors = [...document.querySelectorAll('[role="textbox"][contenteditable="true"]')];
    if (editors.length !== 1 || !visible(editors[0])) return null;
    const editor = editors[0];
    // Trình soạn bài của Trang không có liên kết tác giả; danh tính đã được đối chiếu ở identity().
    if (pageName) return editor;
    reason = 'author';
    let region = editor;
    let images = [];
    for (let i = 0; i < 15 && region.parentElement; i++) {
      region = region.parentElement;
      images = [...region.querySelectorAll('img[alt*="Ảnh đại diện"], img[alt*="profile picture" i]')].filter(visible);
      if (images.length) break;
    }
    if (images.length !== 1) return null;
    const author = images[0].closest('a[href]');
    if (!author) return null;
    let href;
    try { href = new URL(author.href, location.href); } catch { return null; }
    reason = 'author_mismatch';
    if (href.origin !== origin || !((href.pathname === '/profile.php' && href.searchParams.get('id') === owner) || href.pathname.replace(/\/$/, '') === `/${owner}`)) return null;
    return editor;
  };
  const content = (element) => element.innerText.replace(/\r\n/g, '\n').trim();
  const run = () => {
    if (finished || attempted) return;
    try {
      if (sessionStorage.getItem(`lumina-post-${nonce}`)) return finish('unknown');
    } catch { return finish('unknown'); }
    try {
      const editor = verify();
      if (!editor) return;
      reason = 'editor_not_empty';
      if (content(editor)) return finish('failed');
      editor.focus();
      reason = 'insert';
      if (!document.execCommand('insertText', false, text)) return finish('failed');
      const expected = text.replace(/\r\n/g, '\n').trim();
      if (verify() !== editor) return finish('failed');
      reason = 'content';
      if (content(editor) !== expected) return finish('failed');
      const buttons = [...document.querySelectorAll('button, [role="button"]')].filter((button) => /^(đăng|post)$/i.test((button.getAttribute('aria-label') || button.innerText || '').trim()) && visible(button));
      reason = 'button';
      if (buttons.length !== 1 || buttons[0].disabled || buttons[0].getAttribute('aria-disabled') === 'true') return finish('failed');
      // Record before clicking; navigation or process loss must never trigger an automatic retry.
      sessionStorage.setItem(`lumina-post-${nonce}`, 'attempted');
      attempted = true;
      buttons[0].click();
      setTimeout(() => finish('unknown'), 10000);
    } catch { reason = 'other'; finish(attempted ? 'unknown' : 'failed'); }
  };
  const timer = setInterval(() => { if (finished) clearInterval(timer); else run(); }, 300);
  setTimeout(() => { clearInterval(timer); finish(attempted ? 'unknown' : 'failed'); }, 30000);
})();
