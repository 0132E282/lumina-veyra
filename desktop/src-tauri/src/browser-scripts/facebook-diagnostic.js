(() => {
  const { owner, nonce, origin } = __DIAGNOSTIC_CONFIG__;
  const codes = [
    ['audience', /^(đối tượng|audience)$/i],
    ['ai', /^(nhãn ai|ai label|label ai)$/i],
    ['groups', /^(chia sẻ lên nhóm|chia sẻ vào nhóm|share to (a )?group)$/i],
    ['monetization', /^(kiếm tiền|monetization)$/i],
    ['story', /^(chia sẻ lên tin|chia sẻ lên story|share to (your )?story)$/i],
    ['boost', /^(quảng bá|boost post)$/i],
    ['schedule', /^(lên lịch|schedule|schedule post)$/i],
  ];
  const visible = (element) =>
    !!element && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  const verifiedIdentity = () => {
    for (const script of document.scripts) {
      const source = script.textContent || '';
      const index = source.indexOf('CurrentUserInitialData');
      if (index < 0) continue;
      const snippet = source.slice(index, index + 1500);
      const user = snippet.match(/"USER_ID"\s*:\s*"(\d{1,30})"/)?.[1];
      const account = snippet.match(/"ACCOUNT_ID"\s*:\s*"(\d{1,30})"/)?.[1];
      if (user && account) return user === owner && account === owner;
    }
    return false;
  };
  const verifiedAuthor = (editor) => {
    let region = editor,
      images = [];
    for (let i = 0; i < 15 && region.parentElement; i++) {
      region = region.parentElement;
      images = [...region.querySelectorAll('img[alt*="Ảnh đại diện"], img[alt*="profile picture" i]')].filter(visible);
      if (images.length) break;
    }
    const link = images.length === 1 ? images[0].closest('a[href]') : null;
    if (link)
      try {
        const href = new URL(link.href, location.href);
        return (
          href.origin === origin &&
          ((href.pathname === '/profile.php' && href.searchParams.get('id') === owner) ||
            href.pathname.replace(/\/$/, '') === `/${owner}`)
        );
      } catch {
        /* invalid link */
      }
    return false;
  };
  const inspect = () => {
    const result = { page: false, identity: false, editor: false, author: false, options: [] };
    result.page = location.origin === origin && location.pathname.replace(/\/$/, '') === '/post/create';
    if (!result.page) return result;
    result.identity = verifiedIdentity();
    const editors = [...document.querySelectorAll('[role="textbox"][contenteditable="true"]')];
    result.editor = editors.length === 1 && visible(editors[0]);
    if (result.editor) {
      result.author = verifiedAuthor(editors[0]);
    }
    const controls = [
      ...document.querySelectorAll('button, [role="button"], [role="switch"], [role="checkbox"]'),
    ].filter(visible);
    result.options = codes
      .filter(([, pattern]) =>
        controls.some((control) =>
          pattern.test((control.getAttribute('aria-label') || control.innerText || '').trim()),
        ),
      )
      .map(([code]) => code);
    return result;
  };
  setTimeout(() => {
    void window.__luminaBridge('personal-composer-diagnostic', nonce, JSON.stringify(inspect()));
  }, 6000);
})();
