import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { chatScope } from '@/features/inbox/ChatOrganizer';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const colors = ['#eaedf0', '#dceaff', '#d5eee5', '#fce5d4', '#efe4ff', '#fce2ea'];
const changed = 'veyra-chat-background';
type Photo = { blob: Blob; position: number; shade: number; blur: number };
type Background = Photo | string;
const photoDefaults = (blob: Blob): Photo => ({ blob, position: 4, shade: 30, blur: 0 });
const anchors = [
  'Trên trái',
  'Trên giữa',
  'Trên phải',
  'Giữa trái',
  'Chính giữa',
  'Giữa phải',
  'Dưới trái',
  'Dưới giữa',
  'Dưới phải',
];

async function background(key: string, update?: { value: Background | null }) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('veyra-chat-backgrounds', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('accounts');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<Background | null>((resolve, reject) => {
      const tx = db.transaction('accounts', update ? 'readwrite' : 'readonly');
      const store = tx.objectStore('accounts');
      let read: IDBRequest | null = null;
      if (!update) read = store.get(key);
      else if (update.value === null) store.delete(key);
      else store.put(update.value, key);
      tx.oncomplete = () => {
        const stored = read?.result;
        // Older versions stored the original image directly.
        resolve(stored instanceof Blob ? { ...photoDefaults(stored), shade: 0 } : (stored ?? null));
      };
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function useBackground(key?: string | null) {
  const [saved, setSaved] = useState<{ key: string; value: Background | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let active = true;
    const update = (event: Event) => {
      const data = (event as CustomEvent).detail;
      if (data.key === key) {
        active = false;
        setSaved(data);
      }
    };
    window.addEventListener(changed, update);
    void background(key)
      .then((value) => {
        if (active) setSaved({ key, value });
      })
      .catch(() => {});
    return () => {
      active = false;
      window.removeEventListener(changed, update);
    };
  }, [key]);
  return saved && saved.key === key ? saved.value : null;
}

const layer = 'absolute inset-0 bg-cover bg-no-repeat';
const action = 'min-h-10! px-3.5! text-[15px]!';

export function WallpaperLayer({ value }: { value: Photo }) {
  const { blob, position, shade, blur } = value;
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  const anchor = (position % 3) * 50 + '% ' + Math.floor(position / 3) * 50 + '%';
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {url && (
        <div
          className={layer}
          style={{
            backgroundImage: 'url("' + url + '")',
            backgroundPosition: anchor,
            inset: -blur * 2,
            ...(blur && { filter: 'blur(' + blur + 'px)' }),
          }}
        />
      )}
      <div className={layer} style={{ backgroundColor: 'rgba(0,0,0,' + shade / 100 + ')' }} />
    </div>
  );
}

export function useChatBackground(account?: string | null, thread?: string | null) {
  return useBackground(chatScope(account, thread));
}

export function BackgroundButton({ scope }: { scope: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label="Hình nền khung chat" onClick={() => setOpen(true)}>
        <Icon name="media" size={18} />
        Hình nền
      </button>
      {open && createPortal(<Picker scope={scope} close={() => setOpen(false)} />, document.body)}
    </>
  );
}

function Picker({ scope, close }: { scope: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saved = useBackground(scope);
  const [draft, updateDraft] = useState<{ value: Background | null } | null>(null);
  const setDraft = (value: Background | null) => updateDraft({ value });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = (draft === null ? saved : draft.value) ?? colors[0];
  const photo = typeof preview === 'object' ? preview : null;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function choose(file: File) {
    setError('');
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) {
      setError('Chọn ảnh JPG, PNG hoặc WebP tối đa 10 MB.');
      return;
    }
    setBusy(true);
    try {
      const bitmap = await createImageBitmap(file);
      bitmap.close();
      setDraft(photoDefaults(file));
    } catch {
      setError('Không đọc được ảnh.');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (draft === null) return;
    setBusy(true);
    try {
      await background(scope, draft);
      window.dispatchEvent(new CustomEvent(changed, { detail: { key: scope, value: draft.value } }));
      close();
    } catch {
      setError('Không lưu được hình nền trên máy.');
      setBusy(false);
    }
  }
  return (
    <dialog
      className={
        ui.dialog +
        ' max-h-[92dvh] w-[min(560px,calc(100vw-28px))]! overflow-auto backdrop:bg-[rgb(0_0_0/52%)]! backdrop:backdrop-blur-xs'
      }
      ref={dialog}
      onCancel={close}
      aria-label="Hình nền khung chat"
    >
      <h2 className="mx-0! mt-0! mb-4! text-xl!">Hình nền hội thoại</h2>
      <div
        className="relative isolate grid min-h-[184px] gap-[30px] overflow-hidden rounded-[14px] px-[18px] py-6 dark:text-[#162237]"
        style={{ ...(typeof preview === 'string' && { backgroundColor: preview }) }}
      >
        {photo && <WallpaperLayer value={photo} />}
        <span className="relative self-center justify-self-start rounded-[10px] bg-white px-3.5 py-2.5 text-base text-[#162237] shadow-[0_2px_8px_#0002] dark:bg-white">
          Xin chào!
        </span>
        <span className="relative self-center justify-self-end rounded-[10px] bg-[#e5efff] px-3.5 py-2.5 text-base text-[#162237] shadow-[0_2px_8px_#0002] dark:bg-[#e5efff]">
          Chào bạn
        </span>
      </div>
      {photo && (
        <div className="my-5 flex flex-col items-stretch gap-3 min-[431px]:flex-row min-[431px]:items-center min-[431px]:gap-[22px]">
          <div
            className="grid grid-cols-[repeat(3,26px)] gap-1 self-center rounded-xl border border-(--line) p-1.5 min-[431px]:self-auto"
            role="group"
            aria-label="Vị trí ảnh"
          >
            {anchors.map((label, position) => (
              <button
                className="grid size-[26px] cursor-pointer place-items-center rounded-md border-0 bg-transparent text-(--muted)! before:size-[7px] before:rounded-full before:bg-current before:content-[''] hover:bg-(--blue-soft) aria-pressed:bg-[#2061de] aria-pressed:text-white! aria-pressed:hover:bg-[#2061de]"
                key={label}
                aria-label={label}
                title={label}
                disabled={busy}
                aria-pressed={photo.position === position}
                onClick={() => setDraft({ ...photo, position })}
              />
            ))}
          </div>
          <div className="grid min-w-0 flex-1 gap-3">
            {(['shade', 'blur'] as const).map((key) => (
              <label className="grid grid-cols-[1fr_auto] gap-[5px] text-sm" key={key}>
                {key === 'shade' ? 'Độ tối' : 'Độ mờ'}
                <span className="text-(--muted) tabular-nums">
                  {photo[key]}
                  {key === 'shade' ? '%' : ' px'}
                </span>
                <input
                  className="m-0 w-full min-w-0 cursor-pointer accent-[#2061de] [grid-column:1/-1]"
                  type="range"
                  aria-label={key === 'shade' ? 'Độ tối' : 'Độ mờ'}
                  disabled={busy}
                  min={0}
                  max={key === 'shade' ? 90 : 16}
                  value={photo[key]}
                  onChange={(event) => setDraft({ ...photo, [key]: event.target.valueAsNumber })}
                />
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="mx-[3px] my-5 flex justify-between gap-1.5">
        {colors.map((color, index) => (
          <button
            className="aspect-square w-[min(10vw,48px)] cursor-pointer rounded-full border-0 text-lg! text-[#16488d]! aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-[#1768ef]"
            key={color}
            style={{ backgroundColor: color }}
            aria-pressed={preview === color}
            disabled={busy}
            aria-label={['Xám nhạt', 'Xanh da trời', 'Xanh bạc hà', 'Cam đào', 'Tím', 'Hồng'][index]}
            onClick={() => {
              setDraft(color);
              setError('');
            }}
          >
            {preview === color && '✓'}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button
          className={ui.btnSecondary + ' flex-auto ' + action}
          disabled={busy}
          onClick={() => dialog.current?.querySelector<HTMLInputElement>('input[type=file]')?.click()}
        >
          Chọn ảnh từ máy
        </button>
        <input
          hidden
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void choose(file);
            event.target.value = '';
          }}
        />
        <button
          className={ui.btnSecondary + ' flex-auto ' + action}
          disabled={busy}
          onClick={() => {
            setDraft(null);
            setError('');
          }}
        >
          Mặc định
        </button>
      </div>
      {error && (
        <p className="text-[#b42318]" role="alert">
          {error}
        </p>
      )}
      <div className={ui.dialogActions + ' mt-5! border-t border-(--line) pt-4'}>
        <button className={ui.btnSecondary + ' ' + action} onClick={close}>
          Hủy
        </button>
        <button className={ui.btnPrimary + ' ' + action} disabled={busy || draft === null} onClick={save}>
          Áp dụng
        </button>
      </div>
    </dialog>
  );
}
