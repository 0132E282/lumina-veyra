// Bước chọn vị trí trước khi trả lời yêu cầu đặt món, đặt xe, tìm quán.
import { ui } from '@/components/ui';
import { openExternalLink } from '@/shared/external-link';
import { useState } from 'react';
import { locate, savedPlace } from './location';
import { mapsUrl, type OrderKind, type OrderPlaces, placeLabels, sharedPlaces } from './order';

function savedText() {
  const place = savedPlace();
  if (!place) return '';
  return place.address || (place.lat != null ? `${place.lat}, ${place.lng}` : '');
}

function PlaceField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-1 text-sm">
      {label} · Nhập hoặc dán vị trí
      <input
        className={ui.input}
        maxLength={500}
        placeholder="Địa chỉ, toạ độ hoặc link Google Maps"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value.trim() && (
        <a
          href={mapsUrl(value)}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => openExternalLink(event, mapsUrl(value))}
        >
          Mở Google Maps
        </a>
      )}
    </label>
  );
}

export function OrderStep({
  kind,
  lines,
  onDone,
  onCancel,
}: {
  kind: OrderKind;
  lines: string[];
  onDone: (places: OrderPlaces) => void;
  onCancel: () => void;
}) {
  // Hội thoại riêng: vị trí người kia gửi chỉ dùng khi bạn bấm chọn.
  const shared = sharedPlaces(lines);
  const [from, setFrom] = useState(savedText);
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [fromLabel, toLabel] = placeLabels(kind);
  async function useMine() {
    setError('');
    try {
      const { lat, lng } = await locate();
      setFrom(`${lat}, ${lng}`);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Không lấy được vị trí.');
    }
  }
  return (
    <section aria-label="Chọn vị trí" className="mb-2 grid gap-2 rounded-xl border border-(--line) bg-(--surface) p-3">
      <button type="button" className={ui.btnSecondary} onClick={() => void useMine()}>
        Dùng vị trí của tôi
      </button>
      {shared.map((place) => (
        <button key={place} type="button" className={ui.btnSecondary + ' truncate'} onClick={() => setFrom(place)}>
          Dùng vị trí trong chat: {place}
        </button>
      ))}
      <PlaceField label={fromLabel} value={from} onChange={setFrom} />
      {kind === 'ride' && <PlaceField label={toLabel} value={to} onChange={setTo} />}
      {error && <p role="alert">{error}</p>}
      <div className={ui.dialogActions}>
        <button type="button" className={ui.btnSecondary} onClick={onCancel}>
          Hủy
        </button>
        <button type="button" className={ui.btnPrimary} onClick={() => onDone({ from: from.trim(), to: to.trim() })}>
          Tiếp tục
        </button>
      </div>
    </section>
  );
}
