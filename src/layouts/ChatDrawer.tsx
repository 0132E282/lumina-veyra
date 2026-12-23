import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Drawer } from "@base-ui/react/drawer";

const OPEN_KEY = "lumina.chatOpen";
const WIDTH_KEY = "lumina.chatDrawerWidth";
const MIN_W = 320;
const MAX_W = 440;
const CLOSE_BELOW = 260;
const DEFAULT_W = 440;

function clampWidth(width: number): number {
  const max = Math.max(MIN_W, Math.min(MAX_W, window.innerWidth - 24));
  return Math.min(max, Math.max(MIN_W, Math.round(width)));
}

function loadWidth(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    if (saved > 0) return clampWidth(saved);
  } catch { /* dùng mặc định */ }
  return clampWidth(DEFAULT_W);
}

/**
 * Chat AI dạng Drawer (Base UI, cùng nền với shadcn Drawer) đặt ở tầng layout ứng dụng:
 * nổi đè lên màn hình từ mép phải, không đổi bố cục của trang bên dưới và không chặn thao tác (non-modal).
 * Vuốt sang phải hoặc nhấn Esc để đóng; kéo mép trái để đổi độ rộng (320–440px), kéo hẹp hơn mức tối thiểu thì tự đóng. Trạng thái mở và độ rộng được nhớ.
 */
export function ChatDrawer({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<boolean>(() => {
    try { return localStorage.getItem(OPEN_KEY) !== "0"; } catch { return true; }
  });
  const [width, setWidth] = useState<number>(loadWidth);
  const [resizing, setResizing] = useState(false);

  function changeOpen(next: boolean) {
    setOpen(next);
    try { localStorage.setItem(OPEN_KEY, next ? "1" : "0"); } catch { /* bỏ qua */ }
  }
  function saveWidth(next: number) {
    setWidth(next);
    try { localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* bỏ qua */ }
  }

  useEffect(() => {
    // Chừa chỗ cho drawer để nó không che phần editor (xem .editor-workspace trong styles.css).
    document.documentElement.style.setProperty("--chat-drawer-offset", open ? `${width}px` : "0px");
    return () => { document.documentElement.style.setProperty("--chat-drawer-offset", "0px"); };
  }, [open, width]);

  useEffect(() => {
    const onResize = () => setWidth((current) => clampWidth(current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  function startResize(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  }
  function moveResize(event: PointerEvent<HTMLDivElement>) {
    if (!resizing) return;
    const next = window.innerWidth - event.clientX;
    if (next < CLOSE_BELOW) {
      changeOpen(false);
      setResizing(false);
      return;
    }
    saveWidth(clampWidth(next));
  }
  function endResize(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setResizing(false);
  }

  function keyResize(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") { event.preventDefault(); saveWidth(clampWidth(width + 24)); }
    else if (event.key === "ArrowRight") { event.preventDefault(); saveWidth(clampWidth(width - 24)); }
    else if (event.key === "Home") { event.preventDefault(); saveWidth(clampWidth(DEFAULT_W)); }
  }

  return (
    <div className={resizing ? "is-resizing" : undefined}>
      <Drawer.Root open={open} onOpenChange={changeOpen} swipeDirection="right" modal={false} disablePointerDismissal>
        {!open ? (
          <button type="button" className="chat-fab" onClick={() => changeOpen(true)} aria-label="Mở Chat AI" title="Mở Chat AI"><span aria-hidden="true">✦</span><span className="chat-fab-label">Chat AI</span></button>
        ) : null}
        <Drawer.Portal>
          <div className="chat-drawer-grip" style={{ right: width - 6 }} role="separator" aria-orientation="vertical" aria-valuemin={MIN_W} aria-valuemax={MAX_W} aria-valuenow={width} tabIndex={0} aria-label="Kéo để đổi độ rộng Chat AI" title="Kéo để đổi độ rộng · nhấp đúp để đặt lại" onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onDoubleClick={() => saveWidth(clampWidth(DEFAULT_W))} onKeyDown={keyResize} />
          <Drawer.Viewport className="chat-drawer-viewport">
            <Drawer.Popup className="chat-drawer" style={{ width }}>
              <Drawer.Title className="sr-only">Chat AI</Drawer.Title>
              <Drawer.Description className="sr-only">Trò chuyện với AI để chuẩn bị video cho project.</Drawer.Description>
              <Drawer.Content className="chat-drawer-content">{children}</Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    </div>
  );
}
