import { appConfig } from '../../shared/config.ts';

// Common providers used to pre-fill the connect form from the email domain. TLS only: IMAP implicit TLS, SMTP 465 (TLS) or 587 (STARTTLS).
export type MailServers = { imapHost: string; imapPort: number; smtpHost: string; smtpPort: number };

const providers = new Map<string, MailServers>(
  Object.values(appConfig.mail.providers).flatMap(({ domains, servers }) =>
    domains.map((domain): [string, MailServers] => [domain, servers]),
  ),
);

export function providerFor(email: string): MailServers | null {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  return providers.get(domain) ?? null;
}

/** Same loose shape check as the native side (which is authoritative). */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value.trim()) && value.length <= 254;
}
