import { createStore } from '@/store/createStore';
import { invoke, isTauri } from '@tauri-apps/api/core';

export type ProviderId = 'claude' | 'codex' | 'anthropic' | 'openai' | 'google';

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  installed: boolean;
  version: string | null;
  /** Claude Code / Codex: đã đăng nhập chưa; null nếu không xác định. */
  loggedIn: boolean | null;
  account?: { email: string | null; plan: string | null } | null;
}

export interface ModelOption {
  /** Giá trị lưu và gửi đi: "anthropic:<model>" hoặc "openai:<model>". */
  id: string;
  provider: ProviderId;
  /** Tên model gửi cho nhà cung cấp. */
  model: string;
  label: string;
  hint: string;
}

/** Model chạy qua CLI chính chủ, dùng gói Claude / ChatGPT bạn đã đăng ký (không tính thêm tiền API). */
export const CLI_OPTIONS: ModelOption[] = [
  { id: 'claude:sonnet', provider: 'claude', model: 'sonnet', label: 'Claude Sonnet', hint: 'Gói Claude của bạn' },
  { id: 'claude:opus', provider: 'claude', model: 'opus', label: 'Claude Opus', hint: 'Gói Claude của bạn' },
  { id: 'claude:haiku', provider: 'claude', model: 'haiku', label: 'Claude Haiku', hint: 'Gói Claude của bạn' },
  { id: 'codex', provider: 'codex', model: '', label: 'ChatGPT (mặc định)', hint: 'Gói ChatGPT của bạn' },
  {
    id: 'codex:gpt-6.3-astra',
    provider: 'codex',
    model: 'gpt-6.3-astra',
    label: 'GPT-6.3 Astra',
    hint: 'Gói ChatGPT của bạn',
  },
  {
    id: 'codex:gpt-6.2-astra',
    provider: 'codex',
    model: 'gpt-6.2-astra',
    label: 'GPT-6.2 Astra',
    hint: 'Gói ChatGPT của bạn',
  },
  {
    id: 'codex:gpt-6.2-sol',
    provider: 'codex',
    model: 'gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    hint: 'Gói ChatGPT của bạn',
  },
  {
    id: 'codex:gpt-6.1-terra',
    provider: 'codex',
    model: 'gpt-6.1-terra',
    label: 'GPT-6.1 Terra',
    hint: 'Gói ChatGPT của bạn',
  },
  {
    id: 'codex:gpt-6.1-sol',
    provider: 'codex',
    model: 'gpt-6.1-sol',
    label: 'GPT-6.1 Sol',
    hint: 'Gói ChatGPT của bạn',
  },
  { id: 'codex:gpt-6-luna', provider: 'codex', model: 'gpt-6-luna', label: 'GPT-6 Luna', hint: 'Gói ChatGPT của bạn' },
];

export interface ChatPoll {
  status: 'running' | 'done' | 'error' | 'cancelled';
  phase: 'starting' | 'thinking' | 'writing' | 'finished';
  text: string;
  error: string | null;
  activity: string | null;
  elapsedMs: number;
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh';
export const EFFORT_LEVELS: { id: Effort; label: string; hint: string }[] = [
  { id: 'low', label: 'Thấp', hint: 'Trả lời nhanh, ít suy nghĩ' },
  { id: 'medium', label: 'Trung bình', hint: 'Cân bằng tốc độ và chất lượng' },
  { id: 'high', label: 'Cao', hint: 'Suy nghĩ kỹ, chậm hơn' },
  { id: 'xhigh', label: 'Rất cao', hint: 'Suy nghĩ sâu nhất, rất chậm' },
];

const MODEL_KEY = 'lumina.aiModel';
const EFFORT_KEY = 'lumina.aiEffort';

interface AiState {
  requests: Record<string, number>;
  providers: ProviderStatus[];
  openaiModels: string[];
  anthropicModels: { id: string; name: string }[];
  keyIds: Record<string, string[]>;
  secretSources: Record<string, string | null>;
  loggingIn: ProviderId | null;
  checked: boolean;
  checking: boolean;
  /** Lý do không kiểm tra được (ví dụ đang chạy trên trình duyệt, không phải app desktop). */
  error: string | null;
  model: string | null;
  effort: Effort;
  connectOpen: boolean;
}

function loadModel(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}

function loadEffort(): Effort {
  try {
    const value = localStorage.getItem(EFFORT_KEY);
    if (value === 'low' || value === 'medium' || value === 'high' || value === 'xhigh') return value;
  } catch {
    /* bỏ qua */
  }
  return 'medium';
}

export function selectEffort(effort: Effort) {
  try {
    localStorage.setItem(EFFORT_KEY, effort);
  } catch {
    /* bỏ qua */
  }
  setState({ effort });
}

const aiStore = createStore<AiState>('ai', {
  requests: {},
  providers: [],
  openaiModels: [],
  anthropicModels: [],
  keyIds: {},
  secretSources: {},
  loggingIn: null,
  checked: false,
  checking: false,
  error: null,
  model: loadModel(),
  effort: loadEffort(),
  connectOpen: false,
});

function setState(next: Partial<AiState>) {
  aiStore.patch(next);
}

export function providerUsable(providers: ProviderStatus[], id: ProviderId): boolean {
  return providers.some((item) => item.id === id && item.installed && item.loggedIn !== false);
}

/** Model chọn được: lấy từ chính key của bạn ở Claude (Anthropic) và ChatGPT (OpenAI). */
export function allModelOptions(
  anthropicModels: { id: string; name: string }[],
  openaiModels: string[],
): ModelOption[] {
  return [
    ...CLI_OPTIONS,
    ...anthropicModels.map((model): ModelOption => ({
      id: `anthropic:${model.id}`,
      provider: 'anthropic',
      model: model.id,
      label: model.name,
      hint: 'API key · tính phí theo lượt',
    })),
    ...openaiModels.map((slug): ModelOption => ({
      id: `openai:${slug}`,
      provider: 'openai',
      model: slug,
      label: slug,
      hint: 'API key · tính phí theo lượt',
    })),
  ];
}

function pickDefaultModel(providers: ProviderStatus[], options: ModelOption[], current: string | null): string | null {
  const usable = options.filter((option) => providerUsable(providers, option.provider));
  if (current && usable.some((option) => option.id === current)) return current;
  return (
    (
      usable.find((option) => option.id === 'claude:sonnet') ??
      usable.find((option) => /sonnet/i.test(option.id)) ??
      usable[0]
    )?.id ?? null
  );
}

let browserGoogleKey = '';
let browserSession = '';
export function googleSessionId() {
  return browserSession;
}
export function getBrowserGoogleKey(): string {
  return browserGoogleKey;
}

export async function refreshProviders(): Promise<void> {
  if (!isTauri()) {
    setState({
      providers: [{ id: 'google', label: 'Google', installed: !!browserGoogleKey, version: null, loggedIn: null }],
      secretSources: { GEMINI_API_KEY: browserGoogleKey ? 'session' : null },
      checked: true,
      checking: false,
      error: null,
    });
    return;
  }
  if (aiStore.get().checking) return;
  setState({ checking: true });
  try {
    const providers = await invoke<ProviderStatus[]>('ai_cli_detect');
    const secrets = await invoke<{ name: string; source: string | null; storedIds?: string[] }[]>('secret_status');
    const keyIds = Object.fromEntries(secrets.map((item) => [item.name, item.storedIds ?? []]));
    const secretSources = Object.fromEntries(secrets.map((item) => [item.name, item.source]));
    let openaiModels: string[] = [];
    let anthropicModels: { id: string; name: string }[] = [];
    let error: string | null = null;
    if (providers.some((item) => item.id === 'openai' && item.installed)) {
      try {
        openaiModels = await invoke<string[]>('ai_openai_models');
      } catch (reason) {
        error = typeof reason === 'string' ? reason : null;
      }
    }
    if (providers.some((item) => item.id === 'anthropic' && item.installed)) {
      try {
        anthropicModels = await invoke<{ id: string; name: string }[]>('ai_anthropic_models');
      } catch (reason) {
        error = typeof reason === 'string' ? reason : error;
      }
    }
    const model = pickDefaultModel(providers, allModelOptions(anthropicModels, openaiModels), aiStore.get().model);
    setState({
      providers,
      openaiModels,
      anthropicModels,
      keyIds,
      secretSources,
      checked: true,
      checking: false,
      error,
      model,
    });
  } catch {
    setState({
      providers: [],
      checked: true,
      checking: false,
      error: 'Kết nối AI chỉ chạy trong app desktop, không chạy trên trình duyệt.',
      model: null,
    });
  }
}

export const SECRET_NAMES: Partial<Record<ProviderId, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
};

export async function saveKey(id: ProviderId, value: string): Promise<string | null> {
  if (!isTauri()) {
    if (id !== 'google') return 'Trên web chỉ hỗ trợ key Google.';
    if (!value.trim() || /\s/.test(value.trim())) return 'Chỉ nhập API key, không nhập lệnh curl.';
    browserGoogleKey = value.trim();
    browserSession = crypto.randomUUID();
    await refreshProviders();
    return null;
  }
  try {
    await invoke('secret_set', { name: SECRET_NAMES[id] ?? '', value });
    await refreshProviders();
    return null;
  } catch (reason) {
    return typeof reason === 'string'
      ? reason
      : 'Không lưu được key. Hãy kiểm tra quyền truy cập kho khóa của hệ điều hành và thử lại.';
  }
}

export async function clearKey(id: ProviderId): Promise<void> {
  if (!isTauri()) {
    if (id === 'google') {
      browserGoogleKey = '';
      browserSession = '';
    }
    await refreshProviders();
    return;
  }
  try {
    await invoke('secret_clear', { name: SECRET_NAMES[id] ?? '' });
  } catch {
    /* bỏ qua */
  }
  await refreshProviders();
}

export function secretSource(sources: Record<string, string | null>, id: ProviderId): string | null {
  return sources[SECRET_NAMES[id] ?? ''] ?? null;
}

export function selectModel(id: string) {
  try {
    localStorage.setItem(MODEL_KEY, id);
  } catch {
    /* bỏ qua */
  }
  setState({ model: id });
}

/** Trạng thái AI hiện tại cho code ngoài React (không đăng ký theo dõi). */
export function getAiState(): AiState {
  return aiStore.get();
}
export function useAi(): AiState {
  return aiStore.use();
}

/** Biểu tượng thương hiệu của nhà cung cấp model (Claude, OpenAI/ChatGPT, Gemini). */
export function providerIcon(provider: ProviderId): string {
  return provider === 'claude' || provider === 'anthropic'
    ? '/brand-icons/claude.svg'
    : provider === 'google'
      ? '/brand-icons/googlegemini.svg'
      : '/brand-icons/openai.svg';
}

export function modelOption(id: string | null): ModelOption | undefined {
  if (!id) return undefined;
  const cli = CLI_OPTIONS.find((option) => option.id === id);
  if (cli) return cli;
  const [prefix, ...rest] = id.split(':');
  const model = rest.join(':');
  if (!model) return undefined;
  if (prefix === 'anthropic')
    return {
      id,
      provider: 'anthropic',
      model,
      label: aiStore.get().anthropicModels.find((item) => item.id === model)?.name ?? model,
      hint: 'API key',
    };
  if (prefix === 'openai') return { id, provider: 'openai', model, label: model, hint: 'API key' };
  return undefined;
}

export function isModelReady(providers: ProviderStatus[], option: ModelOption | undefined): boolean {
  return !!option && providerUsable(providers, option.provider);
}

export function sessionKey(id: ProviderId) {
  return id + ':' + (aiStore.get().providers.find((item) => item.id === id)?.account?.email ?? '');
}

/** CLI nhận được ứng dụng cho Agent (MCP). Đã kiểm chứng cờ `--mcp-config` của Claude Code; Codex/Gemini chưa hỗ trợ. */
export const MCP_PROVIDERS: ProviderId[] = ['claude'];
export function supportsAgentApps(provider: ProviderId): boolean {
  return MCP_PROVIDERS.includes(provider);
}

/** `useApps`: chỉ khung Agent bật; các lời gọi AI nền (gợi ý trả lời, tóm tắt...) không bao giờ gắn ứng dụng ngoài. */
/** Chỉ ChatGPT (Codex) nhận ảnh đính kèm; các model khác chỉ đọc chữ. */
export const supportsImages = (provider: ProviderId) => provider === 'codex';
export async function startChat(
  requestId: string,
  option: ModelOption,
  effort: Effort,
  prompt: string,
  useApps = false,
  images: string[] = [],
): Promise<void> {
  const key = sessionKey(option.provider);
  await invoke('ai_cli_start', {
    requestId,
    provider: option.provider,
    model: option.model,
    effort,
    prompt,
    useApps: useApps && supportsAgentApps(option.provider),
    images: images.length ? images : null,
  });
  setState({ requests: { ...aiStore.get().requests, [key]: (aiStore.get().requests[key] ?? 0) + 1 } });
}
export function pollChat(requestId: string): Promise<ChatPoll> {
  return invoke<ChatPoll>('ai_cli_poll', { requestId });
}
export function cancelChat(requestId: string): Promise<void> {
  return invoke('ai_cli_cancel', { requestId });
}

export function openConnectDialog() {
  setState({ connectOpen: true });
  void refreshProviders();
}
export function closeConnectDialog() {
  setState({ connectOpen: false });
}

/** Mở đăng nhập (trình duyệt) cho Claude Code hoặc Codex, rồi kiểm tra lại cho tới khi xong hoặc hết 5 phút. */
export async function loginProvider(id: ProviderId): Promise<void> {
  if (aiStore.get().loggingIn) return;
  setState({ loggingIn: id, error: null });
  try {
    await invoke('ai_cli_login', { provider: id });
    const deadline = Date.now() + 5 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      setState({ checking: false });
      await refreshProviders();
      if (aiStore.get().providers.some((item) => item.id === id && item.loggedIn === true)) break;
    }
  } catch (error) {
    setState({ error: typeof error === 'string' ? error : 'Không mở được màn hình đăng nhập.' });
  } finally {
    setState({ loggingIn: null });
  }
}
