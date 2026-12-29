import { AssistantSocial } from './AssistantSocial';
import { Icon } from '@/components/Icon';
import { locate, parseCoords, savedPlace, savePlace, type Place } from '@/features/chat/location';
import { useEffect, useState, type ReactNode, type SelectHTMLAttributes } from 'react';
import { ui } from '@/components/ui';
import { agentProfile, DEFAULT_AGENT, LANGUAGES, LENGTHS, saveAgent, speech } from '@/features/chat/agent-profile';

const field =
  'w-full rounded-xl border border-(--line) bg-(--surface) px-3.5 py-3 text-sm leading-relaxed font-normal text-(--ink) outline-none transition-colors focus:border-(--blue) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--blue)';
const label = 'flex min-w-0 flex-col gap-2 text-[13px] font-semibold text-(--muted)';
/** Ô chọn kiểu mặc định của macOS thấp hơn ô nhập: bỏ kiểu đó và tự vẽ mũi tên. */
function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block">
      <select {...props} className={field + ' h-[46px] cursor-pointer appearance-none pr-9'}>
        {children}
      </select>
      <Icon
        name="chevron"
        size={16}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-(--muted)"
      />
    </span>
  );
}

const smallButton =
  ui.btnSecondary +
  ' inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)';

/** Thu ảnh về 160px để lưu gọn trên máy. */
async function shrink(file: File) {
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 160;
  const side = Math.min(image.width, image.height);
  canvas
    .getContext('2d')!
    .drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 160, 160);
  return canvas.toDataURL('image/png');
}

/** Giọng tiếng Việt và tiếng Anh máy đang có; danh sách đến trễ nên nghe sự kiện. */
function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const load = () => setVoices(synth.getVoices().filter((voice) => /^(vi|en)/i.test(voice.lang)));
    load();
    synth.addEventListener('voiceschanged', load);
    return () => {
      synth.removeEventListener('voiceschanged', load);
      synth.cancel();
    };
  }, []);
  return voices;
}

function Card({
  title,
  icon,
  children,
  className = '',
}: {
  title: string;
  icon: 'ai' | 'chat' | 'volume' | 'cart' | 'info';
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={
        'flex min-w-0 flex-col gap-4 rounded-2xl border border-(--line) bg-(--surface) p-5 shadow-[0_2px_12px_rgba(18,32,56,.035)] dark:shadow-none max-[760px]:p-4 ' +
        className
      }
    >
      <div className="flex items-center gap-3 border-b border-(--line) pb-3">
        <span className="grid size-9 flex-none place-items-center rounded-xl bg-(--blue-soft) text-(--blue)">
          <Icon name={icon} size={18} />
        </span>
        <h2 className="m-0 text-[16px] font-semibold text-(--ink)">{title}</h2>
      </div>
      {children}
    </section>
  );
}

/** Vị trí lưu ngay khi đổi, không chờ nút Lưu của hồ sơ trợ lý. */
/** `bare`: chỉ các ô, không khung và tiêu đề (trang Mua sắm tự bọc). */
export function PlaceCard({ bare }: { bare?: boolean }) {
  const [place, setPlace] = useState(() => savedPlace() ?? { address: '' });
  const [coords, setCoords] = useState(() => (place.lat == null ? '' : `${place.lat}, ${place.lng}`));
  const [note, setNote] = useState('');
  const keep = (next: Place) => {
    setPlace(next);
    savePlace(next);
  };
  const fields = (
    <>
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
        <label className={label}>
          Người nhận
          <input
            className={field}
            maxLength={80}
            value={place.name ?? ''}
            onChange={(event) => keep({ ...place, name: event.target.value })}
          />
        </label>
        <label className={label}>
          Số điện thoại
          <input
            className={field}
            type="tel"
            maxLength={20}
            value={place.phone ?? ''}
            onChange={(event) => keep({ ...place, phone: event.target.value })}
          />
        </label>
        <label className={label}>
          Địa chỉ giao hàng
          <input
            className={field}
            maxLength={200}
            placeholder="Số nhà, đường, phường, thành phố"
            value={place.address}
            onChange={(event) => keep({ ...place, address: event.target.value })}
          />
        </label>
        <label className={label}>
          Thời điểm giao
          <input
            className={field}
            maxLength={80}
            placeholder="Ví dụ: 12h trưa mai, sau 18h, cuối tuần"
            value={place.time ?? ''}
            onChange={(event) => keep({ ...place, time: event.target.value })}
          />
        </label>
        <label className={label}>
          Toạ độ hoặc link Google Maps
          <input
            className={field}
            placeholder="10.77653, 106.70098"
            value={coords}
            onChange={(event) => {
              setCoords(event.target.value);
              const { lat: _lat, lng: _lng, ...address } = place;
              keep({ ...address, ...parseCoords(event.target.value) });
            }}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={smallButton}
          onClick={() => {
            setNote('Đang định vị…');
            void locate().then(
              (found) => {
                keep({ ...place, ...found });
                setCoords(`${found.lat}, ${found.lng}`);
                setNote('Đã lấy vị trí.');
              },
              (error) => setNote(error.message),
            );
          }}
        >
          Lấy vị trí máy
        </button>
        <span className="text-[13px] text-(--muted)" role="status">
          {note}
        </span>
      </div>
      <p className="m-0 text-[13px] text-(--muted)">
        Lưu trên máy và điền vào form của sàn khi mua. Địa chỉ, vị trí còn được gửi tới mô hình AI.
      </p>
    </>
  );
  return bare ? (
    <div className="flex flex-col gap-4">{fields}</div>
  ) : (
    <Card title="Giao hàng" icon="cart">
      {fields}
    </Card>
  );
}

export function AgentProfileSettings() {
  const [profile, setProfile] = useState(agentProfile);
  const [note, setNote] = useState('');
  const voices = useVoices();
  const change = (patch: Partial<typeof profile>) => {
    setProfile({ ...profile, ...patch });
    setNote('');
  };
  const text = (key: 'name' | 'greeting' | 'call' | 'phone', title: string, limit: number, placeholder: string) => (
    <label className={label}>
      {title}
      <input
        className={field}
        maxLength={limit}
        placeholder={placeholder}
        value={profile[key]}
        onChange={(event) => change({ [key]: event.target.value })}
      />
    </label>
  );
  const area = (key: 'persona' | 'about', title: string, placeholder: string) => (
    <label className={label}>
      {title}
      <textarea
        className={field + ' min-h-32 resize-y'}
        maxLength={1000}
        placeholder={placeholder}
        value={profile[key]}
        onChange={(event) => change({ [key]: event.target.value })}
      />
    </label>
  );
  const choice = (key: 'length' | 'language', title: string, options: Record<string, string>) => (
    <label className={label}>
      {title}
      <Select value={profile[key]} onChange={(event) => change({ [key]: event.target.value })}>
        {Object.entries(options).map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </Select>
    </label>
  );
  return (
    <>
      <form
        className="mb-7 flex w-full flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            saveAgent(profile);
            setProfile(agentProfile());
            setNote('Đã lưu.');
          } catch {
            setNote('Không lưu được trên máy.');
          }
        }}
      >
        <header className="sticky -top-8 z-10 -mt-2 flex items-center gap-4 border-b border-(--line) bg-(--surface)/95 py-3 backdrop-blur-sm max-[600px]:items-start">
          <div className="min-w-0 flex-1">
            <h1 id="account-title" className="m-0! text-2xl font-semibold tracking-tight text-(--ink)">
              Trợ lý AI
            </h1>
            <p className="m-0 mt-1 text-sm font-normal text-(--muted)">
              Cá nhân hoá cách Lumina giao tiếp và hỗ trợ bạn.
            </p>
          </div>
          <span className="text-sm text-(--muted)" role="status">
            {note}
          </span>
          <button type="submit" className={ui.btnPrimary}>
            Lưu
          </button>
        </header>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <Card title="Nhận diện" icon="ai" className="lg:col-span-5">
            <div className="flex items-center gap-4 rounded-xl bg-(--blue-soft)/45 p-4 dark:bg-(--raised)">
              <img
                className="size-[68px] flex-none rounded-[18px] border border-(--line) bg-(--surface) object-cover p-1"
                src={profile.avatar}
                alt=""
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <strong className="truncate text-base text-(--ink)">{profile.name || DEFAULT_AGENT.name}</strong>
                <span className="line-clamp-2 text-[13px] leading-relaxed text-(--muted)">{profile.greeting}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <label className={smallButton}>
                Đổi ảnh
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file)
                      void shrink(file)
                        .then((avatar) => change({ avatar }))
                        .catch(() => setNote('Không đọc được ảnh này.'));
                  }}
                />
              </label>
              {profile.avatar !== DEFAULT_AGENT.avatar && (
                <button type="button" className={smallButton} onClick={() => change({ avatar: DEFAULT_AGENT.avatar })}>
                  Dùng logo mặc định
                </button>
              )}
            </div>
            {text('name', 'Tên', 40, DEFAULT_AGENT.name)}
            {text('phone', 'Số điện thoại của trợ lý', 20, 'Dùng để điền form đăng ký')}
            {text('greeting', 'Lời chào trên màn hình chat', 80, DEFAULT_AGENT.greeting)}
          </Card>
          <Card title="Cách trả lời" icon="chat" className="lg:col-span-7">
            {area('persona', 'Tính cách', 'Ví dụ: vui vẻ, thẳng vào việc, không vòng vo.')}
            <div className="grid gap-4 sm:grid-cols-2">
              {text('call', 'Gọi bạn là', 40, 'Ví dụ: anh Phúc, sếp')}
              {choice('length', 'Độ dài', LENGTHS)}
              {choice('language', 'Ngôn ngữ', LANGUAGES)}
            </div>
          </Card>
          <Card title="Tài khoản của trợ lý" icon="chat" className="lg:col-span-12">
            <AssistantSocial />
          </Card>
          <Card title="Giọng nói" icon="volume" className="lg:col-span-5">
            <label className={label}>
              Giọng đọc
              <Select value={profile.voice} onChange={(event) => change({ voice: event.target.value })}>
                <option value="">Mặc định của máy</option>
                {voices.map((voice) => (
                  <option key={voice.voiceURI} value={voice.voiceURI}>
                    {voice.name} ({voice.lang})
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <label className={label + ' min-w-[180px] flex-1'}>
                <span className="flex items-center justify-between gap-2">
                  Tốc độ đọc <b className="font-semibold text-(--ink)">{profile.rate.toFixed(1)}×</b>
                </span>
                <input
                  className="accent-(--blue)"
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.1}
                  value={profile.rate}
                  onChange={(event) => change({ rate: Number(event.target.value) })}
                />
              </label>
              <button
                type="button"
                className={smallButton}
                onClick={() => {
                  window.speechSynthesis.cancel();
                  window.speechSynthesis.speak(
                    speech(`Xin chào, mình là ${profile.name || DEFAULT_AGENT.name}.`, profile),
                  );
                }}
              >
                Nghe thử
              </button>
            </div>
          </Card>
          <Card title="Về bạn" icon="info" className="lg:col-span-7">
            {area('about', 'Điều trợ lý nên biết', 'Ví dụ: công việc, sản phẩm đang làm, giờ rảnh.')}
            <p className="m-0 rounded-lg bg-(--blue-soft)/45 px-3 py-2.5 text-[13px] leading-relaxed text-(--muted) dark:bg-(--raised)">
              Nội dung này được gửi kèm câu hỏi tới mô hình AI bạn chọn. Đừng ghi mật khẩu hay khóa.
            </p>
          </Card>
          <details className="group lg:col-span-12 rounded-2xl border border-(--line) bg-(--surface) shadow-[0_2px_12px_rgba(18,32,56,.035)] dark:shadow-none">
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 outline-none transition-colors hover:bg-(--raised) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) max-[600px]:p-3 [&::-webkit-details-marker]:hidden">
              <span className="grid size-9 flex-none place-items-center rounded-xl bg-(--blue-soft) text-(--blue)">
                <Icon name="cart" size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-(--ink)">Thông tin giao hàng</span>
                <span className="mt-0.5 block text-[13px] font-normal text-(--muted)">
                  Người nhận, địa chỉ, thời gian và vị trí giao.
                </span>
              </span>
              <Icon name="chevron" size={18} className="text-(--muted) transition-transform group-open:rotate-180" />
            </summary>
            <div className="border-t border-(--line) p-4 max-[600px]:p-3">
              <PlaceCard bare />
            </div>
          </details>
        </div>
      </form>
    </>
  );
}
