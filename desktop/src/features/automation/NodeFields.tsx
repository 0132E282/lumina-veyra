import { AccountList } from './AccountList';
import { acceptsRef, FILE_SEPARATOR, fieldValue, isRequired, nodeOutputs, type NodeField } from './fields';
import { btn, field as fieldClass, fieldLabel } from './styles';
import type { FieldRef, FlowNode } from './types';

type Props = {
  fields: NodeField[];
  config: Record<string, string> | undefined;
  onChange: (key: string, value: string) => void;
  refs: FlowNode['refs'];
  /** Các bước đứng trước, dùng làm nguồn dữ liệu. */
  sources: FlowNode[];
  onRefChange: (key: string, ref: FieldRef | undefined) => void;
};

export function NodeFields({ fields, config, onChange, refs, sources, onRefChange }: Props) {
  const options = sources.flatMap((source) =>
    (nodeOutputs[source.kind] ?? []).map((output) => ({
      value: `${source.id}|${output.key}`,
      label: `${source.title} · ${output.label}`,
    })),
  );
  return (
    <section className="grid gap-3 rounded-xl border border-(--line) p-4 md:grid-cols-2">
      <h3 className="m-0 text-sm font-semibold md:col-span-2">Thiết lập công việc</h3>
      {fields.map((item) => {
        const value = fieldValue(item, config);
        const needed = isRequired(item, fields, config);
        const ref = refs?.[item.key];
        const missing = needed && !ref && !value.trim();
        const common = {
          className: fieldClass,
          'aria-label': item.label,
          'aria-required': needed,
          'aria-invalid': missing,
        };
        const change = (next: string) => onChange(item.key, next);
        const wide = item.type === 'textarea' || item.type === 'file' ? 'md:col-span-2' : '';
        if (ref) {
          const source = options.find((option) => option.value === `${ref.node}|${ref.output}`);
          return (
            <div key={item.key} className={`${fieldLabel} ${wide}`}>
              <span>{item.label}</span>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-(--blue) bg-(--blue-soft) px-3 py-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {source ? `Lấy từ: ${source.label}` : 'Nguồn dữ liệu không còn nối với bước này'}
                </span>
                <button
                  className={btn}
                  type="button"
                  aria-label={`Bỏ nguồn dữ liệu của ${item.label}`}
                  onClick={() => onRefChange(item.key, undefined)}
                >
                  Bỏ
                </button>
              </div>
            </div>
          );
        }
        if (item.type === 'accounts')
          return <AccountList key={item.key} label={item.label} value={value} onChange={change} />;
        if (item.type === 'checks') {
          const options = item.options ?? [];
          const picked = value ? value.split(', ').filter((name) => options.includes(name)) : options;
          return (
            <fieldset key={item.key} className="m-0 flex flex-wrap gap-4 border-0 p-0 md:col-span-2">
              <legend className={`${fieldLabel} mb-1.5 p-0`}>{item.label}</legend>
              {options.map((name) => (
                <label key={name} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={picked.includes(name)}
                    // Giữ ít nhất một nơi: bỏ hết sẽ bị hiểu là chọn tất cả.
                    disabled={picked.length === 1 && picked[0] === name}
                    onChange={(event) =>
                      change(options.filter((o) => (o === name ? event.target.checked : picked.includes(o))).join(', '))
                    }
                  />
                  {name}
                </label>
              ))}
            </fieldset>
          );
        }
        const input = (
          <label className={fieldLabel}>
            <span>
              {item.label}
              {needed && <span className="text-[#b42318]"> *</span>}
            </span>
            {item.type === 'textarea' ? (
              <textarea
                {...common}
                className={`${fieldClass} min-h-20 resize-y`}
                value={value}
                maxLength={5000}
                placeholder={item.placeholder}
                onChange={(event) => change(event.target.value)}
              />
            ) : item.type === 'select' ? (
              <select {...common} value={value} onChange={(event) => change(event.target.value)}>
                {!item.preset && <option value="">Chọn…</option>}
                {item.options?.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            ) : item.type === 'file' ? (
              <>
                {(value ? value.split(FILE_SEPARATOR) : []).map((name) => (
                  <span
                    key={name}
                    className="flex items-center gap-2 rounded-lg border border-(--line) px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</span>
                    <button
                      className="cursor-pointer border-0 bg-transparent px-1 text-(--muted) hover:text-(--danger)"
                      type="button"
                      aria-label={`Bỏ tệp ${name}`}
                      onClick={(event) => {
                        event.preventDefault();
                        change(
                          value
                            .split(FILE_SEPARATOR)
                            .filter((other) => other !== name)
                            .join(FILE_SEPARATOR),
                        );
                      }}
                    >
                      ✕
                    </button>
                  </span>
                ))}
                <span className="rounded-lg border border-dashed border-(--line) px-3 py-4 text-center text-sm hover:border-(--blue)">
                  {value ? 'Chọn lại tệp' : '+ Chọn tệp'}
                </span>
                <input
                  {...common}
                  className="sr-only"
                  type="file"
                  multiple={item.multiple}
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])];
                    if (!files.length) return;
                    change(files.map((file) => file.name.slice(0, 240)).join(FILE_SEPARATOR));
                  }}
                />
              </>
            ) : (
              <input
                {...common}
                type={item.type}
                value={value}
                maxLength={5000}
                placeholder={item.placeholder}
                onChange={(event) => change(event.target.value)}
              />
            )}
          </label>
        );
        return (
          <div key={item.key} className={`grid content-start gap-1.5 ${wide}`}>
            {input}
            {acceptsRef(item) && item.type !== 'file' && options.length > 0 && (
              <select
                className={fieldClass}
                aria-label={`Lấy ${item.label} từ bước trước`}
                value=""
                onChange={(event) => {
                  const [node, output] = event.target.value.split('|');
                  if (node && output) onRefChange(item.key, { node, output });
                }}
              >
                <option value="">Lấy từ bước trước…</option>
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        );
      })}
      {!fields.some((item) => ['checks', 'file', 'accounts'].includes(item.type ?? '')) && (
        <p className="m-0 text-xs text-(--muted) md:col-span-2">
          Chỉ lưu cấu hình cục bộ; chưa gửi, đăng hay tải dữ liệu nào.
        </p>
      )}
    </section>
  );
}
