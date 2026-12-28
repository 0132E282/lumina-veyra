export type LinkedInAttachment = { kind: 'image' | 'file' | 'other'; name: string | null };
export type LinkedInMessage = {
  id: string;
  fromId: string;
  fromName: string;
  self: boolean;
  text: string;
  createdTime: number;
  attachments: LinkedInAttachment[];
};
export function isSessionExpiredError(text: string | null | undefined): boolean;
export function attachmentLabel(attachment: LinkedInAttachment): string;
export function messageText(message: Pick<LinkedInMessage, 'text' | 'attachments'>): string;
export function messageKind(message: Pick<LinkedInMessage, 'text' | 'attachments'>): 'image' | 'file' | undefined;
export function sortConversations<T extends { updatedTime: number }>(list: T[]): T[];
export function sortMessages<T extends { createdTime: number }>(list: T[]): T[];
export function threadKey(accountId: string, conversationId: string): string;
