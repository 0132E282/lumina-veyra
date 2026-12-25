export const REPLY_WINDOW_MS: number;
export type MessengerAttachment = { kind: 'image' | 'file' | 'other'; name: string | null };
export type MessengerMessage = {
  id: string;
  fromId: string;
  fromName: string;
  self: boolean;
  text: string;
  createdTime: number;
  attachments: MessengerAttachment[];
};
export function sortConversations<T extends { updatedTime: number }>(list: T[]): T[];
export function mergeMessages(previous: MessengerMessage[], incoming: MessengerMessage[]): MessengerMessage[];
export function replyWindow(
  messages: MessengerMessage[],
  now: number,
): { known: boolean; open: boolean; lastCustomerAt: number };
export function isInvalidTokenError(text: string | null | undefined): boolean;
export function fileFromText(text: string | undefined): { name: string; size?: string } | null;
export function attachmentLabel(attachment: MessengerAttachment): string;
export function previewText(snippet: string | null | undefined, unreadCount: number | null): string;
export function threadKey(accountId: string, conversationId: string): string;
export function messageBody(message: Pick<MessengerMessage, 'text' | 'attachments'>): string;
export function messageKind(message: Pick<MessengerMessage, 'text' | 'attachments'>): 'image' | 'file' | undefined;
export function personalAccountId(key: string): string;
export function isPersonalAccountId(id: string | null | undefined): boolean;
export function personalAccountKey(id: string): string;
export function personalOwner(facebookId: string | null | undefined): string | undefined;
export function personalOwnerFor(
  facebookId: string | null | undefined,
  slot: string | null | undefined,
): string | undefined;
