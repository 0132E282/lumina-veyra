import { MediaContext, ReactionPicker } from '@/features/inbox/ReactionPicker';
import { useContext, useLayoutEffect } from 'react';
import { useEffect, useRef, useState } from 'react';

const CATEGORIES: { id: string; label: string; icon: string; emojis: string[] }[] = [
  { id: 'faces', label: 'Mặt cười', icon: '😀', emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🥲', '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘', '😗', '😙', '😚', '😋', '😛', '😜', '🤪', '😝', '🤗', '🤭', '🤔', '🤨', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '😮‍💨', '🤥', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮', '🥵', '🥶', '😵', '🤯', '🥳', '😎', '🤓', '🧐', '😕', '😟', '🙁', '☹️', '😮', '😲', '🥺', '😦', '😧', '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩', '😫', '🥱', '😤', '😡', '😠', '🤬', '😈', '💀', '💩', '🤡', '👻', '🙈', '🙉', '🙊'] },
  { id: 'gestures', label: 'Cử chỉ', icon: '👍', emojis: ['👍', '👎', '👌', '🤌', '🤏', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '✋', '🤚', '🖐️', '🖖', '👋', '🤝', '🙏', '🙌', '👏', '🤲', '👐', '💪', '✍️', '🫶', '🫡', '🫰', '🫵', '💅', '🙋', '🙆', '🙅', '🤷', '🤦', '🙇', '🤳'] },
  { id: 'hearts', label: 'Trái tim', icon: '❤️', emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💯', '✨', '⭐', '🌟', '💫', '⚡', '🔥', '💥', '🎉', '🎊', '✅', '❌', '⭕', '❗', '❓', '‼️', '⚠️', '🆗', '🆕', '🔝', '💬', '💭'] },
  { id: 'objects', label: 'Đồ vật', icon: '💼', emojis: ['💼', '📱', '💻', '🖥️', '⌨️', '📷', '🎥', '📞', '☎️', '📧', '📨', '📩', '📦', '📎', '📌', '📍', '📅', '📆', '🗓️', '🕐', '⏰', '⌛', '💡', '🔋', '🔌', '🔑', '🔒', '🔓', '🔍', '📝', '📄', '📁', '📂', '📊', '📈', '📉', '💰', '💵', '💳', '🧾', '🛒', '🎁', '🏷️', '🔧', '🛠️', '⚙️', '🔔', '📣', '🏆', '🎯'] },
  { id: 'food', label: 'Đồ ăn', icon: '🍜', emojis: ['🍜', '🍲', '🍚', '🍙', '🍣', '🍤', '🍕', '🍔', '🍟', '🌭', '🥪', '🌮', '🥗', '🍝', '🍞', '🥐', '🧀', '🍳', '🥓', '🍗', '🍖', '🍎', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🍑', '🥭', '🍍', '🥥', '🥑', '🍅', '🥕', '🌽', '🍰', '🎂', '🍩', '🍪', '🍫', '🍦', '☕', '🍵', '🧋', '🥤', '🍺', '🍻', '🥂', '🍷'] },
  { id: 'nature', label: 'Thiên nhiên', icon: '🌸', emojis: ['🌸', '🌹', '🌺', '🌻', '🌼', '🌷', '🌱', '🌿', '🍀', '🍁', '🍂', '🌴', '🌵', '🌲', '🌞', '🌝', '🌙', '⭐', '☀️', '⛅', '☁️', '🌧️', '⛈️', '❄️', '🌈', '🌊', '🔥', '🐶', '🐱', '🐭', '🐰', '🦊', '🐻', '🐼', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦋', '🐝', '🐞', '🐢', '🐠', '🐳', '🦄'] },
  { id: 'travel', label: 'Hoạt động', icon: '⚽', emojis: ['⚽', '🏀', '🏈', '⚾', '🎾', '🏐', '🎱', '🏓', '🏸', '🥊', '🎮', '🎲', '🎵', '🎶', '🎤', '🎧', '🎸', '🎹', '🎬', '🎨', '🚗', '🚕', '🚌', '🏍️', '🚲', '✈️', '🚀', '🚢', '🚂', '🏠', '🏢', '🏥', '🏫', '🏖️', '⛰️', '🗺️', '🧳', '🌏'] },
];
export function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const target=useContext(MediaContext);
  const RECENT_KEY='chat-recent-emoji.' + (target?.scope || 'local');
  const [recent,setRecent]=useState<string[]>(()=>{
    try {const saved=JSON.parse(localStorage.getItem(RECENT_KEY)||'[]');return Array.isArray(saved)?saved.filter(e=>typeof e==='string').slice(0,16):[];} catch{return [];}
  });
  const [mode,setMode]=useState(target?'Sticker':'Emoji');
  const [wide,expand]=useState(false);
  const scroll=useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState(recent.length ? 'recent' : 'faces');
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const el=root.current!;
    const anchor=el.parentElement!;
    el.showPopover?.();
    function place(){
      const rect=anchor.getBoundingClientRect();
      el.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-el.offsetWidth-8))+'px';
      el.style.bottom=Math.max(8,Math.min(window.innerHeight-rect.top+6,window.innerHeight-el.offsetHeight-8))+'px';
    }
    place();
    window.addEventListener('resize',place);
    return ()=>window.removeEventListener('resize',place);
  },[wide]);
  useEffect(() => {
    const away = (event: Event) => { if (!root.current?.contains(event.target as Node) && !(event.target as Element).closest?.('.conversation-chat-input-emoji-wrap')) onClose(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !root.current?.querySelector('dialog[open]')) onClose(); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [onClose]);
  const tabs = [...(recent.length ? [{ id: 'recent', label: 'Gần đây', icon: '🕘', emojis: recent }] : []), ...CATEGORIES];
  function pick(emoji: string) {
    const next = [emoji, ...recent.filter((e) => e !== emoji)].slice(0, 16);
    setRecent(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* Storage is optional. */ }
    onPick(emoji);
  }
  return <div ref={root} popover="manual" className="emoji-picker media-picker" data-wide={wide} role="dialog" aria-label="Biểu cảm"
    onKeyDown={e=>{if(e.key==='Enter' && e.target instanceof HTMLInputElement)e.preventDefault();}}>
    <div className="reaction-modes">{(target?['Sticker','Emoji','GIF']:['Emoji']).map(name=>
      <button type="button" key={name} aria-pressed={name===mode} onClick={()=>setMode(name)}>{name}</button>)}
      <button type="button" aria-label={wide?'Thu nhỏ':'Mở rộng'} onClick={()=>expand(!wide)}>{wide?'↙':'↗'}</button>
    </div>
    {mode==='Emoji'||!target ? <>
      <div className="reaction-scroll" ref={scroll} onScroll={e=>{
        const area=e.currentTarget;
        const i=Array.from(area.children).filter(el=>el.getBoundingClientRect().top<=area.getBoundingClientRect().top+12).length-1;
        setCategory(tabs[Math.max(0,i)]!.id);
      }}>
        {tabs.map(tab=><section key={tab.id}><h4>{tab.label}</h4>
          <div className="emoji-picker-grid">{tab.emojis.map((emoji,i)=><button type="button" key={i} aria-label={'Chèn '+emoji} onClick={()=>pick(emoji)}>{emoji}</button>)}</div>
        </section>)}
      </div>
      <div className="emoji-picker-tabs">{tabs.map((tab,i)=><button type="button" key={tab.id} aria-label={tab.label} title={tab.label} className={category===tab.id?'active':''} onClick={()=>scroll.current?.children[i]?.scrollIntoView({block:'start'})}>{tab.icon}</button>)}</div>
    </> : <ReactionPicker key={mode} target={target} gif={mode==='GIF'} close={onClose}/>}
  </div>;
}
