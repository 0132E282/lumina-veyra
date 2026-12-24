// Props-only notification/background settings. Values mirror native policy (notifications.rs / lifecycle.rs);
// autostart is off unless the user enables it, and Quit ends the app (nothing keeps running afterwards).
import { Select } from '@/components/Select';

export interface NotificationSettingsView {
  doNotDisturb: boolean;
  preview: 'full' | 'senderOnly' | 'hidden';
  closeToTray: boolean;
  autostart: boolean;
}

export function NotificationSettings({
  value,
  onChange,
}: {
  value: NotificationSettingsView;
  onChange: (next: NotificationSettingsView) => void;
}) {
  return (
    <fieldset>
      <legend>Thông báo và nền</legend>
      <label>
        <input
          type="checkbox"
          checked={value.doNotDisturb}
          onChange={(event) => onChange({ ...value, doNotDisturb: event.currentTarget.checked })}
        />{' '}
        Không làm phiền
      </label>
      <label>
        Xem trước
        <Select
          value={value.preview}
          onChange={(event) =>
            onChange({ ...value, preview: event.currentTarget.value as NotificationSettingsView['preview'] })
          }
        >
          <option value="hidden">Ẩn nội dung</option>
          <option value="senderOnly">Chỉ người gửi</option>
          <option value="full">Đầy đủ</option>
        </Select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={value.closeToTray}
          onChange={(event) => onChange({ ...value, closeToTray: event.currentTarget.checked })}
        />{' '}
        Đóng cửa sổ thì thu vào khay (chưa hoạt động: khay chưa được tích hợp)
      </label>
      <label>
        <input
          type="checkbox"
          checked={value.autostart}
          onChange={(event) => onChange({ ...value, autostart: event.currentTarget.checked })}
        />{' '}
        Tự khởi động cùng hệ thống (mặc định tắt)
      </label>
      <p>Chọn Thoát sẽ dừng hẳn ứng dụng; không có tác vụ nào chạy tiếp sau đó.</p>
    </fieldset>
  );
}
