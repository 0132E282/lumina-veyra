// Temporary, in-memory structural diagnostics for read-only group queries.
(() => {
  if (window.top !== window || window.__luminaGroupNetwork) return;
  const operations = new Map();
  const joinedGroups = new Map();
  const nameOf = (body) => {
    try {
      const params = typeof body === 'string' ? new URLSearchParams(body) : body;
      const value = params && typeof params.get === 'function' ? params.get('fb_api_req_friendly_name') : '';
      return typeof value === 'string' && /^GroupsComet[A-Za-z]{1,65}Query$/.test(value) ? value : '';
    } catch {
      return '';
    }
  };
  const graphql = (input) => {
    try {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      return url.origin === 'https://www.facebook.com' && url.pathname === '/api/graphql/';
    } catch {
      return false;
    }
  };
  const groupId = (node) => {
    let id = typeof node.id === 'string' ? node.id : '';
    if (typeof node.url === 'string') {
      try {
        const url = new URL(node.url, location.origin);
        const match = /^\/groups\/([a-zA-Z0-9._-]{1,128})\/?$/.exec(url.pathname);
        if (url.protocol !== 'https:' || !/(^|\.)facebook\.com$/.test(url.hostname) || !match) return '';
        id = match[1];
      } catch {
        return '';
      }
    }
    return id;
  };
  const groupImage = (node) => {
    let imageUrl;
    try {
      const image = new URL(node.profile_picture?.uri);
      if (
        image.protocol === 'https:' &&
        image.hostname.endsWith('.fbcdn.net') &&
        !image.port &&
        !image.username &&
        !image.password
      )
        imageUrl = image.href;
    } catch {}
    return imageUrl;
  };
  const recordGroup = (edge) => {
    const node = edge?.node;
    if (node?.__typename !== 'Group' || node.viewer_join_state !== 'MEMBER') return;
    const id = groupId(node);
    const sourceId = typeof node.id === 'string' && /^\d{1,30}$/.test(node.id) ? node.id : null;
    const groupName = typeof node.name === 'string' ? node.name.trim().replace(/\s+/g, ' ') : '';
    if (
      !/^[a-zA-Z0-9._-]{1,128}$/.test(id) ||
      id === '.' ||
      id === '..' ||
      !groupName ||
      groupName.length > 120 ||
      /[\x00-\x1f\x7f]/.test(groupName)
    )
      return;
    const imageUrl = groupImage(node);
    if (joinedGroups.size < 500 || joinedGroups.has(id))
      joinedGroups.set(id, { id, name: groupName, ...(sourceId && { source_id: sourceId }), image_url: imageUrl });
  };
  const queueChildObjects = (node, pending) => {
    for (const child of Object.values(node)) if (child && typeof child === 'object') pending.push(child);
  };
  const countGroupNodes = (value) => {
    const pending = [value];
    let visited = 0,
      groups = 0,
      edges = 0,
      pageInfo = 0,
      hasNext = 0;
    while (pending.length && visited < 5000) {
      const node = pending.pop();
      if (!node || typeof node !== 'object') continue;
      visited++;
      if (node.__typename === 'Group') groups++;
      if (Array.isArray(node.edges)) edges += node.edges.length;
      if (node.page_info && typeof node.page_info === 'object') {
        pageInfo++;
        if (node.page_info.has_next_page === true) hasNext++;
      }
      queueChildObjects(node, pending);
    }
    return { groups, edges, pageInfo, hasNext };
  };
  const inspect = (name, text) => {
    if (!name || text.length > 256000) return;
    let value;
    try {
      value = JSON.parse(text.replace(/^for\s*\(;;\);\s*/, ''));
    } catch {
      return;
    }
    if (name === 'GroupsCometAllJoinedGroupsSectionPaginationQuery' && /^\/groups\/joins\/?$/.test(location.pathname)) {
      const edges = value?.data?.viewer?.all_joined_groups?.tab_groups_list?.edges;
      if (Array.isArray(edges))
        for (const edge of edges) {
          recordGroup(edge);
        }
    }
    const { groups, edges, pageInfo, hasNext } = countGroupNodes(value);
    if (!operations.has(name) && operations.size >= 12) return;
    const previous = operations.get(name) || {
      operation: name,
      responses: 0,
      groups: 0,
      edges: 0,
      pageInfo: 0,
      hasNext: 0,
    };
    previous.responses = Math.min(1000, previous.responses + 1);
    previous.groups = Math.min(10000, previous.groups + groups);
    previous.edges = Math.min(10000, previous.edges + edges);
    previous.pageInfo = Math.min(10000, previous.pageInfo + pageInfo);
    previous.hasNext = Math.min(10000, previous.hasNext + hasNext);
    operations.set(name, previous);
  };
  const capture = async (name, response) => {
    try {
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > 256000) return;
      const reader = response.body.getReader(),
        chunks = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 256000) {
          void reader.cancel();
          return;
        }
        chunks.push(value);
      }
      const data = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.byteLength;
      }
      inspect(name, new TextDecoder().decode(data));
    } catch {}
  };
  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const name = graphql(input) ? nameOf(init?.body) : '';
    const result = originalFetch.apply(this, arguments);
    if (name)
      result
        .then((response) => {
          void capture(name, response.clone());
        })
        .catch(() => {});
    return result;
  };
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const endpoints = new WeakMap();
  XMLHttpRequest.prototype.open = function (method, url) {
    endpoints.set(this, graphql(String(url)));
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const name = endpoints.get(this) ? nameOf(body) : '';
    if (name)
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status >= 200 && this.status < 300 && (!this.responseType || this.responseType === 'text'))
              inspect(name, this.responseText);
          } catch {}
        },
        { once: true },
      );
    return originalSend.apply(this, arguments);
  };
  window.__luminaGroupNetwork = () => [...operations.values()].map((item) => ({ ...item }));
  window.__luminaJoinedGroupNetwork = () => [...joinedGroups.values()].map((item) => ({ ...item }));
})();
