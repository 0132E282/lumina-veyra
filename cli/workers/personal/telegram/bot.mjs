
// The CLI reads configs/*.toml and hands this value to the worker it starts.
const botApi = JSON.parse(process.env.LUMINA_WORKER_CONFIG).telegramBotApi;

// No request is made until the host explicitly connects this bot.
export class TelegramBot {
  constructor(fetchImpl = fetch) {
    this.fetch = fetchImpl;
    this.token = null;
    this.offset = 0;
    this.chats = new Map();
    this.generation = 0;
  }
  async request(method, body = {}) {
    if (!this.token) throw new Error('NOT_CONNECTED');
    let result;
    try {
      const response = await this.fetch(`${botApi}${this.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
      result = await response.json();
      if (!response.ok || result?.ok !== true) throw new Error('PROVIDER_ERROR');
    } catch {
      throw new Error('PROVIDER_ERROR');
    }
    return result.result;
  }
  async connect(token) {
    if (typeof token !== 'string' || !/^\d{1,20}:[A-Za-z0-9_-]{20,200}$/.test(token)) throw new Error('INVALID_TOKEN');
    const generation = ++this.generation;
    this.token = token;
    try {
      const me = await this.request('getMe');
      if (generation !== this.generation) throw new Error('CANCELLED');
      if (!Number.isSafeInteger(me?.id) || !me.is_bot) throw new Error('INVALID_BOT');
      return { account: String(me.id), name: me.first_name || me.username || 'Telegram bot' };
    } catch {
      if (generation === this.generation) this.token = null;
      throw new Error('LOGIN_FAILED');
    }
  }
  async updates() {
    const updates = await this.request('getUpdates', {
      offset: this.offset,
      timeout: 0,
      allowed_updates: ['message', 'channel_post'],
    });
    if (!Array.isArray(updates)) throw new Error('PROVIDER_ERROR');
    const result = [];
    for (const update of updates) {
      if (!Number.isSafeInteger(update.update_id)) continue;
      this.offset = Math.max(this.offset, update.update_id + 1);
      const m = update.message || update.channel_post;
      if (!Number.isSafeInteger(m?.chat?.id) || !Number.isSafeInteger(m?.message_id)) continue;
      const text =
        typeof m.text === 'string'
          ? m.text
          : (typeof m.caption === 'string' && m.caption ? m.caption + '\n' : '') +
            '[Nội dung đính kèm chưa được hỗ trợ]';
      const id = String(m.chat.id),
        name =
          m.chat.title ||
          [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') ||
          m.chat.username ||
          'Telegram';
      this.chats.set(id, {
        id,
        name,
        group: m.chat.type !== 'private',
        preview: text,
        timestamp: Number(m.date || 0) * 1000,
      });
      result.push({
        threadId: id,
        id: String(m.message_id),
        text,
        timestamp: String(Number(m.date || 0) * 1000),
        self: false,
        sender: m.from?.first_name || m.sender_chat?.title || name,
      });
    }
    return result;
  }
  async send(id, text) {
    if (!this.chats.has(id)) throw new Error('UNKNOWN_THREAD');
    if (typeof text !== 'string' || !text.trim() || text.length > 4096) throw new Error('INVALID_MESSAGE');
    const result = await this.request('sendMessage', { chat_id: id, text });
    if (!Number.isSafeInteger(result?.message_id)) throw new Error('SEND_UNCONFIRMED');
    return { id: String(result.message_id) };
  }
  disconnect() {
    this.generation++;
    this.token = null;
    this.offset = 0;
    this.chats.clear();
  }
}
