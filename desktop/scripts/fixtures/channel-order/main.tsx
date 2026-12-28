import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChannelOrderItem, useChannelOrder } from '../../../src/features/inbox/channel-order';
import '../../../src/tailwind.css';
const defaults = ['discord', 'messenger', 'zalo', 'mail', 'telegram'];
const names: Record<string, string> = {
  discord: 'Discord',
  messenger: 'Messenger',
  zalo: 'Zalo',
  mail: 'Mail',
  telegram: 'Telegram',
  newchannel: 'Kênh mới',
};
function App() {
  const [active, setActive] = useState('discord');
  const [showNew, setShowNew] = useState(false);
  const current = showNew ? [...defaults, 'newchannel'] : defaults;
  const state = useChannelOrder(current);
  const visible = state.order.filter((id) => current.includes(id));
  return (
    <>
      <button onClick={() => setShowNew(true)}>Thêm kênh thử</button>
      <nav aria-label="Kênh liên lạc" className="w-[225px] max-w-full">
        {visible.map((id, i) => (
          <ChannelOrderItem
            key={id}
            id={id}
            name={names[id]}
            previous={visible[i - 1]}
            next={visible[i + 1]}
            dragging={state.dragging}
            move={(s, t, a) => state.move(s, t, a, names[s])}
            trigger={
              <button aria-pressed={active === id} onClick={() => setActive(id)} className="min-h-10 flex-1 text-left">
                {names[id]}
              </button>
            }
          >
            {active === id && <span data-expanded>Danh sách tài khoản {names[id]}</span>}
          </ChannelOrderItem>
        ))}
      </nav>
      <p role="status">{state.announcement}</p>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
