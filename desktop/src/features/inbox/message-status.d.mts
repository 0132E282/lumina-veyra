export type MessageStatusState = 'sending' | 'failed' | 'sent' | 'delivered' | 'seen';
export type MessageStatus = { state: MessageStatusState; label: string; icon: string; aria: string };
export function messageStatus(input?: {
  delivery?: 'sending' | 'failed' | 'preview';
  id?: string;
  receipt?: 'delivered' | 'seen';
}): MessageStatus | null;
