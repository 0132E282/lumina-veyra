import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '@/store';
import { ContextAgentPanel } from '@/features/agent/ContextAgentPanel';
import { PublishingWorkspace } from '@/features/publishing/PublishingWorkspace';
import '@/tailwind.css';
createRoot(document.getElementById('root')!).render(<Provider store={store}><PublishingWorkspace onOpenService={(event) => event.preventDefault()} /><ContextAgentPanel screen="content" onOpenConnect={() => {}} /></Provider>);
