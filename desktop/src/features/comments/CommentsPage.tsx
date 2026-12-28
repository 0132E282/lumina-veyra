import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { invoke } from '@/features/ai/cliBridge';
import { useEffect, useRef, useState } from 'react';
import { append, errorText, formatTime, type Post } from './model';
import { PostComments } from './PostComments';

type Page = { id: string; name: string };

const UNSUPPORTED = [
  [
    'Facebook cá nhân',
    'Meta không cung cấp API chính thức để đọc và quản lý bình luận của người khác trên trang cá nhân.',
  ],
  ['Nhóm Facebook', 'Meta đã gỡ Groups API từ tháng 4/2024.'],
  [
    'LinkedIn',
    'Kết nối hiện có chỉ dùng cho tin nhắn và không chính thức. API bình luận chính thức cần ứng dụng được LinkedIn phê duyệt.',
  ],
  ['Zalo, Telegram, Discord', 'Lumina hiện chỉ kết nối các kênh này để nhắn tin, chưa đọc bình luận bài viết.'],
] as const;

/** Bài viết và bình luận của một Page. Được tạo lại (key) khi đổi Page. */
function PageComments({ page }: { page: Page }) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = async (cursor: string | null) => {
    const current = ++request.current;
    setLoading(true);
    setError('');
    try {
      const result = await invoke<{ posts: Post[]; after: string | null }>('facebook_comments_posts', {
        pageId: page.id,
        ...(cursor ? { after: cursor } : {}),
      });
      if (current !== request.current) return;
      setPosts((list) => (cursor ? append(list, result.posts) : result.posts));
      setAfter(result.after);
    } catch (reason) {
      if (current === request.current) setError(errorText(reason));
    } finally {
      if (current === request.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load(null);
    // Page cố định theo key của thành phần.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid items-start gap-4 min-[1000px]:grid-cols-[320px_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="m-0 text-base font-semibold">Bài viết gần đây</h2>
          <button type="button" className={ui.btnSecondary} disabled={loading} onClick={() => void load(null)}>
            Làm mới
          </button>
        </div>
        {error && (
          <p role="alert" className={ui.settingsError}>
            {error}
          </p>
        )}
        {!loading && !error && !posts.length && <p>Page chưa có bài viết nào.</p>}
        <ul className="m-0 grid list-none gap-2 p-0">
          {posts.map((post) => (
            <li key={post.id}>
              <button
                type="button"
                className={`${ui.navBase} w-full flex-col items-start! border! border-solid! border-(--line)! p-3 ${selected === post.id ? ui.navActive : ui.navIdle}`}
                aria-pressed={selected === post.id}
                onClick={() => setSelected(post.id)}
              >
                <span className="line-clamp-3 [overflow-wrap:anywhere]">{post.text || '(Bài không có chữ)'}</span>
                <span className="text-xs text-(--muted)">
                  {formatTime(post.createdTime)}
                  {post.commentCount === null ? '' : ` · ${post.commentCount} bình luận`}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {loading && <p role="status">Đang tải bài viết…</p>}
        {after && !loading && (
          <button type="button" className={ui.btnSecondary + ' mt-3'} onClick={() => void load(after)}>
            Tải thêm bài viết
          </button>
        )}
      </div>
      {selected ? (
        <PostComments key={selected} pageId={page.id} pageName={page.name} postId={selected} />
      ) : (
        <p className={ui.hint}>Chọn một bài viết để xem bình luận.</p>
      )}
    </div>
  );
}

export default function CommentsPage() {
  const [pages, setPages] = useState<Page[] | null>(null);
  const [pageId, setPageId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    invoke<Page[]>('messenger_accounts')
      .then((items) => {
        if (!active) return;
        setPages(items);
        setPageId(items[0]?.id ?? '');
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setPages([]);
        setError(errorText(reason));
      });
    return () => {
      active = false;
    };
  }, []);
  const page = pages?.find((item) => item.id === pageId);

  return (
    <section className="box-border min-h-screen w-full min-w-0 p-4 text-(--ink) sm:p-6">
      <h1 className="mb-2 text-2xl font-semibold">Bình luận</h1>
      <p className={ui.hint}>
        Bình luận trên bài viết của Facebook Page, lấy trực tiếp từ Facebook. Cần token Page có quyền
        pages_read_engagement, pages_read_user_content và pages_manage_engagement. Dấu “đã xử lý” chỉ lưu trong Lumina
        trên máy này.
      </p>
      {error && (
        <p role="alert" className={ui.settingsError}>
          {error}
        </p>
      )}
      {!pages ? (
        <p role="status">Đang tải Page…</p>
      ) : !pages.length ? (
        !error && (
          <p className="mt-6">Chưa có Page nào được kết nối. Hãy kết nối Facebook Page (Messenger) trong Cài đặt.</p>
        )
      ) : (
        <>
          <label className="my-4 grid max-w-sm gap-1 text-sm">
            Facebook Page
            <Select value={pageId} onChange={(event) => setPageId(event.target.value)}>
              {pages.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </label>
          {page && <PageComments key={page.id} page={page} />}
        </>
      )}
      <details className="mt-8 text-sm">
        <summary className="cursor-pointer font-semibold">Kênh chưa hỗ trợ quản lý bình luận</summary>
        <ul className="mt-2 grid gap-1 pl-5">
          {UNSUPPORTED.map(([name, reason]) => (
            <li key={name}>
              <strong>{name}:</strong> {reason}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
