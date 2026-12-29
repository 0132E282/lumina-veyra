import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15356','--strictPort'],{stdio:'ignore'});
let browser;
try {
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:15356/scripts/fixtures/notification-policy/')).ok)break;}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage();
 await page.addInitScript(()=>{
  localStorage.setItem('lumina-notification-settings',JSON.stringify({sound:true,preview:'full'}));
  localStorage.setItem('lumina.notifications.accounts.v1',JSON.stringify({messenger:{sound:false,preview:'hidden',notifyScope:'all'},'messenger:personal':{notifyScope:'all'},'messenger:personal:123':{sound:true,preview:'hidden',notifyScope:'all'},'zalo:123':{notifyScope:'all'}}));
  localStorage.setItem('lumina.notifications.off-scopes.v1',JSON.stringify(['discord','messenger:personal:123']));
  localStorage.setItem('lumina.chat.mutes.v1',JSON.stringify({[JSON.stringify(['messenger:personal:123'])]:0,[JSON.stringify(['messenger:personal:123','thread-a'])]:0}));
 });
 await page.goto('http://127.0.0.1:15356/scripts/fixtures/notification-policy/');
 await page.getByRole('button',{name:'Cài đặt cho Facebook thử'}).click();
 const dialog=page.getByRole('dialog',{name:'Cài đặt tài khoản'});
 for(const label of ['Thông báo tin nhắn','Chuông thông báo','Nội dung hiển thị','Thông báo trong nhóm / máy chủ']) assert.equal(await dialog.getByText(label,{exact:true}).count(),0);
 await page.getByRole('button',{name:'Đóng'}).click();
 const result=await page.evaluate(()=>{
  const p=window.policy;
  p.applyNotificationSettings(p.loadNotificationSettings());
  return {config:window.calls.filter(c=>c.command==='notifications_configure').at(-1).args, ignored:p.accountNotice('messenger:personal:123'), accountMute:p.chatMuted('messenger:personal:123','thread-b'), threadMute:p.chatMuted('messenger:personal:123','thread-a'), raw:JSON.parse(localStorage.getItem('lumina.notifications.accounts.v1'))};
 });
 assert.deepEqual(result.ignored,{}); assert.equal(result.accountMute,false); assert.equal(result.threadMute,true);
 assert.equal(result.config.sound,true); assert.equal(result.config.preview,'full'); assert.equal(result.config.accountSettings.messenger.sound,false); assert.equal(Object.hasOwn(result.config.accountSettings.messenger,'preview'),false); assert.equal(Object.hasOwn(result.config.accountSettings.messenger,'notifyScope'),false);
 assert.equal(Object.hasOwn(result.config.accountSettings,'messenger:personal:123'),false); assert.equal(Object.hasOwn(result.config.accountSettings,'messenger:personal'),false); assert.equal(Object.hasOwn(result.config.accountSettings,'zalo:123'),false);
 assert.deepEqual(result.config.mutedScopes,['discord']);
 assert.equal(Object.hasOwn(result.config.mutedChats,JSON.stringify(['messenger:personal:123'])),false);
 assert.equal(result.config.mutedChats[JSON.stringify(['messenger:personal:123','thread-a'])],0);
 assert.equal(result.raw['messenger:personal:123'].preview,'hidden');
 console.log('PASS: account settings hidden, shared policy effective, legacy account overrides ignored, conversation mute retained');
} finally {await browser?.close();server.kill()}
