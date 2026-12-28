export function mergeMessages<
  T extends { id: string; threadId: string; group: boolean; text: string; timestamp: string; kind?: string },
>(previous: T[], incoming: T[], priorityThread?: string, limit?: number): T[];
