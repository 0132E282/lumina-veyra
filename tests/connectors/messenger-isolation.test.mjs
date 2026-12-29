import urls from '../../cli/configs/urls.json' with { type: 'json' };
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../cli/src/services/messenger/personal_page.js', import.meta.url), 'utf8').replaceAll('__FACEBOOK_MESSAGES_URL__', JSON.stringify(urls.facebookMessages));
const scanner = source.slice(source.indexOf('  const stickerLabel ='), source.indexOf('  const bigMedia =')) + source.slice(source.indexOf('  const routeId ='), source.indexOf('  window.__luminaPane ='));
const rows = [{ id: '12', name: 'Alpha' }, { id: '123', name: 'Beta' }];

function fixture() {
  const location = { pathname: '/messages/t/12' };
  const cells = [];
  const element = (label = '') => ({
    querySelectorAll: () => [],
    getAttribute: () => label,
    getClientRects: () => [1],
    closest: selector => selector === '[role="main"]' ? main : null,
    matches: () => false,
  });
  const heading = element();
  heading.matches = () => true;
  heading.innerText = 'Alpha';
  const main = {
    ...element(),
    querySelector: () => null,
    querySelectorAll: selector => selector.includes('messages_table') ? cells : [heading],
    getBoundingClientRect: () => ({}),
    contains: el => cells.includes(el),
  };
  const context = {
    document: { querySelectorAll: () => [main] }, location,
    getComputedStyle: () => ({ visibility: 'visible' }),
    clip: text => text, parseWhen: () => 1, setTimeout() {}, scan() {},
    MEDIA_RX: /^Photo/, bigMedia: () => true, sentImages: new Set(),
  };
  const chat = runInNewContext(scanner + '\nchat', context);
  return { chat: id => chat(rows, id), context, heading, cells, element, location };
}

test('Switching routes before headings and message cells update keeps the old chat private', async () => {
  const { chat, heading, cells, element, location } = fixture();
  cells.push(element('Lúc 12:03, Alpha: old'));
  await chat('12');
  assert.equal((await chat('12')).messages[0].text, 'old');
  location.pathname = '/messages/e2ee/t/123';
  await chat('123');
  assert.equal(await chat('123'), null);
  heading.innerText = 'Beta';
  assert.equal(await chat('123'), null);
  cells.push(element('Lúc 12:04, Beta: new'));
  const result = await chat('123');
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].text, 'new');
});

test('A route change during photo decoding discards the scan and keeps the photo retryable', async () => {
  const { chat, context, cells, element, location } = fixture();
  cells.push(element('Lúc 12:03, Alpha: Photo'));
  context.mediaData = async () => {
    location.pathname = '/messages/t/123';
    return { key: 'abc', data: 'data:image/jpeg;base64,AA==' };
  };
  await chat('12');
  assert.equal(await chat('12'), null);
  assert.equal(context.sentImages.size, 0);
});

test('First contact requires a new incoming request and non-friend status', () => {
  const classify = runInNewContext(source.slice(source.indexOf('  function firstRequest('), source.indexOf('  async function scan()', source.indexOf('  function firstRequest('))) + '\nfirstRequest', {
    visible: () => true, clip: value => value.trim(),
  });
  const link = (...tags) => ({
    innerText: 'New message request',
    getAttribute: () => '',
    querySelectorAll: () => tags.map(label => ({
      closest: () => null, getAttribute: () => label, matches: () => false,
    })),
  });
  assert.equal(classify(link('Add friend')), false);
  assert.equal(classify(link('New message request')), false);
  assert.equal(classify(link('Friends', 'New message request', 'Add friend')), false);
  assert.equal(classify(link('Lời mời nhắn tin mới', 'Thêm bạn bè')), true);
  assert.equal(classify(link('New message request'), link("You aren't friends on Facebook")), true);
});

test('Messenger reads small stickers and ignores the linked avatar', async () => {
  const { chat, context, cells, element } = fixture();
  const cell = element('Lúc 12:03, Alpha: Có một nhãn dán');
  const sticker = { ...element(), clientWidth: 64, clientHeight: 64 };
  cell.querySelectorAll = selector => selector === 'img,canvas' ? [{ ...sticker, closest: () => ({}) }, sticker] : [];
  cells.push(cell);
  context.bigMedia = () => {};
  context.mediaData = async (node, transparent) => {
    assert.equal(node, sticker);
    assert.equal(transparent, true);
    return { key: 'img', data: 'data:image/png;base64,AA==' };
  };
  await chat('12');
  const msg = (await chat('12')).messages[0];
  assert.equal(msg.text, '[Nhãn dán]');
  assert.equal(msg.image, 'data:image/png;base64,AA==');
});
