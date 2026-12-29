// One deadline covers QR creation, scanning and confirmation. The provider can expire it sooner.
export function startConnection(adapter, emit, terminate, timeoutMs = 240000, groupTimeoutMs = 30000, restore = null) {
  let finished = false;
  let connected = false;
  let pendingProfileEvent = null;
  const pendingThreadProfiles = [];
  const pendingMessages = [];
  let groupTimer;
  let groupSequence = 0;
  let groupBusy = false;
  function syncGroups() {
    if (!connected || finished || groupBusy || typeof adapter.listGroups !== 'function') return;
    groupBusy = true;
    const sequence = ++groupSequence;
    const active = () => !finished && groupBusy && groupSequence === sequence;
    emit({ type: 'groups_loading' });
    const timeout = new Promise((_, reject) => {
      groupTimer = setTimeout(
        () => reject(Object.assign(new Error('timeout'), { code: 'group_timeout' })),
        groupTimeoutMs,
      );
    });
    void Promise.race([
      adapter.listGroups(
        (result) => {
          if (active()) emit({ type: 'groups', ...result, complete: false });
        },
        active,
        (profiles) => {
          if (active()) emit({ type: 'thread_profiles', profiles });
        },
      ),
      timeout,
    ])
      .then((result) => {
        if (active()) emit({ type: 'groups', ...result, complete: true });
      })
      .catch((error) => {
        if (active())
          emit({
            type: 'groups_error',
            code: ['group_timeout', 'group_response_invalid', 'group_request_failed'].includes(error?.code)
              ? error.code
              : 'group_request_failed',
          });
      })
      .finally(() => {
        if (groupSequence === sequence) {
          clearTimeout(groupTimer);
          groupBusy = false;
        }
      });
  }
  const deadline = Date.now() + timeoutMs;
  const timer = setTimeout(() => {
    if (finished) return;
    finished = true;
    adapter.disconnect();
    terminate({
      type: 'error',
      code: restore ? 'restore_failed' : 'timeout',
      message: restore
        ? 'Không thể khôi phục phiên. Kiểm tra mạng hoặc kết nối lại bằng mã QR.'
        : 'Phiên kết nối đã hết 4 phút. Hãy thử lại.',
    });
  }, timeoutMs);
  emit({ type: 'login', kind: restore ? 'restoring' : 'started', deadline });
  const onEvent = (event) => {
    if (finished) return;
    if (event.kind === 'expired' || event.kind === 'declined') {
      finished = true;
      clearTimeout(timer);
      adapter.disconnect();
      terminate({
        type: 'error',
        message:
          event.kind === 'expired' ? 'Mã QR đã hết hạn. Hãy thử lại.' : 'Yêu cầu kết nối đã bị từ chối. Hãy thử lại.',
      });
      return;
    }
    emit({ type: 'login', ...event });
  };
  const onMessage = (message) => {
    if (!finished) {
      if (connected) emit({ type: 'message', message });
      else if (pendingMessages.length < 100) pendingMessages.push(message);
    }
  };
  const onDisconnected = () => {
    if (!finished) {
      finished = true;
      clearTimeout(timer);
      clearTimeout(groupTimer);
      emit({ type: 'disconnected' });
    }
  };
  const onProfile = (profile) => {
    if (!finished) {
      if (connected) emit({ type: 'profile', profile });
      else pendingProfileEvent = { type: 'profile', profile };
    }
  };
  const onThreadProfiles = (profiles) => {
    if (!finished) {
      if (connected) emit({ type: 'thread_profiles', profiles });
      else if (pendingThreadProfiles.length < 100)
        pendingThreadProfiles.push(...profiles.slice(0, 100 - pendingThreadProfiles.length));
    }
  };
  const flushPendingEvents = () => {
    for (const message of pendingMessages) emit({ type: 'message', message });
    pendingMessages.length = 0;
    if (pendingProfileEvent) emit(pendingProfileEvent);
    if (pendingThreadProfiles.length) emit({ type: 'thread_profiles', profiles: pendingThreadProfiles.splice(0) });
  };
  const syncFriends = () => {
    if (typeof adapter.listFriends === 'function') {
      let friendsTimer;
      const expired = new Promise((_, reject) => {
        friendsTimer = setTimeout(() => reject(new Error('timeout')), groupTimeoutMs);
      });
      void Promise.race([adapter.listFriends(), expired])
        .then((ids) => {
          if (finished) return;
          emit({ type: 'friends', ids });
          if (typeof adapter.friendNames === 'function') emit({ type: 'friend_names', names: adapter.friendNames() });
        })
        .catch(() => {
          if (!finished) emit({ type: 'friends_error' });
        })
        .finally(() => clearTimeout(friendsTimer));
    }
  };
  const connecting = restore
    ? adapter.restore(restore.credentials, restore.accountId, onMessage, onDisconnected, onProfile, onThreadProfiles)
    : adapter.connect(onEvent, onMessage, onDisconnected, onProfile, onThreadProfiles);
  void connecting
    .then((result) => {
      if (finished) return;
      clearTimeout(timer);
      connected = true;
      const accountId = typeof result === 'string' ? result : result?.accountId;
      const credentials = typeof result === 'object' && result ? result.credentials : null;
      emit({ type: 'connected', accountId, credentials });
      flushPendingEvents();
      // A restored session that already synced its groups once keeps the saved ones; the manual button still syncs on demand.
      if (!restore?.skipGroups) syncGroups();
      syncFriends();
    })
    .catch(() => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      terminate({
        type: 'error',
        code: restore ? 'restore_failed' : 'login_failed',
        message: restore
          ? 'Không thể khôi phục phiên. Kiểm tra mạng hoặc kết nối lại bằng mã QR.'
          : 'Không thể đăng nhập Zalo. Hãy kiểm tra kết nối và thử lại.',
      });
    });
  const cancel = () => {
    finished = true;
    groupSequence += 1;
    groupBusy = false;
    clearTimeout(timer);
    clearTimeout(groupTimer);
  };
  cancel.syncGroups = syncGroups;
  return cancel;
}
