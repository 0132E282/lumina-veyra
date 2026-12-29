import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { openAgent, useAgentContext } from '@/features/agent/agent-context';
import { PostComposer } from '@/features/publishing/PostComposer';
import { DraftTable } from '@/features/publishing/DraftTable';
import { loadDrafts, saveDrafts } from '@/features/publishing/draftStorage';
import { destinationSummary, newDraft, type Draft } from '@/features/publishing/draft';
import { useEffect, useRef, useState, type MouseEvent } from 'react';

const historyState = (): object =>
  typeof window.history.state === 'object' && window.history.state !== null ? window.history.state : {};

export function PublishingWorkspace({
  onOpenService,
}: {
  onOpenService: (event: MouseEvent<HTMLAnchorElement>, service: string) => void;
}) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  // 'loading' chưa cho sửa; 'failed' không ghi đè dữ liệu đã lưu mà mình chưa đọc được.
  const [storage, setStorage] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [saveError, setSaveError] = useState('');
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    loadDrafts()
      .then((stored) => {
        if (!active) return;
        setDrafts(stored ?? [newDraft()]);
        setStorage('ready');
      })
      .catch(() => {
        if (!active) return;
        setDrafts([newDraft()]);
        setStorage('failed');
        setSaveError('Không đọc được bản nháp đã lưu. Bài soạn lúc này chỉ giữ trong phiên.');
      });
    return () => {
      active = false;
    };
  }, []);
  // Gom các lần gõ rồi mới ghi; rời trang thì ghi ngay phần còn chờ.
  const pending = useRef<number | null>(null);
  const flush = useRef(() => {});
  flush.current = () => {
    if (pending.current === null) return;
    window.clearTimeout(pending.current);
    pending.current = null;
    void saveDrafts(draftsRef.current)
      .then(() => setSaveError(''))
      .catch(() => setSaveError('Không lưu được bản nháp trên máy.'));
  };
  useEffect(() => {
    if (storage !== 'ready') return;
    if (pending.current !== null) window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => flush.current(), 500);
  }, [drafts, storage]);
  useEffect(() => {
    const save = () => flush.current();
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, []);
  const historySession = useRef(crypto.randomUUID());
  useEffect(() => {
    const session = historySession.current;
    window.history.replaceState({ ...historyState(), publishing: { session, draftId: null } }, '');
    const handleHistory = (event: PopStateEvent) => {
      const entry = event.state?.publishing;
      const id = entry?.session === session && typeof entry.draftId === 'string' ? entry.draftId : null;
      setOpenId(id && draftsRef.current.some((draft) => draft.id === id) ? id : null);
    };
    window.addEventListener('popstate', handleHistory);
    return () => window.removeEventListener('popstate', handleHistory);
  }, []);
  const navigate = (draftId: string | null, replace = false) => {
    const next = { ...historyState(), publishing: { session: historySession.current, draftId } };
    if (replace) window.history.replaceState(next, '');
    else window.history.pushState(next, '');
    setOpenId(draftId);
  };
  const textRevisions = useRef(new Map<string, number>());
  const updateDraft = (id: string, changes: Partial<Draft>) => {
    if (changes.text != null) textRevisions.current.set(id, (textRevisions.current.get(id) ?? 0) + 1);
    setDrafts((items) => items.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  };
  const openIndex = drafts.findIndex((item) => item.id === openId);
  const openDraft = drafts[openIndex] ?? null;
  const target = openDraft ?? drafts[0];
  useAgentContext({
    id: target ? `content:draft:${target.id}` : 'content:drafts',
    title: 'Nội dung · Bài đăng',
    scope: 'content',
    quickPrompts: [
      ...(target ? ['Viết bài'] : []),
      'Viết lại hấp dẫn hơn',
      'Rút gọn',
      'Dịch sang tiếng Anh',
      'Gợi ý hashtag',
    ],
    ideaSource: () => target?.text ?? '',
    // Mỗi yêu cầu viết bài chỉ cập nhật bản nháp gốc nếu nội dung chưa đổi trong lúc chờ.
    ...(target && {
      prepareWrittenReply: () => {
        const { id } = target;
        const revision = textRevisions.current.get(id) ?? 0;
        return (text) => {
          if (!draftsRef.current.some((draft) => draft.id === id) || (textRevisions.current.get(id) ?? 0) !== revision)
            return false;
          updateDraft(id, { text, status: 'Bản nháp' });
          return true;
        };
      },
    }),
    summary: () =>
      target
        ? `Bài ${drafts.indexOf(target) + 1} (${destinationSummary(target)}):\n${target.text.trim() || '(trống)'}`
        : '(chưa có bài)',
    actions: target
      ? [
          {
            label: `Thay nội dung Bài ${drafts.indexOf(target) + 1}`,
            run: (text) => updateDraft(target.id, { text, status: 'Bản nháp' }),
          },
          {
            label: `Thêm vào cuối Bài ${drafts.indexOf(target) + 1}`,
            run: (text) =>
              updateDraft(target.id, { text: target.text ? `${target.text}\n\n${text}` : text, status: 'Bản nháp' }),
          },
        ]
      : [],
  });
  const addDraft = () => {
    const draft = newDraft();
    setDrafts((items) => [...items, draft]);
    navigate(draft.id);
  };
  const deleteDraft = (id: string) => {
    setDrafts((items) => items.filter((item) => item.id !== id));
    if (openId === id) navigate(null, true);
  };
  function renderDraftContent() {
    return storage === 'loading' ? (
      <p role="status" className={ui.hint}>
        Đang mở bản nháp…
      </p>
    ) : drafts.length === 0 ? (
      <section
        className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-(--line) px-5 py-12 text-center"
        aria-label="Chưa có bài nháp"
      >
        <span
          className="grid size-14 place-items-center rounded-[14px] bg-(--blue-soft) text-(--blue)"
          aria-hidden="true"
        >
          <Icon name="content" size={28} />
        </span>
        <h2 className="mt-2 text-lg">Chưa có bài nháp nào</h2>
        <p className="mb-2 text-sm text-(--muted)">Tạo một bài để soạn nội dung và chọn nơi đăng.</p>
        <button className={`${ui.button} ${ui.btnPrimaryTone}`} type="button" onClick={addDraft}>
          <Icon name="plus" size={16} />
          Tạo bài đầu tiên
        </button>
      </section>
    ) : openDraft ? (
      <PostComposer
        draft={openDraft}
        index={openIndex}
        onBack={() => navigate(null)}
        onChange={(changes) => updateDraft(openDraft.id, changes)}
        onOpenAi={() => openAgent(`content:draft:${openDraft.id}`)}
        onDelete={() => deleteDraft(openDraft.id)}
        onOpenService={onOpenService}
      />
    ) : (
      <DraftTable drafts={drafts} onOpen={navigate} onDelete={deleteDraft} />
    );
  }

  return (
    <main className="m-0 box-border flex min-h-[calc(100vh-64px)] w-full max-w-none flex-col gap-5 px-8 pt-8 pb-14 max-[560px]:px-3.5 max-[560px]:pt-6 max-[560px]:pb-10 dark:bg-(--base) dark:text-(--ink)">
      {!openDraft && (
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-bold tracking-[1.2px] text-[#7b8494]">NỘI DUNG</div>
            <h1 className="m-0 text-[2em] font-bold">Chuẩn bị bài đăng</h1>
            <p className="mt-1.5 max-w-[62ch] text-sm leading-normal text-(--muted)">
              Mỗi bài có thể đăng nhiều nơi cùng lúc. Bản nháp được lưu trên máy; Nhóm, X và bài cá nhân có ảnh hoặc
              video cần tự đăng.
            </p>
          </div>
          <button className={`${ui.button} ${ui.btnPrimaryTone}`} type="button" onClick={addDraft}>
            <Icon name="plus" size={16} />
            Thêm bài
          </button>
        </header>
      )}
      {saveError && (
        <p role="alert" className={ui.settingsError}>
          {saveError}
        </p>
      )}
      {renderDraftContent()}
    </main>
  );
}
