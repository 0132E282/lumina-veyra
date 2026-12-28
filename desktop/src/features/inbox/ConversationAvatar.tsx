import { objectUrlFor } from '@/shared/data-url';
import { memo, useMemo, useState } from 'react';

export const ConversationAvatar = memo(function ConversationAvatar({ name, image }: { name: string; image?: string }) {
  const [failed, setFailed] = useState<string>();
  // A picture that is still downloading shows a soft pulsing disc, not the letter that would then flip to the photo.
  const [loaded, setLoaded] = useState<string>();
  const pending = !!image && image !== failed && image !== loaded;
  const shown = useMemo(() => (image ? objectUrlFor(image) : ''), [image]);
  return (
    <span
      data-avatar
      className={`grid size-[42px] flex-none place-items-center overflow-hidden rounded-full bg-[#0068ff] text-base font-bold text-white max-[700px]:size-[34px] max-[700px]:text-sm [&:has(>img)]:bg-white [&:has(>img)]:shadow-[inset_0_0_0_1px_rgb(16_24_40/8%)] [&>img]:size-full [&>img]:object-cover${pending ? ' animate-pulse [&:has(>img)]:bg-[#d0d5dd]' : ''}`}
      aria-hidden="true"
    >
      {image && image !== failed ? (
        <img
          src={shown}
          alt=""
          decoding="async"
          className={pending ? 'opacity-0' : undefined}
          onLoad={() => setLoaded(image)}
          onError={() => setFailed(image)}
        />
      ) : (
        Array.from(name)
          .find((character) => /[\p{L}\p{N}]/u.test(character))
          ?.toUpperCase() || '?'
      )}
    </span>
  );
});
