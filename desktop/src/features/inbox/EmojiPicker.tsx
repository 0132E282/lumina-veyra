import { MediaContext, ReactionPicker, pickerStyle } from '@/features/inbox/ReactionPicker';
import { StickerStore } from '@/features/inbox/StickerStore';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';

const CATEGORIES: { id: string; label: string; icon: string; emojis: string[] }[] = [
  {
    id: 'faces',
    label: 'Mặt cười',
    icon: '😀',
    emojis: [
      '😀',
      '😃',
      '😄',
      '😁',
      '😆',
      '😅',
      '😂',
      '🤣',
      '🥲',
      '😊',
      '😇',
      '🙂',
      '🙃',
      '😉',
      '😌',
      '😍',
      '🥰',
      '😘',
      '😗',
      '😙',
      '😚',
      '😋',
      '😛',
      '😜',
      '🤪',
      '😝',
      '🤗',
      '🤭',
      '🤔',
      '🤨',
      '😐',
      '😑',
      '😶',
      '😏',
      '😒',
      '🙄',
      '😬',
      '😮‍💨',
      '🤥',
      '😔',
      '😪',
      '🤤',
      '😴',
      '😷',
      '🤒',
      '🤕',
      '🤢',
      '🤮',
      '🥵',
      '🥶',
      '😵',
      '🤯',
      '🥳',
      '😎',
      '🤓',
      '🧐',
      '😕',
      '😟',
      '🙁',
      '☹️',
      '😮',
      '😲',
      '🥺',
      '😦',
      '😧',
      '😨',
      '😰',
      '😥',
      '😢',
      '😭',
      '😱',
      '😖',
      '😣',
      '😞',
      '😓',
      '😩',
      '😫',
      '🥱',
      '😤',
      '😡',
      '😠',
      '🤬',
      '😈',
      '💀',
      '💩',
      '🤡',
      '👻',
      '🙈',
      '🙉',
      '🙊',
    ],
  },
  {
    id: 'gestures',
    label: 'Cử chỉ',
    icon: '👍',
    emojis: [
      '👍',
      '👎',
      '👌',
      '🤌',
      '🤏',
      '✌️',
      '🤞',
      '🤟',
      '🤘',
      '🤙',
      '👈',
      '👉',
      '👆',
      '👇',
      '☝️',
      '✋',
      '🤚',
      '🖐️',
      '🖖',
      '👋',
      '🤝',
      '🙏',
      '🙌',
      '👏',
      '🤲',
      '👐',
      '💪',
      '✍️',
      '🫶',
      '🫡',
      '🫰',
      '🫵',
      '💅',
      '🙋',
      '🙆',
      '🙅',
      '🤷',
      '🤦',
      '🙇',
      '🤳',
    ],
  },
  {
    id: 'hearts',
    label: 'Trái tim',
    icon: '❤️',
    emojis: [
      '❤️',
      '🧡',
      '💛',
      '💚',
      '💙',
      '💜',
      '🖤',
      '🤍',
      '🤎',
      '💔',
      '❣️',
      '💕',
      '💞',
      '💓',
      '💗',
      '💖',
      '💘',
      '💝',
      '💯',
      '✨',
      '⭐',
      '🌟',
      '💫',
      '⚡',
      '🔥',
      '💥',
      '🎉',
      '🎊',
      '✅',
      '❌',
      '⭕',
      '❗',
      '❓',
      '‼️',
      '⚠️',
      '🆗',
      '🆕',
      '🔝',
      '💬',
      '💭',
    ],
  },
  {
    id: 'objects',
    label: 'Đồ vật',
    icon: '💼',
    emojis: [
      '💼',
      '📱',
      '💻',
      '🖥️',
      '⌨️',
      '📷',
      '🎥',
      '📞',
      '☎️',
      '📧',
      '📨',
      '📩',
      '📦',
      '📎',
      '📌',
      '📍',
      '📅',
      '📆',
      '🗓️',
      '🕐',
      '⏰',
      '⌛',
      '💡',
      '🔋',
      '🔌',
      '🔑',
      '🔒',
      '🔓',
      '🔍',
      '📝',
      '📄',
      '📁',
      '📂',
      '📊',
      '📈',
      '📉',
      '💰',
      '💵',
      '💳',
      '🧾',
      '🛒',
      '🎁',
      '🏷️',
      '🔧',
      '🛠️',
      '⚙️',
      '🔔',
      '📣',
      '🏆',
      '🎯',
    ],
  },
  {
    id: 'food',
    label: 'Đồ ăn',
    icon: '🍜',
    emojis: [
      '🍜',
      '🍲',
      '🍚',
      '🍙',
      '🍣',
      '🍤',
      '🍕',
      '🍔',
      '🍟',
      '🌭',
      '🥪',
      '🌮',
      '🥗',
      '🍝',
      '🍞',
      '🥐',
      '🧀',
      '🍳',
      '🥓',
      '🍗',
      '🍖',
      '🍎',
      '🍊',
      '🍋',
      '🍌',
      '🍉',
      '🍇',
      '🍓',
      '🍑',
      '🥭',
      '🍍',
      '🥥',
      '🥑',
      '🍅',
      '🥕',
      '🌽',
      '🍰',
      '🎂',
      '🍩',
      '🍪',
      '🍫',
      '🍦',
      '☕',
      '🍵',
      '🧋',
      '🥤',
      '🍺',
      '🍻',
      '🥂',
      '🍷',
    ],
  },
  {
    id: 'nature',
    label: 'Thiên nhiên',
    icon: '🌸',
    emojis: [
      '🌸',
      '🌹',
      '🌺',
      '🌻',
      '🌼',
      '🌷',
      '🌱',
      '🌿',
      '🍀',
      '🍁',
      '🍂',
      '🌴',
      '🌵',
      '🌲',
      '🌞',
      '🌝',
      '🌙',
      '⭐',
      '☀️',
      '⛅',
      '☁️',
      '🌧️',
      '⛈️',
      '❄️',
      '🌈',
      '🌊',
      '🔥',
      '🐶',
      '🐱',
      '🐭',
      '🐰',
      '🦊',
      '🐻',
      '🐼',
      '🐯',
      '🦁',
      '🐮',
      '🐷',
      '🐸',
      '🐵',
      '🐔',
      '🐧',
      '🐦',
      '🦋',
      '🐝',
      '🐞',
      '🐢',
      '🐠',
      '🐳',
      '🦄',
    ],
  },
  {
    id: 'travel',
    label: 'Hoạt động',
    icon: '⚽',
    emojis: [
      '⚽',
      '🏀',
      '🏈',
      '⚾',
      '🎾',
      '🏐',
      '🎱',
      '🏓',
      '🏸',
      '🥊',
      '🎮',
      '🎲',
      '🎵',
      '🎶',
      '🎤',
      '🎧',
      '🎸',
      '🎹',
      '🎬',
      '🎨',
      '🚗',
      '🚕',
      '🚌',
      '🏍️',
      '🚲',
      '✈️',
      '🚀',
      '🚢',
      '🚂',
      '🏠',
      '🏢',
      '🏥',
      '🏫',
      '🏖️',
      '⛰️',
      '🗺️',
      '🧳',
      '🌏',
    ],
  },
];
export function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const target = useContext(MediaContext);
  const RECENT_KEY = 'chat-recent-emoji.' + (target?.scope || 'local');
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(saved) ? saved.filter((event) => typeof event === 'string').slice(0, 16) : [];
    } catch {
      return [];
    }
  });
  const [mode, setMode] = useState(target?.stickers ? 'Zalo' : target ? 'Sticker' : 'Emoji');
  const [wide, expand] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState(recent.length ? 'recent' : 'faces');
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current!;
    const anchor = el.parentElement!;
    el.showPopover?.();
    function place() {
      const rect = anchor.getBoundingClientRect();
      el.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - el.offsetWidth - 8)) + 'px';
      el.style.bottom =
        Math.max(8, Math.min(window.innerHeight - rect.top + 6, window.innerHeight - el.offsetHeight - 8)) + 'px';
    }
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [wide]);
  useEffect(() => {
    const away = (event: Event) => {
      if (!root.current?.contains(event.target as Node) && !(event.target as Element).closest?.('[data-emoji-wrap]'))
        onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !root.current?.querySelector('dialog[open]')) onClose();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);
  const tabs = [
    ...(recent.length ? [{ id: 'recent', label: 'Gần đây', icon: '🕘', emojis: recent }] : []),
    ...CATEGORIES,
  ];
  function pick(emoji: string) {
    const next = [emoji, ...recent.filter((text) => text !== emoji)].slice(0, 16);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* Storage is optional. */
    }
    onPick(emoji);
  }
  function renderPackTabs() {
    return (
      <div className={pickerStyle.modes}>
        {(target ? [...(target.stickers ? ['Zalo'] : []), 'Sticker', 'Emoji', 'GIF'] : ['Emoji']).map((name) => (
          <button
            type="button"
            key={name}
            className={pickerStyle.mode}
            aria-pressed={name === mode}
            onClick={() => setMode(name)}
          >
            {name}
          </button>
        ))}
        <button
          type="button"
          className={pickerStyle.expand}
          aria-label={wide ? 'Thu nhỏ' : 'Mở rộng'}
          onClick={() => expand(!wide)}
        >
          {wide ? '↙' : '↗'}
        </button>
      </div>
    );
  }
  function renderPacks() {
    return mode === 'Zalo' && target?.stickers ? (
      <StickerStore api={target.stickers} close={onClose} />
    ) : mode === 'Emoji' || !target ? (
      <>
        <div
          className={pickerStyle.scroll}
          ref={scroll}
          onScroll={(event) => {
            const area = event.currentTarget;
            const index =
              Array.from(area.children).filter(
                (el) => el.getBoundingClientRect().top <= area.getBoundingClientRect().top + 12,
              ).length - 1;
            setCategory(tabs[Math.max(0, index)]!.id);
          }}
        >
          {tabs.map((tab) => (
            <section key={tab.id}>
              <h4>{tab.label}</h4>
              <div className={pickerStyle.emojiGrid}>
                {tab.emojis.map((emoji, index) => (
                  <button
                    type="button"
                    key={index}
                    className={pickerStyle.emoji}
                    aria-label={'Chèn ' + emoji}
                    onClick={() => pick(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
        <div className={pickerStyle.bar}>
          {tabs.map((tab, index) => (
            <button
              type="button"
              key={tab.id}
              aria-label={tab.label}
              title={tab.label}
              className={
                pickerStyle.tab +
                (category === tab.id
                  ? ' border-b-[#175cd3]! opacity-100'
                  : ' border-b-transparent! grayscale-[.6] opacity-75')
              }
              onClick={() => scroll.current?.children[index]?.scrollIntoView({ block: 'start' })}
            >
              {tab.icon}
            </button>
          ))}
        </div>
      </>
    ) : (
      <ReactionPicker key={mode} target={target} gif={mode === 'GIF'} close={onClose} />
    );
  }
  return (
    <div
      ref={root}
      popover="manual"
      className="fixed inset-auto z-10 m-0 flex h-[min(440px,60vh)] w-[min(356px,calc(100vw-32px))] flex-col gap-0 overflow-hidden rounded-xl border border-(--line) bg-(--surface) p-0 text-left text-(--ink) shadow-[0_8px_32px_#08183124] data-[wide=true]:h-[min(570px,68vh)] data-[wide=true]:w-[min(528px,calc(100vw-32px))] [&_h4]:mx-1 [&_h4]:my-2.5 [&_h4]:text-[15px] [&_h4]:font-semibold [&_h4]:text-(--ink) [&_small]:px-1 [&_small]:py-0.5 [&_small]:text-[13px] [&_small]:leading-[1.45] [&_small]:text-(--muted)"
      data-wide={wide}
      role="dialog"
      aria-label="Biểu cảm"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
      }}
    >
      {renderPackTabs()}
      {renderPacks()}
    </div>
  );
}
