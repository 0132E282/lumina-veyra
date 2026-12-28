// Giao việc bằng câu nói thường trong Lumina AI: AI đọc ý, app kiểm tra lại rồi lưu vào workflow.
import { askModel } from '@/features/agent/suggestReplies';
import { confirmDialog } from '@/shared/confirm';
import { reportConfig } from './dailyReport';
import { loadWorkflows, newReportWorkflow, saveWorkflows } from './storage';

/** Lọc rẻ trên máy: chỉ câu có lịch lặp/giờ và có việc cần làm mới hỏi AI xem có phải giao việc. */
export function looksLikeTask(text: string): boolean {
  const value = text.normalize('NFC').toLowerCase();
  const when = /(mỗi|hàng|hằng) (ngày|sáng|trưa|chiều|tối|tuần|thứ)|\d{1,2}\s*(h|giờ)(?!\p{L})|\d{1,2}:\d{2}/u;
  const action = /(báo|nhắc|gửi|kiểm tra|tìm|quét|tổng hợp|thiết lập|cài|đặt|thêm|bật|tắt|chạy|đổi)/u;
  // Gõ sai phần lịch (“hàng hàng”) nhưng nói rõ muốn thiết lập báo cáo thì vẫn nhận.
  const setup = /(thiết lập|cài đặt|đặt lịch|tự động).*(báo cáo|báo công việc|nhắc)/u;
  return setup.test(value) || (when.test(value) && action.test(value));
}

/** Lời gọi hàm AI đề xuất; `name` không có trong `functions` thì coi là chat thường. */
type Call = { name: string; args: Record<string, unknown> };

const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const validTime = (value: string) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(value);

/** Việc app chạy được. Thêm khả năng mới = thêm một mục: mô tả cho AI và hàm thực hiện. */
const functions: Record<string, { prompt: string; run: (args: Call['args']) => Promise<string> | string }> = {
  daily_report: {
    prompt:
      'Gửi báo cáo công việc CHỈ QUA EMAIL, lặp HÀNG NGÀY; muốn gửi qua Zalo, Discord, Messenger thì chọn unsupported. args: {"time":"HH:MM","tasks":"mỗi dòng một việc","to":"email","enabled":true}',
    run: dailyReport,
  },
  unsupported: {
    prompt:
      'Người dùng muốn giao việc tự động nhưng không hàm nào trên làm được (chạy một lần, theo tuần/tháng, thời hạn, GitHub, đăng bài, comment, nhắn tin...). args: {"reason":""}',
    run: (args) =>
      `Việc này app chưa tự làm được${clean(args.reason) ? `: ${clean(args.reason)}` : ''}.\nHiện giao được: gửi báo cáo công việc qua email hàng ngày.`,
  },
};

export async function planTask(text: string, previous: string, signal: AbortSignal): Promise<Call | null> {
  const answer = await askModel(
    [
      'Bạn chọn hàm cho app tự động hóa. Chỉ trả về một JSON {"name":"","args":{}}, không giải thích.',
      'Câu hỏi hay trò chuyện bình thường thì trả {"name":"chat"}. Bỏ tham số người dùng không nói, không tự bịa.',
      'Các hàm:',
      ...Object.entries(functions).map(([name, item]) => `- ${name}: ${item.prompt}`),
      previous ? `Lượt trước (để hiểu câu bổ sung):\n${previous.slice(0, 1500)}` : '',
      `Câu của người dùng:\n${text.slice(0, 4000)}`,
    ].join('\n'),
    signal,
  );
  try {
    const call = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)) as Partial<Call>;
    return call.name && Object.hasOwn(functions, call.name) ? { name: call.name, args: call.args ?? {} } : null;
  } catch {
    return null;
  }
}

/** Chạy hàm đã chọn và trả về câu trả lời cho người dùng. */
export const runCall = async (call: Call) => functions[call.name]!.run(call.args);

/** Gửi email tự động chỉ bật sau khi người dùng xác nhận. */
async function dailyReport(args: Call['args']): Promise<string> {
  const time = clean(args.time);
  const workflows = loadWorkflows();
  const workflow = workflows.find((item) => item.nodes.some((node) => node.kind === 'report')) ?? newReportWorkflow();
  const report = workflow.nodes.find((node) => node.kind === 'report')!;
  const schedule = workflow.nodes.find((node) => node.kind === 'scheduleTrigger');
  if (!schedule) return `Workflow “${workflow.name}” thiếu node Kích hoạt theo lịch.`;
  report.config = {
    ...report.config,
    ...(clean(args.tasks) && { tasks: clean(args.tasks).slice(0, 5000) }),
    ...(clean(args.to) && { to: clean(args.to).slice(0, 320) }),
  };
  if (validTime(time)) schedule.config = { ...schedule.config, when: `Hàng ngày lúc ${time.padStart(5, '0')}` };
  if (typeof args.enabled === 'boolean') workflow.enabled = args.enabled;
  const save = () => saveWorkflows([...workflows.filter((item) => item.id !== workflow.id), workflow]);
  const summary = [
    `Workflow “${workflow.name}”: ${workflow.enabled === false ? 'đang tắt' : 'đang bật'}`,
    `Giờ gửi: ${schedule.config?.when ?? 'chưa đặt'}`,
    `Gửi đến: ${report.config.to || 'chưa có'}`,
    `Công việc:\n${report.config.tasks || 'chưa có'}`,
  ].join('\n');
  const ready = reportConfig(workflow);
  if (!ready) {
    save();
    return `Đã lưu phần đã có, chưa gửi gì.\n${summary}\n\nHãy cho biết thêm email người nhận và danh sách công việc còn thiếu.`;
  }
  if (
    workflow.enabled !== false &&
    !(await confirmDialog(
      `Tự gửi email này hàng ngày?\n\n${summary}\n\nNếu giờ hôm nay đã qua, thư được gửi trong khoảng 1 phút.`,
    ))
  )
    return 'Đã hủy, chưa lưu gì.';
  save();
  return `Đã lưu. App tự gửi khi đang mở.\n${summary}`;
}
