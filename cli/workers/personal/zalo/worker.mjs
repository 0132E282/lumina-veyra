import { createInterface } from 'node:readline';
import { ZaloAdapter, diagnostic } from './dist/adapter.js';
import { startConnection } from './protocol.mjs';
import { createPhoneSync, phoneSyncErrorCode } from './phone-sync.mjs';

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
adapter.onUndo = (event) => emit({ type: 'undo', ...event });
const undoErrorCode = (error) => {
  const text = error instanceof Error ? error.message : '';
  return text === 'Undo unavailable'
    ? 'unavailable'
    : /expire|too old|time ?limit|quá/i.test(text)
      ? 'too_old'
      : 'failed';
};
adapter.onHistory = (state, count) => emit({ type: 'message_sync', state, count });
adapter.onDelivery = (event) => emit({ type: 'delivery', ...event });
const runPhoneSync = createPhoneSync();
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
// Lý do Zalo từ chối tệp (chỉ đuôi tệp, dung lượng và lỗi).
function logSendError(request, error) {
  const extension = String(request.filename).split('.').pop();
  const bytes = Math.floor((String(request.data).length * 3) / 4);
  const reason = `${error?.name} ${error?.code ?? ''} ${error?.message ?? error} ${error?.cause?.message ?? ''}`;
  diagnostic('send', `${extension} ${bytes}B group=${request.group} ${reason}`);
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
  undo(request) {
    const { requestId, threadId, group, messageId } = request;
    const epoch = sessionEpoch;
    void bounded(adapter.undo(threadId, group, messageId, request.quote), 8000)
      .then(() => {
        if (epoch === sessionEpoch) emit({ type: 'undo', requestId, threadId, group, messageId, actor: 'self' });
      })
      .catch((error) => emit({ type: 'undo_error', requestId, code: undoErrorCode(error) }));
  },
  send(request) {
    void adapter
      .send(
        request.threadId,
        request.group,
        request.text,
        typeof request.quoteId === 'string' ? request.quoteId : null,
        request.quote,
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
  sticker_suggest(request) {
    void bounded(adapter.suggestStickers(request.keyword), 8000)
      .then((items) => emit({ type: 'sticker_suggestions', keyword: request.keyword, items }))
      .catch(() => emit({ type: 'sticker_suggestions', keyword: request.keyword, items: [] }));
  },
  send_sticker(request) {
    void adapter
      .sendSticker(request.threadId, request.group, request.stickerId)
      .then((messageId) => emit({ type: 'sent', requestId: request.requestId, messageId }))
      .catch(
        (error) =>
          (logSendError(request, error), true) &&
          emit({
            type: 'send_error',
            requestId: request.requestId,
            code: sendErrorCode(error),
            message: 'Chưa xác định kết quả gửi. Kiểm tra Zalo trước khi thử lại.',
          }),
      );
  },
  send_file(request) {
    let messageIds;
    void adapter
      .sendFile(
        request.threadId,
        request.group,
        request.filename,
        Buffer.from(request.data, 'base64'),
        request.width,
        request.height,
        (request.more ?? []).map((item) => ({ ...item, data: Buffer.from(item.data, 'base64') })),
        (ids) => (messageIds = ids),
      )
      .then((messageId) => emit({ type: 'sent', requestId: request.requestId, messageId, messageIds }))
      .catch(
        (error) =>
          (logSendError(request, error), true) &&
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
    void bounded(
      adapter.groupHistory(request.threadId, (messages) => {
        if (epoch === sessionEpoch) emit({ type: 'group_history', threadId: request.threadId, messages });
      }),
      120000,
    )
      .then(() => {
        if (epoch === sessionEpoch) emit({ type: 'group_history_done', threadId: request.threadId });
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
  async phone_sync(request) {
    const epoch = sessionEpoch;
    const report = (state, count = 0, code) => {
      if (epoch === sessionEpoch) emit({ type: 'phone_sync', state, count, ...(code ? { code } : {}) });
    };
    try {
      const result = await runPhoneSync((progress) => adapter.phoneHistory(request.account, progress), report);
      if (!result) return;
      const { rows, partial } = result;
      if (epoch !== sessionEpoch) return;
      let batch = [],
        bytes = 0;
      for (const row of rows) {
        const size = Buffer.byteLength(JSON.stringify(row));
        if (batch.length >= 50 || bytes + size > 1200000) {
          emit({ type: 'phone_batch', messages: batch });
          batch = [];
          bytes = 0;
        }
        batch.push(row);
        bytes += size;
      }
      if (batch.length) emit({ type: 'phone_batch', messages: batch });
      report(partial ? 'partial' : 'done', rows.length);
    } catch (error) {
      report('error', 0, phoneSyncErrorCode(error));
    }
  },
  groups_sync(request) {
    adapter.syncMessages?.();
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
