import { useState } from 'react';

const key = 'veyra.appearance';
const modes = { light: 'Sáng', dark: 'Tối', system: 'Theo hệ thống' };
type Mode = keyof typeof modes;
function read(): Mode {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'dark' || saved === 'system') return saved;
  } catch { /* Default to light. */ }
  return 'light';
}
const system = matchMedia('(prefers-color-scheme: dark)');
let mode = read();
function apply() {
  document.documentElement.dataset.theme = mode === 'system' ? (system.matches ? 'dark' : 'light') : mode;
}
apply();
system.addEventListener('change', apply);

export function Appearance() {
  const [active, setActive] = useState(mode);
  return <>
    <h1 id="account-title">Giao diện</h1>
    <fieldset className="appearance"><legend>Chế độ màu</legend>
      {(Object.keys(modes) as Mode[]).map(id => <label key={id}>
        <span className={'theme-sample ' + id} aria-hidden="true" />
        <input type="radio" name="appearance" checked={id === active} onChange={() => {
          mode = id;
          apply();
          setActive(id);
          try { localStorage.setItem(key, id); } catch { /* Current session only. */ }
        }} /> {modes[id]}
      </label>)}
    </fieldset>
  </>;
}
