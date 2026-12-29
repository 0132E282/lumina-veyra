import { useState } from 'react';
import { sourceSnapshot } from '@/features/inbox/ai-sources';
import { CopyId } from '@/features/inbox/ProfileAvatar';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { mentionProfile, type MentionInfo } from './mention-profile';

export const findMention = (reference: string, targetId: string | null) =>
  mentionProfile(reference, targetId, sourceSnapshot()?.() ?? []);

/** Thẻ hồ sơ dùng cho cả ô nổi và thanh bên phải. */
export function MentionCard({ info }: { info: MentionInfo }) {
  const { id, name, place, image, group } = info;
  return (
    <div className="flex flex-col items-start gap-1.5 text-left font-normal">
      <div className="flex items-center gap-2.5">
        <ConversationAvatar name={name} {...(image && { image })} />
        <div className="min-w-0">
          <b className="block text-[15px] wrap-anywhere">
            {name}
            {id && <CopyId key={id} id={id} />}
          </b>
          <span className="block text-xs text-(--muted)">{[place, group ? 'Nhóm' : ''].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
    </div>
  );
}

/** `@tên` trong tin đã gửi: rê vào xem hồ sơ, bấm để mở thanh bên phải. */
export function MentionTag({ reference, targetId, onOpen }: {
  reference: string;
  targetId: string | null;
  onOpen: (info: MentionInfo) => void;
}) {
  const [hover, setHover] = useState<MentionInfo | null>(null);
  return (
    <span className="relative inline-block" onMouseEnter={() => setHover(findMention(reference, targetId))} onMouseLeave={() => setHover(null)}>
      <button
        type="button"
        className="cursor-pointer rounded-[5px] border-0 bg-[#ffffff24] px-1 py-0.5 font-semibold text-inherit [font:inherit]! hover:underline"
        onClick={() => onOpen(findMention(reference, targetId))}
      >
        {reference}
      </button>
      {hover && (
        <span className="absolute top-full right-0 z-40 block w-[240px] rounded-xl border border-(--line) bg-(--surface) p-3 text-(--ink) shadow-lg">
          <MentionCard info={hover} />
        </span>
      )}
    </span>
  );
}
