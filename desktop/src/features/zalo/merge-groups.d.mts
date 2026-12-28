type Group = { id: string; name: string | null };
export function mergeGroupSnapshot(
  previous: Group[],
  verified: string[],
  incoming: Group[],
): { groups: Group[]; verifiedGroups: string[] };
