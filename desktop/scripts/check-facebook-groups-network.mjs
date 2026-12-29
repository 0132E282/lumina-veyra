import { readToml } from './toml.mjs';

const urls = await readToml(new URL('../configs/urls.toml', import.meta.url));
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const source = await readFile('src-tauri/src/browser-scripts/facebook-groups-network.js', 'utf8');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage();
  await page.addInitScript({ content: source });
  await page.route('https://www.facebook.com/**', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { edges: [{ node: { __typename: 'Group', name: 'private name', id: 'private-id' } }], page_info: { has_next_page: true, end_cursor: 'private-cursor' } }, token: 'private-token' }) })
    : route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>test</title>' }));
  await page.goto('https://www.facebook.com/groups/feed/');
  await page.evaluate(async () => {
    const body = name => new URLSearchParams({ fb_api_req_friendly_name: name, token: 'private-token' });
    await fetch('/api/graphql/', { method: 'POST', body: body('GroupsCometListQuery') });
    await fetch('/api/graphql/', { method: 'POST', body: body('GroupsCometListMutation') });
    await fetch('/api/graphql/', { method: 'POST', body: body('GroupsCometUser123Query') });
    await new Promise(resolve => { const xhr = new XMLHttpRequest(); xhr.open('POST', '/api/graphql/'); xhr.addEventListener('loadend', resolve); xhr.send(body('GroupsCometListQuery')); });
  });
  await page.waitForFunction(() => window.__luminaGroupNetwork().some(item => item.responses === 2));
  const output = await page.evaluate(() => window.__luminaGroupNetwork());
  assert.deepEqual(output, [{ operation: 'GroupsCometListQuery', responses: 2, groups: 2, edges: 2, pageInfo: 2, hasNext: 2 }]);
  assert.ok(!JSON.stringify(output).includes('private'));
  const reader = (await readFile('src-tauri/src/browser-scripts/facebook-groups.js', 'utf8')).replace('__FACEBOOK_JOINED_GROUPS_URL__', JSON.stringify(urls.facebookJoinedGroups)).replaceAll('__GROUP_NONCE__', 'test').replaceAll('18000', '200').replaceAll('setTimeout(step, 1000)', 'setTimeout(step, 60)').replace('setTimeout(step, 1500)', 'setTimeout(step, 20)');
  const integrated = await browser.newPage();
  await integrated.addInitScript(() => { window.groupReports = []; window.ipc = { postMessage: body => window.groupReports.push(JSON.parse(body)) }; });
  await integrated.addInitScript({ content: source });
  await integrated.addInitScript({ content: reader });
  await integrated.route('https://www.facebook.com/**', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { node: { __typename: 'Group', name: 'private name' } } }) })
    : route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><nav><h2>Nhóm bạn đã tham gia</h2><a href="/groups/123/">Tên nhóm thử</a></nav><script>fetch('/api/graphql/', {method:'POST', body:new URLSearchParams({fb_api_req_friendly_name:'GroupsCometListQuery',token:'private-token'})})</script>` }));
  await integrated.goto('https://www.facebook.com/groups/feed/');
  await integrated.waitForFunction(() => window.groupReports.some(row => row[0] === 'group-sync-progress' && JSON.parse(row[2]).diagnostics.network?.length));
  const progress = await integrated.evaluate(() => window.groupReports.find(row => row[0] === 'group-sync-progress' && JSON.parse(row[2]).diagnostics.network?.length));
  assert.deepEqual(JSON.parse(progress[2]).diagnostics.network, [{ operation: 'GroupsCometListQuery', responses: 1, groups: 1, edges: 0, pageInfo: 0, hasNext: 0 }]);
  assert.ok(!JSON.stringify(progress).includes('private'));
  await integrated.close();
  const joined = await browser.newPage();
  const png = await joined.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 40; const ctx = canvas.getContext('2d'); ctx.fillStyle = '#4267b2'; ctx.fillRect(0, 0, 40, 40); return canvas.toDataURL('image/png').split(',')[1]; });
  await joined.addInitScript(() => { window.groupReports = []; window.ipc = { postMessage: body => window.groupReports.push(JSON.parse(body)) }; });
  await joined.addInitScript({ content: source });
  await joined.addInitScript({ content: reader });
  await joined.route('https://scontent.fbcdn.net/**', route => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'image/png' }, body: Buffer.from(png, 'base64') }));
  await joined.route('https://www.facebook.com/**', route => {
    if (route.request().method() === 'POST') {
      const edges = Array.from({ length: 20 }, (_, i) => ({ node: {
        __typename: 'Group', viewer_join_state: 'MEMBER', id: String(21 + i), name: `Nhóm ${21 + i}`, url: i === 0 ? '/groups/slug-21/' : `/groups/${21 + i}/`, profile_picture: i === 0 ? { uri: 'https://scontent.fbcdn.net/group.png?signature=private' } : i === 1 ? { uri: 'https://evil.test/group.png' } : null,
      } }));
      edges.push({ node: { __typename: 'Group', viewer_join_state: 'NOT_MEMBER', id: '999', name: 'Gợi ý' } });
      edges.push({ node: { __typename: 'Group', viewer_join_state: 'MEMBER', id: '998', name: 'Ngoài Facebook', url: 'https://invalid.test/groups/998/' } });
      edges.push({ node: { __typename: 'Group', viewer_join_state: 'MEMBER', id: '1', name: 'Nhóm 1', url: '/groups/1/' } });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { viewer: { all_joined_groups: { tab_groups_list: { edges, page_info: { has_next_page: false } } } } } }) });
    }
    const firstPage = Array.from({ length: 20 }, (_, i) => `<a href="/groups/${i + 1}/">Nhóm ${i + 1}</a>`).join('');
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><main><h2>Tất cả các nhóm bạn đã tham gia (94)</h2>${firstPage}<div style="height:8000px"></div></main><script>let sent = false; window.addEventListener('scroll', () => { if (sent) return; sent = true; fetch('/api/graphql/', {method:'POST', body:new URLSearchParams({fb_api_req_friendly_name:'GroupsCometAllJoinedGroupsSectionPaginationQuery'})}); });</script>` });
  });
  await joined.goto('https://www.facebook.com/groups/joins/');
  await joined.waitForFunction(() => window.groupReports.some(row => row[0] === 'group-sync-result'), null, { timeout: 15000 });
  const synced = await joined.evaluate(() => JSON.parse(window.groupReports.find(row => row[0] === 'group-sync-result')[2]));
  assert.equal(synced.groups.length, 40);
  assert.equal(synced.groups.find(group => group.id === 'slug-21').source_id, '21');
  assert.match(synced.groups.find(group => group.id === 'slug-21').image, /^data:image\/jpeg;base64,/);
  assert.equal(Object.hasOwn(synced.groups.find(group => group.id === '22'), 'image'), false);
  assert.ok(!JSON.stringify(synced).includes('signature'));
  assert.equal(synced.groups.find(group => group.id === '1').source_id, '1');
  assert.ok(!synced.groups.some(group => group.id === '999'));
  assert.ok(!synced.groups.some(group => group.id === '998'));
  assert.equal(synced.accountId, '12345');
  await joined.close();
  console.log('PASS: fetch/XHR query summaries, mutation exclusion and no private response data');
} finally { await browser.close(); }
