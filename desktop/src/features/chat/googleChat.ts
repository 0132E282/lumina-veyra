import { appConfig } from '../../shared/config.ts';
export async function googleChat(key: string, text: string, signal: AbortSignal) {
  const response = await fetch(appConfig.urls.googleInteractions, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ model: 'gemini-3.8-flash', input: text }),
  });
  if (!response.ok)
    throw new Error(`Google từ chối yêu cầu (HTTP ${response.status}). Kiểm tra key và thanh toán API.`);
  const result = (await response.json()) as {
    steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  };
  const answer =
    result.steps
      ?.flatMap((step) => (step.type === 'model_output' ? (step.content ?? []) : []))
      .filter((item) => item.type === 'text')
      .map((item) => item.text ?? '')
      .join('\n') ?? '';
  if (!answer.trim()) throw new Error('Google không trả lời nội dung.');
  return answer;
}
