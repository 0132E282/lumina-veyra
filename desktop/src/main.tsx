import { startChatBackground } from '@/features/inbox/chatService';
import '@/features/settings/Appearance';
import '@/shared/picker-guard';
import { store } from '@/store';
import '@/tailwind.css';
import { isTauri } from '@tauri-apps/api/core';
import { CliConnectionGate } from '@/features/settings/CliConnection';
import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';

class AppBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Lỗi hiển thị ứng dụng', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main
        className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center text-base leading-normal text-[#475467] dark:bg-(--base) dark:text-(--ink)"
        role="alert"
      >
        <h1 className="m-0 text-2xl leading-[1.3] font-bold text-[#101828] dark:text-(--ink)">
          Không hiển thị được ứng dụng
        </h1>
        <button
          className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-(--blue) bg-(--blue) px-5 text-base leading-tight font-[650] text-white hover:bg-(--blue-dark) dark:bg-(--blue-dark) dark:hover:bg-(--blue-dark)"
          type="button"
          onClick={() => window.location.reload()}
        >
          Tải lại cửa sổ
        </button>
      </main>
    );
  }
}

const App = React.lazy(() => import('@/App'));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <AppBoundary>
        <Suspense fallback={null}>
          <CliConnectionGate {...(isTauri() && { onReady: startChatBackground })}>
            <App />
          </CliConnectionGate>
        </Suspense>
      </AppBoundary>
    </Provider>
  </React.StrictMode>,
);
