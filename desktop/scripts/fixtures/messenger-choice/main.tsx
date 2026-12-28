import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MessengerConnectForm } from '../../../src/features/messenger/MessengerConnectForm';
import '../../../src/tailwind.css';
function App() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Thêm tài khoản</button>{open && <dialog open aria-label="Thêm tài khoản Messenger"><MessengerConnectForm onDone={() => setOpen(false)} onCancel={() => setOpen(false)} /></dialog>}</>;
}
createRoot(document.getElementById('root')!).render(<App />);
