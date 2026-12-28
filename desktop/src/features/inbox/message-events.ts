type EventMessage = { accountId?: string; threadId: string; group: boolean; id: string };

// Each account retains only its latest snapshot, including when another account is active.
export class MessageEvents {
  private readonly snapshots = new Map<string, Set<string>>();

  collect<T extends EventMessage>(rows: T[], account: string) {
    const previous = this.snapshots.get(account);
    const current = new Set<string>();
    const fresh: { message: T; eventId: string }[] = [];
    for (const message of rows) {
      const id = JSON.stringify([message.accountId ?? account, message.group, message.threadId, message.id]);
      if (current.has(id)) continue;
      current.add(id);
      if (previous && !previous.has(id)) fresh.push({ message, eventId: id });
    }
    if (current.size || !previous) this.snapshots.set(account, current);
    return fresh;
  }
}
