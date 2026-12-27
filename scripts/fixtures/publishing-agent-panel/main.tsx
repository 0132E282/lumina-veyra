import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import { ContextAgentPanel } from '../../../src/features/agent/ContextAgentPanel';
import { PublishingWorkspace } from '../../../src/features/publishing/PublishingWorkspace';
import '../../../src/tailwind.css';
createRoot(document.getElementById('root')!).render(<Provider store={store}><PublishingWorkspace onOpenService={(event) => event.preventDefault()} /><ContextAgentPanel screen="content" onOpenConnect={() => {}} /></Provider>);
