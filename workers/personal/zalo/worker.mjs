import { createInterface } from 'node:readline';
import { ZaloAdapter } from './dist/adapter.js';
import { startConnection } from './protocol.mjs';

// Provider diagnostics may contain credentials. Keep stdout exclusively for the protocol.
console.log = console.info = console.warn = console.error = () => {};
let sessionEpoch = 0;
const emit = (event) => {
  if (event.type === 'disconnected' || event.type === 'error') sessionEpoch += 1;
  process.stdout.write(JSON.stringify(event) + '\n');
};
const adapter = new ZaloAdapter();
// Mã lỗi gửi không chứa dữ liệu nhạy cảm, chỉ để giao diện nói rõ lý do khi biết.
const sendErrorCode = (error) => {
  const text = error instanceof Error ? error.message : '';
  return text === 'Zalo session unavailable'
    ? 'SESSION'
    : text === 'Voice unavailable'
      ? 'VOICE'
      : text === 'Quoted message unavailable'
        ? 'QUOTE'
        : text === 'Remote result unknown'
          ? 'UNKNOWN'
          : 'FAILED';
};
adapter.onReaction = (event) => emit({ type: 'reaction', ...event });
adapter.onDelivery = (event) => emit({ type: 'delivery', ...event });
let cancelConnection = () => {};
function bounded(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
// Mỗi lệnh từ ứng dụng (một dòng JSON trên stdin) có một hàm xử lý riêng; lệnh lạ bị bỏ qua.
const ACTIONS = {
  connect(request) {
    cancelConnection = startConnection(adapter, emit, (event) =>
      process.stdout.write(JSON.stringify(event) + '\n', () => process.exit(1)),
    );
  },
  restore(request) {
    cancelConnection = startConnection(
      adapter,
      emit,
      (event) => process.stdout.write(JSON.stringify(event) + '\n', () => process.exit(1)),
      30000,
      30000,
      {
        credentials: request.credentials,
        accountId: request.accountId,
        skipGroups: request.skipGroups === true,
      },
    );
  },
  typing(request) {
    void adapter.typing(request.threadId, request.group).catch(() => {});
  },
  react(request) {
    const { requestId, threadId, group, messageId, emoji } = request;
    const epoch = sessionEpoch;
    void bounded(adapter.react(threadId, group, messageId, emoji, request.quote), 8000)
      .then(() => {
        if (epoch === sessionEpoch)
          emit({ type: 'reaction', requestId, threadId, group, messageId, emoji, actor: 'self' });
      })
      .catch(() => emit({ type: 'reaction_error', requestId }));
  },
  send(request) {
    void adapter
      .send(
        request.threadId,
        request.group,
        request.text,
        typeof request.quoteId === 'string' ? request.quoteId : undefined,
        request.quote ?? undefined,
      )
      .then((messageId) => emit({ type: 'sent', requestId: request.requestId, messageId }))
      .catch((error) =>
        emit({
          type: 'send_error',
          requestId: request.requestId,
          code: sendErrorCode(error),
          message: 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.',
        }),
      );
  },
  send_file(request) {
    void adapter
      .sendFile(
        request.threadId,
        request.group,
        request.filename,
        Buffer.from(request.data, 'base64'),
        request.width,
        request.height,
      )
      .then((messageId) => emit({ type: 'sent', requestId: request.requestId, messageId }))
      .catch((error) =>
        emit({
          type: 'send_error',
          requestId: request.requestId,
          code: sendErrorCode(error),
          message: 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.',
        }),
      );
  },
  group_history(request) {
    const epoch = sessionEpoch;
    void bounded(adapter.groupHistory(request.threadId), 20000)
      .then((messages) => {
        if (epoch === sessionEpoch) emit({ type: 'group_history', threadId: request.threadId, messages });
      })
      .catch(() => {
        if (epoch === sessionEpoch) emit({ type: 'group_history_error', threadId: request.threadId });
      });
  },
  verify_direct(request) {
    const epoch = sessionEpoch;
    void bounded(adapter.verifyDirect(request.threadId), 10000)
      .then((profile) => {
        if (epoch === sessionEpoch) {
          emit({ type: 'direct_verified', threadId: request.threadId });
          emit({ type: 'thread_profiles', profiles: [profile] });
        }
      })
      .catch((error) => {
        if (epoch === sessionEpoch) {
          const codes = [
            'DIRECT_REQUEST',
            'DIRECT_SESSION',
            'DIRECT_FORMAT',
            'DIRECT_IDENTITY',
            'DIRECT_INCOMPLETE',
            'DIRECT_UNAVAILABLE',
            'DIRECT_BLOCKED',
          ];
          const code = codes.includes(error?.code)
            ? error.code
            : error?.message === 'timeout'
              ? 'DIRECT_TIMEOUT'
              : 'DIRECT_REQUEST';
          emit({ type: 'direct_verify_error', threadId: request.threadId, code });
        }
      });
  },
  groups_sync(request) {
    cancelConnection.syncGroups?.();
  },
  disconnect(request) {
    cancelConnection();
    adapter.disconnect();
    emit({ type: 'disconnected' });
  },
};
input.on('line', (line) => {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return;
  }
  if (Object.hasOwn(ACTIONS, request.action)) ACTIONS[request.action](request);
});
input.on('close', () => {
  cancelConnection();
  adapter.disconnect();
  process.exit(0);
});
