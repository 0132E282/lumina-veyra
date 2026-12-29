// Nút “Cài đặt” của một tài khoản Google: các dịch vụ bật thêm. Tài khoản toàn quyền xin thêm phạm vi ghi.
import { RowSettings } from '@/components/RowSettings';
import { ui } from '@/components/ui';

const scope = (name: string) => 'https://www.googleapis.com/auth/' + name;
// Trùng với [googleWorkspace.optional.*] trong cli/configs/services.toml; CLI chỉ trả phạm vi đã cấp.
const services = [
  {
    id: 'chat',
    name: 'Google Chat',
    scopes: [
      'chat.spaces.readonly',
      'chat.memberships.readonly',
      'chat.messages.readonly',
      'chat.users.readstate.readonly',
    ],
    writeScopes: [
      'chat.messages.create',
      'chat.messages.reactions.create',
      'chat.users.readstate',
      'chat.users.spacesettings',
      'chat.memberships',
      'chat.spaces.create',
    ],
  },
  {
    id: 'forms',
    name: 'Google Forms',
    scopes: ['forms.body.readonly', 'forms.responses.readonly'],
    writeScopes: ['forms.body'],
  },
  { id: 'meet', name: 'Google Meet', scopes: ['meetings.space.readonly'], writeScopes: ['meetings.space.created'] },
  { id: 'youtube', name: 'YouTube', scopes: ['youtube.readonly'], writeScopes: ['youtube.force-ssl'] },
  { id: 'photos', name: 'Google Photos (ảnh bạn chọn)', scopes: ['photospicker.mediaitems.readonly'], writeScopes: [] },
];

export function GoogleServices({
  name,
  scopes,
  fullAccess,
  disabled,
  onEnable,
}: {
  name: string;
  scopes: string[];
  fullAccess?: boolean;
  disabled: boolean;
  onEnable: (service: string) => void;
}) {
  return (
    <RowSettings name={name}>
      <p className="m-0 text-sm text-(--muted)">
        {fullAccess ? 'Trợ lý được đọc và chỉnh sửa các mục này, không hỏi lại.' : 'Các mục này chỉ đọc.'} Chat cần tài
        khoản Google Workspace (không phải Gmail cá nhân); Meet nhiều khả năng cũng vậy.
      </p>
      {services.map((service) =>
        [...service.scopes, ...(fullAccess ? service.writeScopes : [])].every((item) =>
          scopes.includes(scope(item)),
        ) ? (
          <span key={service.id} className="text-sm">
            {service.name} · Đã bật
          </span>
        ) : (
          <button
            key={service.id}
            type="button"
            className={ui.btnSecondary}
            disabled={disabled}
            onClick={() => onEnable(service.id)}
          >
            Bật {service.name}
          </button>
        ),
      )}
    </RowSettings>
  );
}
