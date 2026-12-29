import React from 'react';
import {createRoot} from 'react-dom/client';
import {ZaloSyncStatus} from '../../../src/features/zalo/ZaloSyncStatus';
import '../../../src/tailwind.css';
const base={groupSync:'ready' as const,groupSyncError:null,groupSyncNote:null,groupSyncAt:null,prefetch:null,messageSync:null,cacheStatus:'ready' as const,sessionWarning:null,onSyncFromPhone:async()=>{(window as any).phone=((window as any).phone||0)+1},onRefreshGroups:async()=>{(window as any).refresh=((window as any).refresh||0)+1}};
function App(){return <div className="grid gap-4 p-3">{['A','B'].map((name)=><article key={name} className="flex flex-wrap items-center gap-2 border p-3"><strong className="mr-auto">{name}</strong><div className="flex flex-wrap gap-2"><button>Cài đặt</button><ZaloSyncStatus {...base} name={name} selected={name==='A'} connected={name==='A'} phoneSync={name==='A'?{state:'waiting',count:0}:null}/><button>Đăng xuất</button></div></article>)}</div>};
createRoot(document.getElementById('root')!).render(<App/>);
