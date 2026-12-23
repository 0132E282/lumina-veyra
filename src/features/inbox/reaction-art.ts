import { invoke, isTauri } from '@tauri-apps/api/core';
import { foldName, matchesWords } from '@/features/chat/ai-commands';

export const packs = ['Mèo Mơ', 'Thỏ Bông', 'Gấu Nâu'];
export const moods = [
  ['👋', 'Chào nha', 'hello,hi,xin chào,chào,alo'],
  ['💗', 'Yêu quá', 'thương,yêu,thích,thả tim,love'],
  ['😂', 'Haha!', 'hihi,vui,cười,hài,lol,haha'],
  ['👍', 'OK luôn', 'ok,đồng ý,chốt,chuẩn'],
  ['🌷', 'Cảm ơn', 'cám ơn,cảm ơn,thanks,tks'],
  ['😭', 'Huhu', 'buồn,khóc,đau,tiếc'],
  ['💤', 'Ngủ ngon', 'ngủ,mệt,buồn ngủ,good night'],
  ['🎉', 'Chúc mừng', 'sinh nhật,chúc mừng,giỏi'],
  ['😳', 'Ôi trời', 'trời ơi,sốc,bất ngờ,wow'],
  ['💪', 'Cố lên', 'cố lên,cổ vũ,động viên'],
  ['🥺', 'Xin lỗi', 'xin lỗi,sorry,tha lỗi'],
  ['☕', 'Cà phê nhé', 'cafe,cà phê,đi chơi'],
  ['🔥', 'Quá đỉnh', 'xuất sắc,đỉnh,tuyệt vời'],
  ['😡', 'Dỗi rồi', 'tức,giận,dỗi'],
  ['🍜', 'Ăn thôi', 'đói,ăn cơm'],
  ['✨', 'Hẹn gặp lại', 'bye,tạm biệt,hẹn gặp'],
] as const;
const clean = (s: string) =>
  foldName(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export function suggestions(input: string, search = false) {
  const q = clean(input);
  return moods.flatMap(([icon, title, words], i) => {
    const keys = clean(title + ' ' + words);
    const hit = search
      ? !input || input === icon || (q && keys.includes(q))
      : matchesWords(title + ',' + words, q);
    return hit ? [i] : [];
  });
}

export type Art = { pack: number; mood: number; caption?: string };
export function paint(canvas: HTMLCanvasElement, art: Art, phase = 0) {
  const { pack, mood, caption } = art;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const wave = Math.sin(phase),
    bounce = Math.abs(wave);
  c.clearRect(0, 0, 192, 192);
  if (caption) {
    c.fillStyle = ['#fff0e4', '#fbe8f4', '#e8f3ff'][pack]!;
    c.fillRect(0, 0, 192, 192);
  }
  c.save();
  c.translate(96, (caption ? 92 : 113) - 11 * bounce);
  c.rotate((mood % 2 ? 1 : -1) * (0.11 * wave + ((mood % 3) - 1) * 0.12));
  if (caption) c.scale(0.82, 0.82);
  const ink = '#432d37',
    fur = ['#ffcb88', '#fff9f6', '#d9a078'][pack]!;
  c.strokeStyle = ink;
  c.lineWidth = 4;
  c.lineCap = 'round';
  function oval(x: number, y: number, w: number, h: number, color: string, edge = false) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    c.fill();
    if (edge) c.stroke();
  }
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    if (pack === 0) {
      c.beginPath();
      c.moveTo(14, -40);
      c.lineTo(52, -70);
      c.lineTo(60, -10);
      c.closePath();
      c.fillStyle = fur;
      c.fill();
      c.stroke();
    } else oval(38, -42, 18, pack === 1 ? 44 : 20, fur, true);
    oval(40, -49, 8, pack === 1 ? 28 : 10, '#ffa8a6');
    c.restore();
  }
  oval(0, 3, 67, 54, fur, true);
  oval(0, 20, 40, 27, '#fff9eb');
  for (const side of [-1, 1]) {
    oval(side * 41, 13, 12, 7, '#ff9995');
    const x = side * 26;
    if ([2, 6, 7, 12].includes(mood)) {
      c.beginPath();
      c.moveTo(x - 9, -3);
      c.quadraticCurveTo(x, mood === 6 ? 9 : -19, x + 9, -3);
      c.stroke();
    } else {
      const r = mood === 10 || mood === 8 ? 13 : 8;
      oval(x, -5, r, r + 2, ink);
      oval(x - 2, -9, 3, 3, 'white');
      if (mood === 5) oval(x, 14 + bounce * 9, 5, 10, '#68bbff');
    }
  }
  oval(0, 7, 5, 3, ink);
  if ([2, 7, 8, 13].includes(mood)) oval(0, 24, 10, 9 + bounce * 4, '#ff8085', true);
  else {
    c.beginPath();
    c.moveTo(-11, 19);
    c.quadraticCurveTo(0, [5, 10, 13].includes(mood) ? 7 : 33, 11, 19);
    c.stroke();
  }
  for (const side of [-1, 1])
    oval(side * 44, 46 - (side === 1 && mood === 0 ? 25 + wave * 14 : 0), 15, 14, fur, true);
  c.font = '45px sans-serif';
  c.textAlign = 'center';
  c.fillText(moods[mood]![0], 56, -32 - wave * 6);
  c.restore();
  if (caption) {
    c.fillStyle = ink;
    c.textAlign = 'center';
    c.font = 'bold 23px system-ui';
    c.fillText(caption, 96, 174, 174);
  }
}

// Only cache public presets. Custom captions and user files stay scoped to their owner.
const presets = new Map<string, File>();
export async function renderArt(art: Art, animated = !!art.caption) {
  const preset = art.caption === (animated ? moods[art.mood]![1] : undefined);
  const key = [art.pack, art.mood, animated].join('/');
  const cached = preset && presets.get(key);
  if (cached) return cached;
  const file = await encodeArt(art, animated);
  if (preset) {
    if (presets.size >= 24) presets.delete(presets.keys().next().value!);
    presets.set(key, file);
  }
  return file;
}

async function encodeArt(art: Art, animated: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  if (!animated) {
    paint(canvas, art);
    if (isTauri()) {
      try {
        const frame = canvas.getContext('2d')!.getImageData(0, 0, 192, 192);
        const data = await invoke<ArrayBuffer>('sticker_png', new Uint8Array(frame.data.buffer));
        if (data instanceof ArrayBuffer && data.byteLength)
          return new File([data], 'sticker.png', { type: 'image/png' });
      } catch {
        /* Older desktop builds can still use the canvas encoder. */
      }
    }
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!png) throw Error();
    return new File([png], 'sticker.png', { type: 'image/png' });
  }
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const encoder = GIFEncoder();
  for (let i = 0; i < 14; i++) {
    paint(canvas, art, (i * Math.PI) / 7);
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, 192, 192).data;
    const palette = quantize(pixels, 128);
    encoder.writeFrame(applyPalette(pixels, palette), 192, 192, { palette, delay: 90, repeat: 0 });
  }
  encoder.finish();
  return new File([new Uint8Array(encoder.bytes())], 'lumina.gif', { type: 'image/gif' });
}
