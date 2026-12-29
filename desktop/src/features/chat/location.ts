// Vị trí giao hàng của người dùng, lưu trên máy: tự định vị, dán toạ độ trong chat hoặc nhập trong Cài đặt.
export type Place = { address: string; lat?: number; lng?: number; name?: string; phone?: string; time?: string };
const KEY = 'lumina.place';

/** Nhận “10.77, 106.70” hoặc link Google Maps (…@10.77,106.70 / ?q=10.77,106.70). */
export function parseCoords(text: string): { lat: number; lng: number } | undefined {
  const found = /(?:^|[\s@=:(])(-?\d{1,2}\.\d{3,})\s*(?:,|%2C)\s*(-?\d{1,3}\.\d{3,})/i.exec(text);
  const lat = Number(found?.[1]);
  const lng = Number(found?.[2]);
  if (found && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
}

/** “vị trí của tôi”, “định vị”, “toạ độ 10.77, 106.70”: câu chỉ nói về vị trí. */
export const asksPlace = (text: string) =>
  /^\s*(lưu |lấy |bật )?(vị trí|tọa độ|toạ độ|định vị)( của)?( tôi| mình)?($|\s*[:=]?\s*(là\s+)?(-?\d|https?:))/i.test(
    text.normalize('NFC'),
  );

export function savedPlace(storage: Pick<Storage, 'getItem'> = localStorage): Place | undefined {
  try {
    const value = JSON.parse(storage.getItem(KEY) || 'null');
    if (
      typeof value?.address === 'string' &&
      (value.address || value.name || value.phone || value.time || Number.isFinite(value.lat))
    )
      return value;
  } catch {
    return;
  }
}

export function savePlace(place: Place | undefined) {
  if (place && (place.address || place.name || place.phone || place.time || place.lat !== undefined))
    localStorage.setItem(KEY, JSON.stringify(place));
  else localStorage.removeItem(KEY);
}

export const placeText = ({ address, lat, lng, time }: Place) =>
  [address, lat !== undefined && `(${lat.toFixed(5)}, ${lng!.toFixed(5)})`, time && `· giao lúc ${time}`]
    .filter(Boolean)
    .join(' ');

export const locate = () =>
  new Promise<{ lat: number; lng: number }>((resolve, reject) => {
    const failed = () => reject(new Error('Máy không cho lấy vị trí. Dán toạ độ hoặc link Google Maps giúp mình.'));
    if (!navigator.geolocation) return failed();
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      failed,
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
