import { readToml } from './toml.mjs';

const urls = await readToml(new URL('../configs/urls.toml', import.meta.url));
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
let source=await readFile('src-tauri/src/browser-scripts/facebook-groups.js','utf8');
source=source.replace('__FACEBOOK_JOINED_GROUPS_URL__', JSON.stringify(urls.facebookJoinedGroups)).replaceAll('__GROUP_NONCE__','fixture').replaceAll('18000','200').replaceAll('1000','60').replaceAll('1500','20');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
 for (const mode of ['joined','yours','unverified','missing-owner']) {
  const page=await browser.newPage();
  await page.addInitScript(()=>{
    window.groupReports=[];window.ipc={postMessage: body=>window.groupReports.push(JSON.parse(body))};
    document.addEventListener('DOMContentLoaded',()=>document.querySelector('#scroll')?.addEventListener('scroll',()=>{
      if(!document.getElementById('new-group')){
        const row=document.createElement('div');row.id='new-group';row.innerHTML='<a href="/groups/newgroup/">Nhóm mới</a><span>Lần hoạt động gần nhất: hôm nay</span>';
        document.querySelector('#joined-end')?.before(row);
      }
    }));
  });
  await page.addInitScript({content:source});
  const owner=mode==='missing-owner'?'':`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script>`;
  const section=mode==='yours'?'Nhóm của bạn':'Nhóm bạn đã tham gia';
  const body=mode==='unverified'?'<nav><h2>Suggested groups</h2><a href="/groups/999/">Gợi ý</a></nav>':`${owner}<nav aria-label="Nhóm"><div id="scroll" style="height:60px;overflow-y:auto"><h2>${section}</h2><div><a href="/groups/123/"><h3>Nhóm A</h3></a><span>Lần hoạt động gần nhất: hôm nay</span></div><a href="/groups/123/">Trùng</a><div><a href="/groups/team-abc_01/">Nhóm B</a><span>Lần hoạt động gần nhất: hôm qua</span></div><a style="display:none" href="/groups/hidden/">Ẩn</a><a href="https://evil.example/groups/999/">Lạ</a><div style="height:300px"></div><span id="joined-end"></span><h2>Suggested groups</h2><a href="/groups/999/">Gợi ý</a><h2>Pending requests</h2><a href="/groups/888/">Đang chờ</a></div></nav><main><a href="/groups/feedgroup/">Bài trong bảng tin</a></main>`;
  await page.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body}));
  await page.goto('https://www.facebook.com/groups/feed/');
  if(mode==='unverified') {
    await page.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-error'));
    const reports=await page.evaluate(()=>window.groupReports);
    assert.equal(reports.some(row=>row[0]==='group-sync-result'),false);
    const diagnostics=JSON.parse(reports.find(row=>row[0]==='group-sync-progress')[2]).diagnostics;
    assert.equal(diagnostics.navRegions,1);assert.equal(diagnostics.labelledRegions,0);assert.equal(diagnostics.sidebarLinks,1);
  }
  else {
    await page.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'||row[0]==='group-sync-error'));
    const result=await page.evaluate(()=>window.groupReports.at(-1)); assert.equal(result[1],'fixture');
    if(mode==='missing-owner') assert.equal(result[0],'group-sync-error');
    else {assert.equal(result[0],'group-sync-result');assert.equal(JSON.parse(result[2]).readerVersion,9);assert.equal(JSON.parse(result[2]).accountId,'12345');assert.deepEqual(JSON.parse(result[2]).groups,[{id:'123',name:'Nhóm A'},{id:'team-abc_01',name:'Nhóm B'},{id:'newgroup',name:'Nhóm mới'}]);}
  }
  await page.close();
 }
 const deepList=await browser.newPage();
 await deepList.addInitScript(()=>{
  window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))};
  document.addEventListener('DOMContentLoaded',()=>{
   const list=document.querySelector('#deep');
   list.addEventListener('scroll',()=>{
    if(list.scrollTop < list.scrollHeight-list.clientHeight-5 || document.querySelector('#late-group')) return;
    const row=document.createElement('a');row.id='late-group';row.href='/groups/late/';row.textContent='Nhóm ở cuối';
    document.querySelector('#end')?.before(row);
   });
  });
 });
 await deepList.addInitScript({content:source});
 await deepList.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><nav><div id="deep" style="height:400px;overflow-y:auto"><h2>Nhóm bạn đã tham gia</h2>${Array.from({length:10},(_,i)=>`<a href="/groups/j${i}/">Nhóm ${i}</a>`).join('')}<div style="height:4200px"></div><span id="end"></span></div></nav>`}));
 await deepList.goto('https://www.facebook.com/groups/feed/');
 await deepList.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const deepResult=await deepList.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]));
 assert.equal(deepResult.groups.length,11,'phải quét đến cuối danh sách để thấy nhóm tải thêm');
 await deepList.close();
 const picture=await browser.newPage();
 const png=await picture.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=40;canvas.height=40;const ctx=canvas.getContext('2d');ctx.fillStyle='#4267b2';ctx.fillRect(0,0,40,40);return canvas.toDataURL('image/png').split(',')[1]});
 await picture.addInitScript(()=>{window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))}});
 await picture.addInitScript({content:source});
 await picture.route('https://scontent.fbcdn.net/**',route=>route.fulfill({status:200,headers:{'access-control-allow-origin':'*','content-type':'image/png'},body:Buffer.from(png,'base64')}));
 await picture.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><nav><h2>Nhóm bạn đã tham gia</h2><a href="/groups/123/"><img src="https://scontent.fbcdn.net/avatar.png?signature=secret"/>Nhóm A</a></nav>`}));
 await picture.goto('https://www.facebook.com/groups/feed/');
 await picture.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const imageGroup=await picture.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]).groups[0]);
 assert.match(imageGroup.image,/^data:image\/jpeg;base64,/);
 assert.equal(JSON.stringify(imageGroup).includes('signature'),false);
 await picture.close();
 const separatePicture=await browser.newPage();
 await separatePicture.addInitScript(()=>{window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))}});
 await separatePicture.addInitScript({content:source});
 await separatePicture.route('https://scontent.fbcdn.net/**',route=>route.fulfill({status:200,headers:{'access-control-allow-origin':'*','content-type':'image/png'},body:Buffer.from(png,'base64')}));
 await separatePicture.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><main><h2>Tất cả các nhóm bạn đã tham gia (1)</h2><div><a href="/groups/123/"><img src="https://scontent.fbcdn.net/group.png"/></a><a href="/groups/123/">Nhóm A</a></div></main>`}));
 await separatePicture.goto('https://www.facebook.com/groups/joins/');
 await separatePicture.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const separateGroup=await separatePicture.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]).groups[0]);
 assert.match(separateGroup.image,/^data:image\/jpeg;base64,/);
 await separatePicture.close();
 const counts=await browser.newPage();
 await counts.addInitScript(()=>{window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))}});
 await counts.addInitScript({content:source});
 await counts.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><nav><h2>Nhóm của bạn</h2>${Array.from({length:10},(_,i)=>`<div><a href="/groups/j${i}/">Nhóm ${i}</a><span>Lần hoạt động gần nhất: hôm nay</span></div>`).join('')}${Array.from({length:40},(_,i)=>`<a href="/groups/u${i}/">Không có nhãn hoạt động ${i}</a>`).join('')}<h2>Suggested groups</h2>${Array.from({length:26},(_,i)=>`<a href="/groups/s${i}/">Gợi ý ${i}</a>`).join('')}</nav>`}));
 await counts.goto('https://www.facebook.com/groups/feed/');
 await counts.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const countReports=await counts.evaluate(()=>window.groupReports);
 const firstCounts=JSON.parse(countReports.find(row=>row[0]==='group-sync-progress')[2]).diagnostics;
 assert.equal(firstCounts.sidebarLinks,76);assert.equal(firstCounts.matchedLinks,10);assert.equal(firstCounts.missingActivity,40);assert.equal(firstCounts.outsideSection,26);
 assert.equal(JSON.parse(countReports.at(-1)[2]).groups.length,10);
 await counts.close();
 const delayed=await browser.newPage();
 await delayed.addInitScript(()=>{window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))}});
 await delayed.addInitScript({content:source});
 await delayed.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><nav><h2>Nhóm bạn đã tham gia</h2><a href="/groups/first/">Nhóm đầu</a><span id="loading">Đang tải...</span></nav><script>setTimeout(()=>{document.querySelector('#loading').outerHTML='<a href="/groups/late/">Nhóm tải sau</a>'},1450)</script>`}));
 await delayed.goto('https://www.facebook.com/groups/feed/');
 await delayed.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const delayedReports=await delayed.evaluate(()=>window.groupReports);
 assert.ok(delayedReports.some(row=>row[0]==='group-sync-progress' && JSON.parse(row[2]).steps>20 && JSON.parse(row[2]).scanLimit===40));
 assert.deepEqual(JSON.parse(delayedReports.at(-1)[2]).groups.map(item=>item.id),['first','late']);
 await delayed.close();
 const unlabeled=await browser.newPage();
 await unlabeled.addInitScript(()=>{
  window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))};
  document.addEventListener('DOMContentLoaded',()=>{
   const list=document.querySelector('#joined-list');let batch=0,loading=false;
   const render=()=>{list.querySelectorAll('[data-row]').forEach(row=>row.remove());for(let i=1;i<=10;i++){const row=document.createElement('div');row.dataset.row='1';row.innerHTML=`<a href="/groups/j${batch*10+i}/">Nhóm ${batch*10+i}</a><span>Lần hoạt động gần nhất: hôm nay</span>`;list.querySelector('#spacer').before(row)}};
   render();list.addEventListener('scroll',()=>{if(loading||batch>=2)return;loading=true;setTimeout(()=>{batch++;document.querySelector('#heading')?.remove();render();loading=false},100)});
  });
 });
 await unlabeled.addInitScript({content:source});
 await unlabeled.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><nav><h2 id="heading">Nhóm của bạn</h2><div role="list" id="joined-list" style="height:80px;overflow-y:auto"><div id="spacer" style="height:5000px"></div></div><h2>Suggested groups</h2><div role="list"><a href="/groups/suggested/">Gợi ý</a></div></nav>`}));
 await unlabeled.goto('https://www.facebook.com/groups/feed/');
 await unlabeled.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'||row[0]==='group-sync-error'));
 const unlabeledReports=await unlabeled.evaluate(()=>window.groupReports);
 assert.equal(unlabeledReports.at(-1)[0],'group-sync-result');
 const unlabeledGroups=JSON.parse(unlabeledReports.at(-1)[2]).groups;
 assert.equal(unlabeledGroups.length,30);assert.ok(!unlabeledGroups.some(group=>group.id==='suggested'));
 assert.equal(JSON.parse(unlabeledReports.find(row=>row[0]==='group-sync-progress')[2]).diagnostics.labelledRegions,0);
 await unlabeled.close();
 const virtual=await browser.newPage();
 await virtual.addInitScript(()=>{
  window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))};
  document.addEventListener('DOMContentLoaded',()=>{
   const target=document.querySelector('#virtual');let batch=0,loading=false;
   const render=()=>{
    target.querySelectorAll('[data-row],h2').forEach(node=>node.remove());
    if(batch===0){const heading=document.createElement('h2');heading.textContent='Nhóm bạn đã tham gia';target.prepend(heading)}
    for(let i=1;i<=10;i++){const row=document.createElement('div');row.dataset.row='1';const id=batch*10+i;row.innerHTML=`<a href="/groups/${id}/">Nhóm ${id}</a>`;target.querySelector('#spacer').before(row)}
   };
   render();target.addEventListener('scroll',()=>{if(loading||batch>=3)return;loading=true;setTimeout(()=>{batch++;render();loading=false},120)});
  });
 });
 await virtual.addInitScript({content:source});
 await virtual.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><nav><div id="virtual" aria-label="Nhóm bạn đã tham gia" style="height:80px;overflow-y:auto"><div id="spacer" style="height:5000px"></div></div><h2>Suggested groups</h2><a href="/groups/999/">Gợi ý</a></nav>`}));
 await virtual.goto('https://www.facebook.com/groups/feed/');
 await virtual.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'||row[0]==='group-sync-error'));
 const reports=await virtual.evaluate(()=>window.groupReports);
 const diagnostic=JSON.parse(reports.filter(row=>row[0]==='group-sync-progress').at(-1)[2]).diagnostics;
 assert.deepEqual(Object.keys(diagnostic).sort(), ['labelledRegions','maxOffset','maxScroll','navRegions','scrollCandidates','scrollMoves','scrollTargets','sidebarLinks','sidebarScrollables','outsideSection','missingActivity','duplicateGroups','matchedLinks'].sort());
 assert.ok(Object.values(diagnostic).every(value=>typeof value==='number'));
 assert.ok(diagnostic.sidebarScrollables >= 1 && diagnostic.scrollTargets >= 1 && diagnostic.scrollMoves >= 1);
 const virtualResult=reports.at(-1);
 assert.equal(virtualResult[0],'group-sync-result');
 const found=JSON.parse(virtualResult[2]).groups.map(group=>group.id);
 assert.equal(found.length,40);assert.ok(!found.includes('999'));
 await virtual.close();
 const linked=await browser.newPage();
 await linked.addInitScript(()=>{window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))}});
 await linked.addInitScript({content:source});
 await linked.route('https://www.facebook.com/**',route=>{
  const path=new URL(route.request().url()).pathname;
  const owner=`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script>`;
  const body=path==='/groups/feed/'?`${owner}<nav><a href="/groups/joins/">Nhóm của bạn</a><a href="/groups/999/">Gợi ý</a></nav>`:
   `${owner}<main><h2>Nhóm bạn đã tham gia</h2>${Array.from({length:25},(_,i)=>`<a href="/groups/${i+1}/">Nhóm ${i+1}</a>`).join('')}<h2>Pending requests</h2><a href="/groups/999/">Đang chờ</a></main>`;
  return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body});
 });
 await linked.goto('https://www.facebook.com/groups/feed/');
 await linked.waitForURL('https://www.facebook.com/groups/joins/');
 await linked.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const linkedGroups=await linked.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]).groups);
 assert.equal(linkedGroups.length,25);assert.ok(!linkedGroups.some(group=>group.id==='999'));
 await linked.close();
 const labelledLink=await browser.newPage();
 await labelledLink.addInitScript(()=>{window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))}});
 await labelledLink.addInitScript({content:source});
 await labelledLink.route('https://www.facebook.com/**',route=>{
  const owner=`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script>`;
  const body=new URL(route.request().url()).pathname==='/groups/feed/'
   ? `${owner}<nav><a href="/groups/joins/">Nhóm của bạn (10)</a><h2>Nhóm bạn đã tham gia</h2>${Array.from({length:10},(_,i)=>`<a href="/groups/preview${i}/">Nhóm ${i}</a>`).join('')}</nav>`
   : `${owner}<main><h2>Nhóm bạn đã tham gia</h2>${Array.from({length:25},(_,i)=>`<a href="/groups/full${i}/">Nhóm ${i}</a>`).join('')}</main>`;
  return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body});
 });
 await labelledLink.goto('https://www.facebook.com/groups/feed/');
 await labelledLink.waitForURL('https://www.facebook.com/groups/joins/',{timeout:3000});
 await labelledLink.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 assert.equal(await labelledLink.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]).groups.length),25);
 await labelledLink.close();
 const paged=await browser.newPage();
 await paged.addInitScript(()=>{
  window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))};
  document.addEventListener('DOMContentLoaded',()=>{
   let batch=0,loading=false;
   const render=()=>{for(let i=1;i<=10;i++){const a=document.createElement('a');a.href=`/groups/${batch*10+i}/`;a.innerText=`Nhóm ${batch*10+i}`;document.querySelector('#end')?.before(a)}};
   render();window.addEventListener('scroll',()=>{if(loading||batch>=2)return;loading=true;setTimeout(()=>{batch++;render();loading=false},100)});
  });
 });
 await paged.addInitScript({content:source});
 await paged.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><main><h2>Nhóm bạn đã tham gia</h2><span id="end"></span><h2>Suggested groups</h2><a href="/groups/999/">Gợi ý</a><div style="height:8000px"></div></main>`}));
 await paged.goto('https://www.facebook.com/groups/joins/');
 await paged.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const pagedGroups=await paged.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]).groups);
 assert.equal(pagedGroups.length,30);assert.ok(!pagedGroups.some(group=>group.id==='999'));
 await paged.close();
 const longList=await browser.newPage({viewport:{width:1100,height:800}});
 await longList.addInitScript(()=>{
  window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))};
  document.addEventListener('DOMContentLoaded',()=>window.addEventListener('scroll',()=>{
   if(window.scrollY<document.documentElement.scrollHeight-innerHeight-5||document.querySelector('#late-long'))return;
   const a=document.createElement('a');a.id='late-long';a.href='/groups/late-long/';a.textContent='Nhóm cuối';document.querySelector('#end').before(a);
  }));
 });
 await longList.addInitScript({content:source});
 await longList.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><main><h2>Tất cả các nhóm bạn đã tham gia (94)</h2>${Array.from({length:30},(_,i)=>`<a href="/groups/long${i}/">Nhóm ${i}</a>`).join('')}<div style="height:14000px"></div><span id="end"></span></main>`}));
 await longList.goto('https://www.facebook.com/groups/joins/');
 await longList.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'));
 const longResult=await longList.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]));
 assert.ok(longResult.groups.some(group=>group.id==='late-long'),'cần cuộn hết danh sách dài để tải nhóm cuối');
 await longList.close();
 const slowPage=await browser.newPage({viewport:{width:1100,height:800}});
 await slowPage.addInitScript(()=>{
  window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))};
  document.addEventListener('DOMContentLoaded',()=>{
   let requested=false;
   window.addEventListener('scroll',()=>{
    if(requested||window.scrollY<document.documentElement.scrollHeight-innerHeight-5)return;
    requested=true;
    setTimeout(()=>{
     const list=document.querySelector('#joined-list');
     for(let i=21;i<=40;i++){
      const a=document.createElement('a');a.href=`/groups/slow${i}/`;a.textContent=`Nhóm ${i}`;list.append(a);
     }
    },250);
   });
  });
 });
 await slowPage.addInitScript({content:source});
 await slowPage.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><main aria-label="Nhóm"><h2>Tất cả các nhóm bạn đã tham gia (40)</h2><div role="list" id="joined-list">${Array.from({length:20},(_,i)=>`<div style="height:1000px"><a href="/groups/slow${i+1}/">Nhóm ${i+1}</a></div>`).join('')}</div></main>`}));
 await slowPage.goto('https://www.facebook.com/groups/joins/');
 await slowPage.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-result'),null,{timeout:15000});
 const slowGroups=await slowPage.evaluate(()=>JSON.parse(window.groupReports.at(-1)[2]).groups);
 assert.equal(slowGroups.length,40,'phải chờ Facebook tải trang tiếp khi đã cuộn hết danh sách');
 await slowPage.close();
 const hidden=await browser.newPage();
 await hidden.addInitScript(()=>{
  window.groupReports=[];window.ipc={postMessage:body=>window.groupReports.push(JSON.parse(body))};
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});
 });
 await hidden.addInitScript({content:source});
 await hidden.route('https://www.facebook.com/**',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:`<script>/* CurrentUserInitialData {"USER_ID":"12345"} */</script><main><h2>Nhóm bạn đã tham gia</h2><a href="/groups/123/">Nhóm A</a></main>`}));
 await hidden.goto('https://www.facebook.com/groups/joins/');
 await hidden.waitForFunction(()=>window.groupReports.some(row=>row[0]==='group-sync-error'),null,{timeout:3000});
 const hiddenReports=await hidden.evaluate(()=>window.groupReports);
 assert.equal(JSON.parse(hiddenReports.at(-1)[2]).reason,'window_hidden');
 assert.ok(!hiddenReports.some(row=>row[0]==='group-sync-result'),'không được lưu danh sách một phần khi cửa sổ bị ẩn');
 await hidden.close();
 console.log('PASS: sidebar, delayed 40-group list, linked 25-group page and document lazy loading; suggestions excluded');
} finally {await browser.close()}
