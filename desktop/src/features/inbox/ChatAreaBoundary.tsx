import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode; resetKey: string };
type State = { failed: boolean; key: string };

/** Giữ lỗi render của một bong bóng/thành phần con trong vùng tin nhắn, không làm sập cả ứng dụng. */
export class ChatAreaBoundary extends Component<Props, State> {
  state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    // Đổi hội thoại thì thử hiển thị lại.
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Không hiển thị được vùng tin nhắn', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        className="flex min-h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[#667085] dark:text-(--muted)"
        role="alert"
      >
        <p className="m-0">Không hiển thị được hội thoại này</p>
        <button
          type="button"
          className="min-h-10 cursor-pointer rounded-lg border border-[#b2ccff] bg-[#eff6ff] px-3.5 text-sm font-semibold text-[#175cd3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0068ff]"
          onClick={() => this.setState({ failed: false })}
        >
          Thử lại
        </button>
      </div>
    );
  }
}
