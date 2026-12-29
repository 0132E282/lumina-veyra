import { foldName, matchesWords } from '@/features/chat/ai-commands';
import { requestLuminaCli } from '@/shared/luminaCli';
import { blobToBase64 } from '@/features/media/gen';
import { isTauri } from '@tauri-apps/api/core';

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
const clean = (text: string) =>
  foldName(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export function suggestions(input: string, search = false) {
  const query = clean(input);
  return moods.flatMap(([icon, title, words], index) => {
    const keys = clean(title + ' ' + words);
    const hit = search
      ? !input || input === icon || (query && keys.includes(query))
      : matchesWords(title + ',' + words, query);
    return hit ? [index] : [];
  });
}

export type Art = { pack: number; mood: number; caption?: string };
export function paint(canvas: HTMLCanvasElement, art: Art, phase = 0) {
  const { pack, mood, caption } = art;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const wave = Math.sin(phase),
    bounce = Math.abs(wave);
  context.clearRect(0, 0, 192, 192);
  if (caption) {
    context.fillStyle = ['#fff0e4', '#fbe8f4', '#e8f3ff'][pack]!;
    context.fillRect(0, 0, 192, 192);
  }
  context.save();
  context.translate(96, (caption ? 92 : 113) - 11 * bounce);
  context.rotate((mood % 2 ? 1 : -1) * (0.11 * wave + ((mood % 3) - 1) * 0.12));
  if (caption) context.scale(0.82, 0.82);
  const ink = '#432d37',
    fur = ['#ffcb88', '#fff9f6', '#d9a078'][pack]!;
  context.strokeStyle = ink;
  context.lineWidth = 4;
  context.lineCap = 'round';
  function oval(horizontal: number, vertical: number, width: number, height: number, color: string, edge = false) {
    context.fillStyle = color;
    context.beginPath();
    context.ellipse(horizontal, vertical, width, height, 0, 0, Math.PI * 2);
    context.fill();
    if (edge) context.stroke();
  }
  function drawEars() {
    for (const side of [-1, 1]) {
      context.save();
      context.scale(side, 1);
      if (pack === 0) {
        context.beginPath();
        context.moveTo(14, -40);
        context.lineTo(52, -70);
        context.lineTo(60, -10);
        context.closePath();
        context.fillStyle = fur;
        context.fill();
        context.stroke();
      } else oval(38, -42, 18, pack === 1 ? 44 : 20, fur, true);
      oval(40, -49, 8, pack === 1 ? 28 : 10, '#ffa8a6');
      context.restore();
    }
  }
  function drawEyes() {
    for (const side of [-1, 1]) {
      oval(side * 41, 13, 12, 7, '#ff9995');
      const horizontal = side * 26;
      if ([2, 6, 7, 12].includes(mood)) {
        context.beginPath();
        context.moveTo(horizontal - 9, -3);
        context.quadraticCurveTo(horizontal, mood === 6 ? 9 : -19, horizontal + 9, -3);
        context.stroke();
      } else {
        const radius = mood === 10 || mood === 8 ? 13 : 8;
        oval(horizontal, -5, radius, radius + 2, ink);
        oval(horizontal - 2, -9, 3, 3, 'white');
        if (mood === 5) oval(horizontal, 14 + bounce * 9, 5, 10, '#68bbff');
      }
    }
  }
  function drawMouth() {
    oval(0, 7, 5, 3, ink);
    if ([2, 7, 8, 13].includes(mood)) oval(0, 24, 10, 9 + bounce * 4, '#ff8085', true);
    else {
      context.beginPath();
      context.moveTo(-11, 19);
      context.quadraticCurveTo(0, [5, 10, 13].includes(mood) ? 7 : 33, 11, 19);
      context.stroke();
    }
  }
  drawEars();
  oval(0, 3, 67, 54, fur, true);
  oval(0, 20, 40, 27, '#fff9eb');
  drawEyes();
  drawMouth();
  function drawPaws() {
    for (const side of [-1, 1])
      oval(side * 44, 46 - (side === 1 && mood === 0 ? 25 + wave * 14 : 0), 15, 14, fur, true);
  }
  drawPaws();
  context.font = '45px sans-serif';
  context.textAlign = 'center';
  context.fillText(moods[mood]![0], 56, -32 - wave * 6);
  context.restore();
  if (caption) {
    context.fillStyle = ink;
    context.textAlign = 'center';
    context.font = 'bold 23px system-ui';
    context.fillText(caption, 96, 174, 174);
  }
}

// Only cache public presets. Custom captions and user files stay scoped to their owner.
const presets = new Map<string, File>();
export async function renderArt(art: Art, animated = !!art.caption) {
  const preset = animated ? art.caption === moods[art.mood]![1] : art.caption == null;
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
        const rgba = await blobToBase64(new Blob([new Uint8Array(frame.data.buffer)]));
        const { data } = (await requestLuminaCli('sticker_png', { data: rgba })) as { data: string };
        const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
        if (bytes.length) return new File([bytes], 'sticker.png', { type: 'image/png' });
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
  for (let index = 0; index < 14; index++) {
    paint(canvas, art, (index * Math.PI) / 7);
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, 192, 192).data;
    const palette = quantize(pixels, 128);
    encoder.writeFrame(applyPalette(pixels, palette), 192, 192, { palette, delay: 90, repeat: 0 });
  }
  encoder.finish();
  return new File([new Uint8Array(encoder.bytes())], 'lumina.gif', { type: 'image/gif' });
}
