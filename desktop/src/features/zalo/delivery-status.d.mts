export type DeliveryState = 'delivered' | 'seen';
export function deliveryKey(account: string, group: boolean, threadId: string, messageId: string): string;
export function upgradeDelivery(current: DeliveryState | null, next: DeliveryState): DeliveryState | null;
export function receiveDelivery(
  account: string,
  event: { threadId?: string; group?: boolean; messageIds?: string[]; state?: string },
): void;
export function readDelivery(
  account: string,
  group: boolean,
  threadId: string,
  messageId: string,
): DeliveryState | null;
export function subscribeDelivery(fn: () => void): () => void;
export function deliveryVersion(): number;
export function deliveryLabel(state: DeliveryState | null): string;
