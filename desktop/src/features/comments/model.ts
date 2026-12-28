export type Comment = {
  id: string;
  message: string;
  createdTime: string;
  authorName: string;
  fromPage: boolean;
  hidden: boolean;
  canHide: boolean;
  canRemove: boolean;
  canReply: boolean;
  canLike: boolean;
  liked: boolean;
  likeCount: number;
  replyCount: number;
  attachment: string | null;
  permalink: string | null;
  replies: Comment[];
  repliesAfter: string | null;
};

export type Post = {
  id: string;
  text: string;
  createdTime: string;
  permalink: string | null;
  commentCount: number | null;
};

export type Filter = 'all' | 'unanswered' | 'unhandled' | 'hidden';

/** `unknown`: chưa tải hết phản hồi nên không kết luận được Page đã trả lời hay chưa. */
export function answerState(comment: Comment): 'answered' | 'unanswered' | 'unknown' {
  if (comment.fromPage || comment.replies.some((reply) => reply.fromPage)) return 'answered';
  return comment.repliesAfter || (comment.replyCount > 0 && !comment.replies.length) ? 'unknown' : 'unanswered';
}

/** Lọc trong các bình luận đã tải. Bộ lọc "chưa trả lời" giữ cả bình luận chưa kết luận được để không bỏ sót. */
export function matches(comment: Comment, filter: Filter, keyword: string, handled: Set<string>): boolean {
  const thread = [comment, ...comment.replies];
  if (filter === 'unanswered' && answerState(comment) === 'answered') return false;
  if (filter === 'unhandled' && (comment.fromPage || handled.has(comment.id))) return false;
  if (filter === 'hidden' && !thread.some((item) => item.hidden)) return false;
  const needle = keyword.trim().toLocaleLowerCase('vi');
  return (
    !needle || thread.some((item) => `${item.authorName}\n${item.message}`.toLocaleLowerCase('vi').includes(needle))
  );
}

/** Gộp trang mới vào danh sách đã có, bỏ mục trùng. */
export function append<T extends { id: string }>(current: T[], next: T[]): T[] {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...next.filter((item) => !seen.has(item.id))];
}

/** Áp dụng một thay đổi (hoặc xóa khi trả về null) lên đúng một bình luận hay phản hồi. */
export function change(list: Comment[], id: string, update: (comment: Comment) => Comment | null): Comment[] {
  return list.flatMap((comment) => {
    if (comment.id === id) {
      const next = update(comment);
      return next ? [next] : [];
    }
    if (!comment.replies.some((reply) => reply.id === id)) return [comment];
    const replies = change(comment.replies, id, update);
    return [{ ...comment, replies, replyCount: comment.replyCount - (comment.replies.length - replies.length) }];
  });
}

export function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

export const errorText = (reason: unknown): string =>
  typeof reason === 'string' ? reason : 'Chức năng này chỉ chạy trong ứng dụng Lumina trên máy tính.';
