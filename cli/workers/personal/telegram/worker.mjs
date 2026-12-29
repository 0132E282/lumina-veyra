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
function acceptInput(command) {
  if (!waitInput || command.kind !== waitInput.kind || typeof command.value !== 'string' || command.value.length > 512)
    throw new Error('NO_AUTH_PROMPT');
  waitInput.resolve(command.value);
  waitInput = null;
  return { accepted: true };
}

async function connect(nextMode, open) {
  if (mode) throw new Error('ALREADY_CONNECTED');
  mode = 'connecting_' + nextMode;
  const attempt = ++generation;
  try {
    const value = await open();
    if (generation !== attempt) throw new Error('CANCELLED');
    mode = nextMode;
    return value;
  } catch (error) {
    if (generation === attempt) mode = null;
    throw error;
  }
}

function connected() {
  if (mode === 'personal') return personal;
  if (mode === 'bot') return bot;
  throw new Error('NOT_CONNECTED');
}

async function disconnect() {
  generation++;
  if (waitInput) {
    waitInput.reject(new Error('CANCELLED'));
    waitInput = null;
  }
  if (mode === 'personal' || mode === 'connecting_personal') await personal.disconnect();
  else if (mode === 'bot' || mode === 'connecting_bot') bot.disconnect();
  mode = null;
  return { disconnected: true };
}

const operations = {
  auth_input: acceptInput,
  connect_personal: (command) => connect('personal', () => personal.connect({
    apiId: command.apiId,
    apiHash: command.apiHash,
    session: command.session,
    phone: command.phone,
    requestCode: () => prompt('code'),
    requestPassword: () => prompt('password'),
  })),
  connect_bot: (command) => connect('bot', () => bot.connect(command.token)),
  dialogs() {
    const client = connected();
    return client === bot ? [...bot.chats.values()] : personal.dialogs();
  },
  messages(command) {
    if (mode !== 'personal') throw new Error('NOT_SUPPORTED');
    return personal.messages(command.threadId);
  },
  updates() {
    if (mode !== 'bot') throw new Error('NOT_SUPPORTED');
    return bot.updates();
  },
  send: (command) => connected().send(command.threadId, command.text),
  disconnect,
};

async function handle(command) {
  if (!command || typeof command.id !== 'string' || command.id.length > 128) return;
  const { id, op } = command;
  try {
    if (typeof op !== 'string' || !Object.hasOwn(operations, op)) throw new Error('UNSUPPORTED');
    const value = await operations[op](command);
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
