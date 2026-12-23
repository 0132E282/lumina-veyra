// Run: node --test tests/security/untrusted-content.test.ts  (Node >= 22.6 strips TypeScript types)
import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeEmailHtml, safeHref } from "../../src/shared/safe-content.ts";

const clean = (html: string) => sanitizeEmailHtml(html).html;

test("scripts, handlers, iframes and styles never survive", () => {
  const out = clean(
    `<p onclick="x()">hi</p><script>alert(1)</script><iframe src="//evil"></iframe><style>body{}</style><svg onload=alert(1)><b>bold</b></svg><object data=x>y</object>`,
  );
  assert.equal(out, "<p>hi</p>");
  for (const bad of ["script", "onclick", "onload", "iframe", "alert", "style", "svg", "object"]) assert.ok(!out.includes(bad), bad);
});

test("remote images are blocked and counted, never emitted", () => {
  const r = sanitizeEmailHtml(`<img src="https://tracker.example/p.gif"><IMG SRC=x onerror=alert(1)><p>text</p>`);
  assert.equal(r.html, "<p>text</p>");
  assert.equal(r.blockedImages, 2);
});

test("dangerous URL schemes are rejected, even obfuscated", () => {
  for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "java\tscript:alert(1)", " \u0001javascript:x", "data:text/html,<script>", "vbscript:x", "file:///etc/passwd", "//evil.example", "/relative"]) {
    assert.equal(safeHref(href), null, href);
    assert.ok(!clean(`<a href="${href}">x</a>`).includes("href"), href);
  }
  assert.equal(safeHref("https://example.com/a?b=1&c=2"), "https://example.com/a?b=1&c=2");
  const link = clean(`<a href="https://example.com" onclick="x()" style="x">go</a>`);
  assert.equal(link, `<a href="https://example.com" rel="noopener noreferrer nofollow" target="_blank">go</a>`);
});

test("malformed and nested markup is neutralised and balanced", () => {
  assert.equal(clean("<<script>alert(1)//<</script>>"), "&lt;&gt;");
  assert.equal(clean("<p><b>unclosed"), "<p><b>unclosed</b></p>");
  assert.equal(clean(`<a href="https://x.com">t`), `<a href="https://x.com" rel="noopener noreferrer nofollow" target="_blank">t</a>`);
  assert.equal(clean(`<p title="a>b" onmouseover="x">y</p>`), "<p>y</p>");
  assert.equal(clean("1 < 2 & 3 > 2"), "1 &lt; 2 &amp; 3 &gt; 2");
  assert.equal(clean("<!-- <script>x</script> -->ok"), "ok");
  assert.equal(clean("&lt;script&gt;"), "&lt;script&gt;", "existing entities stay inert text");
  assert.ok(!clean("<p").includes("<p"), "unterminated tag dropped");
});

test("Vietnamese text is preserved", () => {
  assert.equal(clean("<p>Xin chào – Việt Nam</p>"), "<p>Xin chào – Việt Nam</p>");
});
