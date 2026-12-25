import { createInterface } from 'node:readline';
import { TelegramClient, Logger } from 'teleproto';
import { StringSession } from 'teleproto/sessions/index.js';
import { PersonalTelegram } from './personal.mjs';
import { TelegramBot } from './bot.mjs';

// Private native pipe only. The host must intercept `session` and store it in the OS vault;
// do not forward it to the webview, diagnostic logs, or any external process.
const emit = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const personal = new PersonalTelegram({
  createSession: (value) => new StringSession(value),
  createClient: (session, id, hash) =>
    new TelegramClient(session, id, hash, {
      connectionRetries: 3,
      reconnectRetries: 3,
      baseLogger: new Logger('none'),
    }),
});
const bot = new TelegramBot();
let mode = null;
let generation = 0;
let waitInput = null;
function prompt(kind) {
  if (waitInput) throw new Error('AUTH_PENDING');
  return new Promise((resolve, reject) => {
    waitInput = { kind, resolve, reject };
    emit({ event: 'auth_prompt', kind });
  });
}
async function handle(command) {
  if (!command || typeof command.id !== 'string' || command.id.length > 128) return;
  const { id, op } = command;
  try {
    let value;
    switch (op) {
      case 'auth_input':
        if (
          !waitInput ||
          command.kind !== waitInput.kind ||
          typeof command.value !== 'string' ||
          command.value.length > 512
        )
          throw new Error('NO_AUTH_PROMPT');
        waitInput.resolve(command.value);
        waitInput = null;
        value = { accepted: true };
        break;
      case 'connect_personal':
        if (mode) throw new Error('ALREADY_CONNECTED');
        mode = 'connecting_personal';
        {
          const attempt = ++generation;
          try {
            value = await personal.connect({
              apiId: command.apiId,
              apiHash: command.apiHash,
              session: command.session,
              phone: command.phone,
              requestCode: () => prompt('code'),
              requestPassword: () => prompt('password'),
            });
            if (generation !== attempt) throw new Error('CANCELLED');
            mode = 'personal';
          } catch (error) {
            if (generation === attempt) mode = null;
            throw error;
          }
        }
        break;
      case 'connect_bot':
        if (mode) throw new Error('ALREADY_CONNECTED');
        mode = 'connecting_bot';
        {
          const attempt = ++generation;
          try {
            value = await bot.connect(command.token);
            if (generation !== attempt) throw new Error('CANCELLED');
            mode = 'bot';
          } catch (error) {
            if (generation === attempt) mode = null;
            throw error;
          }
        }
        break;
      case 'dialogs':
        if (mode === 'personal') value = await personal.dialogs();
        else if (mode === 'bot') value = [...bot.chats.values()];
        else throw new Error('NOT_CONNECTED');
        break;
      case 'messages':
        if (mode !== 'personal') throw new Error('NOT_SUPPORTED');
        value = await personal.messages(command.threadId);
        break;
      case 'updates':
        if (mode !== 'bot') throw new Error('NOT_SUPPORTED');
        value = await bot.updates();
        break;
      case 'send':
        if (mode === 'personal') value = await personal.send(command.threadId, command.text);
        else if (mode === 'bot') value = await bot.send(command.threadId, command.text);
        else throw new Error('NOT_CONNECTED');
        break;
      case 'disconnect':
        generation++;
        if (waitInput) {
          waitInput.reject(new Error('CANCELLED'));
          waitInput = null;
        }
        if (mode === 'personal' || mode === 'connecting_personal') await personal.disconnect();
        else if (mode === 'bot' || mode === 'connecting_bot') bot.disconnect();
        mode = null;
        value = { disconnected: true };
        break;
      default:
        throw new Error('UNSUPPORTED');
    }
    emit({ id, ok: true, value });
  } catch (error) {
    const safe = new Set([
      'INVALID_CREDENTIALS',
      'ALREADY_CONNECTED',
      'LOGIN_FAILED',
      'NOT_CONNECTED',
      'UNKNOWN_THREAD',
      'INVALID_MESSAGE',
      'SEND_UNCONFIRMED',
      'INVALID_TOKEN',
      'PROVIDER_ERROR',
      'NO_AUTH_PROMPT',
      'NOT_SUPPORTED',
      'UNSUPPORTED',
      'AUTH_PENDING',
    ]);
    emit({ id, ok: false, error: safe.has(error?.message) ? error.message : 'PROVIDER_ERROR' });
  }
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line) => {
  if (line.length > 1000000) return;
  try {
    void handle(JSON.parse(line));
  } catch {}
});
input.on('close', () => {
  if (waitInput) waitInput.reject(new Error('CANCELLED'));
  void personal.disconnect().finally(() => process.exit(0));
});
