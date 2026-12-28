import React from 'react';
import {createRoot} from 'react-dom/client';
import {AccountManager} from '../../../src/features/settings/AccountManager';
import '../../../src/tailwind.css';
Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{invoke:async()=>{}}});
function App(){return <div className="p-4"><AccountManager service="instagram" title="Instagram"/><label id="check-label"><input type="checkbox"/>Tùy chọn khác</label></div>}
createRoot(document.getElementById('root')!).render(<App/>);
