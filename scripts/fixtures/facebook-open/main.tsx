import React from 'react';import {createRoot} from 'react-dom/client';import {AccountManager} from '../../../src/features/settings/AccountManager';import '../../../src/tailwind.css';
if(!location.search){Object.assign(window,{isTauri:true,calls:[],__TAURI_INTERNALS__:{invoke:(command:string,args:unknown)=>{(window as any).calls.push({command,args});return new Promise((resolve,reject)=>{(window as any).finish=resolve;(window as any).fail=reject})}}})}
createRoot(document.getElementById('root')!).render(<div className="p-4"><AccountManager service="facebook" title="Facebook" /></div>);
