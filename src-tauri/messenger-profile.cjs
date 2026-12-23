const { chromium } = require('playwright-core');
const { createInterface } = require('node:readline');

async function launch(profile) {
  const options = { headless: false, viewport: null, timeout: 20000 };
  const context = await chromium.launchPersistentContext(profile, { ...options, channel: 'chrome' })
    .catch(() => chromium.launchPersistentContext(profile, options));
  const input = createInterface({ input: process.stdin });
  context.once('close', () => process.exit(0));
  input.once('close', () => context.close().catch(() => process.exit(1)));
  input.on('line', line => {
    if (line === 'focus') context.pages()[0]?.bringToFront().catch(() => {});
    if (line === 'close') input.close();
  });
  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://www.facebook.com/messages/', { waitUntil: 'commit', timeout: 20000 })
    .catch(async error => { await context.close(); throw error; });
  process.stdout.write('ready\n');
}
launch(process.argv[2]).catch(() => process.exit(1));
