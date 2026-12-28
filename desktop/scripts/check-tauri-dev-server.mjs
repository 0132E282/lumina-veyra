import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const start=(port)=>spawn(process.execPath,['scripts/tauri-dev-server.mjs',String(port)],{stdio:['ignore','pipe','pipe']});
const stop=async child=>{if(child.exitCode!==null)return;child.kill('SIGTERM');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),delay(5000).then(()=>{throw Error('process did not stop')})])};
const running=async port=>{try{return (await fetch(`http://127.0.0.1:${port}/__lumina_dev_identity`,{signal:AbortSignal.timeout(300)})).ok}catch{return false}};
let owner, client, foreign;
try {
 owner=start(15357);
 for(let i=0;i<150 && !(await running(15357));i++){if(owner.exitCode!==null) throw Error('server exited during startup');await delay(100)}
 assert.equal(await running(15357),true);
 client=start(15357); let text='';client.stdout.on('data',data=>text+=data);
 for(let i=0;i<30 && !text.includes('Dùng lại');i++) await delay(100);
 assert.match(text,/Dùng lại/);
 await stop(client); assert.equal(await running(15357),true);
 foreign=createServer((_,res)=>res.end('other service'));await new Promise(resolve=>foreign.listen(15358,'127.0.0.1',resolve));
 const rejected=start(15358); const status=await new Promise(resolve=>rejected.once('exit',resolve));
 assert.equal(status,1); assert.equal(await fetch('http://127.0.0.1:15358').then(r=>r.text()),'other service');
 await stop(owner);
 for(let i=0;i<40 && await running(15357);i++)await delay(100);
 assert.equal(await running(15357),false,'owned server should shut down');
 console.log('PASS: start, reuse, reject unrelated listener, stop without affecting reused server');
} finally {if(client)await stop(client);if(owner)await stop(owner);if(foreign)await new Promise(resolve=>foreign.close(resolve))}
