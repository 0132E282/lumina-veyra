import { useState } from 'react';
import { applyNotificationSettings, loadNotificationSettings, type NotificationSettings as Settings } from '@/features/inbox/notification-settings';
import { Select } from "@/components/Select";

// Shared policy for notifications inside the app and on the desktop.
export function NotificationSettings() {
  const [settings, setSettings] = useState<Settings>(loadNotificationSettings);
  const change = (patch: Partial<Settings>) => { const next = { ...settings, ...patch }; setSettings(next); applyNotificationSettings(next); };
  return <section className="notification-preferences" aria-labelledby="notifications-title">
    <h1 id="notifications-title">Thông báo</h1>
    <p>Tin mới hiện trong ứng dụng hoặc trên màn hình máy tính khi ứng dụng chạy nền.</p>
    <h2>Mặc định cho tin nhắn</h2>
    <div className="notification-options">
      <label>
        <span><strong>Không làm phiền</strong><small>Tạm tắt thông báo tin nhắn trên tất cả các kênh.</small></span>
        <input type="checkbox" role="switch" checked={settings.doNotDisturb} onChange={event => change({ doNotDisturb: event.target.checked })} />
      </label>
      <label>
        <span><strong>Chuông thông báo</strong><small>Phát âm báo khi có thông báo mới.</small></span>
        <input type="checkbox" role="switch" checked={settings.sound} disabled={settings.doNotDisturb} onChange={event => change({ sound: event.target.checked })} />
      </label>
      <label htmlFor="notification-preview">
        <span><strong>Nội dung hiển thị</strong><small>Chọn thông tin được phép hiện trên thông báo.</small></span>
        <Select id="notification-preview" value={settings.preview} disabled={settings.doNotDisturb} onChange={event => change({ preview: event.target.value as Settings['preview'] })}>
      <option value="sender">Chỉ tên người gửi (mặc định)</option>
      <option value="full">Tên người gửi và nội dung</option>
      <option value="hidden">Ẩn tất cả</option>
        </Select>
      </label>
    </div>
  </section>;
}
