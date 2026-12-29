/** The list can prefix background rows with an account; permissions use the provider thread ID. */
export function zaloPermissionThread(thread?: { threadId: string; group: boolean } | null) {
  if (!thread || typeof thread.group !== 'boolean' || !/^\d{1,128}$/.test(thread.threadId)) return null;
  return `${thread.group ? 'group' : 'user'}:${thread.threadId}`;
}

/** Validate the scope before any automatic send or conversation override. */
export function exactThreadScope(account: string, thread: string, scope: string): boolean {
  return !!account && !!thread && scope === JSON.stringify([account, thread]);
}
export function supportedZaloThread(account: string, thread: string, scope: string): boolean {
  return (
    exactThreadScope(account, thread, scope) &&
    /^zalo:\d{1,128}$/.test(account) &&
    /^(?:user|group):\d{1,128}$/.test(thread)
  );
}

/** A conversation override exists only after its scoped write selection is saved. */
export function threadGrant(store: Pick<Storage, 'getItem'>, scope: string | null = null): boolean {
  if (!scope) return false;
  try {
    const pair: unknown = JSON.parse(scope);
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      typeof pair[0] !== 'string' ||
      !/^zalo:\d{1,128}$/.test(pair[0]) ||
      typeof pair[1] !== 'string' ||
      !/^(?:user|group):\d{1,128}$/.test(pair[1])
    )
      return false;
    const value = JSON.parse(store.getItem('veyra.chat.ai.v1.' + scope) ?? 'null');
    return (
      !!value &&
      value.confirmedThread === true &&
      value.inherited !== true &&
      value.auto === true &&
      value.paused !== true &&
      typeof value.model === 'string' &&
      !!value.model
    );
  } catch {
    return false;
  }
}

type ZaloScope = { account: string; threadId: string; group: boolean };
function parseZaloScope(scope: string): ZaloScope | null {
  try {
    const [account, thread] = JSON.parse(scope) as string[];
    const a = /^zalo:(\d{1,128})$/.exec(account ?? '');
    const t = /^(user|group):(\d{1,128})$/.exec(thread ?? '');
    if (!a || !t || scope !== JSON.stringify([account, thread])) return null;
    return { account: a[1]!, threadId: t[2]!, group: t[1] === 'group' };
  } catch {
    return null;
  }
}

export function zaloThreadGrants(
  keys: string[],
  store: Pick<Storage, 'getItem'>,
  availableModel: (id: string) => boolean,
  accountMayWrite: (account: string) => boolean = () => false,
) {
  const prefix = 'veyra.chat.ai.v1.';
  return keys.flatMap((key) => {
    if (!key.startsWith(prefix)) return [];
    const scope = key.slice(prefix.length);
    const target = parseZaloScope(scope);
    if (!target) return [];
    try {
      if (store.getItem('lumina.thread.readonly.v1.' + scope) === '1') return [];
      const config = JSON.parse(store.getItem(key) ?? 'null');
      if (
        !config ||
        config.inherited === true ||
        config.auto !== true ||
        config.paused === true ||
        typeof config.model !== 'string' ||
        !availableModel(config.model)
      )
        return [];
      if (!threadGrant(store, scope) && !accountMayWrite(target.account)) return [];
      return [target];
    } catch {
      return [];
    }
  });
}

/** Explicitly read-only, off, paused or invalid scopes override account-wide permission. */
export function zaloThreadDenials(
  keys: string[],
  store: Pick<Storage, 'getItem'>,
  availableModel: (id: string) => boolean,
): ZaloScope[] {
  const configPrefix = 'veyra.chat.ai.v1.';
  const blockPrefix = 'lumina.thread.readonly.v1.';
  const candidates = new Set(
    keys.flatMap((key) =>
      key.startsWith(configPrefix)
        ? [key.slice(configPrefix.length)]
        : key.startsWith(blockPrefix)
          ? [key.slice(blockPrefix.length)]
          : [],
    ),
  );
  return [...candidates].flatMap((scope) => {
    const target = parseZaloScope(scope);
    if (!target) return [];
    try {
      if (store.getItem(blockPrefix + scope) === '1') return [target];
      const raw = store.getItem(configPrefix + scope);
      if (raw === null) return [];
      return deniesThread(JSON.parse(raw), availableModel) ? [target] : [];
    } catch {
      return [target];
    }
  });
}

function deniesThread(config: unknown, availableModel: (id: string) => boolean) {
  if (config === null) return false;
  if (typeof config !== 'object' || Array.isArray(config)) return true;
  const inherited =
    !('paused' in config && config.paused) &&
    (('inherited' in config && config.inherited === true) || (!('model' in config) && !('auto' in config)));
  if (inherited) return false;
  return (
    ('paused' in config && config.paused === true) ||
    !('auto' in config && config.auto === true) ||
    !('model' in config && typeof config.model === 'string' && availableModel(config.model))
  );
}
