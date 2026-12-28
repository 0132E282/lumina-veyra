import { confirmDialog } from '@/shared/confirm';
import { Select } from '@/components/Select';
import { buildPrompt } from '@/prompts/build';
import {
  allModelOptions,
  cancelChat,
  getBrowserGoogleKey,
  isModelReady,
  pollChat,
  refreshProviders,
  startChat,
  useAi,
} from '@/features/ai/aiCli';
import { googleChat } from '@/features/chat/googleChat';
import { sourceSnapshot, subscribeSources } from '@/features/inbox/ai-sources';
import { importMedia, matchesWords, storeMedia, useLibrary } from '@/features/inbox/media-library';
import { moods, packs, renderArt, suggestions, type Art } from '@/features/inbox/reaction-art';
import {
  ArtPreview,
  SavedThumb,
  Tile,
  useQuickSend,
  type MediaTarget,
  pickerStyle,
} from '@/features/inbox/media-picker-shared';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

export { MediaHints } from '@/features/inbox/MediaHints';
export { MediaContext, pickerStyle } from '@/features/inbox/media-picker-shared';
export type { MediaTarget } from '@/features/inbox/media-picker-shared';

function settings(key: string) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      model: String(value.model || ''),
      style: String(value.style || 'Dễ thương'),
    };
  } catch {
    return { model: '', style: 'Dễ thương' };
  }
}

export function ReactionPicker({ target, gif, close }: { target: MediaTarget; gif: boolean; close: () => void }) {
  const { send, failed } = useQuickSend(target, close);
  const [manage, setManage] = useState(false);
  const [manual, setManual] = useState(false);
  const [mood, setMood] = useState(0);
  const [caption, setCaption] = useState('');
  const ai = useAi();
  const key = 'lumina.reactions.' + target.scope;
  const [prefs, setPrefs] = useState(() => settings(key));
  const library = useLibrary(target.account);
  const [words, keywords] = useState('');
  const [savedId, identify] = useState('');
  const [adding, menu] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [owned, own] = useState(false);
  const [copies, selectCopies] = useState<string>();
  const snapshot = useSyncExternalStore(subscribeSources, sourceSnapshot);
  const browsing = copies !== undefined;
  const sources = useMemo(
    () =>
      browsing
        ? (snapshot?.().filter(
            (row) => row.media?.length && JSON.stringify([row.accountKey, row.threadKey]) !== target.scope,
          ) ?? [])
        : [],
    [snapshot, browsing, target.scope],
  );
  const images = !copies
    ? []
    : copies === 'current'
      ? (target.media?.() ?? [])
      : (sources.find((row) => row.id === copies)?.media ?? []);
  const choices = [
    ...new Set(
      images.filter(
        (src): src is string =>
          !!src && (gif ? src.startsWith('data:image/gif;') : /^data:image\/(png|webp|jpeg);/.test(src)),
      ),
    ),
  ].reverse();
  const upload = useRef<HTMLInputElement>(null);
  const [query, search] = useState('');
  const [pack, setPack] = useState(0);
  const [create, customize] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [notice, setNotice] = useState('');
  const [count, setCount] = useState('1');
  const [progress, setProgress] = useState<[number, number]>();
  const [preview, setPreview] = useState<{ file: File; url: string }>();
  const stop = useRef<AbortController | undefined>(undefined);
  const google = getBrowserGoogleKey();
  const options = allModelOptions(ai.anthropicModels, ai.openaiModels).filter((option) =>
    isModelReady(ai.providers, option),
  );
  const model =
    options.find((option) => option.id === (prefs.model || ai.model)) ?? (!prefs.model ? options[0] : undefined);
  const gemini = google && (!prefs.model || prefs.model === 'google');
  useEffect(() => {
    if (create && !ai.checked) void refreshProviders();
  }, [create, ai.checked]);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  function change(patch: Partial<typeof prefs>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      fail('Không lưu được thiết lập trên máy.');
    }
  }
  function view(file: File, tags: string, id = '') {
    identify(id);
    keywords(tags.slice(0, 160));
    fail('');
    setPreview({ file, url: URL.createObjectURL(file) });
  }
  async function loadFile(file: File | string) {
    const job = new AbortController();
    stop.current = job;
    setBusy(true);
    try {
      const imported = await importMedia(file, gif);
      if (!job.signal.aborted)
        view(imported, query || (typeof file === 'string' ? '' : file.name.replace(/\.[^.]+$/, '')));
    } catch {
      fail('Chọn đúng định dạng ảnh, tối đa 1 MB.');
    } finally {
      setBusy(false);
    }
  }
  async function save(remove = false) {
    if (!preview || busy) return;
    if (remove && !(await confirmDialog('Gỡ mục này khỏi bộ sưu tập Lumina?'))) return;
    setBusy(true);
    try {
      await storeMedia(
        {
          id: savedId || crypto.randomUUID(),
          account: target.account,
          file: preview.file,
          words: words.trim(),
          gif,
        },
        remove,
      );
      setPreview(undefined);
      setManage(false);
      fail('');
      if (create && !remove && !savedId) {
        setNotice('Đã lưu, tạo tiếp');
      } else {
        customize(false);
        selectCopies(undefined);
        search('');
      }
    } catch {
      fail('Không lưu được bộ sưu tập trên máy.');
    } finally {
      setBusy(false);
    }
  }
  async function show(art: Art, signal: AbortSignal) {
    const file = await renderArt(art, gif);
    if (!signal.aborted) {
      const base = [art.caption || moods[art.mood]![1], query].filter(Boolean).join(', ');
      const taken = new Set(library.map((item) => item.words));
      let tags = base;
      for (let count = 2; taken.has(tags); count++) tags = base.slice(0, 150) + ' ' + count;
      view(file, tags);
    }
  }
  async function idea(job: AbortController, variant?: [number, string[]]) {
    const id = crypto.randomUUID();
    const prompt = await buildPrompt({
      kind: 'sticker_idea',
      gif,
      moods: moods.map((message) => message[1]),
      style: prefs.style,
      subject: query,
      character: packs[pack]!,
      ...(variant && { variant: { index: variant[0], used: variant[1] } }),
    });
    if (job.signal.aborted) return;
    let text = '';
    if (gemini) text = await googleChat(google, prompt, job.signal);
    else if (model) {
      await startChat(id, model, 'low', prompt);
      if (job.signal.aborted) {
        await cancelChat(id);
        return;
      }
      job.signal.addEventListener('abort', () => void cancelChat(id), {
        once: true,
      });
      const deadline = Date.now() + 60000;
      while (!job.signal.aborted) {
        const result = await pollChat(id);
        if (result.status === 'done') {
          text = result.text;
          break;
        }
        if (result.status !== 'running') throw Error();
        if (Date.now() > deadline) {
          await cancelChat(id);
          throw Error();
        }
        await new Promise((record) => setTimeout(record, 450));
      }
    }
    if (job.signal.aborted) return;
    const value = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (
      !Number.isInteger(value.mood) ||
      !moods[value.mood] ||
      typeof value.caption !== 'string' ||
      !value.caption.trim()
    )
      throw Error();
    return {
      pack,
      mood: value.mood,
      caption: Array.from(value.caption.trim()).slice(0, 20).join(''),
    } as Art;
  }
  async function batch(job: AbortController, total: number) {
    const taken = new Set(library.map((item) => item.words));
    const used: string[] = [];
    let saved = 0;
    try {
      for (let index = 1; index <= total; index++) {
        if (job.signal.aborted) break;
        setProgress([index, total]);
        const art = await idea(job, [index, used]);
        if (!art || job.signal.aborted) break;
        used.push(moods[art.mood]![1] + ': ' + art.caption);
        const file = await renderArt(art, gif);
        if (job.signal.aborted) break;
        const base = [art.caption || moods[art.mood]![1], query].filter(Boolean).join(', ').slice(0, 140);
        let tags = base + ' ' + index;
        for (let count = index + 1; taken.has(tags); count++) tags = base + ' ' + count;
        taken.add(tags);
        await storeMedia(
          {
            id: crypto.randomUUID(),
            account: target.account,
            file,
            words: tags,
            gif,
          },
          false,
        );
        saved++;
      }
      if (saved) setNotice('Đã lưu ' + saved + '/' + total + ' vào thư viện');
    } catch {
      fail('Không tạo được ảnh' + (saved ? ' (đã lưu ' + saved + '/' + total + ')' : '') + '. Hãy thử lại.');
    }
  }
  async function build(art?: Art) {
    if (busy) return;
    setNotice('');
    const job = new AbortController();
    stop.current = job;
    setBusy(true);
    fail('');
    try {
      if (art) return await show(art, job.signal);
      const total = Math.min(9, Math.max(1, Math.trunc(Number(count)) || 1));
      if (total > 1) return await batch(job, total);
      const made = await idea(job);
      if (made) await show(made, job.signal);
    } catch {
      fail('Không tạo được ảnh. Hãy thử lại.');
    } finally {
      stop.current = undefined;
      setProgress(undefined);
      setBusy(false);
    }
  }
  const suggested = suggestions(target.draft);
  const list = query ? suggestions(query, true) : [...new Set([...suggested, ...moods.keys()])];
  const mine = library.filter((item) => item.gif === gif && (!query || matchesWords(item.words, query, true)));
  const kind = gif ? 'GIF' : 'sticker';
  return (
    <>
      {preview ? (
        <div className="grid flex-1 [align-content:safe_center] justify-center justify-items-center gap-3 overflow-auto p-3">
          <img
            className="max-h-[min(178px,24vh)] max-w-full rounded-2xl object-contain"
            src={preview.url}
            alt="Xem trước"
          />
          <input
            className="w-full rounded-[10px] border border-(--line) bg-(--surface) px-3 py-2 text-sm text-(--ink) dark:bg-(--raised)"
            aria-label="Từ khóa"
            value={words}
            maxLength={160}
            placeholder="Từ khóa, cách nhau bằng dấu phẩy"
            onChange={(event) => keywords(event.target.value)}
          />
          {error && <small role="alert">{error}</small>}
          <div>
            <button type="button" className={pickerStyle.plain} onClick={() => setPreview(undefined)}>
              Quay lại
            </button>
            {savedId && (
              <button type="button" className={pickerStyle.plain} disabled={busy} onClick={() => void save(true)}>
                Gỡ
              </button>
            )}
            <button
              type="button"
              className={pickerStyle.plain}
              disabled={busy || !words.trim()}
              onClick={() => void save()}
            >
              {savedId ? 'Cập nhật' : 'Lưu'}
            </button>
            <button
              type="button"
              className={pickerStyle.primary}
              onClick={() => {
                target.send([preview.file]);
                close();
              }}
            >
              Gửi {gif ? 'GIF' : 'ảnh PNG'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className={pickerStyle.search}>
            <input
              className={pickerStyle.field}
              type="search"
              disabled={busy}
              aria-label={'Tìm kiếm ' + kind}
              placeholder={create ? 'Mô tả ' + kind + ' muốn tạo…' : 'Tìm kiếm ' + kind}
              maxLength={160}
              value={query}
              onChange={(event) => search(event.target.value)}
            />
            <button
              type="button"
              className={pickerStyle.small}
              disabled={busy}
              aria-label={create || copies ? 'Về bộ sưu tập' : 'Thêm mới'}
              onClick={() => {
                fail('');
                if (create || copies) {
                  customize(false);
                  selectCopies(undefined);
                } else menu(!adding);
              }}
            >
              {create || copies ? '←' : '＋'}
            </button>
            <input
              hidden
              type="file"
              ref={upload}
              accept={gif ? 'image/gif' : 'image/png,image/jpeg,image/webp'}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                menu(false);
                if (file) void loadFile(file);
              }}
            />
          </div>
          <div className={pickerStyle.scroll}>
            {failed && <small role="alert">Không tạo được ảnh. Thử lại.</small>}
            {manual && (
              <MediaDialog title={'Tạo ' + kind} dismiss={() => setManual(false)}>
                <div className={pickerStyle.agent}>
                  <ArtPreview
                    className="w-36 justify-self-center rounded-[18px]"
                    art={{
                      pack,
                      mood,
                      caption: caption || (gif ? moods[mood]![1] : undefined),
                    }}
                  />
                  <label className={pickerStyle.label}>
                    Nhân vật
                    <Select value={pack} onChange={(event) => setPack(Number(event.target.value))}>
                      {packs.map((name, index) => (
                        <option key={name} value={index}>
                          {name}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className={pickerStyle.label}>
                    Biểu cảm
                    <Select value={mood} onChange={(event) => setMood(Number(event.target.value))}>
                      {moods.map(([icon, title], index) => (
                        <option key={title} value={index}>
                          {icon} {title}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className={pickerStyle.label}>
                    Lời nhắn
                    <input
                      className={pickerStyle.field}
                      maxLength={20}
                      value={caption}
                      onChange={(event) => setCaption(event.target.value)}
                      placeholder={gif ? moods[mood]![1] : 'Tùy chọn'}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy}
                    className={pickerStyle.primary}
                    onClick={() => {
                      setManual(false);
                      void build({
                        pack,
                        mood,
                        caption: caption.trim() || (gif ? moods[mood]![1] : undefined),
                      });
                    }}
                  >
                    Tạo {kind}
                  </button>
                </div>
              </MediaDialog>
            )}
            {adding && (
              <MediaDialog title={'Thêm ' + kind} dismiss={() => menu(false)}>
                <div
                  className={pickerStyle.add}
                  onPaste={(event) => {
                    const file = [...event.clipboardData.files].find((file) => file.type.startsWith('image/'));
                    if (!file || busy) return;
                    event.preventDefault();
                    menu(false);
                    void loadFile(file);
                  }}
                >
                  <button
                    type="button"
                    disabled={busy}
                    className={
                      pickerStyle.drop +
                      (dragging
                        ? 'border-solid! border-(--blue)! bg-(--blue)! text-white!'
                        : 'border-dashed! border-(--blue)! bg-(--blue-soft)! text-(--blue)!')
                    }
                    onClick={() => {
                      menu(false);
                      upload.current?.click();
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setDragging(false);
                      const file = event.dataTransfer.files[0];
                      if (!file || busy) return;
                      menu(false);
                      void loadFile(file);
                    }}
                  >
                    <span className="text-[28px] leading-none" aria-hidden="true">
                      ⇪
                    </span>
                    <b className="font-semibold">Kéo thả hoặc bấm để chọn tệp {gif ? 'GIF' : 'PNG, JPG, WebP'}</b>
                    <small className={'text-xs! ' + (dragging ? 'text-white!' : 'text-(--muted)!')}>
                      Dán ảnh bằng Ctrl/Cmd+V cũng được
                    </small>
                  </button>
                  <div className="grid grid-cols-2 gap-2 max-[360px]:grid-cols-1">
                    <button
                      type="button"
                      className={pickerStyle.card}
                      onClick={() => {
                        menu(false);
                        setManual(true);
                      }}
                    >
                      <span className="w-5 flex-none text-center" aria-hidden="true">
                        ▦
                      </span>
                      Thư viện mẫu
                    </button>
                    <button
                      type="button"
                      className={pickerStyle.card}
                      onClick={() => {
                        menu(false);
                        customize(true);
                      }}
                    >
                      <span className="w-5 flex-none text-center" aria-hidden="true">
                        ✦
                      </span>
                      Tạo bằng AI
                    </button>
                    <button
                      type="button"
                      className={pickerStyle.card}
                      onClick={() => {
                        menu(false);
                        selectCopies('current');
                      }}
                    >
                      <span className="w-5 flex-none text-center" aria-hidden="true">
                        ⧉
                      </span>
                      Sao chép từ hội thoại
                    </button>
                    <button
                      type="button"
                      className={pickerStyle.card}
                      title="Chỉ áp dụng trong Lumina"
                      onClick={() => {
                        menu(false);
                        own(true);
                      }}
                    >
                      <span className="w-5 flex-none text-center" aria-hidden="true">
                        ☰
                      </span>
                      Quản lý {kind} của tôi
                    </button>
                  </div>
                  <button
                    type="button"
                    className={pickerStyle.link}
                    disabled={busy}
                    onClick={async () => {
                      try {
                        const file = await renderArt({ pack, mood: 0, caption: 'Chào nha' }, gif);
                        const link = document.createElement('a');
                        link.href = URL.createObjectURL(file);
                        link.download = file.name;
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
                      } catch {
                        fail('Không tạo được tệp mẫu.');
                      }
                    }}
                  >
                    Tải tệp mẫu {gif ? 'GIF' : 'PNG'}
                  </button>
                  {error && <small role="alert">{error}</small>}
                </div>
              </MediaDialog>
            )}
            {owned && (
              <MediaDialog title={kind + ' của tôi'} dismiss={() => own(false)}>
                <div className={pickerStyle.add}>
                  <small>
                    Chỉ áp dụng trong Lumina: xóa chỉ gỡ khỏi bộ sưu tập lưu trên máy này, không ảnh hưởng tin nhắn hay
                    dữ liệu của kênh.
                  </small>
                  {!library.filter((item) => item.gif === gif).length && <small>Chưa có {kind} tự thêm.</small>}
                  <div className="grid grid-cols-4 gap-1">
                    {library
                      .filter((item) => item.gif === gif)
                      .map((item) => (
                        <div className="grid min-w-0 gap-1" key={item.id}>
                          <SavedThumb
                            item={item}
                            className="block aspect-square h-auto w-full rounded-lg object-contain"
                          />
                          <button
                            type="button"
                            className={pickerStyle.owned}
                            aria-label={'Xóa ' + (item.words || kind)}
                            onClick={async () => {
                              if (!(await confirmDialog('Xóa mục này khỏi bộ sưu tập Lumina?'))) return;
                              storeMedia(item, true).catch(() => fail('Không xóa được khỏi bộ sưu tập.'));
                            }}
                          >
                            Xóa
                          </button>
                        </div>
                      ))}
                  </div>
                  {error && <small role="alert">{error}</small>}
                </div>
              </MediaDialog>
            )}
            {copies ? (
              <>
                <Select
                  className="mt-1 mb-2.5"
                  aria-label="Hội thoại nguồn"
                  value={copies}
                  onChange={(event) => selectCopies(event.target.value)}
                >
                  <option value="current">
                    Hội thoại này · {target.account.startsWith('zalo:') ? 'Zalo' : 'Messenger'}
                  </option>
                  {sources.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.owner} · {row.name}
                    </option>
                  ))}
                </Select>
                {!choices.length && <small>Chưa có {gif ? 'GIF' : 'ảnh'} đã tải trong hội thoại.</small>}
                <div className="grid grid-cols-4 gap-1">
                  {choices.map((src, index) => (
                    <button
                      type="button"
                      key={index}
                      className={pickerStyle.tile}
                      disabled={busy}
                      onClick={() => void loadFile(src)}
                    >
                      <img className={pickerStyle.thumb} loading="lazy" src={src} alt={'Sao chép ' + (index + 1)} />
                    </button>
                  ))}
                </div>
              </>
            ) : create ? (
              <MediaDialog
                title={'Tạo ' + kind + ' bằng AI'}
                dismiss={() => {
                  stop.current?.abort();
                  customize(false);
                  fail('');
                  setNotice('');
                }}
              >
                <div className={pickerStyle.agent}>
                  <label className={pickerStyle.label}>
                    Mô tả ý tưởng
                    <textarea
                      className={pickerStyle.textarea}
                      autoFocus
                      rows={3}
                      disabled={busy}
                      value={query}
                      maxLength={160}
                      placeholder="Ví dụ: mèo vẫy tay chào bạn mới"
                      onChange={(event) => search(event.target.value)}
                    />
                  </label>
                  <div className="flex flex-wrap gap-1.5" aria-label="Prompt mẫu">
                    {[
                      'Vẫy tay chào bạn mới, lời chào thân mật',
                      'Cười tít mắt mừng sinh nhật bạn thân',
                      'Thả tim cảm ơn khách hàng',
                      'Ngượng ngùng xin lỗi vì đến muộn',
                    ].map((text) => (
                      <button
                        type="button"
                        key={text}
                        className={pickerStyle.chip}
                        disabled={busy}
                        onClick={() => search(text)}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  {error && <small role="alert">{error}</small>}
                  {notice && (
                    <small role="status" className="text-[var(--accent,inherit)]!">
                      {notice}
                    </small>
                  )}
                  <label className={pickerStyle.label}>
                    AI Agent
                    <Select
                      disabled={busy}
                      value={prefs.model}
                      onChange={(event) => change({ model: event.target.value })}
                    >
                      <option value="">Mặc định {google ? '· Gemini' : model ? '· ' + model.label : ''}</option>
                      {google && <option value="google">Gemini</option>}
                      {options.map((optionItem) => (
                        <option key={optionItem.id} value={optionItem.id}>
                          {optionItem.label} · {optionItem.hint}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className={pickerStyle.label}>
                    Số lượng (1–9)
                    <input
                      className={pickerStyle.field}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={9}
                      step={1}
                      disabled={busy}
                      value={count}
                      onChange={(event) => setCount(event.target.value.slice(0, 1))}
                      onBlur={() => setCount(String(Math.min(9, Math.max(1, Math.trunc(Number(count)) || 1))))}
                    />
                  </label>
                  <label className={pickerStyle.label}>
                    Phong cách
                    <input
                      className={pickerStyle.field}
                      disabled={busy}
                      maxLength={100}
                      value={prefs.style}
                      onChange={(event) => change({ style: event.target.value })}
                    />
                  </label>
                  {Number(count) > 1 && (
                    <small>
                      Mỗi {kind} được tạo lần lượt và tự lưu vào thư viện của Lumina; bấm × để dừng, các cái đã lưu vẫn
                      được giữ.
                    </small>
                  )}
                  <small>
                    {model || gemini
                      ? 'Lưu lựa chọn cho hội thoại này. AI chọn biểu cảm và viết lời.'
                      : 'Kết nối AI trong Cài đặt → Kết nối.'}
                  </small>
                  <button
                    type="button"
                    className={pickerStyle.primary}
                    disabled={busy || !query.trim() || !(model || gemini)}
                    onClick={() => void build()}
                  >
                    {busy
                      ? progress
                        ? 'Đang tạo ' + progress[0] + '/' + progress[1] + '…'
                        : 'Đang tạo…'
                      : Number(count) > 1
                        ? 'Tạo ' + count + ' ' + kind + ' bằng AI'
                        : 'Tạo ' + kind + ' bằng AI'}
                  </button>
                  {busy && progress && (
                    <button type="button" className={pickerStyle.plain} onClick={() => stop.current?.abort()}>
                      Hủy
                    </button>
                  )}
                </div>
              </MediaDialog>
            ) : (
              <>
                {!!mine.length && (
                  <>
                    <h4>
                      Của tôi{' '}
                      <button
                        type="button"
                        className={pickerStyle.edit}
                        aria-pressed={manage}
                        onClick={() => setManage(!manage)}
                      >
                        {manage ? 'Xong' : 'Chỉnh sửa'}
                      </button>
                    </h4>
                    <div className="grid grid-cols-4 gap-1">
                      {mine.map((item) => (
                        <button
                          type="button"
                          key={item.id}
                          className={pickerStyle.tile}
                          onClick={() => (manage ? view(item.file, item.words, item.id) : send(item.file, gif))}
                        >
                          <SavedThumb item={item} />
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <h4>
                  {packs[pack]}
                  {!query && suggested.length > 0 && <small> · Gợi ý từ tin đang soạn</small>}
                </h4>
                <div className={'grid gap-1 ' + (gif ? 'grid-cols-3' : 'grid-cols-4')}>
                  {list.map((mood) => {
                    const art = {
                      pack,
                      mood,
                      caption: gif ? moods[mood]![1] : undefined,
                    };
                    return (
                      <Tile
                        key={mood}
                        art={art}
                        button={pickerStyle.tile}
                        canvas={
                          'block w-full rounded-[10px]' +
                          (gif ? ' motion-safe:animate-[gif-sway_1.25s_ease-in-out_infinite]' : '')
                        }
                        choose={() => send(art, gif)}
                      />
                    );
                  })}
                </div>
                {!mine.length && !list.length && <small>Không tìm thấy {kind} phù hợp.</small>}
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
          <div className={pickerStyle.bar}>
            {packs.map((name, index) => (
              <button
                type="button"
                key={name}
                className={pickerStyle.pack}
                disabled={busy}
                aria-pressed={pack === index}
                onClick={() => setPack(index)}
              >
                {['🐱', '🐰', '🐻'][index]} {name}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function MediaDialog({ title, dismiss, children }: { title: string; dismiss: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="fixed inset-0 m-auto max-h-[90vh] w-[min(580px,94vw)] overflow-y-auto rounded-[18px] border border-(--line) bg-(--surface) p-5 text-left text-[15px] text-(--ink) shadow-[0_14px_60px_#0003] backdrop:bg-[#09132c60]"
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header className="mb-3 flex items-center justify-between text-lg">
        <strong>{title}</strong>
        <button type="button" className={pickerStyle.close} aria-label="Đóng" onClick={dismiss}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
