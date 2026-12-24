// A provider snapshot may have started before a newly received live message.
export function mergeGroupSnapshot(previous, verified, incoming) {
  const groups = new Map(previous.map((group) => [group.id, group]));
  for (const group of incoming) {
    const existing = groups.get(group.id);
    groups.set(group.id, { ...group, name: group.name ?? existing?.name ?? null });
  }
  return {
    groups: [...groups.values()],
    verifiedGroups: [...new Set([...verified, ...incoming.map((group) => group.id)])],
  };
}
