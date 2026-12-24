import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeMailHtml, buildMailSrcdoc, mailCsp, safeExternalUrl } from './mail-document.ts';
import { allowRemoteImagesFrom, remoteImagesAllowed } from './mail-image-policy.ts';

const DANGEROUS =
  '<div onclick="x()" style="color:red"><script>alert(1)</script><form action="https://evil"><input name=a><b>in form</b></form>' +
  '<object data="x"></object><embed src="x"><iframe src="https://evil"><p>nested</p></iframe>' +
  '<a href="javascript:alert(1)" onmouseover="y()">bad</a><a href="&#106;avascript:alert(1)">bad2</a><a href=" java\nscript:alert(1)">bad3</a><a href="https://ok.example/a?b=1&amp;c=2">ok</a>' +
  '<img src="x" onerror="alert(1)"><img src="javascript:alert(1)"><img src="file:///etc/passwd"></div>';

test('removes script, event handlers, javascript: links, forms and nested embeds', () => {
  const { html } = sanitizeMailHtml(DANGEROUS);
  for (const bad of [
    '<script',
    'alert(1)',
    'onclick',
    'onerror',
    'onmouseover',
    'javascript:',
    '<form',
    '<input',
    '<object',
    '<embed',
    '<iframe',
    'nested',
    'file:',
    'evil',
  ])
    assert.ok(!html.toLowerCase().includes(bad), `${bad} in ${html}`);
  assert.match(html, /in form/);
  assert.match(
    html,
    /<a href="https:\/\/ok\.example\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer nofollow">ok<\/a>/,
  );
  assert.match(html, /style="color:red"/);
});

test('keeps layout: tables, inline style, <style> blocks, body colours and embedded images', () => {
  const src =
    '<html><head><title>t</title><meta http-equiv="refresh" content="0;url=https://evil"><base href="https://evil/"><style>.a{color:#123;background:url(https://t.example/p.png)} @import url(https://evil/x.css);</style></head>' +
    '<body bgcolor="#ffffff" style="background:#fafafa"><table width="600" cellpadding="0"><tr><td colspan="2" style="padding:8px"><img src="data:image/png;base64,AAAA" width="50" alt="logo"></td></tr></table></body></html>';
  const { html } = sanitizeMailHtml(src);
  assert.match(html, /<table width="600" cellpadding="0">/);
  assert.match(html, /<td colspan="2" style="padding:8px">/);
  assert.match(html, /<img src="data:image\/png;base64,AAAA" width="50" alt="logo">/);
  assert.match(html, /<div class="lm-body" bgcolor="#ffffff" style="background:#fafafa">/);
  assert.match(html, /<style>\.a\{color:#123;background:none\} *<\/style>/);
  assert.ok(!/<meta|<base|<title|refresh|@import|evil/.test(html));
});

test('remote images and tracking pixels are blocked until allowed', () => {
  const src =
    '<img src="https://cdn.example/a.png" width="300"><img src="https://t.example/p.gif" width="1" height="1"><img src="http://cdn.example/b.png"><div style="background-image:url(https://cdn.example/bg.png)">x</div>';
  const blocked = sanitizeMailHtml(src);
  assert.equal(blocked.remoteImages, 4);
  assert.equal(blocked.trackingPixels, 1);
  assert.ok(!blocked.html.includes('<img') && !blocked.html.includes('cdn.example'));
  const allowed = sanitizeMailHtml(src, { allowRemoteImages: true });
  assert.match(allowed.html, /<img src="https:\/\/cdn\.example\/a\.png" width="300">/);
  assert.match(allowed.html, /<img src="https:\/\/cdn\.example\/b\.png">/); // http is upgraded to https
  assert.match(allowed.html, /url\(["']https:\/\/cdn\.example\/bg\.png["']\)/);
});

test('cid: references left unresolved are dropped, resolved data URLs survive', () => {
  const { html, remoteImages } = sanitizeMailHtml(
    '<img src="cid:logo@x"><img src="data:image/png;base64,QUJD"><img src="data:image/svg+xml;base64,QUJD"><img src="data:text/html;base64,QUJD">',
  );
  assert.equal(remoteImages, 0);
  assert.equal((html.match(/<img/g) ?? []).length, 1);
  assert.ok(html.includes('data:image/png;base64,QUJD'));
});

test('CSP forbids scripts, forms, objects and frames and only opens https images on request', () => {
  const closed = mailCsp(false);
  assert.match(closed, /default-src 'none'/);
  assert.match(closed, /script-src 'none'/);
  assert.match(closed, /form-action 'none'/);
  assert.match(closed, /frame-src 'none'/);
  assert.match(closed, /object-src 'none'/);
  assert.match(closed, /img-src data:;/);
  assert.match(mailCsp(true), /img-src data: https:;/);
  const doc = buildMailSrcdoc('<p>x</p>', false);
  assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('<p>x</p>'));
});

test('only http, https and mailto links may be opened outside the app', () => {
  assert.equal(safeExternalUrl('https://a.example/x?y=1'), 'https://a.example/x?y=1');
  assert.equal(safeExternalUrl('mailto:a@b.co'), 'mailto:a@b.co');
  for (const bad of [
    'javascript:alert(1)',
    'JaVa\tScRiPt:alert(1)',
    'file:///etc/passwd',
    'data:text/html,x',
    'cid:x',
    '/relative',
    'https://',
    'ftp://a.example',
  ])
    assert.equal(safeExternalUrl(bad), null, bad);
});

test('remote image choice is stored per account and sender', () => {
  let data = null;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => data,
      setItem: (_, v) => {
        data = v;
      },
    },
  });
  try {
    assert.equal(remoteImagesAllowed('me@x.com', 'news@daily.dev'), false);
    allowRemoteImagesFrom('me@x.com', 'News@Daily.dev');
    assert.equal(remoteImagesAllowed('me@x.com', 'news@daily.dev'), true);
    assert.equal(remoteImagesAllowed('other@x.com', 'news@daily.dev'), false);
    assert.equal(remoteImagesAllowed('me@x.com', 'else@daily.dev'), false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});
