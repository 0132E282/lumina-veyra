import { CliConnectionGate } from '@/features/settings/CliConnection';
import '@/features/settings/Appearance';
import '@/shared/picker-guard';
import { store } from '@/store';
import '@/tailwind.css';
import { AIChatWindow } from '@/AIChatWindow';
import { IdentityGate } from '@/features/identity/IdentityGate';
import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <Suspense fallback={null}>
        <CliConnectionGate>
          <IdentityGate>
            <AIChatWindow />
          </IdentityGate>
        </CliConnectionGate>
      </Suspense>
    </Provider>
  </React.StrictMode>,
);
