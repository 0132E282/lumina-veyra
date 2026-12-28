import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ZaloMessageBody} from '../../../src/features/inbox/ZaloMessageBody';
import {scopedZaloAttachment} from '../../../src/features/inbox/zalo-attachment-scope';
import {ChannelMessageBody} from '../../../src/features/inbox/ChannelMessageBody';
import '../../../src/tailwind.css';
const message={id:'123',threadId:'456',group:false,text:'ghi-chu.txt',kind:'file' as const};
function App(){
  const [account,setAccount]=useState('111');
  const [large,setLarge]=useState(false);
  const item={kind:'file' as const,filename:'ghi-chu.txt',size:large ? 2_000_000 : 512,available:true};
  return <div className="m-4 grid gap-4"><div><button onClick={()=>setAccount(account==='111'?'222':'111')}>account</button><button onClick={()=>setLarge(!large)}>large</button></div>
    <div data-zalo className="w-[360px] max-w-full rounded-xl bg-(--raised) p-3"><ZaloMessageBody account={account} message={message} attachment={item} onDownload={async()=>{Object.assign(window,{downloads:((window as unknown as {downloads?:number}).downloads??0)+1})}} onTextDownload={async()=>{Object.assign(window,{downloads:((window as unknown as {downloads?:number}).downloads??0)+1})}} onLoadText={()=>new Promise((resolve,reject)=>{Object.assign(window,{previewLoads:((window as unknown as {previewLoads?:number}).previewLoads??0)+1,resolvePreview:resolve,rejectPreview:reject})})} onLoadVideo={async()=>''}/></div>
    <div data-local className="w-[360px] max-w-full"><ZaloMessageBody account={account} message={{...message,id:"local"}} attachment={{kind:"file",filename:"ghi-chu.txt",size:12,available:false,textPreview:{lines:["Nội dung đã chọn"],truncated:false}}} onDownload={async()=>{}} onLoadVideo={async()=>""}/></div>
    <div data-scope><ZaloMessageBody account="222" message={{...message,group:true}} attachment={scopedZaloAttachment({"group:456:123":{kind:"file" as const,filename:"ghi-chu.txt",size:12,available:false,textPreview:{lines:["Nội dung riêng tài khoản 222"],truncated:false}}},"222",account,"group:456:123")} onDownload={async()=>{}} onLoadVideo={async()=>""}/></div>
    <div data-channel className="w-[360px] max-w-full rounded-xl bg-(--raised) p-3"><ChannelMessageBody textFileCards message={{id:'3',sender:'A',text:'',timestamp:'1',self:false,files:['lich-su.txt'],fileSizes:['2 KB']}} /></div>
    <div data-messenger className="w-[360px] max-w-full rounded-xl bg-(--raised) p-3"><ChannelMessageBody textFileCards onDownloadFile={async()=>{Object.assign(window,{messengerDownloadAccount:account})}} message={{id:'4',sender:'A',text:'',timestamp:'1',self:false,files:['tai-lieu.txt','thu-hai.txt'],fileSizes:['1 KB','2 KB']}} /></div></div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
