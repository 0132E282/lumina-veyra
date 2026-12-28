// Common providers used to pre-fill the connect form from the email domain. TLS only: IMAP implicit TLS, SMTP 465 (TLS) or 587 (STARTTLS).
export type MailServers = { imapHost: string; imapPort: number; smtpHost: string; smtpPort: number };

const GMAIL: MailServers = { imapHost: 'imap.gmail.com', imapPort: 993, smtpHost: 'smtp.gmail.com', smtpPort: 465 };
const OUTLOOK: MailServers = {
  imapHost: 'outlook.office365.com',
  imapPort: 993,
  smtpHost: 'smtp.office365.com',
  smtpPort: 587,
};
const YAHOO: MailServers = {
  imapHost: 'imap.mail.yahoo.com',
  imapPort: 993,
  smtpHost: 'smtp.mail.yahoo.com',
  smtpPort: 465,
};
const ICLOUD: MailServers = {
  imapHost: 'imap.mail.me.com',
  imapPort: 993,
  smtpHost: 'smtp.mail.me.com',
  smtpPort: 587,
};

const PROVIDERS: Record<string, MailServers> = {
  'gmail.com': GMAIL,
  'googlemail.com': GMAIL,
  'outlook.com': OUTLOOK,
  'hotmail.com': OUTLOOK,
  'live.com': OUTLOOK,
  'msn.com': OUTLOOK,
  'yahoo.com': YAHOO,
  'ymail.com': YAHOO,
  'icloud.com': ICLOUD,
  'me.com': ICLOUD,
  'mac.com': ICLOUD,
};

export function providerFor(email: string): MailServers | null {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  return PROVIDERS[domain] ?? null;
}

/** Same loose shape check as the native side (which is authoritative). */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value.trim()) && value.length <= 254;
}
