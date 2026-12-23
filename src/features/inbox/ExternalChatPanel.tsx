import { useMemo } from 'react';
import { ConversationAssets } from '@/features/inbox/ConversationAssets';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationSidebarRight } from '@/features/inbox/ConversationSidebarRight';
import type { ChannelMessage, ChannelThread } from '@/features/inbox/channel';
import type { InboxLabel } from '@/features/inbox/labels';

export type ExternalCurrent = { profile?: import('@/features/inbox/ProfileAvatar').Profile; thread: ChannelThread; messages: ChannelMessage[] };

// Right-hand info panel for Messenger/Mail/LinkedIn, the same panel Zalo uses, filled from the open conversation.
export function ExternalChatPanel({ scope, current, channelLabel, accountName, labels, onRemoveLabel, onManageLabels, open, headingHeight }: { scope?: string; current: ExternalCurrent | null; channelLabel: string; accountName: string; labels: InboxLabel[]; onRemoveLabel: (id: string) => void; onManageLabels: () => void; open: boolean; headingHeight: number }) {
  const assets = useMemo(() => {
    const messages = current?.messages ?? [];
    const images = messages.filter((m) => m.image || m.kind === 'image').map((m) => ({ ...m, text: m.text || 'Ảnh', attachment: m.image ? { kind: 'image' as const, filename: 'Ảnh', size: null, available: true, preview: m.image, previewStatus: 'ready' as const } : undefined }));
    const files = messages.flatMap(m => {
      const filename = m.text.match(/^Có một (?:file|tệp) đính kèm, tên là\s+(.+)$/i)?.[1];
      return filename || m.kind === 'file' ? [{ ...m, text: filename || m.text, attachment: undefined }] : [];
    });
    const found = new Set<string>();
    for (const m of messages) {
      if (m.kind || m.html) continue;
      for (const match of m.text.match(/https?:\/\/[^\s<>]+/gi) ?? []) {
        try { const url = new URL(match.replace(/[.,!?;:]+$/, '')); if (url.protocol === 'http:' || url.protocol === 'https:') found.add(url.href); } catch { /* Ignore malformed text. */ }
      }
    }
    return { images, files, links: Array.from(found) };
  }, [current?.messages]);
  const thread = current?.thread;
  return <ConversationSidebarRight scope={scope} labels={labels} onRemoveLabel={onRemoveLabel} onManageLabels={onManageLabels} open={open} headingHeight={headingHeight}
    person={thread ? { facebookProfile: thread.accountId === 'personal' && !thread.group && !current?.profile?.group ? thread.facebookProfile : undefined, profile: current?.profile, name: thread.name, subtitle: `${channelLabel} · ${accountName}`, avatar: <ConversationAvatar key={thread.avatar || thread.name} name={thread.name} image={thread.avatar} /> } : null}>
    <ConversationAssets key={thread ? `${thread.accountId}:${thread.id}` : 'empty'} images={assets.images} files={assets.files} links={assets.links} onDownload={() => Promise.reject(new Error('Kênh này chưa hỗ trợ tải tệp.'))} />
  </ConversationSidebarRight>;
}
