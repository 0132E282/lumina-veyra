import type { Profile } from '@/features/inbox/ProfileAvatar';
import { renderMentions, type MentionRange } from '@/features/inbox/MentionText';
import { useEffect, useState } from 'react';
import { legacyLinkText, MessageLinks, type LinkPreview } from '@/features/inbox/MessageLinks';
import { invoke } from './transport';

type ZaloPreview = LinkPreview & { caption?: string };

type Source = { account: string; thread: string; group: boolean; id: string };

function ProviderCard({ source, text, renderText }: { source: Source; text: string; renderText?: (text: string, offset: number) => React.ReactNode }) {
  const [preview, setPreview] = useState<ZaloPreview | null>(null);
  const { account, thread, group, id } = source;
  useEffect(() => {
    let active = true;
    void invoke<ZaloPreview | null>('zalo_link_preview', { account, thread, group, id })
      .then((card) => {
        if (active) setPreview(card);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [account, thread, group, id]);
  const caption = preview?.caption;
  const restored =
    caption &&
    caption
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .trim()
      .slice(0, 200) === text
      ? caption
      : text;
  return <MessageLinks text={restored} preview={preview} {...(restored === text && { renderText })} />;
}

export function ZaloLinkText({
  account,
  message,
  text,
  mentions,
  profiles,
}: {
  account?: string | null;
  message: { threadId: string; group: boolean; id: string };
  text: string;
  mentions?: MentionRange[];
  profiles?: ReadonlyMap<string, Profile>;
}) {
  const body = legacyLinkText(text);
  const mentionProps = account && mentions?.length && body === text ? { renderText: (part: string, offset: number) => renderMentions(part, offset, mentions, profiles, JSON.stringify([account, message.threadId, message.group])) } : {};
  if (!account || !/https?:\/\//i.test(body)) return <MessageLinks text={body} {...mentionProps} />;
  const source = { account, thread: message.threadId, group: message.group, id: message.id };
  return <ProviderCard key={JSON.stringify(source)} source={source} text={body} {...mentionProps} />;
}
