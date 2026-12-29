'use strict';

const config = require('./config.cjs');

const textOf = async (locator) => (await locator.innerText()).replace(/\r\n/g, '\n').trim();
const onComposer = (page) => {
  try {
    const url = new URL(page.url());
    return (
      url.protocol === 'https:' &&
      url.hostname === 'www.facebook.com' &&
      url.pathname.replace(/\/$/, '') === '/post/create'
    );
  } catch {
    return false;
  }
};
async function readIdentity(page) {
  // Return only the two identity fields; never transfer the containing script or session data.
  return page.locator('script').evaluateAll((scripts) => {
    for (const script of scripts) {
      const text = script.textContent || '';
      const index = text.indexOf('CurrentUserInitialData');
      if (index < 0) continue;
      const snippet = text.slice(index, index + 1500);
      const user = snippet.match(/"USER_ID"\s*:\s*"(\d{1,30})"/)?.[1];
      const account = snippet.match(/"ACCOUNT_ID"\s*:\s*"(\d{1,30})"/)?.[1];
      if (user && account) return { user, account };
    }
    return null;
  });
}
async function verifiedComposer(page, owner) {
  if (!onComposer(page)) return null;
  const identity = await readIdentity(page);
  if (!identity || identity.user !== owner || identity.account !== owner) return null;
  const editors = page.getByRole('textbox').and(page.locator('[contenteditable="true"]'));
  if ((await editors.count()) !== 1 || !(await editors.isVisible())) return null;
  const editor = editors.first();
  // A matching login alone does not prove that the composer is posting as that profile.
  // Require an author avatar linking to the numeric profile in the closest surrounding region.
  const region = await authorRegion(editor);
  if (!region || !(await authorMatches(region.avatar, page.url(), owner))) return null;
  return { editor, container: region.container };
}

async function authorRegion(editor) {
  let container = editor;
  let avatars = null;
  for (let i = 0; i < 15; i++) {
    container = container.locator('xpath=..');
    const images = container.locator('img[alt*="Ảnh đại diện"], img[alt*="profile picture" i]');
    const visible = [];
    for (let j = 0, count = Math.min(await images.count(), 20); j < count; j++) {
      if (await images.nth(j).isVisible()) visible.push(images.nth(j));
    }
    if (visible.length) {
      avatars = visible;
      break;
    }
  }
  if (!avatars || avatars.length !== 1) return null;
  return { avatar: avatars[0], container };
}

async function authorMatches(avatar, pageUrl, owner) {
  const authorLink = avatar.locator('xpath=ancestor::a[1]');
  if ((await authorLink.count()) !== 1) return false;
  const href = await authorLink.getAttribute('href');
  try {
    const url = new URL(href, pageUrl);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'www.facebook.com' ||
      !(
        (url.pathname === '/profile.php' && url.searchParams.get('id') === owner) ||
        url.pathname.replace(/\/$/, '') === `/${owner}`
      )
    )
      return false;
  } catch {
    return false;
  }
  return true;
}
async function publish(page, owner, text) {
  let attempted = false;
  try {
    await page.goto(config.composer, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const edit = page.getByRole('textbox').and(page.locator('[contenteditable="true"]'));
    await edit.first().waitFor({ state: 'visible', timeout: 15000 });
    const verified = await verifiedComposer(page, owner);
    if (!verified || (await textOf(verified.editor))) return { state: 'failed' };
    await verified.editor.fill(text, { timeout: 10000 });
    if ((await textOf(verified.editor)) !== text.replace(/\r\n/g, '\n').trim()) return { state: 'failed' };
    const again = await verifiedComposer(page, owner);
    if (!again || (await textOf(again.editor)) !== text.replace(/\r\n/g, '\n').trim()) return { state: 'failed' };
    const button = page.getByRole('button', { name: /^(đăng|post)$/i, exact: true });
    if ((await button.count()) !== 1 || !(await button.isVisible()) || !(await button.isEnabled()))
      return { state: 'failed' };
    attempted = true;
    await button.click({ timeout: 10000 });
    // Never report success or retry without a provider-confirmed post identifier.
    await page.waitForTimeout(10000);
    return { state: 'unknown' };
  } catch {
    return { state: attempted ? 'unknown' : 'failed' };
  }
}
module.exports = { publish, verifiedComposer };
