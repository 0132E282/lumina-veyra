import { Icon } from '@/components/Icon';

const cell =
  'grid size-[19px] place-items-center overflow-hidden rounded-full bg-[#dbe7ff] text-[10px] font-bold text-[#175cd3] ring-1 ring-white dark:bg-(--blue-soft) dark:text-(--blue) dark:ring-(--surface) [&>img]:size-full [&>img]:object-cover';

/** Picture of a group chat: up to three members' portraits and a member count, like Zalo's; with no portrait it is a people mark (never a letter). */
export function GroupAvatar({ images = [], count }: { images?: string[]; count?: number }) {
  const label = count ? (count > 99 ? '99+' : String(count)) : '';
  if (images.length >= 2) {
    return (
      <span
        data-avatar
        className="grid size-[42px] flex-none grid-cols-2 content-center justify-items-center gap-px overflow-hidden rounded-full bg-[#eef2f8] max-[700px]:size-[34px] dark:bg-(--raised)"
        aria-hidden="true"
      >
        {images.slice(0, 3).map((source, index) => (
          <span key={index} className={cell}>
            <img src={source} alt="" />
          </span>
        ))}
        <span className={cell}>{label || '+'}</span>
      </span>
    );
  }
  return (
    <span
      data-avatar
      className="relative grid size-[42px] flex-none place-items-center rounded-full bg-[#dbe7ff] text-[#175cd3] max-[700px]:size-[34px] dark:bg-(--blue-soft) dark:text-(--blue)"
      aria-hidden="true"
    >
      <Icon name="contacts" size={22} />
      {label && (
        <b className="absolute -right-1 -bottom-1 grid min-w-[18px] place-items-center rounded-full bg-white px-1 text-[10px] leading-[18px] font-bold text-[#175cd3] shadow-[0_0_0_1px_rgb(16_24_40/12%)] dark:bg-(--surface) dark:text-(--blue)">
          {label}
        </b>
      )}
    </span>
  );
}
