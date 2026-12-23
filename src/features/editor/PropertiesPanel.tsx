import { itemDurationMs, type TimelineItem } from "@/features/editor/timelineModel.ts";
import { Select } from "@/components/Select";

function fmt(ms: number) {
  const total = Math.max(0, ms) / 1000;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${(total % 60).toFixed(1).padStart(4, "0")}`;
}

/** Read-only summary of the selected item; editing arrives with the properties phase. */
export function PropertiesPanel({ item, title }: { item?: TimelineItem; title?: string }) {
  const video = item?.kind === "video" ? item : undefined;
  const name = item ? title ?? (item.kind === "text" || item.kind === "subtitle" ? item.text : item.kind) : "";
  return <aside className="editor-side-panel editor-properties-panel" aria-label="Thuộc tính clip">
    <header><strong>Thuộc tính</strong></header>
    <div className="props-form" aria-disabled="true">
      <label className="prop-row"><span>Tên clip</span><input disabled placeholder="—" value={name} readOnly /></label>
      <div className="prop-row"><span>Vị trí</span><div className="prop-pair"><label>X<input disabled value="0 px" readOnly /></label><label>Y<input disabled value="0 px" readOnly /></label></div></div>
      <div className="prop-row"><span>Kích thước</span><div className="prop-pair"><label>W<input disabled value="100 %" readOnly /></label><label>H<input disabled value="100 %" readOnly /></label></div></div>
      <label className="prop-row"><span>Xoay</span><input disabled value="0 °" readOnly /></label>
      <label className="prop-row"><span>Độ mờ</span><span className="prop-slider"><input type="range" disabled value={100} readOnly /><input disabled value="100 %" readOnly /></span></label>
      <label className="prop-row"><span>Tốc độ</span><Select disabled value="x"><option value="x">{(video?.speed ?? 1).toFixed(2).replace(".", ",")}×</option></Select></label>
      <div className="prop-row"><span>Cắt</span><div className="prop-pair"><input disabled value={video ? fmt(video.inMs) : "00:00.0"} readOnly /><input disabled value={video ? fmt(video.outMs) : "00:00.0"} readOnly /></div></div>
      {item ? <div className="prop-row"><span>Thời lượng</span><input disabled value={fmt(itemDurationMs(item))} readOnly /></div> : null}
    </div>
    <p className="props-note">{item ? "Đã chọn một mục trên timeline. Chỉnh thuộc tính sẽ có ở giai đoạn sau." : "Chọn clip trên timeline để chỉnh thuộc tính."}</p>
  </aside>;
}
