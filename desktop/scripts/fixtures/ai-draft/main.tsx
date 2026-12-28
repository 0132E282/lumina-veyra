import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from '../../../src/store';
import AIWorkspace from '../../../src/features/chat/AIWorkspace';
import { googleSessionId, saveKey } from '../../../src/features/ai/aiCli';
import '../../../src/tailwind.css';

await saveKey('google', 'fixture-key');
const key = 'lumina.ai.chats.v1.web.' + googleSessionId();
sessionStorage.setItem(key, JSON.stringify([
  { id: 'chat-a', turns: [{ question: 'Hội thoại A', answer: 'A', model: 'Fixture', time: 1 }] },
  { id: 'chat-b', turns: [{ question: 'Hội thoại B', answer: 'B', model: 'Fixture', time: 2 }] },
]));
function App() {
  const [visible, setVisible] = useState(true);
  return <><button style={{position:"fixed",right:0,top:0,zIndex:9999}} aria-label="Chuyển màn" onClick={() => setVisible((value) => !value)}>Chuyển màn</button>{visible && <AIWorkspace consume={() => {}} />}</>;
}
createRoot(document.getElementById('root')!).render(<Provider store={store}><App /></Provider>);
