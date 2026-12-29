// Điểm vào chung khi cần câu chữ gửi cho AI: app desktop chỉ gửi loại việc và dữ liệu, Lumina CLI dựng prompt
// (cli/src/services/prompts). Chế độ trình duyệt không có CLI nên dùng bản dự phòng trong `browser.ts`.
import { requestLuminaCli } from '@/shared/luminaCli';
import { buildBrowserPrompt, type PromptSpec } from '@/prompts/browser';
import { isTauri } from '@tauri-apps/api/core';

export type { PromptSpec, ReplyRequest, ToneKey } from '@/prompts/browser';

export async function buildPrompt(spec: PromptSpec): Promise<string> {
  if (!isTauri()) return buildBrowserPrompt(spec);
  const prompt = await requestLuminaCli('ai_prompt_build', spec);
  if (typeof prompt !== 'string') throw new Error('Lumina CLI trả prompt không hợp lệ.');
  return prompt;
}
