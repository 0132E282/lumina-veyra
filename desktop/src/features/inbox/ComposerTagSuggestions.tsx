import { Icon } from '@/components/Icon';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';

export type TagMember = { id: string; name: string; avatar?: string; ai?: boolean };

export function ComposerTagSuggestions({
  members,
  activeIndex,
  onActiveIndex,
  onPick,
}: {
  members: TagMember[];
  activeIndex: number;
  onActiveIndex: (index: number) => void;
  onPick: (member: TagMember) => void;
}) {
  return (
    <div
      data-tags
      role="listbox"
      aria-label="Thành viên nhóm"
      className="absolute bottom-full left-2 z-[8] mb-3.5 max-h-[min(280px,40vh)] w-[min(340px,calc(100%-16px))] overflow-y-auto rounded-2xl border border-(--line) bg-(--surface) p-1.5 text-(--ink) shadow-[0_12px_36px_#10182826]"
    >
      <small className="block px-2.5 pt-1 pb-1.5 text-xs text-(--muted)">Trợ lý AI và người trong hội thoại này</small>
      {members.map((member, memberIndex) => (
        <button
          type="button"
          role="option"
          aria-selected={memberIndex === activeIndex}
          key={member.id}
          className={
            'flex w-full cursor-pointer items-center gap-2.5 rounded-xl! border-0! p-[7px_10px]! text-left text-[14px]! font-medium! text-inherit! hover:bg-(--blue-soft)! ' +
            (memberIndex === activeIndex ? 'bg-(--blue-soft)!' : 'bg-transparent!')
          }
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => onActiveIndex(memberIndex)}
          onClick={() => onPick(member)}
        >
          {member.ai ? (
            <span
              className="grid size-9 flex-none place-items-center rounded-full bg-gradient-to-br from-[#dbe8ff] to-[#ecdcff] text-(--blue) shadow-[0_2px_8px_rgba(56,131,245,.22)] dark:from-[#194473] dark:to-[#2d1f4d]"
              aria-hidden="true"
            >
              <Icon name="ai" size={21} />
            </span>
          ) : (
            <span className="flex-none [&>span]:size-8! [&>span]:text-xs!" aria-hidden="true">
              <ConversationAvatar key={member.avatar ?? member.id} name={member.name} image={member.avatar} />
            </span>
          )}
          <span className="truncate">{member.name}</span>
          {member.ai && (
            <span className="ml-auto flex-none rounded-full bg-(--blue-soft) px-2 py-0.5 text-[11px] font-semibold text-(--blue)">
              Trợ lý AI
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
