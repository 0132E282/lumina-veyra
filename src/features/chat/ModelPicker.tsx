import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { EFFORT_LEVELS, allModelOptions, modelOption, providerUsable, refreshProviders, selectEffort, selectModel, useAi } from "@/features/ai/aiCli";

type Tab = "all" | "claude" | "chatgpt";
const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "claude", label: "Claude" },
  { id: "chatgpt", label: "ChatGPT" },
];

export function ModelPicker({ onConnect }: { onConnect: () => void }) {
  const ai = useAi();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const rootRef = useRef<HTMLDivElement>(null);
  const current = modelOption(ai.model);
  const effortIndex = Math.max(0, EFFORT_LEVELS.findIndex((level) => level.id === ai.effort));

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const needle = query.trim().toLowerCase();
  // Chỉ hiện model của CLI đã cài trên máy.
  const chat = useMemo(() => allModelOptions(ai.anthropicModels, ai.openaiModels).filter((option) => providerUsable(ai.providers, option.provider) && (tab === "all" || tab === (option.provider === "openai" || option.provider === "codex" ? "chatgpt" : "claude")) && option.label.toLowerCase().includes(needle)), [ai.providers, ai.anthropicModels, ai.openaiModels, tab, needle]);
  const tabs = TABS.filter((item) => item.id === "all" || ai.providers.some((provider) => (item.id === "chatgpt" ? provider.id === "openai" || provider.id === "codex" : provider.id === "anthropic" || provider.id === "claude") && provider.installed && provider.loggedIn !== false));

  return (
    <div className="model-picker" ref={rootRef}>
      <button type="button" className="model-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => { if (!open) void refreshProviders(); setOpen((value) => !value); }}>
        <span aria-hidden="true">✦</span><span>{current ? current.label : "Chưa kết nối AI"}</span>{current ? <span className="effort-badge">{EFFORT_LEVELS[effortIndex]?.label}</span> : null}<Icon name="chevron" />
      </button>
      {open ? (
        <div className="model-menu" role="dialog" aria-label="Chọn model AI">
          <input className="model-search" type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Tìm model…" aria-label="Tìm model" autoFocus />
          <div className="model-tabs" role="tablist">
            {tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={"model-tab" + (tab === item.id ? " active" : "")} onClick={() => setTab(item.id)}>{item.label}</button>)}
          </div>
          <div className="model-list" role="listbox">
            {chat.map((option) => {
              return (
                <button key={option.id} type="button" role="option" aria-selected={option.id === ai.model} className={"model-option" + (option.id === ai.model ? " selected" : "")} onClick={() => { selectModel(option.id); setOpen(false); }}>
                  <span className="model-check" aria-hidden="true">{option.id === ai.model ? "✓" : ""}</span>
                  <span className="model-option-text"><strong>{option.label}</strong><small>{option.hint}</small></span>
                </button>
              );
            })}
            {!chat.length ? <p className="model-empty">{ai.checking ? "Đang kiểm tra CLI trên máy…" : ai.error ?? (ai.providers.some((item) => item.installed) ? "Không có model phù hợp." : "Chưa kết nối. Mở Quản lý kết nối để đăng nhập gói Claude/ChatGPT hoặc nhập API key.")}</p> : null}
          </div>
          <div className="effort-block">
            <div className="effort-title"><strong>Mức suy nghĩ</strong>{current?.provider === "anthropic" ? <span>Claude bỏ qua mức này</span> : <span>{EFFORT_LEVELS[effortIndex]?.hint}</span>}</div>
            <input className="effort-slider" type="range" min={0} max={EFFORT_LEVELS.length - 1} step={1} value={effortIndex} style={{ "--fill": `${(effortIndex / (EFFORT_LEVELS.length - 1)) * 100}%` } as React.CSSProperties} onChange={(event) => { const level = EFFORT_LEVELS[Number(event.currentTarget.value)]; if (level) selectEffort(level.id); }} aria-label="Mức độ suy nghĩ" aria-valuetext={EFFORT_LEVELS[effortIndex]?.label} />
            <div className="effort-labels" aria-hidden="true">{EFFORT_LEVELS.map((level, index) => <span key={level.id} className={index === effortIndex ? "active" : ""}>{level.label}</span>)}</div>
          </div>
          <button type="button" className="model-connect-link" onClick={() => { setOpen(false); onConnect(); }}>Quản lý kết nối…</button>
        </div>
      ) : null}
    </div>
  );
}
