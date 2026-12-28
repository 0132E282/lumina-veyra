import { ui } from '@/components/ui';
import { destinations, infoOf, type Draft } from '@/features/publishing/form/model';

export function DestinationSelector({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange: (changes: Partial<Draft>) => void;
}) {
  const isFacebook = draft.destination === 'profile' || draft.destination === 'group';
  const facebookSlot = draft.destination === 'group' ? draft.groupSlot || draft.profileSlot : draft.profileSlot || draft.groupSlot;
  const groupsEnabled = draft.groupEnabled ?? draft.destination === 'group';
  const info = infoOf(isFacebook ? 'profile' : draft.destination);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0 sm:flex-1">
          <legend className={`${ui.label} w-full sm:mb-0 sm:w-auto`}>Đăng đến</legend>
          {destinations.filter((item) => item.id !== 'group').map((item) => (
            <label
              className="relative inline-flex min-h-9.5 flex-[1_1_calc(50%-8px)] cursor-pointer items-center gap-2 rounded-full border border-(--line) bg-(--surface) pr-3.5 pl-2.5 text-sm text-(--ink) hover:bg-(--raised) has-checked:border-(--blue) has-checked:bg-(--blue-soft) has-checked:font-semibold has-checked:text-(--blue) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--blue) sm:flex-none dark:bg-(--raised)"
              key={item.id}
            >
              <input
                className="absolute inset-0 m-0 cursor-pointer opacity-0"
                type="radio"
                name={`destination-${draft.id}`}
                value={item.id}
                checked={item.id === 'profile' ? isFacebook : draft.destination === item.id}
                onChange={() => onChange({
                  destination: item.id,
                  status: 'Bản nháp',
                  ...(draft.destination === 'group' ? { profileSlot: facebookSlot, groupSlot: facebookSlot, groupEnabled: groupsEnabled } : {}),
                })}
              />
              <span className={ui.badge} aria-hidden="true">
                {item.badge}
              </span>
              {item.title}
            </label>
          ))}
        </fieldset>
      </div>
      {draft.destination === 'group' ? (
        <p className={ui.hint}>Chọn nhóm và hoàn tất đăng bài thủ công trên Facebook.</p>
      ) : draft.destination !== 'profile' ? (
        <p className={ui.hint}>{info.hint}</p>
      ) : null}
    </div>
  );
}
