// Màng mỏng uốn lượn theo giọng nói: nhiều sợi rất mảnh căng giữa hai mép sóng.
import { useEffect, useRef } from 'react';

const WIDTH = 640;
const HEIGHT = 160;
const STEPS = 100;
const THREADS = 16;

/** `level` là âm lượng 0..1 do micro ghi vào; đọc trực tiếp nên không vẽ lại React. */
export function VoiceDots({ level }: { level: React.RefObject<number> }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const scale = window.devicePixelRatio || 1;
    canvas.current!.width = WIDTH * scale;
    canvas.current!.height = HEIGHT * scale;
    context.scale(scale, scale);
    const paint = context.createLinearGradient(0, 0, WIDTH, 0);
    paint.addColorStop(0, 'rgba(139, 92, 246, 0)');
    paint.addColorStop(0.25, 'rgb(139, 92, 246)');
    paint.addColorStop(0.55, 'rgb(217, 70, 239)');
    paint.addColorStop(0.8, 'rgb(96, 165, 250)');
    paint.addColorStop(1, 'rgba(96, 165, 250, 0)');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let smooth = 0;
    const draw = (time: number) => {
      const target = level.current ?? 0;
      // Lên nhanh vừa phải, xuống chậm: chuyển động mềm, không giật theo từng âm.
      smooth += (target - smooth) * (target > smooth ? 0.12 : 0.04);
      const seconds = still ? 0 : time / 1000;
      const swell = 24 + smooth * 48;
      // Hai mép của màng; các sợi ở giữa nội suy từ mép này sang mép kia.
      const edge = (across: number, bends: number, speed: number) =>
        Math.sin(across * Math.PI * 2 * bends - seconds * speed) * swell * Math.sin(across * Math.PI) ** 2;
      const thread = (mix: number) => {
        for (let at = 0; at <= STEPS; at++) {
          const across = at / STEPS;
          const y = HEIGHT / 2 + edge(across, 1.4, 1.5) * (1 - mix) + edge(across, 2.1, -1.1) * mix;
          context.lineTo(across * WIDTH, y);
        }
      };
      context.clearRect(0, 0, WIDTH, HEIGHT);
      context.strokeStyle = context.fillStyle = paint;
      context.lineWidth = 0.7;
      for (let index = 0; index < THREADS; index++) {
        const mix = index / (THREADS - 1);
        context.globalAlpha = index === 0 || index === THREADS - 1 ? 0.85 : 0.22;
        context.beginPath();
        thread(mix);
        context.stroke();
      }
      // Lớp mờ phủ giữa hai mép cho cảm giác màng liền.
      context.globalAlpha = 0.07 + smooth * 0.08;
      context.beginPath();
      thread(0);
      for (let at = STEPS; at >= 0; at--) {
        const across = at / STEPS;
        context.lineTo(across * WIDTH, HEIGHT / 2 + edge(across, 2.1, -1.1));
      }
      context.fill();
      if (!still) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);

  return <canvas ref={canvas} className="h-auto w-full max-w-[640px]" aria-hidden="true" />;
}
