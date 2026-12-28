// Logo và tên hiển thị của kênh chat, dùng chung cho cửa sổ chat nhỏ và bong bóng.
const LOGO: Record<string, string> = {
  zalo: '/brand-icons/zalo.png',
  messenger: '/brand-icons/messenger.svg',
  mail: '/brand-icons/gmail.png',
  discord: '/brand-icons/discord.svg',
  telegram: '/brand-icons/telegram.svg',
  linkedin: '/brand-icons/linkedin.png',
};
const NAME: Record<string, string> = {
  zalo: 'Zalo',
  messenger: 'Messenger',
  mail: 'Mail',
  discord: 'Discord',
  telegram: 'Telegram',
  linkedin: 'LinkedIn',
};

export const channelLogo = (channel: string): string | undefined => LOGO[channel];
export const channelName = (channel: string): string => NAME[channel] ?? channel;

/** Huy hiệu tròn nhỏ ở góc avatar; trang trí (tên kênh nằm ở title/aria-label của nút). */
export function ChannelBadge({ channel, className = '' }: { channel: string; className?: string }) {
  const src = channelLogo(channel);
  if (!src) return null;
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute z-1 grid size-[18px] place-items-center rounded-full border-2 border-white bg-white shadow-[0_1px_3px_rgb(16_24_40/25%)] dark:border-(--surface) ${className}`}
    >
      <img className="size-full rounded-full object-contain" src={src} alt="" draggable={false} />
    </span>
  );
}
