import { chromium } from 'playwright-core';import {spawn} from 'node:child_process';import {setTimeout as delay} from 'node:timers/promises';import assert from 'node:assert/strict';
const server=spawn('./node_modules/.bin/vite',['--host','127.0.0.1','--port','15328','--strictPort'],{stdio:'ignore'});let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:15328/scripts/fixtures/discord-text/')).ok)break}catch{}await delay(100)}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const page=await browser.newPage({viewport:{width:900,height:700}});await page.goto('http://127.0.0.1:15328/scripts/fixtures/discord-text/');
 async function colors(){return page.evaluate(()=>{const col=(id,selector)=>getComputedStyle(document.querySelector(`[data-row="${id}"] ${selector}`)).color;return {plain:col('plain','p'),normal:col('discord','[data-bubble-row] > div > div'),rich:col('discord-rich','[data-bubble-row] > div > div'),other:col('messenger','[data-bubble-row] > div > div'),link:col('discord-rich','a'),time:col('discord','time')}})}
 const light=await colors();assert.equal(light.normal,light.other,'light theme unchanged');
 await page.evaluate(()=>document.documentElement.setAttribute('data-theme','dark'));const dark=await colors();
 assert.equal(dark.plain,'rgb(248, 250, 252)');assert.equal(dark.normal,'rgb(248, 250, 252)');assert.equal(dark.rich,'rgb(248, 250, 252)');assert.notEqual(dark.other,dark.normal);assert.notEqual(dark.link,dark.rich);assert.notEqual(dark.time,dark.normal);
 // #f8fafc on the dark bubble #16171b exceeds WCAG normal-text 4.5:1.
 function luminance(rgb){const v=rgb.map(c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4});return .2126*v[0]+.7152*v[1]+.0722*v[2]}
 const contrast=(luminance([248,250,252])+.05)/(luminance([22,23,27])+.05);assert.ok(contrast>=4.5);console.log(`Discord dark text: correct scoped colors, links/metadata distinct, contrast ${contrast.toFixed(2)}:1`);
}finally{await browser?.close();server.kill()}
