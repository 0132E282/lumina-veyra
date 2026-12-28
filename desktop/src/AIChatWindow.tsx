import AIWorkspace from '@/features/chat/AIWorkspace';
import { refreshProviders } from '@/features/ai/aiCli';
import { Suspense, useEffect } from 'react';

export function AIChatWindow() {
  useEffect(() => {
    void refreshProviders();
  }, []);

  return (
    <main className="h-screen min-h-0 overflow-hidden bg-white dark:bg-(--base) dark:text-(--ink)">
      <Suspense
        fallback={
          <section
            className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center text-base leading-normal text-[#475467] dark:bg-(--base) dark:text-(--ink)"
            role="status"
          >
            Đang tải Chat AI…
          </section>
        }
      >
        <AIWorkspace consume={() => undefined} />
      </Suspense>
    </main>
  );
}
