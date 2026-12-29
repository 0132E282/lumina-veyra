// Read only entries from the account's labelled groups sidebar; never collect the feed or suggestions.
(() => {
  if (window.top !== window || window.__luminaGroupReader) return;
  window.__luminaGroupReader = true;
  const nonce = '__GROUP_NONCE__';
  const report = (kind, data) => {
    if (kind === 'group-sync-progress' && typeof window.__luminaGroupNetwork === 'function')
      data.diagnostics.network = window.__luminaGroupNetwork();
    window.ipc.postMessage(JSON.stringify([kind, nonce, JSON.stringify(data)]));
  };
  const groups = new Map();
  const pendingImages = new Map();
  const imageQueue = [];
  let imageActive = 0;
  const paintImage = async (group, blob) => {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 40;
      canvas.height = 40;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(bitmap, 0, 0, 40, 40);
      const data = canvas.toDataURL('image/jpeg', 0.6);
      if (data.length <= 2048) group.image = data;
    } finally {
      bitmap.close();
    }
  };
  const groupSidebars = () => {
    const sidebars = [...document.querySelectorAll('[role="navigation"], nav, aside')];
    if (/^\/groups\/joins\/?$/.test(location.pathname))
      sidebars.push(...document.querySelectorAll('[role="main"], main'));
    return sidebars;
  };
  const countScrollables = (sidebars) => {
    const sidebarScrollables = new Set();
    for (const sidebar of sidebars) {
      for (const node of [sidebar, ...[...sidebar.querySelectorAll('div,section,[role="region"]')].slice(0, 1500)]) {
        if (node.scrollHeight > node.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(node).overflowY))
          sidebarScrollables.add(node);
      }
    }
    diagnostics.sidebarScrollables = sidebarScrollables.size;
  };
  const describeSidebars = (sidebars) => {
    const labelledSections = sidebars.flatMap((sidebar) =>
      [...sidebar.querySelectorAll('[aria-label]')].filter((element) => {
        const kind = sectionKind(element.getAttribute('aria-label') || '');
        return (kind === 'joined' || kind === 'yours') && !element.closest('a[href]');
      }),
    );
    diagnostics.navRegions = sidebars.length;
    diagnostics.labelledRegions = labelledSections.length;
    diagnostics.sidebarLinks = new Set(
      sidebars.flatMap((sidebar) => [...sidebar.querySelectorAll('a[href*="/groups/"]')]),
    ).size;
    countScrollables(sidebars);
    return labelledSections;
  };
  const pruneKnownLists = (sidebars) => {
    for (const list of knownLists.keys())
      if (!list.isConnected || !sidebars.some((sidebar) => sidebar.contains(list))) knownLists.delete(list);
  };
  const ambiguousGroupLinks = (parent) => {
    const links = [...parent.querySelectorAll('a[href]')].filter((link) => {
      try {
        return /^\/groups\/[^/]+\/?$/.test(new URL(link.href, location.href).pathname);
      } catch {
        return false;
      }
    });
    return new Set(links.map((link) => link.href)).size > 1;
  };
  const activityFor = (section, text, element, region) => {
    let activity = text;
    if (section === 'yours' && !recentActivity.test(activity)) {
      let parent = element.parentElement;
      for (let depth = 0; parent && parent !== region && depth < 4; depth++, parent = parent.parentElement) {
        if (ambiguousGroupLinks(parent)) break;
        activity = parent.innerText || '';
        if (recentActivity.test(activity)) break;
      }
    }
    return activity;
  };
  const rememberList = (element, region, section) => {
    const list = element.closest('[role="list"],ul,ol');
    if (
      list &&
      region.contains(list) &&
      ![...list.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].some((heading) => !heading.closest('a[href]'))
    ) {
      knownLists.set(list, section);
    }
  };
  const recordGroup = (element, id, name, reasons) => {
    reasons.matchedLinks.add(element);
    if (groups.has(id)) {
      reasons.duplicateGroups.add(element);
      const img = element.querySelector('img');
      if (img) queueImage(groups.get(id), img.currentSrc || img.src);
      return false;
    }
    const group = { id: id, name: name.slice(0, 120) };
    groups.set(id, group);
    const img = element.querySelector('img');
    queueImage(group, img ? img.currentSrc || img.src : pendingImages.get(id));
    pendingImages.delete(id);
    addScrollParents(element);
    return groups.size >= 500;
  };
  const groupLinkId = (element) => {
    let url;
    try {
      url = new URL(element.href, location.href);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' || !/(^|\.)facebook\.com$/.test(url.hostname)) return null;
    const match = /^\/groups\/([a-zA-Z0-9._-]{1,128})\/?$/.exec(url.pathname);
    if (!match || /^(feed|discover|joins|create|settings|search|notifications)$/i.test(match[1])) return null;
    return match[1];
  };
  const collectLink = (element, region, section, reasons) => {
    const id = groupLinkId(element);
    if (!id) return false;
    if (!section) {
      reasons.outsideSection.add(element);
      return false;
    }
    const text = element.innerText || element.getAttribute('aria-label') || '';
    const activity = activityFor(section, text, element, region);
    // The generic “Your groups” section also has other links; recent-activity rows are the observed group list.
    if (section === 'yours' && !recentActivity.test(activity)) {
      reasons.missingActivity.add(element);
      return false;
    }
    const name = clean(text.split(/\n+/)[0] || '').replace(
      /\s+(?:lần hoạt động gần nhất|hoạt động gần đây|last active|last activity).*$/i,
      '',
    );
    if (!name) {
      const img = element.querySelector('img');
      if (img && pendingImages.size < 500) pendingImages.set(id, img.currentSrc || img.src);
      return false;
    }
    rememberList(element, region, section);
    return recordGroup(element, id, name, reasons);
  };
  const headingSection = (element, section, markSection) => {
    if (element.closest('a[href*="/groups/"]')) return section;
    const kind = sectionKind(element.innerText || element.getAttribute('aria-label') || '');
    if (kind) {
      section = kind === 'other' ? '' : kind;
      if (section) markSection(element);
    } else if (element.matches('h1,h2,h3,h4,h5,h6,[role="heading"]')) section = '';
    return section;
  };
  const collectRegion = (region, reasons, markSection) => {
    let section = knownLists.get(region) || sectionKind(region.getAttribute('aria-label') || '');
    if (section === 'other') section = '';
    if (section) markSection(region);
    for (const element of region.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],span,a[href]')) {
      if (!isVisible(element)) continue;
      if (!element.matches('a[href]')) {
        section = headingSection(element, section, markSection);
        continue;
      }
      if (collectLink(element, region, section, reasons)) break;
    }
  };
  const updateDiagnostics = (matched, reasons) => {
    // The full "Your groups" page may paginate on the document, not in a sidebar container.
    const pageScroller = document.scrollingElement;
    if (
      matched &&
      /^\/groups\/joins\/?$/.test(location.pathname) &&
      pageScroller &&
      pageScroller.scrollHeight > pageScroller.clientHeight + 4
    ) {
      scrollCandidates.add(pageScroller);
      scrollTargets.add(pageScroller);
    }
    for (const node of scrollCandidates) if (!node.isConnected) scrollCandidates.delete(node);
    for (const node of scrollTargets) if (!node.isConnected) scrollTargets.delete(node);
    diagnostics.scrollCandidates = scrollCandidates.size;
    diagnostics.scrollTargets = scrollTargets.size;
    for (const [reason, links] of Object.entries(reasons)) diagnostics[reason] = links.size;
  };
  const mergeNetworkGroup = (group) => {
    const existing = groups.get(group.id);
    if (existing) {
      if (group.source_id) existing.source_id = group.source_id;
      if (group.image_url) queueImage(existing, group.image_url);
    } else if (groups.size < 500) {
      groups.set(group.id, group);
      if (group.image_url) queueImage(group, group.image_url);
    }
  };
  const readNetworkGroups = () => {
    if (/^\/groups\/joins\/?$/.test(location.pathname) && typeof window.__luminaJoinedGroupNetwork === 'function') {
      for (const group of window.__luminaJoinedGroupNetwork()) {
        mergeNetworkGroup(group);
      }
    }
  };
  const reportResult = () => {
    const owner = accountId();
    const result = [...groups.values()].map(({ id, name, source_id }) => ({ id, name, source_id }));
    const encoder = new TextEncoder();
    let budget = 110000 - encoder.encode(JSON.stringify(result)).length;
    for (const group of result) {
      const image = groups.get(group.id)?.image;
      if (image && image.length + 20 <= budget) {
        group.image = image;
        budget -= image.length + 20;
      }
    }
    report(
      groups.size && owner ? 'group-sync-result' : 'group-sync-error',
      groups.size && owner
        ? { readerVersion: 9, accountId: owner, groups: result }
        : { message: 'Chưa xác nhận được tài khoản hoặc danh sách nhóm của bạn.' },
    );
  };
  const scrollGroups = () => {
    // Each scan follows a one-second render window; continue while the list can scroll.
    for (const target of scrollTargets) {
      const before = target.scrollTop;
      diagnostics.maxScroll = Math.max(diagnostics.maxScroll, target.scrollHeight - target.clientHeight);
      target.scrollTop += Math.max(300, target.clientHeight * 0.8);
      if (target.scrollTop > before) diagnostics.scrollMoves++;
      diagnostics.maxOffset = Math.max(diagnostics.maxOffset, target.scrollTop);
    }
  };
  const scanGroups = () => {
    steps++;
    const hasMoreToScroll = [...scrollTargets].some(
      (target) => target.scrollTop + target.clientHeight < target.scrollHeight - 4,
    );
    // Reaching the bottom can start an asynchronous page request before a loading indicator appears.
    settledScans = !loading && !hasMoreToScroll && groups.size === previousGroupCount ? settledScans + 1 : 0;
    previousGroupCount = groups.size;
    const scanLimit = loading || hasMoreToScroll || steps > 20 ? 40 : 20;
    report('group-sync-progress', {
      readerVersion: 9,
      seen: groups.size,
      steps: Math.min(steps, 40),
      scanLimit,
      diagnostics,
    });
    if ((steps >= 20 && settledScans >= 5) || (steps >= 40 && hasMoreToScroll) || steps >= 45 || groups.size >= 500) {
      if ((imageActive || imageQueue.length) && steps < 40) {
        setTimeout(step, 1000);
        return true;
      }
      reportResult();
      return true;
    }
    scrollGroups();
    return false;
  };
  const waitUntilVisible = () => {
    if (!hiddenSince) hiddenSince = Date.now();
    if (Date.now() - hiddenSince >= 15000) {
      report('group-sync-error', { reason: 'window_hidden' });
    } else {
      report('group-sync-progress', { readerVersion: 9, seen: groups.size, steps, scanLimit: 40, diagnostics });
      setTimeout(step, 1000);
    }
  };
  const readImages = () => {
    while (imageActive < 4 && imageQueue.length) {
      const { group, url } = imageQueue.shift();
      imageActive++;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal })
        .then(async (response) => {
          if (!response.ok || Number(response.headers.get('content-length')) > 100000) return;
          const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (!/^image\/(jpeg|png|webp)$/.test(type) || !response.body) return;
          const reader = response.body.getReader();
          const chunks = [];
          let total = 0;
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > 100000) {
              controller.abort();
              return;
            }
            chunks.push(value);
          }
          const blob = new Blob(chunks, { type });
          await paintImage(group, blob);
        })
        .catch(() => {})
        .finally(() => {
          clearTimeout(timeout);
          imageActive--;
          readImages();
        });
    }
  };
  const queuedImages = new Set();
  const queueImage = (group, value) => {
    if (!value || group.image || queuedImages.has(group.id)) return;
    let url;
    try {
      url = new URL(value);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.fbcdn.net') || url.port || url.username || url.password)
      return;
    queuedImages.add(group.id);
    imageQueue.push({ group, url: url.href });
    readImages();
  };
  const scrollTargets = new Set();
  const scrollCandidates = new Set();
  // Preserve the scope of a stable semantic list when its heading is virtualized away.
  const knownLists = new Map();
  const diagnostics = {
    navRegions: 0,
    labelledRegions: 0,
    sidebarLinks: 0,
    sidebarScrollables: 0,
    scrollCandidates: 0,
    scrollTargets: 0,
    scrollMoves: 0,
    maxScroll: 0,
    maxOffset: 0,
    outsideSection: 0,
    missingActivity: 0,
    duplicateGroups: 0,
    matchedLinks: 0,
  };
  const startedAt = Date.now();
  let steps = 0;
  let foundSection = false;
  let followingJoinedList = false;
  let loading = false;
  let settledScans = 0;
  let previousGroupCount = 0;
  let hiddenSince = 0;
  const accountId = () => {
    for (const script of document.querySelectorAll('script')) {
      const text = script.textContent || '';
      const start = text.indexOf('CurrentUserInitialData');
      if (start < 0) continue;
      const match = text.slice(start, start + 800).match(/"USER_ID":"(\d{1,30})"/);
      if (match) return match[1];
    }
    return '';
  };
  const clean = (value) => value.trim().replace(/\s+/g, ' ');
  const isVisible = (element) => element.getClientRects().length && !element.closest('[hidden],[aria-hidden="true"]');
  const recentActivity = /(?:lần hoạt động gần nhất|hoạt động gần đây|last active|last activity)/i;
  const sectionKind = (value) => {
    const text = clean(value).replace(/\s*\(\d+\)$/, '');
    if (
      /^(?:(?:tất cả )?các )?(nhóm bạn đã tham gia|nhóm bạn tham gia|nhóm bạn quản lý|nhóm do bạn quản lý|groups you(?:'|’)ve joined|groups you manage|groups you(?:'|’)re an admin of)$/i.test(
        text,
      )
    )
      return 'joined';
    if (/^(?:nhóm của bạn|your groups)$/i.test(text)) return 'yours';
    if (
      /^(?:nhóm gợi ý|nhóm được gợi ý|gợi ý cho bạn|nhóm bạn có thể thích|suggested groups|groups you may like|suggested for you|lời mời|yêu cầu đang chờ|pending requests|invites)$/i.test(
        text,
      )
    )
      return 'other';
    return '';
  };
  const addScrollParents = (element) => {
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight + 4) {
        scrollCandidates.add(node);
        if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) scrollTargets.add(node);
      }
    }
  };
  const followJoinedList = () => {
    if (followingJoinedList || !/^\/groups\/feed\/?$/.test(location.pathname)) return false;
    for (const anchor of document.querySelectorAll('[role="navigation"] a[href], nav a[href], aside a[href]')) {
      if (!isVisible(anchor)) continue;
      let url;
      try {
        url = new URL(anchor.href, location.href);
      } catch {
        continue;
      }
      if (
        url.protocol !== 'https:' ||
        !/(^|\.)facebook\.com$/.test(url.hostname) ||
        !/^\/groups\/joins\/?$/.test(url.pathname)
      )
        continue;
      followingJoinedList = true;
      location.assign(__FACEBOOK_JOINED_GROUPS_URL__);
      return true;
    }
    return false;
  };
  const collect = () => {
    if (!/(^|\.)facebook\.com$/.test(location.hostname) || !/^\/groups\/(?:feed|joins)\/?$/.test(location.pathname))
      return false;
    let matched = false;
    const markSection = (element) => {
      matched = true;
      foundSection = true;
      addScrollParents(element);
    };
    const reasons = {
      outsideSection: new Set(),
      missingActivity: new Set(),
      duplicateGroups: new Set(),
      matchedLinks: new Set(),
    };
    const sidebars = groupSidebars();
    loading = sidebars.some((sidebar) =>
      [...sidebar.querySelectorAll('span,div,[role="status"]')]
        .slice(0, 1500)
        .some(
          (element) =>
            isVisible(element) &&
            /^(?:đang tải|loading)(?:…|\.{0,3})$/i.test(
              clean(element.innerText || element.getAttribute('aria-label') || ''),
            ),
        ),
    );
    const labelledSections = describeSidebars(sidebars);
    pruneKnownLists(sidebars);
    for (const region of new Set([...sidebars, ...labelledSections, ...knownLists.keys()])) {
      collectRegion(region, reasons, markSection);
    }
    updateDiagnostics(matched, reasons);
    return matched || foundSection;
  };
  const step = () => {
    if (document.visibilityState === 'hidden') {
      waitUntilVisible();
      return;
    }
    hiddenSince = 0;
    if (followJoinedList()) return;
    const ready = collect();
    readNetworkGroups();
    if (!ready && Date.now() - startedAt >= 18000) {
      report('group-sync-error', { message: 'Không tìm thấy danh sách nhóm của bạn trên Facebook.' });
      return;
    }
    if (!ready)
      report('group-sync-progress', { readerVersion: 9, seen: groups.size, steps, scanLimit: 20, diagnostics });
    if (ready && scanGroups()) return;
    setTimeout(step, 1000);
  };
  setTimeout(step, 1500);
})();
