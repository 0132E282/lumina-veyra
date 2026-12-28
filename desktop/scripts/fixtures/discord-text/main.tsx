import React from 'react';
import {createRoot} from 'react-dom/client';
import {ChatBubble} from '../../../src/features/inbox/ChatBubble';
import {ChannelMessageBody} from '../../../src/features/inbox/ChannelMessageBody';
import '../../../src/tailwind.css';
function Row({id,bright,rich=false}:{id:string,bright:boolean,rich?:boolean}) {const message={id,sender:'A',self:false,text:id==='plain'?'Nội dung không có liên kết':'Nội dung https://example.com',timestamp:String(Date.now()),rich};return <div data-row={id}><ChatBubble message={message} first last media={false} showSender={false} avatar={<span>A</span>} canReply={false} onReply={()=>{}} onPinNote={()=>{}} download={null} copy={null} typeLabel="Tin nhắn"><ChannelMessageBody message={message} brightText={bright}/></ChatBubble></div>}
function App(){return <><Row id="plain" bright/><Row id="discord" bright/><Row id="discord-rich" bright rich/><Row id="messenger" bright={false}/></>}
createRoot(document.getElementById('root')!).render(<App/>);
