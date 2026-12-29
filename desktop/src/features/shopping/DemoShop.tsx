import { useState } from 'react';
import { ui } from '@/components/ui';
import { demoPage, demoStep } from '@/features/shopping/demo';
import { runDemo, setDemo, useShopping } from '@/features/shopping/runner';

export function DemoShop() {
  const { demo, run } = useShopping();
  const [goal, setGoal] = useState('Mua cáp sạc Type-C, trả bằng QR');
  const busy = !!run?.running;
  const page = demoPage(demo);
  return (
    <section className="mt-4 flex flex-col gap-3 rounded-2xl border border-dashed border-(--line) p-4">
      <h2 className="m-0 text-base">Sàn thử (giả lập, không mất tiền)</h2>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (goal.trim()) void runDemo(goal.trim());
        }}
      >
        <input
          className="min-w-[220px] flex-1 rounded-[10px] border border-(--line) bg-(--surface) px-3 py-2.5 text-sm text-(--ink)"
          aria-label="Yêu cầu thử"
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
        />
        <button type="submit" className={ui.btnPrimary} disabled={busy}>
          Cho AI đặt thử
        </button>
      </form>
      <p className="m-0 text-sm">{page.text}</p>
      {demo.screen === 'placed' && demo.pay === 1 && (
        <div className="grid size-40 place-items-center rounded-xl border-4 border-double border-(--ink) text-sm font-semibold">
          QR GIẢ
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {page.elements.map((element) =>
          element.kind === 'ô nhập' ? (
            <input
              key={element.ref}
              className="rounded-[10px] border border-(--line) bg-(--surface) px-3 py-2 text-sm text-(--ink)"
              aria-label={['Tên người nhận', 'Số điện thoại', 'Địa chỉ'][element.ref]}
              placeholder={['Tên người nhận', 'Số điện thoại', 'Địa chỉ'][element.ref]}
              value={demo.info[element.ref]}
              disabled={busy}
              onChange={(event) =>
                setDemo(demoStep(demo, { action: 'type', ref: element.ref, text: event.target.value }, true))
              }
            />
          ) : (
            <button
              type="button"
              key={element.ref}
              className={element.picked || element.label === 'Đặt hàng' ? ui.btnPrimary : ui.btnSecondary}
              aria-pressed={element.picked}
              disabled={busy}
              onClick={() => setDemo(demoStep(demo, { action: 'click', ref: element.ref }, true))}
            >
              {element.label}
            </button>
          ),
        )}
      </div>
      {demo.note && (
        <p className="m-0 text-sm" role="status">
          {demo.note.startsWith('CHỐT ĐƠN') ? 'Đơn đã sẵn sàng. Bạn bấm “Đặt hàng” nếu muốn mua.' : demo.note}
        </p>
      )}
    </section>
  );
}
