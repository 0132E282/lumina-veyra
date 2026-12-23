import React from "react";
import ReactDOM from "react-dom/client";
import App from "@/App";
import "@/styles.css";
import "@/features/settings/Appearance";
import "@/theme.css";

class AppBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("Lỗi hiển thị ứng dụng", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="loading-state" role="alert">
        <h1>Không hiển thị được ứng dụng</h1>
        <button className="button button-primary" type="button" onClick={() => window.location.reload()}>
          Tải lại cửa sổ
        </button>
      </main>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppBoundary>
      <App />
    </AppBoundary>
  </React.StrictMode>,
);
