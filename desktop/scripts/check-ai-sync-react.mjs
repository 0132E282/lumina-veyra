import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', '15320', '--strictPort'], { stdio: 'ignore' });
let browser;
try {
  for (let i=0;i<60;i++) { try { if ((await fetch('http://127.0.0.1:15320/scripts/fixtures/ai-sync/')).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ headless:true, executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage();
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/src/features/zalo/transport.ts*', route => route.fulfill({contentType:'application/javascript', body:`
    export function hasNativeBridge(){ return true; }
    export async function invoke(name,args){
      window.configs ??= []; window.configs.push(structuredClone(args));
      if(window.failNext){window.failNext=false; throw Error('mock failure');}
      if(window.holdNext){window.holdNext=false; await new Promise(resolve => window.releaseConfig=resolve);}
    }
  `}));
  const errors=[]; page.on('pageerror', e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:15320/scripts/fixtures/ai-sync/');
  const result = await page.evaluate(async () => {
    const scope = (a,t) => JSON.stringify([a,t]);
    localStorage.clear();
    localStorage.setItem('lumina.account.readonly.v1.zalo:111','0');
    localStorage.setItem('lumina.ai.account.v1.zalo:111','default-write');
    localStorage.setItem('veyra.chat.ai.v1.'+scope('zalo:111','user:222'),JSON.stringify({model:'codex',auto:false,inherited:false}));
    localStorage.setItem('lumina.account.readonly.v1.zalo:444','0');
    localStorage.setItem('lumina.ai.account.v1.zalo:444','write');
    localStorage.setItem('veyra.chat.ai.v1.'+scope('zalo:444','user:222'),JSON.stringify({model:'codex',auto:true,inherited:false}));
    localStorage.setItem('veyra.chat.ai.v1.'+scope('zalo:555','group:222'),JSON.stringify({model:'codex',auto:true,inherited:false,confirmedThread:true}));
    localStorage.setItem('lumina.account.readonly.v1.zalo:777','0');
    localStorage.setItem('lumina.ai.account.v1.zalo:777','read');
    localStorage.setItem('veyra.chat.ai.v1.'+scope('zalo:777','user:222'),JSON.stringify({model:'codex',auto:true}));
    await window.syncZaloReadOnly();
    const first = window.configs.at(-1);
    window.holdNext=true;
    localStorage.setItem('veyra.chat.ai.v1.'+scope('zalo:111','user:222'),JSON.stringify({model:'codex',auto:true,inherited:false}));
    const pending = window.syncZaloReadOnly();
    while(!window.releaseConfig) await new Promise(resolve => setTimeout(resolve,1));
    localStorage.setItem('veyra.chat.ai.v1.'+scope('zalo:111','user:222'),JSON.stringify({model:'codex',auto:false,inherited:false}));
    const revocation = window.syncZaloReadOnly();
    window.releaseConfig(); await pending; await revocation;
    const afterRace = window.configs.at(-1);
    window.startZaloReadOnlySync();
    localStorage.setItem('lumina.ai.account.v1.zalo:111','read');
    window.dispatchEvent(new Event(window.AI_ACCOUNT_PERMISSION_EVENT));
    await window.syncZaloReadOnly();
    const accountRevoked = window.configs.at(-1);
    window.failNext=true;
    localStorage.setItem('lumina.ai.account.v1.zalo:111','default-write');
    let failed=false; try { await window.syncZaloReadOnly(); } catch { failed=true; }
    return {first,afterRace,accountRevoked,failed,last:window.configs.at(-1)};
  });
  assert.deepEqual(result.first.accounts,['111']);
  assert.deepEqual(result.first.threads,[{account:'444',threadId:'222',group:false},{account:'555',threadId:'222',group:true}]);
  assert.deepEqual(result.first.deniedThreads,[{account:'111',threadId:'222',group:false}]);
  assert.deepEqual(result.afterRace.deniedThreads,[{account:'111',threadId:'222',group:false}]);
  assert.deepEqual(result.accountRevoked.accounts,[]);
  assert.equal(result.failed,true);
  assert.deepEqual(result.last,{accounts:[],threads:[],deniedThreads:[]});
  assert.deepEqual(errors,[]);
  console.log('Native permission sync: account defaults, denies, race and failed sync passed');
} finally { await browser?.close(); server.kill(); }
