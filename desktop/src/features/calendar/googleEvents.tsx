import type { Reminder } from '@/features/inbox/reminderStore';
import { requestLuminaCli } from '@/shared/luminaCli';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';

/** Sự kiện Google Calendar của tài khoản trợ lý AI: chỉ đọc, không lưu vào Lumina. */
export const GOOGLE_SCOPE = 'google:';

type Result = { account: string | null; events: { id: string; title: string; start: string; link: string | null }[] };
type State = { entries: Reminder[]; links: Map<string, string>; account: string | null; error: string };

const EMPTY: State = { entries: [], links: new Map(), account: null, error: '' };

function toState({ account, events }: Result): State {
  const entries = events.map((event) => {
    // Sự kiện cả ngày chỉ có ngày: thêm giờ để đọc theo múi giờ của máy.
    const at = new Date(event.start.length === 10 ? event.start + 'T00:00' : event.start).getTime();
    return { id: GOOGLE_SCOPE + event.id, scope: GOOGLE_SCOPE, account: '', name: '', text: event.title, at };
  });
  const links = new Map(events.flatMap((event) => (event.link ? [[GOOGLE_SCOPE + event.id, event.link]] : [])));
  return { entries, links, account, error: '' };
}

export function useGoogleEvents(from: Date, to: Date) {
  const [state, setState] = useState(EMPTY);
  const min = from.toISOString();
  const max = to.toISOString();
  useEffect(() => {
    let current = true;
    requestLuminaCli<Result>('google_events', { from: min, to: max }).then(
      (result) => current && setState(toState(result)),
      (reason) => current && setState({ ...EMPTY, error: String(reason instanceof Error ? reason.message : reason) }),
    );
    return () => {
      current = false;
    };
  }, [min, max]);
  return state;
}

/** Link họp của sự kiện, mở bằng trình duyệt của máy. */
export function MeetLink({ url }: { url?: string }) {
  if (!url) return null;
  return (
    <button
      type="button"
      className="ml-2 cursor-pointer border-0 bg-transparent p-0 text-(--blue) underline"
      onClick={() => void invoke('open_external_link', { url })}
    >
      Vào họp
    </button>
  );
}
