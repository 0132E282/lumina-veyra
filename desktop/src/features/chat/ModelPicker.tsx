import { Icon } from '@/components/Icon';
import {
  EFFORT_LEVELS,
  allModelOptions,
  modelOption,
  providerIcon,
  providerUsable,
  refreshProviders,
  selectEffort,
  selectModel,
  useAi,
  type ProviderStatus,
} from '@/features/ai/aiCli';
import { useEffect, useMemo, useRef, useState } from 'react';

const effortHint = 'overflow-hidden text-[11.5px] text-ellipsis whitespace-nowrap text-[#7b8494]';
const slider =
  'mx-0 mt-1 mb-0 h-[18px] w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--blue)_var(--fill),#e3e6ee_var(--fill))] [&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-(--blue) [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_3px_rgba(20,30,60,.25)]';
type Tab = 'all' | 'claude' | 'chatgpt';
const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'claude', label: 'Claude' },
  { id: 'chatgpt', label: 'ChatGPT' },
];

// "workspace" = dùng trong thanh tiêu đề của trang Lumina AI (kích thước/ màu riêng); mặc định dùng trong khung Agent.
// Lớp viết nguyên văn để Tailwind quét được.
const tintHover = 'hover:enabled:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]';
const tintExpanded = 'aria-expanded:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]';

const pickerStyles = {
  workspace: {
    trigger: `max-w-full text-[15px] text-(--ink) ${tintHover} ${tintExpanded} dark:aria-expanded:bg-(--raised) [&>span:nth-child(2)]:truncate`,
    popupRole: 'listbox',
    icon: '',
    badge: 'ml-0.5 rounded-full bg-(--soft) px-2 py-[3px] text-xs text-(--muted) max-[600px]:hidden',
    popup:
      'absolute left-0 top-[calc(100%+8px)] max-h-[calc(100dvh-80px)] w-[300px] max-w-[calc(100vw-32px)] overflow-auto text-sm max-[600px]:fixed max-[600px]:inset-[58px_10px_auto_auto] max-[600px]:max-w-[calc(100vw-86px)] dark:bg-(--raised) dark:text-(--ink)',
    search: 'dark:bg-(--raised) dark:text-(--ink)',
    optionFocus: 'focus-visible:outline-none!',
    check: '',
    label: '',
    hint: '',
    empty: 'text-[#8a91a0] dark:text-(--ink)',
    separator: '',
    slider: '',
    selectedEffort: '',
    connect: '',
  },
  agent: {
    trigger:
      'text-[13px] text-[#2a3140] hover:bg-[#eef0f5] aria-expanded:bg-[#eef0f5] dark:text-[#f2f2f2] dark:hover:bg-[#2a2a2a] dark:aria-expanded:bg-[#2a2a2a] dark:focus-visible:outline-2 dark:focus-visible:outline-[#f5f5f5] dark:[&_svg]:text-[#d0d0d0] dark:[&>span:first-child]:text-[#f2f2f2]',
    popupRole: 'dialog',
    icon: ' dark:brightness-0 dark:invert',
    badge:
      'ml-0.5 rounded-full bg-white px-[7px] py-px text-[11.5px] text-[#5d6575] dark:bg-[#303030] dark:text-[#e2e2e2]',
    popup:
      'absolute bottom-[calc(100%+8px)] left-0 w-[360px] max-w-[calc(100vw-32px)] dark:max-w-[min(calc(100vw-32px),calc(var(--agent-w,320px)-24px))] dark:border-[#444] dark:bg-[#171717] dark:text-[#f2f2f2] dark:shadow-[0_12px_32px_rgba(0,0,0,.55)]',
    search:
      'dark:border-[#555] dark:bg-[#242424] dark:text-[#f5f5f5] dark:placeholder:text-[#aaa] dark:focus:border-[#f5f5f5] dark:focus:shadow-[0_0_0_1px_#666] dark:focus-visible:outline-1 dark:focus-visible:outline-offset-1 dark:focus-visible:outline-[#f5f5f5]',
    optionFocus:
      'focus-visible:outline-2! focus-visible:outline-offset-[-2px]! focus-visible:outline-[#888]! dark:focus-visible:outline-white!',
    check: ' dark:text-[#f5f5f5]',
    label: ' dark:text-[#f2f2f2]',
    hint: ' dark:text-[#bdbdbd]',
    empty: 'text-[#8a91a0] dark:text-[#bdbdbd]',
    separator: ' dark:border-[#444]',
    slider:
      ' dark:accent-white dark:[&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,#f2f2f2_var(--fill),#555_var(--fill))] dark:[&::-webkit-slider-thumb]:border-[#f2f2f2] dark:[&::-webkit-slider-thumb]:bg-white dark:focus-visible:outline-2 dark:focus-visible:outline-white',
    selectedEffort: ' dark:text-white',
    connect:
      ' dark:border-[#444] dark:text-[#f0f0f0] dark:hover:text-white dark:focus-visible:outline-2 dark:focus-visible:outline-white',
  },
} as const;

export function ModelPicker({
  onConnect,
  className = '',
  workspace = false,
}: {
  onConnect: () => void;
  className?: string;
  workspace?: boolean;
}) {
  const skin = workspace ? pickerStyles.workspace : pickerStyles.agent;
  const ai = useAi();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = modelOption(ai.model);
  const effortIndex = Math.max(
    0,
    EFFORT_LEVELS.findIndex((level) => level.id === ai.effort),
  );

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        if (!workspace) triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, workspace]);

  const needle = query.trim().toLowerCase();
  // Chỉ hiện model của CLI đã cài trên máy.
  const chat = useMemo(
    () =>
      allModelOptions(ai.anthropicModels, ai.openaiModels).filter(
        (option) =>
          providerUsable(ai.providers, option.provider) &&
          (tab === 'all' ||
            tab === (option.provider === 'openai' || option.provider === 'codex' ? 'chatgpt' : 'claude')) &&
          option.label.toLowerCase().includes(needle),
      ),
    [ai.providers, ai.anthropicModels, ai.openaiModels, tab, needle],
  );
  const tabs = availableTabs(ai.providers);

  return (
    <div className={`relative ${className}`} ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 font-medium [&>span:first-child]:text-(--blue) [&_svg]:size-3.5 [&_svg]:text-[#6b7383] ${skin.trigger}`}
        aria-haspopup={skin.popupRole}
        aria-expanded={open}
        onClick={() => {
          if (!open) void refreshProviders();
          setOpen((value) => !value);
        }}
      >
        <span aria-hidden="true" className="grid size-4 flex-none place-items-center">
          {current ? (
            <img src={providerIcon(current.provider)} alt="" className={'size-4 object-contain' + skin.icon} />
          ) : (
            '✦'
          )}
        </span>
        <span>{current?.label ?? 'Chưa kết nối AI'}</span>
        {current ? <span className={skin.badge}>{EFFORT_LEVELS[effortIndex]?.label}</span> : null}
        <Icon name="chevron" />
      </button>
      {open ? (
        <div
          className={`z-30 rounded-xl border border-(--line) bg-white p-2 shadow-[0_12px_32px_rgba(20,30,60,.16)] ${skin.popup}`}
          role="dialog"
          aria-label="Chọn model AI"
        >
          <input
            className={
              'box-border h-[34px] w-full rounded-[9px] border border-(--line) px-2.5 text-[13px] focus:border-(--blue) focus:shadow-[0_0_0_2px_var(--blue-soft)] ' +
              skin.search
            }
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Tìm model…"
            aria-label="Tìm model"
            autoFocus
          />
          <div className="mt-2 mb-1 flex gap-1" role="tablist">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`cursor-pointer rounded-[7px] border-0 px-2 py-1 text-xs whitespace-nowrap ${tab === item.id ? 'bg-(--blue-soft) font-semibold text-(--blue)' : 'bg-transparent text-[#5d6575]'}${workspace ? ` ${tintHover} dark:text-(--ink)` : tab === item.id ? ' dark:bg-[#eee] dark:text-[#171717] dark:focus-visible:outline-2 dark:focus-visible:outline-white' : ' dark:text-[#bdbdbd] dark:hover:bg-[#303030] dark:focus-visible:outline-2 dark:focus-visible:outline-white'}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="max-h-[280px] overflow-y-auto [scrollbar-width:thin]" role="listbox">
            {chat.map((option) => {
              return (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={option.id === ai.model}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 px-3 py-[9px] text-left ${skin.optionFocus} ${option.id === ai.model ? 'bg-(--blue-soft)' : 'bg-transparent hover:bg-[#f1f4fb] focus-visible:bg-[#f1f4fb]'}${workspace ? ` ${tintHover} dark:text-(--ink)${option.id === ai.model ? '' : ' dark:bg-(--raised)'}` : option.id === ai.model ? ' dark:bg-[#383838]' : ' dark:hover:bg-[#292929] dark:focus-visible:bg-[#292929]'}`}
                  onClick={() => {
                    selectModel(option.id);
                    setOpen(false);
                    if (!workspace) requestAnimationFrame(() => triggerRef.current?.focus());
                  }}
                >
                  <span
                    className={'order-2 ml-auto w-3.5 flex-none text-[13px] font-bold text-(--blue)' + skin.check}
                    aria-hidden="true"
                  >
                    {option.id === ai.model ? '✓' : ''}
                  </span>
                  <img
                    src={providerIcon(option.provider)}
                    alt=""
                    className={'size-5 flex-none object-contain' + skin.icon}
                    aria-hidden="true"
                  />
                  <span className="mr-auto flex min-w-0 flex-col items-start gap-px">
                    <strong className={'block text-[13.5px] font-semibold whitespace-nowrap text-(--ink)' + skin.label}>
                      {option.label}
                    </strong>
                    <small
                      className={
                        'm-0 block max-w-full overflow-hidden text-xs text-ellipsis text-[#7b8494]' + skin.hint
                      }
                    >
                      {option.hint}
                    </small>
                  </span>
                </button>
              );
            })}
            {!chat.length ? <p className={`m-0 px-2.5 py-3 text-[12.5px] ${skin.empty}`}>{emptyMessage(ai)}</p> : null}
          </div>
          <EffortControl skin={skin} effortIndex={effortIndex} ignoresEffort={current?.provider === 'anthropic'} />
          <button
            type="button"
            className={
              'mt-1 w-full cursor-pointer border-0 border-t border-(--line) bg-transparent px-1.5 pt-[7px] pb-[3px] text-left text-[12.5px] text-(--blue)' +
              skin.connect
            }
            onClick={() => {
              setOpen(false);
              onConnect();
            }}
          >
            Quản lý kết nối…
          </button>
        </div>
      ) : null}
    </div>
  );
}

function EffortControl({
  skin,
  effortIndex,
  ignoresEffort,
}: {
  skin: (typeof pickerStyles)[keyof typeof pickerStyles];
  effortIndex: number;
  ignoresEffort: boolean;
}) {
  return (
    <div className={'mt-1 border-t border-(--line) px-1.5 pt-2 pb-1' + skin.separator}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <strong className={'text-[12.5px] whitespace-nowrap text-(--ink)' + skin.label}>Mức suy nghĩ</strong>
        {ignoresEffort ? (
          <span className={effortHint + skin.hint}>Claude bỏ qua mức này</span>
        ) : (
          <span className={effortHint + skin.hint}>{EFFORT_LEVELS[effortIndex]?.hint}</span>
        )}
      </div>
      <input
        className={slider + skin.slider}
        type="range"
        min={0}
        max={EFFORT_LEVELS.length - 1}
        step={1}
        value={effortIndex}
        style={{ '--fill': `${(effortIndex / (EFFORT_LEVELS.length - 1)) * 100}%` } as React.CSSProperties}
        onChange={(event) => {
          const level = EFFORT_LEVELS[Number(event.currentTarget.value)];
          if (level) selectEffort(level.id);
        }}
        aria-label="Mức độ suy nghĩ"
        aria-valuetext={EFFORT_LEVELS[effortIndex]?.label}
      />
      <div className={'mt-1 grid grid-cols-4 text-center text-[11.5px] text-[#8a91a0]' + skin.hint} aria-hidden="true">
        {EFFORT_LEVELS.map((level, index) => (
          <span
            key={level.id}
            className={index === effortIndex ? 'font-semibold text-(--ink)' + skin.selectedEffort : ''}
          >
            {level.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function emptyMessage(ai: ReturnType<typeof useAi>) {
  return ai.checking
    ? 'Đang kiểm tra CLI trên máy…'
    : (ai.error ??
        (ai.providers.some((item) => item.installed)
          ? 'Không có model phù hợp.'
          : 'Chưa kết nối. Mở Quản lý kết nối để đăng nhập gói Claude/ChatGPT hoặc nhập API key.'));
}

function availableTabs(providers: ProviderStatus[]) {
  return TABS.filter(
    (item) =>
      item.id === 'all' ||
      providers.some(
        (provider) =>
          (item.id === 'chatgpt'
            ? provider.id === 'openai' || provider.id === 'codex'
            : provider.id === 'anthropic' || provider.id === 'claude') &&
          provider.installed &&
          provider.loggedIn !== false,
      ),
  );
}
