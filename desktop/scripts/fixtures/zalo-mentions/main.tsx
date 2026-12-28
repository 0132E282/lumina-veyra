import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ZaloMessageBody } from '../../../src/features/inbox/ZaloMessageBody';
import type { Profile } from '../../../src/features/inbox/ProfileAvatar';
const text = '😀 @Đàm Dũng và @Đỗ Vũ Thành Nhân';
function App() {
  const [account, setAccount] = useState('111');
  const [cached, setCached] = useState(false);
  const profiles = new Map<string, Profile>(account === '111' ? [['11', { network:'Zalo', name:'Đàm Dũng (tài khoản 111)' }], ['22', { network:'Zalo', name:'Đỗ Vũ Thành Nhân (tài khoản 111)' }]] : [['11', { network:'Zalo', name:'Đàm Dũng (tài khoản 222)' }]]);
  return <><button onClick={() => setAccount(account === '111' ? '222' : '111')}>account</button><button onClick={() => setCached(!cached)}>cache</button><ZaloMessageBody account={account} profiles={profiles} message={{ threadId:'777', group:true, id:'999', text, ...(cached ? {} : { mentions:[{uid:'11',pos:3,len:9},{uid:'22',pos:16,len:17}] }) }} onDownload={async () => {}} onLoadVideo={async () => ''} /></>;
}
createRoot(document.getElementById('root')!).render(<App />);
