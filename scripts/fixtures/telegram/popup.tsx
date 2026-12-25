import React, {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Provider} from 'react-redux';
import '../../../src/tailwind.css';
const callbacks=new Map<number,(event:unknown)=>void>();let n=0;let handler=0;
Object.assign(window,{isTauri:true,calls:[],__TAURI_INTERNALS__:{transformCallback:(fn:(event:unknown)=>void)=>{callbacks.set(++n,fn);return n},invoke:async(cmd:string,args:unknown)=>{(window as any).calls.push({cmd,args});if(cmd==='plugin:event|listen'){handler=(args as any).handler;return 1}if(cmd==='telegram_accounts')return [];return}},emitTelegram:(slot:string,attempt:string,data:unknown)=>callbacks.get(handler)?.({payload:{slot,attempt,data}})});
const {store}=await import('../../../src/store/index');const {TelegramConnect}=await import('../../../src/features/telegram/TelegramConnect');const {ui}=await import('../../../src/components/ui');
function App(){const [open,setOpen]=useState(true);const dialog=useRef<HTMLDialogElement>(null);useEffect(()=>{if(open)dialog.current?.showModal()},[open]);return open?<dialog ref={dialog} data-channel-connect aria-label="Thêm tài khoản Telegram" className={ui.dialog+' w-[min(480px,calc(100%-32px))]! p-6 max-h-[calc(100dvh-32px)] overflow-y-auto'} onCancel={event=>{event.preventDefault();setOpen(false)}}><h2 className="mb-4! text-lg! font-semibold">Thêm tài khoản Telegram</h2><TelegramConnect mode="add" onCancel={()=>setOpen(false)}/></dialog>:<p>Đã đóng</p>};
createRoot(document.getElementById('root')!).render(<Provider store={store}><App/></Provider>);
