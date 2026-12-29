import { ui } from '@/components/ui';
import { Select } from '@/components/Select';
import { invoke, listen } from '@/shared/cliBridge';
import { useEffect, useRef, useState } from 'react';

type Profile = { slot: string; name: string; connected: boolean };
type Group = { id: string; name: string };
type GroupStatus = { groups: Group[]; running: boolean; error: string | null };

export function FacebookGroupsShare({
  slot,
  onSlotChange,
  hideAccount = false,
  selectedIds: storedIds,
  onSelectedIdsChange,
  message,
  hasMedia,
}: {
  slot: string;
  onSlotChange: (slot: string) => void;
  hideAccount?: boolean;
  selectedIds?: string[];
  onSelectedIdsChange?: (ids: string[]) => void;
  message: string;
  hasMedia: boolean;
}) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [snapshot, setSnapshot] = useState<{ slot: string; status: GroupStatus } | null>(null);
  const [localSelected, setLocalSelected] = useState<string[]>([]);
  const selected = storedIds ?? localSelected;
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [handoffStatus, setHandoffStatus] = useState('');
  const selection = useRef({ slot, onSlotChange });
  selection.current = { slot, onSlotChange };

  useEffect(() => {
    let active = true;
    const read = () =>
      void invoke<Profile[]>('messenger_personal_accounts')
        .then((items) => {
          if (!active) return;
          const connected = items.filter((item) => item.connected);
          setProfiles(connected);
          if (!hideAccount && !connected.some((item) => item.slot === selection.current.slot)) {
            selection.current.onSlotChange(connected[0]?.slot ?? '');
          }
          setLoading(false);
        })
        .catch((reason: unknown) => {
          if (!active) return;
          setError(typeof reason === 'string' ? reason : 'Không đọc được tài khoản Facebook.');
          setLoading(false);
        });
    read();
    const subscriptions = ['messenger-personal', 'messenger-logout'].map((event) => listen(event, read));
    return () => {
      active = false;
      subscriptions.forEach((item) => void item.then((off) => off()));
    };
  }, [hideAccount]);

  useEffect(() => {
    let active = true;
    setSnapshot(null);
    if (!onSelectedIdsChange) setLocalSelected([]);
    setError('');
    setHandoffStatus('');
    if (!slot)
      return () => {
        active = false;
      };
    const read = () =>
      void invoke<GroupStatus>('messenger_facebook_groups_status', { slot })
        .then((status) => {
          if (!active) return;
          setSnapshot({ slot, status });
          if (!onSelectedIdsChange) {
            const ids = new Set(status.groups.map((group) => group.id));
            setLocalSelected((current) => current.filter((id) => ids.has(id)));
          }
        })
        .catch((reason: unknown) => {
          if (active) setError(typeof reason === 'string' ? reason : 'Không đọc được nhóm đã đồng bộ.');
        });
    read();
    const subscription = listen<{ slot: string }>('messenger-groups-sync', ({ payload }) => {
      if (payload.slot === slot) read();
    });
    return () => {
      active = false;
      void subscription.then((off) => off());
    };
  }, [slot, Boolean(onSelectedIdsChange)]);

  const status = snapshot?.slot === slot ? snapshot.status : null;
  const groups = status?.groups ?? [];
  const selectedIds = new Set(selected);
  const visible = groups.filter((group) =>
    group.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')),
  );
  const selectedGroups = groups.filter((group) => selectedIds.has(group.id));

  async function openGroup(id: string) {
    if (!message.trim() || opening) return;
    setError('');
    setHandoffStatus('');
    setOpening(true);
    try {
      await navigator.clipboard.writeText(message);
    } catch {
      setError('Không sao chép được nội dung. Hãy kiểm tra quyền truy cập bảng nhớ tạm.');
      setOpening(false);
      return;
    }
    try {
      await invoke('messenger_open_facebook', { slot, destination: `group:${id}` });
      setHandoffStatus('Đã sao chép nội dung và gửi yêu cầu mở nhóm. Hãy dán nội dung và tự đăng trên Facebook.');
    } catch (reason: unknown) {
      setError(
        `${typeof reason === 'string' ? reason : 'Không mở được nhóm trên Facebook.'} Nội dung đã được sao chép.`,
      );
    } finally {
      setOpening(false);
    }
  }

  function renderGroupStatus() {
    return (
      <>
        {!status && !error && <p role="status">Đang tải nhóm…</p>}
        {status?.running && <p role="status">Đang đồng bộ nhóm…</p>}
        {status?.error && (
          <p role="alert" className={ui.settingsError}>
            {status.error}
          </p>
        )}
        {status && groups.length === 0 && (
          <p>Chưa có nhóm được ghi nhận. Hãy đồng bộ trong cài đặt tài khoản Facebook.</p>
        )}
        {groups.length > 0 && visible.length === 0 && (
          <p role="status" className={ui.hint}>
            Không tìm thấy nhóm phù hợp.
          </p>
        )}
      </>
    );
  }

  function renderGroupChoices() {
    return (
      <>
        {visible.length > 0 && (
          <fieldset className="m-0 min-w-0 rounded-xl border border-(--line) bg-(--surface) p-0 dark:bg-(--raised)">
            <legend className="mx-3 px-1 text-sm font-semibold text-(--ink)">
              Chọn nhóm ({selectedGroups.length})
            </legend>
            <div className="max-h-64 overflow-y-auto p-1.5" tabIndex={0} aria-label="Danh sách nhóm">
              {visible.map((group) => (
                <label
                  key={group.id}
                  className="flex min-h-10 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm text-(--ink) hover:bg-(--raised) has-checked:bg-(--blue-soft) dark:hover:bg-(--surface)"
                >
                  <input
                    className="mt-1 shrink-0"
                    type="checkbox"
                    checked={selectedIds.has(group.id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      const next = checked ? [...selected, group.id] : selected.filter((id) => id !== group.id);
                      if (onSelectedIdsChange) onSelectedIdsChange(next);
                      else setLocalSelected(next);
                    }}
                  />
                  <span className="min-w-0 leading-5 [overflow-wrap:anywhere]">{group.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </>
    );
  }

  function renderSelectedGroups() {
    return (
      <>
        {selectedGroups.length > 0 && (
          <div className="grid min-w-0 gap-2">
            <p className="m-0 text-sm font-semibold text-(--ink)">Nhóm đã chọn ({selectedGroups.length})</p>
            <ul className="m-0 grid max-h-64 list-none gap-2 overflow-y-auto p-0" aria-label="Nhóm đã chọn">
              {selectedGroups.map((group) => (
                <li
                  key={group.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--line) p-2"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">{group.name}</span>
                  <button
                    type="button"
                    className={ui.btnSecondary}
                    disabled={opening || !message.trim()}
                    onClick={() => void openGroup(group.id)}
                  >
                    Sao chép nội dung và mở nhóm
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
  }

  function renderAccountGroups() {
    return loading ? (
      <p role="status">Đang tải tài khoản…</p>
    ) : profiles.length === 0 ? (
      <p>Chưa có tài khoản Facebook đang đăng nhập.</p>
    ) : !slot ? (
      <p>Hãy chọn tài khoản Facebook để xem nhóm.</p>
    ) : (
      <>
        {!hideAccount && (
          <label className="grid min-w-0 gap-1.5 text-[13px] font-semibold text-(--muted)">
            Tài khoản Facebook
            <Select value={slot} onChange={(event) => onSlotChange(event.target.value)}>
              <option value="">Chọn tài khoản</option>
              {profiles.map((profile) => (
                <option key={profile.slot} value={profile.slot}>
                  {profile.name || 'Facebook cá nhân'}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="grid min-w-0 gap-1.5 text-[13px] font-semibold text-(--muted)">
          Tìm nhóm
          <input
            className={`${ui.input} min-h-10 w-full font-normal`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm theo tên nhóm"
          />
        </label>
        {renderGroupStatus()}
        {renderGroupChoices()}
        {renderSelectedGroups()}
      </>
    );
  }

  return (
    <section
      aria-label="Chuẩn bị đăng vào nhóm Facebook"
      className="grid min-w-0 gap-3 rounded-xl border border-(--line) bg-(--raised) p-3.5 sm:p-4 dark:bg-(--surface)"
    >
      <h3 className="m-0 text-base font-semibold text-(--ink)">Chia sẻ vào nhóm Facebook</h3>
      {hasMedia && <p className={ui.hint}>Ảnh và video không được sao chép; hãy tự thêm trên Facebook.</p>}
      {!message.trim() && <p className={ui.hint}>Nhập nội dung để sao chép và mở nhóm.</p>}
      {handoffStatus && (
        <p role="status" className={ui.hint}>
          {handoffStatus}
        </p>
      )}
      {renderAccountGroups()}
      {error && (
        <p role="alert" className={ui.settingsError}>
          {error}
        </p>
      )}
    </section>
  );
}
