// The host owns credentials and session persistence; this adapter never writes or logs them.
export class PersonalTelegram {
  constructor({ createClient, createSession }) {
    this.createClient = createClient;
    this.createSession = createSession;
    this.client = null;
    this.peers = new Map();
  }
  async connect({ apiId, apiHash, session = '', phone, requestCode, requestPassword }) {
    if (!Number.isSafeInteger(apiId) || apiId <= 0 || !/^[a-f\d]{32}$/i.test(apiHash) || typeof session !== 'string')
      throw new Error('INVALID_CREDENTIALS');
    if (this.client) throw new Error('ALREADY_CONNECTED');
    const client = this.createClient(this.createSession(session), apiId, apiHash);
    this.client = client;
    try {
      await client.start({
        phoneNumber: async () => phone,
        phoneCode: requestCode,
        password: requestPassword,
        onError: () => true,
      });
      const me = await client.getMe();
      if (this.client !== client) throw new Error('CANCELLED');
      if (!me?.id) throw new Error('ACCOUNT_UNAVAILABLE');
      return {
        account: String(me.id),
        name: [me.firstName, me.lastName].filter(Boolean).join(' ') || me.username || 'Telegram',
        session: client.session.save(),
      };
    } catch {
      if (this.client === client) this.client = null;
      await client.disconnect().catch(() => {});
      throw new Error('LOGIN_FAILED');
    }
  }
  async dialogs() {
    if (!this.client) throw new Error('NOT_CONNECTED');
    const rows = await this.client.getDialogs({ limit: 100 });
    const peers = new Map();
    const result = [];
    for (const row of rows) {
      if (!row.id || !row.inputEntity) continue;
      const id = String(row.id);
      peers.set(id, row.inputEntity);
      result.push({
        id,
        name: row.title || row.name || 'Telegram',
        group: !!row.isGroup,
        unread: !!row.unreadCount,
        preview: row.message?.message || '',
        timestamp: Number(row.date || 0) * 1000,
      });
    }
    this.peers = peers;
    return result;
  }
  peer(id) {
    const peer = this.peers.get(id);
    if (!this.client || !peer) throw new Error('UNKNOWN_THREAD');
    return peer;
  }
  async messages(id) {
    const peer = this.peer(id);
    const messages = await this.client.getMessages(peer, { limit: 100 });
    return messages
      .filter((m) => m?.id && typeof m.message === 'string')
      .map((m) => ({
        id: String(m.id),
        text: m.message || (m.media ? '[Nội dung đính kèm chưa được hỗ trợ]' : ''),
        timestamp: String(Number(m.date || 0) * 1000),
        self: !!m.out,
        sender: m.out ? 'Bạn' : m.sender?.firstName || m.sender?.title || 'Telegram',
      }))
      .reverse();
  }
  async send(id, text) {
    const peer = this.peer(id);
    if (typeof text !== 'string' || !text.trim() || text.length > 4096) throw new Error('INVALID_MESSAGE');
    const sent = await this.client.sendMessage(peer, { message: text, parseMode: false });
    if (!sent?.id) throw new Error('SEND_UNCONFIRMED');
    return { id: String(sent.id) };
  }
  async disconnect() {
    const client = this.client;
    this.client = null;
    this.peers.clear();
    if (client) await client.disconnect();
  }
}
