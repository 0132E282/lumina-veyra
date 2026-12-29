import test from 'node:test';
import assert from 'node:assert/strict';
import { PersonalTelegram } from '../../cli/workers/personal/telegram/personal.mjs';
import { TelegramBot } from '../../cli/workers/personal/telegram/bot.mjs';
test('personal scopes operations to dialogs and confirms provider sends', async () => {
  let calls = [];
  const client = {
    session: { save: () => 'secret-session' },
    start: async (a) => {
      assert.equal(await a.phoneCode(), '123');
    },
    getMe: async () => ({ id: 10, firstName: 'A' }),
    getDialogs: async () => [{ id: 1, title: 'Chat', inputEntity: { peer: 'known' } }],
    getMessages: async () => [{ id: 9, message: 'hello', date: 1, out: false }],
    sendMessage: async (p, v) => {
      calls.push([p, v]);
      return { id: 10 };
    },
    disconnect: async () => {},
  };
  const a = new PersonalTelegram({ createClient: () => client, createSession: (x) => x });
  await a.connect({
    apiId: 1,
    apiHash: 'a'.repeat(32),
    phone: '+1',
    requestCode: async () => '123',
    requestPassword: async () => '',
  });
  await assert.rejects(() => a.send('1', 'hello'), /UNKNOWN_THREAD/);
  await a.dialogs();
  assert.equal((await a.messages('1'))[0].text, 'hello');
  assert.equal((await a.send('1', 'hello')).id, '10');
  assert.equal(calls[0][0].peer, 'known');
  await a.disconnect();
  await assert.rejects(() => a.messages('1'), /UNKNOWN_THREAD/);
});
test('bot calls only authenticated documented endpoints and sends to observed chat', async () => {
  const calls = [];
  const f = async (url, opts) => {
    calls.push([url, JSON.parse(opts.body)]);
    const method = url.split('/').at(-1);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        result:
          method === 'getMe'
            ? { id: 1, is_bot: true }
            : method === 'getUpdates'
              ? [
                  {
                    update_id: 3,
                    message: { chat: { id: 2, type: 'private' }, message_id: 4, text: 'Xin chào', date: 1 },
                  },
                ]
              : { message_id: 5 },
      }),
    };
  };
  const b = new TelegramBot(f);
  await b.connect('123:' + 'a'.repeat(25));
  await assert.rejects(() => b.send('2', 'hi'), /UNKNOWN_THREAD/);
  assert.equal((await b.updates())[0].text, 'Xin chào');
  assert.equal((await b.send('2', 'hi')).id, '5');
  assert.equal(calls[2][1].chat_id, '2');
  assert.equal(b.offset, 4);
  b.disconnect();
  await assert.rejects(() => b.updates(), /NOT_CONNECTED/);
});
test('provider errors do not expose bot token', async () => {
  const b = new TelegramBot(async () => {
    throw new Error('secret token');
  });
  await assert.rejects(
    () => b.connect('123:' + 'a'.repeat(25)),
    (e) => e.message === 'LOGIN_FAILED',
  );
});

test('cancelled personal login does not return a session', async () => {
  let finish;
  const wait = new Promise((resolve) => {
    finish = resolve;
  });
  const client = {
    session: { save: () => 'secret' },
    start: () => wait,
    getMe: async () => ({ id: 1 }),
    disconnect: async () => {},
  };
  const a = new PersonalTelegram({ createClient: () => client, createSession: (x) => x });
  const connecting = a.connect({ apiId: 1, apiHash: 'a'.repeat(32), phone: '+1' });
  await a.disconnect();
  finish();
  await assert.rejects(() => connecting, /LOGIN_FAILED/);
});

test('worker pipe fails closed without connecting and does not echo secrets', async () => {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['../cli/workers/personal/telegram/dist/worker.cjs'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  for await (const chunk of (async function* () {
    child.stdin.write(JSON.stringify({ id: '1', op: 'connect_bot', token: 'secret' }) + '\n');
    child.stdin.end(JSON.stringify({ id: '2', op: 'send', threadId: '2', text: 'hello' }) + '\n');
    yield* child.stdout;
  })())
    output += chunk;
  const lines = new Map(output.trim().split('\n').map((line) => {
    const reply = JSON.parse(line);
    return [reply.id, reply];
  }));
  assert.equal(lines.get('1').error, 'INVALID_TOKEN');
  assert.equal(lines.get('2').error, 'NOT_CONNECTED');
  assert.equal(output.includes('secret'), false);
});
