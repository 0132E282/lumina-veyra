import { useState } from 'react';

const key = 'veyra.appearance';
const modes = { light: 'Sáng', dark: 'Tối', system: 'Theo hệ thống' };
type Mode = keyof typeof modes;
function read(): Mode {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'dark' || saved === 'system') return saved;
  } catch {
    /* Default to light. */
  }
  return 'light';
}
const sampleBase =
  "mb-3.5 block h-[122px] rounded-lg border border-[#93a4ba55] before:mt-[26px] before:ml-[34%] before:block before:h-6 before:w-[32%] before:rounded-lg before:bg-[#98acd9] before:content-[''] after:mt-4 after:ml-[53%] after:block after:h-6 after:w-[38%] after:rounded-lg after:bg-[#3983f8] after:content-['']";
const samples: Record<Mode, string> = {
  light: 'bg-[linear-gradient(90deg,#e5ecf6_26%,#fafbfd_26%)]',
  dark: 'bg-[linear-gradient(90deg,#181818_26%,#000_26%)]',
  system: 'bg-[linear-gradient(90deg,#e5ecf6_26%,#fafbfd_26%_50%,#000_50%)]',
};
const system = matchMedia('(prefers-color-scheme: dark)');
let mode = read();
function apply() {
  document.documentElement.dataset.theme = mode === 'system' ? (system.matches ? 'dark' : 'light') : mode;
}
apply();
system.addEventListener('change', apply);

export function Appearance() {
  const [active, setActive] = useState(mode);
  return (
    <>
      <h1 id="account-title">Giao diện</h1>
      <fieldset className="my-7 flex flex-wrap gap-4 border-0 p-0">
        <legend className="mb-4 text-[18px] font-semibold">Chế độ màu</legend>
        {(Object.keys(modes) as Mode[]).map((id) => (
          <label
            key={id}
            className="max-w-[280px] flex-[1_1_175px] cursor-pointer rounded-[14px] border border-(--line) p-3 text-[16px] has-[:checked]:border-[#3883f5] has-[:checked]:shadow-[0_0_0_1px_#3883f5] dark:has-[:checked]:border-(--line)"
          >
            <span className={sampleBase + ' ' + samples[id]} aria-hidden="true" />
            <input
              type="radio"
              name="appearance"
              checked={id === active}
              onChange={() => {
                mode = id;
                apply();
                setActive(id);
                try {
                  localStorage.setItem(key, id);
                } catch {
                  /* Current session only. */
                }
              }}
            />{' '}
            {modes[id]}
          </label>
        ))}
      </fieldset>
    </>
  );
}
