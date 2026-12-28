import React from 'react';
import {createRoot} from 'react-dom/client';
import {ChatBubble} from '../../../src/features/inbox/ChatBubble';
import {MessageLinks} from '../../../src/features/inbox/MessageLinks';
import '../../../src/tailwind.css';
const long='Nội dung tin nhắn dài có thể trải rộng theo vùng trò chuyện. '.repeat(45);
const url='https://example.com/'+ 'abcdefghij'.repeat(150);
function Bubble({text,id}:{text:string,id:string}){return <ChatBubble message={{id,text,sender:'A',timestamp:'',self:false}} first last media={false} showSender={false} avatar={<span>A</span>} canReply={false} onReply={()=>{}} onPinNote={()=>{}} download={null} copy={null} typeLabel="Tin nhắn"><MessageLinks text={text}/></ChatBubble>}
function App(){return <div data-wrap className="w-full"><Bubble text="Chào" id="short"/><Bubble text={long} id="long"/><Bubble text={url} id="url"/></div>};
createRoot(document.getElementById('root')!).render(<App/>);
