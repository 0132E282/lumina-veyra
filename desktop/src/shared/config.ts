import aiPrompts from '../../configs/ai-prompts.toml';
import inbox from '../../configs/inbox.toml';
import mail from '../../configs/mail.toml';
import publishing from '../../configs/publishing.toml';
import routes from '../../configs/routes.toml';
import urls from '../../configs/urls.toml';

type Immutable<T> = T extends object ? { readonly [Key in keyof T]: Immutable<T[Key]> } : T;

function freezeConfig<T>(value: T): Immutable<T> {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeConfig(child);
    Object.freeze(value);
  }
  return value as Immutable<T>;
}

/** Shared public defaults. The module creates one immutable configuration per runtime. */
export const appConfig = freezeConfig({ aiPrompts, inbox, mail, publishing, routes, urls });
