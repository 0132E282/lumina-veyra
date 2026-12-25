const PHONE_ERRORS = new Map([
  ['The sync request was rejected on the phone', 'PHONE_REJECTED'],
  ['The sync was cancelled on the phone', 'PHONE_CANCELLED'],
  ['The phone is busy syncing with another device', 'PHONE_BUSY'],
  ['The phone does not have enough storage to sync', 'PHONE_STORAGE'],
  ['The phone is logged out', 'PHONE_LOGGED_OUT'],
  ['The sync request was not confirmed on the phone in time', 'PHONE_TIMEOUT'],
  ['The phone did not come back online in time', 'PHONE_TIMEOUT'],
  ['The phone did not answer the sync request, make sure it is online', 'PHONE_TIMEOUT'],
  ['The phone stopped sending sync data', 'PHONE_TIMEOUT'],
  ['timeout', 'PHONE_TIMEOUT'],
]);

export function phoneSyncErrorCode(error) {
  if (!(error instanceof Error)) return 'PHONE_FAILED';
  const message = error.message;
  if (message === 'This runtime cannot decompress zstd data. Use Node.js >= 22.15 or install the `fzstd` package.') return 'PHONE_RUNTIME';
  if (message === 'The phone did not send the keys to decrypt the sync data' || message.startsWith('Malformed sync data:')) return 'PHONE_DATA';
  if (/^Failed to download sync data: [0-9]{3}$/.test(message) || (error instanceof TypeError && message === 'fetch failed')) return 'PHONE_DOWNLOAD';
  if (message.startsWith('Zalo refused the sync request:')) return 'PHONE_PROVIDER';
  return PHONE_ERRORS.get(message) ?? 'PHONE_FAILED';
}

export function createPhoneSync(timeoutMs = 300000) {
  let busy = false;
  return async (sync, report) => {
    if (busy) {
      report('error', 0, 'PHONE_BUSY');
      return;
    }
    busy = true;
    let expired = false;
    let timer;
    const task = Promise.resolve().then(() => sync((state, count) => {
      if (!expired) report(state, count);
    }));
    void task.then(() => { busy = false; }, () => { busy = false; });
    try {
      report('preparing', 0);
      return await Promise.race([
        task,
        new Promise((_, reject) => {
          timer = setTimeout(() => { expired = true; reject(new Error('timeout')); }, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}
