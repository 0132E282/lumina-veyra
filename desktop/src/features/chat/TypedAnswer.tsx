// Chữ trả lời hiện dần. Tin cũ mở lại thì hiện đủ ngay.
import { useEffect, useState } from 'react';
import { AnswerFiles } from '@/features/chat/AnswerFiles';
import { RichMessageText } from '@/features/inbox/RichMessageText';

const STARTED = Date.now();
const typed = new Map<number, number>();

export function TypedAnswer({ id, text }: { id: number; text: string }) {
  const animate = id >= STARTED && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [length, setLength] = useState(() => typed.get(id) ?? 0);
  const done = !animate || length >= text.length;

  useEffect(() => {
    if (done) return;
    // Càng dài càng nhảy nhiều ký tự, để câu trả lời lớn không bắt người đọc chờ.
    const timer = setTimeout(() => {
      const next = length + Math.max(2, Math.ceil((text.length - length) / 40));
      typed.set(id, next);
      setLength(next);
    }, 24);
    return () => clearTimeout(timer);
  }, [done, id, length, text]);

  return (
    <>
      <RichMessageText text={done ? text : text.slice(0, length)} />
      {done && <AnswerFiles text={text} />}
    </>
  );
}
