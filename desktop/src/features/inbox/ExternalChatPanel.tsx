import { ui } from '@/components/ui';
import { ClickableImage } from '@/features/inbox/ClickableImage';
import { ConversationAssets } from '@/features/inbox/ConversationAssets';
import { ConversationAvatar } from '@/features/inbox/ConversationAvatar';
import { ConversationSidebarRight } from '@/features/inbox/ConversationSidebarRight';
import { RichMessageText } from '@/features/inbox/RichMessageText';
import type { ChannelController, ChannelMessage, ChannelPin, ChannelThread } from '@/features/inbox/channel';
import type { InboxLabel } from '@/features/inbox/labels';
import { isPersonalAccountId } from '@/features/messenger/helpers.mjs';
import { useEffect, useMemo, useState } from 'react';

function pinButtonLabel(busy: boolean, list: ChannelPin[] | null) {
  if (busy) return 'Đang đọc…';
  return list ? 'Đọc lại' : 'Xem tin ghim';
}

function messageLinks(messages: ChannelMessage[]) {
  const found = new Set<string>();
  for (const message of messages) {
    if (message.kind || message.html) continue;
    for (const match of message.text.match(/https?:\/\/[^\s<>]+/gi) ?? []) {
      try {
        const url = new URL(match.replace(/[.,!?;:]+$/, ''));
        if (url.protocol === 'http:' || url.protocol === 'https:') found.add(url.href);
      } catch {
        /* Ignore malformed text. */
      }
    }
  }
  return Array.from(found);
}

function presenceColor(status: string) {
  const colors: Record<string, string> = { idle: 'bg-[#f0b232]', dnd: 'bg-[#f23f43]', streaming: 'bg-[#593695]' };
  return Object.hasOwn(colors, status) ? colors[status] : 'bg-[#23a559]';
}

export type ExternalCurrent = {
  profile?: import('@/features/inbox/ProfileAvatar').Profile;
  thread: ChannelThread;
  messages: ChannelMessage[];
};

// Right-hand info panel for Messenger/Mail/LinkedIn, the same panel Zalo uses, filled from the open conversation.
export function ExternalChatPanel({
  loadPins,
  members,
  scope,
  current,
  channelLabel,
  accountName,
  labels,
  onRemoveLabel,
  onManageLabels,
  open,
  headingHeight,
}: {
  loadPins?: ChannelController['loadPins'];
  /** The service's member list for this conversation, grouped by status. */ members?: {
    name: string;
    group: string;
    color?: string;
    status?: string;
    badge?: string;
    note?: string;
    avatar?: string | null;
  }[];
  scope?: string | null;
  current: ExternalCurrent | null;
  channelLabel: string;
  accountName: string;
  labels: InboxLabel[];
  onRemoveLabel: (id: string) => void;
  onManageLabels: () => void;
  open: boolean;
  headingHeight: number;
}) {
  const assets = useMemo(() => {
    const messages = current?.messages ?? [];
    const images = messages
      .filter((message) => message.image || message.kind === 'image')
      .map((message) => ({
        ...message,
        text: message.text || 'Ảnh',
        ...(message.image && {
          attachment: {
            kind: 'image' as const,
            filename: 'Ảnh',
            size: null,
            available: true,
            preview: message.image,
            previewStatus: 'ready' as const,
          },
        }),
      }));
    const files = messages.flatMap((message) => {
      const filename = message.text.match(/^Có một (?:file|tệp) đính kèm, tên là\s+(.+)$/i)?.[1];
      return filename || message.kind === 'file' ? [{ id: message.id, text: filename || message.text }] : [];
    });
    return { images, files, links: messageLinks(messages) };
  }, [current?.messages]);
  const thread = current?.thread;
  const [pins, setPins] = useState<{ key: string; list: ChannelPin[] | null; error: string; busy: boolean }>({
    key: '',
    list: null,
    error: '',
    busy: false,
  });
  const pinKey = thread ? `${thread.accountId}:${thread.id}` : '';
  // The list belongs to one conversation; switching conversation or account drops it.
  useEffect(() => {
    setPins({ key: pinKey, list: null, error: '', busy: false });
  }, [pinKey]);
  const readPins = () => {
    if (!thread || !loadPins || pins.busy) return;
    const key = pinKey;
    setPins((previous) => ({ ...previous, error: '', busy: true }));
    loadPins(thread.accountId, thread.id)
      .then((list) => setPins((previous) => (previous.key === key ? { key, list, error: '', busy: false } : previous)))
      .catch((failure) =>
        setPins((previous) =>
          previous.key === key
            ? {
                key,
                list: null,
                error:
                  typeof failure === 'string'
                    ? failure
                    : failure instanceof Error
                      ? failure.message
                      : 'Không đọc được tin nhắn đã ghim.',
                busy: false,
              }
            : previous,
        ),
      );
  };
  function renderMembers() {
    return (
      !!members?.length && (
        <section
          className="grid gap-1 border-b border-[#e4e7ec] px-4 py-3 dark:border-(--line)"
          aria-label="Thành viên"
        >
          <strong className="text-sm">Thành viên ({members.length})</strong>
          {[...new Set(members.map((member) => member.group))].map((group) => (
            <div key={group} className="grid gap-1">
              {group && (
                <span className="pt-2 text-xs font-semibold tracking-wide text-(--muted) uppercase">{group}</span>
              )}
              {members
                .filter((member) => member.group === group)
                .map((member) => (
                  <div
                    key={`${group}:${member.name}`}
                    className={`flex items-center gap-2.5 py-0.5 ${member.status === 'offline' || /ngoại tuyến|offline/i.test(group) ? 'opacity-55' : ''}`}
                  >
                    <span className="relative flex-none">
                      <ConversationAvatar name={member.name} {...(member.avatar != null && { image: member.avatar })} />
                      {member.status && member.status !== 'offline' && (
                        <i
                          className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-white dark:border-(--surface) ${presenceColor(member.status)}`}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className="grid min-w-0 flex-1 leading-tight">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="truncate text-sm font-medium"
                          {...(member.color && { style: { color: member.color } })}
                          title={member.name}
                        >
                          {member.name}
                        </span>
                        {member.badge && (
                          <b className="flex-none rounded bg-[#5865f2] px-1 text-[10px] leading-4 font-bold text-white">
                            {member.badge}
                          </b>
                        )}
                      </span>
                      {member.note && (
                        <span className="truncate text-xs text-(--muted)" title={member.note}>
                          {member.note}
                        </span>
                      )}
                    </span>
                  </div>
                ))}
            </div>
          ))}
        </section>
      )
    );
  }
  function renderPinnedMessages() {
    return (
      thread &&
      loadPins && (
        <section
          className="grid gap-2 border-b border-[#e4e7ec] px-4 py-3 dark:border-(--line)"
          aria-label="Tin nhắn đã ghim"
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="text-sm">Tin nhắn đã ghim{pins.list ? ` (${pins.list.length})` : ''}</strong>
            <button
              type="button"
              className={`${ui.btnSecondaryTone} min-h-8 cursor-pointer rounded-md px-3 text-xs font-semibold`}
              disabled={pins.busy}
              onClick={readPins}
            >
              {pinButtonLabel(pins.busy, pins.list)}
            </button>
          </div>
          {pins.error && (
            <p className="m-0 text-xs text-(--danger)" role="alert">
              {pins.error}
            </p>
          )}
          {pins.list && !pins.list.length && (
            <p className="m-0 text-xs text-(--muted)">Cuộc trò chuyện này chưa ghim tin nhắn nào.</p>
          )}
          {pins.list?.map((pin) => (
            <article
              key={pin.id}
              className="flex gap-2.5 rounded-xl border border-[#e4e7ec] bg-white p-2.5 text-sm dark:border-(--line) dark:bg-(--raised)"
            >
              <ConversationAvatar name={pin.sender || 'Discord'} {...(pin.avatar != null && { image: pin.avatar })} />
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <strong className="text-[13px]">{pin.sender || 'Discord'}</strong>
                  <time className="text-xs text-(--muted)">
                    {new Date(pin.createdTime).toLocaleString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                      day: '2-digit',
                      month: '2-digit',
                      year: '2-digit',
                    })}
                  </time>
                </span>
                <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <RichMessageText text={pin.text} mentions={pin.mentions} />
                </div>
                {!!pin.images?.length && (
                  <div className="grid grid-cols-2 gap-1">
                    {pin.images.map((source, index) => (
                      <ClickableImage
                        key={index}
                        src={source}
                        alt={`Ảnh ${index + 1}`}
                        className="aspect-square w-full rounded-lg object-cover"
                      />
                    ))}
                  </div>
                )}
              </div>
            </article>
          ))}
        </section>
      )
    );
  }
  function conversationPerson() {
    return thread
      ? {
          ...(isPersonalAccountId(thread.accountId) &&
            !thread.group &&
            !current?.profile?.group && { facebookProfile: thread.facebookProfile }),
          profile: current?.profile,
          name: thread.name,
          subtitle: `${channelLabel} · ${accountName}${thread.group ? ` · Nhóm${thread.members ? ` ${thread.members} thành viên` : ''}` : ''}`,
          avatar: thread.space ? (
            <span
              className="grid size-14 place-items-center rounded-full bg-[#eff6ff] text-3xl font-semibold text-[#175cd3] dark:bg-(--blue-soft) dark:text-(--blue)"
              aria-hidden="true"
            >
              #
            </span>
          ) : (
            <ConversationAvatar key={thread.avatar || thread.name} name={thread.name} image={thread.avatar} />
          ),
        }
      : null;
  }
  return (
    <ConversationSidebarRight
      scope={scope}
      labels={labels}
      onRemoveLabel={onRemoveLabel}
      onManageLabels={onManageLabels}
      open={open}
      headingHeight={headingHeight}
      person={conversationPerson()}
    >
      {renderMembers()}
      {renderPinnedMessages()}
      <ConversationAssets
        key={thread ? `${thread.accountId}:${thread.id}` : 'empty'}
        images={assets.images}
        files={assets.files}
        links={assets.links}
        onDownload={() => Promise.reject(new Error('Kênh này chưa hỗ trợ tải tệp.'))}
      />
    </ConversationSidebarRight>
  );
}
