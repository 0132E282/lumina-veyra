import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15322','--strictPort'],{stdio:'ignore'});
let browser;
try {
  for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:15322/scripts/fixtures/agent-theme/')).ok)break;}catch{} await delay(100);}
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.route('**/src/features/ai/aiCli.ts*',async route=>{ const response=await route.fetch(); let body=await response.text(); const pattern='async function refreshProviders() {'; if(!body.includes(pattern)) throw Error('could not stub provider refresh'); body=body.replace(pattern,pattern+' return;'); await route.fulfill({response,body}); });
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:15322/scripts/fixtures/agent-theme/');
  await page.getByRole('button',{name:/GPT-6 Luna/}).click();
  const dialog=page.getByRole('dialog',{name:'Chọn model AI'});await dialog.waitFor();
  const prefix=process.argv[2]||'after';
  await page.locator('[data-veyra-agent-panel]').screenshot({path:'.agents/storage/agent-model-dark/'+prefix+'.png'});
  assert.ok(await dialog.getByRole('option').count()>0);
  const colors=await dialog.evaluate(el => {
    const selected=el.querySelector('[role=option][aria-selected=true]');
    return { background:getComputedStyle(el).backgroundColor, selected:getComputedStyle(selected).backgroundColor, text:getComputedStyle(selected.querySelector('strong')).color };
  });
  if(prefix==='after') {
    assert.equal(colors.background,'rgb(23, 23, 23)');
    assert.equal(colors.selected,'rgb(56, 56, 56)');
    assert.equal(colors.text,'rgb(242, 242, 242)');
    const bounds=await page.evaluate(()=>{const panel=document.querySelector('[data-veyra-agent-panel]').getBoundingClientRect(), dialog=document.querySelector('[aria-label="Chọn model AI"]').getBoundingClientRect();return {panelRight:panel.right,dialogRight:dialog.right};});
    assert.ok(bounds.dialogRight<=bounds.panelRight+1,'picker fits the Agent panel');
  }
  await dialog.getByRole('tab',{name:'Claude'}).click();
  assert.ok(await dialog.getByRole('option').count()>0);
  await dialog.getByLabel('Tìm model').fill('không có model');
  await dialog.getByText('Không có model phù hợp.').waitFor();
  await dialog.getByLabel('Tìm model').fill('');
  const first=dialog.getByRole('option').first(); await first.focus(); await page.keyboard.press('Enter');
  assert.equal(await dialog.count(),0);
  await page.getByRole('button',{name:/Claude Sonnet/}).click();
  const slider=dialog.getByRole('slider',{name:'Mức độ suy nghĩ'});
  await slider.focus(); await page.keyboard.press('ArrowRight'); assert.equal(await slider.getAttribute('aria-valuetext'),'Cao');
  await page.keyboard.press('Escape'); assert.equal(await dialog.count(),0);
  assert.equal(await page.getByRole('button',{name:/Claude Sonnet/}).evaluate(el => document.activeElement === el),true, 'Escape returns focus to the model trigger');
  await page.locator('[data-veyra-agent-panel]').screenshot({path:'.agents/storage/agent-model-dark/'+prefix+'-composer.png'});
  await page.setViewportSize({width:390,height:800});
  await page.getByRole('button',{name:'Mở Agent'}).click();
  await page.getByRole('button',{name:/Claude Sonnet/}).click();
  await dialog.waitFor();
  const mobile=await dialog.boundingBox(); const panel=await page.locator('[data-veyra-agent-panel]').boundingBox();
  assert.ok(mobile.x>=panel.x-1 && mobile.x+mobile.width<=panel.x+panel.width+1,'picker fits narrow Agent panel');
  await page.locator('[data-veyra-agent-panel]').screenshot({path:'.agents/storage/agent-model-dark/'+prefix+'-narrow.png'});
  assert.deepEqual(errors,[]);
  console.log('Agent model picker: tabs, search and Escape passed');
} finally {await browser?.close();server.kill()}
