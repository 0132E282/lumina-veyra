import { ui } from '@/components/ui';
import { openDiscordPersonal } from '@/features/discord/Discord';
import { connectPersonal } from '@/features/messenger/MessengerConnectForm';
import { listen } from '@/features/ai/cliBridge';
import { useEffect, useState } from 'react';

// Personal accounts only: Lumina never sees a password or token, each account signs in inside its own discord.com window.
export function DiscordConnectForm({ onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [error, setError] = useState('');
  // A second window can turn out to be an account that is already connected.
  useEffect(() => {
    const off = listen<{ message?: string }>('discord-personal-error', ({ payload }) =>
      setError(payload?.message ?? 'Không đăng nhập được tài khoản Discord.'),
    );
    return () => {
      void off.then((stop) => stop());
    };
  }, []);
  const openPersonal = () => {
    setError('');
    openDiscordPersonal().catch((failure) =>
      setError(failure instanceof Error ? failure.message : 'Không mở được Trình duyệt Lumina cho Discord.'),
    );
  };
  return (
    <div className={ui.dialogForm}>
      <section className={connectPersonal} aria-label="Discord cá nhân">
        <div>
          <strong>Discord cá nhân</strong>
          <span>
            Mỗi tài khoản mở một cửa sổ Trình duyệt Lumina và hồ sơ riêng; thêm được nhiều tài khoản. Đọc tin nhắn trực
            tiếp và nhóm chat, gửi văn bản một dòng.
          </span>
        </div>
        <button type="button" className={ui.btnSecondary} onClick={openPersonal}>
          Đăng nhập bằng Trình duyệt Lumina
        </button>
      </section>
      {error && (
        <p role="alert" className="text-[#b42318]">
          {error}
        </p>
      )}
      <div className={ui.dialogActions}>
        <button type="button" className={ui.btnSecondary} onClick={onCancel}>
          Đóng
        </button>
      </div>
    </div>
  );
}
