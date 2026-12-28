export type DeliveryState = 'delivered' | 'seen';
export function deliveryKey(account: string, group: boolean | undefined, threadId: string, messageId: string): string;
export function upgradeDelivery(current: DeliveryState | undefined, next: DeliveryState): DeliveryState | undefined;
export function receiveDelivery(
  account: string,
  event: { threadId?: string; group?: boolean; messageIds?: string[]; state?: string },
): void;
export function readDelivery(
  account: string,
  group: boolean | undefined,
  threadId: string,
  messageId: string,
): DeliveryState | undefined;
export function subscribeDelivery(fn: () => void): () => void;
export function deliveryVersion(): number;
export function deliveryLabel(state: DeliveryState | undefined): string;
