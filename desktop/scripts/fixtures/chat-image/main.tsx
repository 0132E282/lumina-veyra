import React from 'react';
import {createRoot} from 'react-dom/client';
import {ZaloMessageBody} from '../../../src/features/inbox/ZaloMessageBody';
import {ChannelMessageBody} from '../../../src/features/inbox/ChannelMessageBody';
import '../../../src/tailwind.css';
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="1200"><rect width="200" height="1200" fill="red"/><text x="10" y="1190">end</text></svg>');
function App(){return <div className="p-4"><div data-zalo className="group/row w-[320px]" data-media data-captioned><ZaloMessageBody account="1" message={{id:'1',threadId:'2',group:false,text:'Một đoạn chú thích',kind:'image'}} attachment={{kind:'image',filename:'anh.png',size:1,available:true,preview:image}} onDownload={async()=>{}} onLoadVideo={async()=>''}/></div><div data-channel className="w-[320px]"><ChannelMessageBody message={{id:'1',sender:'A',timestamp:'1',self:false,text:'Chú thích',image}}/></div></div>};
createRoot(document.getElementById('root')!).render(<App/>);
