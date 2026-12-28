import { ui } from '@/components/ui';
import { invoke } from '@/features/ai/cliBridge';
import { openExternalLink } from '@/shared/external-link';
import { useEffect, useRef, useState } from 'react';
import { answerState, append, change, errorText, formatTime, matches, type Comment, type Filter } from './model';

type CommentPage = { comments: Comment[]; after: string | null; handled?: string[]; marksError?: string };
type Props = { pageId: string; pageName: string; postId: string };

const linkButton =
  'cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-(--blue) disabled:cursor-not-allowed disabled:opacity-50';
const chip = 'rounded-md bg-(--blue-soft) px-1.5 py-0.5 text-xs font-semibold text-(--blue)';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'unanswered', label: 'Chưa trả lời' },
  { id: 'unhandled', label: 'Chưa xử lý' },
  { id: 'hidden', label: 'Đang ẩn' },
];

function DeleteDialog({
  comment,
  onCancel,
  onConfirm,
}: {
  comment: Comment;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  return (
    <dialog ref={dialog} className={ui.dialog} onCancel={onCancel} aria-labelledby="delete-comment-title">
      <h2 id="delete-comment-title">Xóa bình luận trên Facebook?</h2>
      <p className="[overflow-wrap:anywhere]">
        {comment.authorName || 'Người dùng Facebook'}: {comment.message.slice(0, 200) || '(không có chữ)'}
      </p>
      <p className={ui.hint}>Bình luận bị xóa vĩnh viễn, không khôi phục được. Nếu chỉ muốn che đi, hãy dùng Ẩn.</p>
      <div className={ui.dialogActions + ' mt-4'}>
        <button type="button" className={ui.btnSecondary} autoFocus onClick={onCancel}>
          Hủy
        </button>
        <button type="button" className={ui.btnPrimary} onClick={onConfirm}>
          Xóa vĩnh viễn
        </button>
      </div>
    </dialog>
  );
}

/** Bình luận của một bài viết. Được tạo lại (key) khi đổi Page hoặc bài viết nên không dùng chung dữ liệu. */
export function PostComments({ pageId, pageName, postId }: Props) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [keyword, setKeyword] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState<Comment | null>(null);
  const request = useRef(0);

  const load = async (cursor: string | null) => {
    const current = ++request.current;
    setLoading(true);
    setError('');
    try {
      const page = await invoke<CommentPage>('facebook_comments_list', {
        pageId,
        postId,
        ...(cursor ? { after: cursor } : {}),
      });
      if (current !== request.current) return;
      setComments((list) => (cursor ? append(list, page.comments) : page.comments));
      setAfter(page.after);
      if (page.handled) setHandled(new Set(page.handled));
      setNotice(page.marksError ?? '');
    } catch (reason) {
      if (current === request.current) setError(errorText(reason));
    } finally {
      if (current === request.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load(null);
    // Page và bài viết cố định theo key của thành phần.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Chạy một thao tác; chỉ cập nhật giao diện sau khi Facebook (hoặc máy, với đánh dấu) xác nhận. */
  const act = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    setError('');
    try {
      await work();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy('');
    }
  };
  const update = (id: string, next: (comment: Comment) => Comment | null) =>
    setComments((list) => change(list, id, next));
  const hide = (comment: Comment) =>
    act(comment.id, async () => {
      await invoke('facebook_comment_hide', { pageId, commentId: comment.id, hidden: !comment.hidden });
      update(comment.id, (item) => ({ ...item, hidden: !comment.hidden }));
    });
  const like = (comment: Comment) =>
    act(comment.id, async () => {
      await invoke('facebook_comment_like', { pageId, commentId: comment.id, liked: !comment.liked });
      update(comment.id, (item) => ({
        ...item,
        liked: !comment.liked,
        likeCount: Math.max(0, item.likeCount + (comment.liked ? -1 : 1)),
      }));
    });
  const remove = (comment: Comment) =>
    act(comment.id, async () => {
      await invoke('facebook_comment_delete', { pageId, commentId: comment.id, confirm: true });
      update(comment.id, () => null);
    });
  const mark = (comment: Comment) =>
    act(comment.id, async () => {
      const value = !handled.has(comment.id);
      await invoke('facebook_comment_mark', { pageId, commentId: comment.id, handled: value });
      setHandled((current) => {
        const next = new Set(current);
        if (value) next.add(comment.id);
        else next.delete(comment.id);
        return next;
      });
    });
  const reply = (thread: Comment) =>
    act(thread.id, async () => {
      const sent = await invoke<{ id: string; message: string }>('facebook_comment_reply', {
        pageId,
        commentId: thread.id,
        message: draft,
      });
      const added: Comment = {
        ...sent,
        createdTime: new Date().toISOString(),
        authorName: pageName,
        fromPage: true,
        hidden: false,
        canHide: false,
        canRemove: true,
        canReply: false,
        canLike: false,
        liked: false,
        likeCount: 0,
        replyCount: 0,
        attachment: null,
        permalink: null,
        replies: [],
        repliesAfter: null,
      };
      update(thread.id, (item) => ({
        ...item,
        replies: append(item.replies, [added]),
        replyCount: item.replyCount + 1,
      }));
      setReplyTo('');
      setDraft('');
    });
  const moreReplies = (thread: Comment) =>
    act(thread.id, async () => {
      const page = await invoke<{ replies: Comment[]; after: string | null }>('facebook_comments_replies', {
        pageId,
        commentId: thread.id,
        // Không có con trỏ: chưa nhận phản hồi nào, tải từ đầu.
        ...(thread.repliesAfter ? { after: thread.repliesAfter } : {}),
      });
      update(thread.id, (item) => {
        const replies = append(item.replies, page.replies);
        return { ...item, replies, repliesAfter: page.after, replyCount: page.after ? item.replyCount : replies.length };
      });
    });

  const row = (comment: Comment, thread: Comment) => (
    <div className="min-w-0">
      <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
        <strong className="[overflow-wrap:anywhere]">{comment.authorName || 'Người dùng Facebook'}</strong>
        <span className="text-(--muted)">{formatTime(comment.createdTime)}</span>
        {comment.fromPage && <span className={chip}>Page</span>}
        {comment.hidden && <span className={chip}>Đang ẩn</span>}
        {comment === thread && answerState(comment) === 'unanswered' && <span className={chip}>Chưa trả lời</span>}
        {handled.has(comment.id) && <span className={chip}>Đã xử lý (chỉ trong Lumina)</span>}
      </p>
      <p className="my-1 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{comment.message}</p>
      {comment.attachment && <p className={ui.hint}>Có tệp đính kèm, mở trên Facebook để xem.</p>}
      <div className="flex flex-wrap items-center gap-3">
        {comment.likeCount > 0 && <span className={ui.hint}>{comment.likeCount} lượt thích</span>}
        {comment === thread && comment.canReply && (
          <button
            type="button"
            className={linkButton}
            disabled={!!busy}
            onClick={() => {
              setReplyTo(comment.id);
              setDraft('');
            }}
          >
            Trả lời
          </button>
        )}
        {comment.canLike && (
          <button
            type="button"
            className={linkButton}
            disabled={!!busy}
            aria-pressed={comment.liked}
            onClick={() => void like(comment)}
          >
            {comment.liked ? 'Bỏ thích' : 'Thích'}
          </button>
        )}
        {(comment.canHide || comment.hidden) && (
          <button type="button" className={linkButton} disabled={!!busy} onClick={() => void hide(comment)}>
            {comment.hidden ? 'Hiện lại' : 'Ẩn'}
          </button>
        )}
        {comment.canRemove && (
          <button type="button" className={linkButton} disabled={!!busy} onClick={() => setDeleting(comment)}>
            Xóa
          </button>
        )}
        {!comment.fromPage && (
          <button type="button" className={linkButton} disabled={!!busy} onClick={() => void mark(comment)}>
            {handled.has(comment.id) ? 'Bỏ đánh dấu' : 'Đánh dấu đã xử lý'}
          </button>
        )}
        {comment.permalink && (
          <a
            className={linkButton}
            href={comment.permalink}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => openExternalLink(event, comment.permalink!)}
          >
            Mở trên Facebook
          </a>
        )}
      </div>
      {!comment.fromPage && !comment.canReply && !comment.canHide && !comment.canRemove && (
        <p className={ui.hint}>
          Facebook không cho Page thao tác trên bình luận này. Kiểm tra quyền pages_manage_engagement của token.
        </p>
      )}
    </div>
  );

  const visible = comments.filter((comment) => matches(comment, filter, keyword, handled));
  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className={`${ui.input} h-10 min-w-0 flex-1 basis-48`}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="Tìm theo nội dung hoặc tên"
          aria-label="Tìm bình luận"
        />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Lọc bình luận">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`${ui.navBase} ${filter === item.id ? ui.navActive : ui.navIdle}`}
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button type="button" className={ui.btnSecondary} disabled={loading || !!busy} onClick={() => void load(null)}>
          Làm mới
        </button>
      </div>
      <p className={ui.hint}>
        Tìm và lọc chỉ áp dụng cho {comments.length} bình luận đã tải{after ? '; còn bình luận chưa tải' : ''}.
      </p>
      {error && (
        <p role="alert" className={ui.settingsError}>
          {error}
        </p>
      )}
      {notice && (
        <p role="alert" className={ui.settingsError}>
          {notice}
        </p>
      )}
      {!loading && !error && !comments.length && <p>Facebook không trả về bình luận nào cho bài viết này.</p>}
      {comments.length > 0 && !visible.length && <p>Không có bình luận phù hợp trong phần đã tải.</p>}
      <ul className="m-0 grid list-none gap-3 p-0">
        {visible.map((thread) => (
          <li key={thread.id} className="rounded-xl border border-(--line) p-3">
            {row(thread, thread)}
            {(thread.replies.length > 0 || thread.replyCount > 0) && (
              <ul className="mt-2 mb-0 grid list-none gap-2 border-l-2 border-(--line) p-0 pl-3">
                {thread.replies.map((item) => (
                  <li key={item.id}>{row(item, thread)}</li>
                ))}
                {(thread.repliesAfter || !thread.replies.length) && (
                  <li>
                    <button
                      type="button"
                      className={linkButton}
                      disabled={!!busy}
                      onClick={() => void moreReplies(thread)}
                    >
                      Tải thêm phản hồi
                    </button>
                  </li>
                )}
              </ul>
            )}
            {replyTo === thread.id && (
              <form
                className="mt-2 grid gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void reply(thread);
                }}
              >
                <textarea
                  className={`${ui.input} min-h-20 py-2`}
                  value={draft}
                  maxLength={8000}
                  autoFocus
                  disabled={busy === thread.id}
                  onChange={(event) => setDraft(event.target.value)}
                  aria-label="Nội dung trả lời"
                  placeholder={`Trả lời công khai với tên ${pageName}`}
                />
                <div className={ui.dialogActions}>
                  <button
                    type="button"
                    className={ui.btnSecondary}
                    disabled={busy === thread.id}
                    onClick={() => setReplyTo('')}
                  >
                    Hủy
                  </button>
                  <button type="submit" className={ui.btnPrimary} disabled={!!busy || !draft.trim()}>
                    {busy === thread.id ? 'Đang gửi…' : 'Gửi lên Facebook'}
                  </button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
      {loading && <p role="status">Đang tải bình luận…</p>}
      {after && !loading && (
        <button type="button" className={ui.btnSecondary + ' mt-3'} disabled={!!busy} onClick={() => void load(after)}>
          Tải thêm bình luận
        </button>
      )}
      {deleting && (
        <DeleteDialog
          comment={deleting}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            setDeleting(null);
            void remove(target);
          }}
        />
      )}
    </div>
  );
}
