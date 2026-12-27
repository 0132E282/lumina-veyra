import { ui } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';

type Profile = { slot: string; name: string; connected: boolean };
type Group = { id: string; name: string; image?: string | null };
type GroupStatus = { groups: Group[]; running: boolean; error: string | null };
const PAGE_SIZE = 10;

function GroupImage({ image }: { image?: string | null }) {
  const [failed, setFailed] = useState<string>();
  const safeImage = image && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image) && image.length <= 8192 ? image : '';
  return <span data-avatar aria-hidden="true" className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-(--blue-soft) text-(--blue)">
    {safeImage && safeImage !== failed ? <img src={safeImage} alt="" className="size-full object-cover" onError={() => setFailed(safeImage)} /> : <Icon name="contacts" size={22} />}
  </span>;
}

export default function FacebookGroupsPage() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [slot, setSlot] = useState('');
  const [snapshot, setSnapshot] = useState<{ slot: string; value: GroupStatus } | null>(null);
  const status = snapshot?.slot === slot ? snapshot.value : null;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  useEffect(() => { setPage(1); }, [slot]);
  useEffect(() => {
    let active = true;
    const read = () => void invoke<Profile[]>('messenger_personal_accounts').then((items) => {
      if (!active) return;
      const connected = items.filter((item) => item.connected);
      setProfiles(connected);
      setLoadingProfiles(false);
      setSlot((current) => connected.some((item) => item.slot === current) ? current : connected[0]?.slot ?? '');
    }).catch((reason: unknown) => { if (active) { setLoadingProfiles(false); setError(typeof reason === 'string' ? reason : 'Không đọc được tài khoản Facebook.'); } });
    read();
    const subscriptions = ['messenger-personal', 'messenger-logout'].map((event) => listen(event, read));
    return () => { active = false; subscriptions.forEach((item) => void item.then((off) => off())); };
  }, []);
  useEffect(() => {
    let active = true;
    setSnapshot(null);
    if (!slot) return () => { active = false; };
    setError('');
    const read = () => void invoke<GroupStatus>('messenger_facebook_groups_status', { slot }).then((next) => {
      if (active) setSnapshot({ slot, value: next });
    }).catch((reason: unknown) => { if (active) setError(typeof reason === 'string' ? reason : 'Không đọc được nhóm đã đồng bộ.'); });
    read();
    const subscription = listen<{ slot: string }>('messenger-groups-sync', ({ payload }) => { if (payload.slot === slot) read(); });
    return () => { active = false; void subscription.then((off) => off()); };
  }, [slot]);
  const visible = (status?.groups ?? []).filter((group) => group.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')));
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const pageGroups = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const open = (id: string) => {
    setError('');
    void invoke('messenger_open_facebook', { slot, destination: `group:${id}` }).catch((reason: unknown) => setError(typeof reason === 'string' ? reason : 'Không mở được nhóm trên Facebook.'));
  };
  return <section className="box-border min-h-screen w-full min-w-0 p-4 text-(--ink) sm:p-6">
    <h1 className="mb-2 text-2xl font-semibold">Nhóm Facebook</h1>
    <p className={ui.hint}>Danh sách đã đồng bộ trên thiết bị theo tài khoản; có thể chưa đầy đủ.</p>
    {loadingProfiles ? <p role="status">Đang tải tài khoản…</p> : !profiles.length && !error ? <p className="mt-6">Chưa có tài khoản Facebook đang đăng nhập. Hãy kết nối trong Cài đặt.</p> : profiles.length > 0 ? <>
      <div className="my-5 flex flex-wrap gap-3">
        <label className="grid min-w-0 max-w-full gap-1 text-sm">Tài khoản Facebook<select className={`${ui.input} h-10 min-w-0 max-w-full`} value={slot} onChange={(event) => { setSlot(event.target.value); setPage(1); }}>{profiles.map((profile) => <option key={profile.slot} value={profile.slot}>{profile.name || 'Facebook cá nhân'}</option>)}</select></label>
        <label className="grid min-w-0 flex-1 basis-48 gap-1 text-sm">Tìm nhóm<input className={`${ui.input} h-10 min-w-0`} value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Tên nhóm" /></label>
      </div>
      {status?.running && <p role="status">Đang đồng bộ nhóm…</p>}
      {status?.error && <p role="alert" className={ui.settingsError}>{status.error}</p>}
      {!status && !error && <p role="status">Đang tải nhóm…</p>}
      {status && !status.groups.length && <p>Chưa có nhóm được ghi nhận. Hãy đồng bộ nhóm trong cài đặt tài khoản Facebook.</p>}
      {status && status.groups.length > 0 && !visible.length && <p>Không tìm thấy nhóm phù hợp.</p>}
      <ul className="m-0 grid list-none gap-2 p-0">{pageGroups.map((group) => <li key={group.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-(--line) p-4"><div className="flex min-w-0 items-center gap-3"><GroupImage image={group.image} /><span className="min-w-0 [overflow-wrap:anywhere]">{group.name}</span></div><button type="button" className={ui.btnSecondary} onClick={() => open(group.id)}>Mở trên Facebook</button></li>)}</ul>
      {pages > 1 && <nav aria-label="Phân trang nhóm" className="mt-4 flex flex-wrap items-center justify-end gap-3"><button type="button" className={ui.btnSecondary} disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Trang trước</button><span aria-live="polite">Trang {currentPage}/{pages}</span><button type="button" className={ui.btnSecondary} disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Trang sau</button></nav>}
    </> : null}
    {error && <p role="alert" className={ui.settingsError}>{error}</p>}
  </section>;
}
