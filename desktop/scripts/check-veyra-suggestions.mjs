import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { esbuildToml } from './toml.mjs';
import { makeVeyraThreadContext } from '../src/features/agent/thread-context.ts';

const stubs = {
  '@/features/agent/agent-context': `export const sanitizeContext = (s) => s;`,
  '@/features/ai/aiCli': `
    export const getAiState = () => ({ model: 'test', providers: {}, effort: 'low' });
    export const modelOption = () => ({ provider: 'codex', label: 'test' });
    export const isModelReady = () => true;
    export const getBrowserGoogleKey = () => null;
    export const startChat = async (_id, _model, _effort, prompt) => { globalThis.__testVeyraPrompts.push(prompt); };
    export const pollChat = async () => ({ status: 'done', text: '1. Gợi ý một\\n2. Gợi ý hai' });
    export const cancelChat = async () => {};
  `,
  '@/features/chat/googleChat': `export const googleChat = async () => { throw new Error('network forbidden'); };`,
  '@/prompts/build': `export const buildPrompt = async ({ title, context, request, previous }) => JSON.stringify({ title, context, request, previous });`,
};
const built = await build({ plugins: [esbuildToml],
  entryPoints: ['src/features/agent/suggestReplies.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
  plugins: [
    {
      name: 'synthetic-veyra',
      setup(builder) {
        builder.onResolve({ filter: /^@\// }, (args) => ({ path: args.path, namespace: 'stub' }));
        builder.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => {
          if (!stubs[args.path]) throw new Error('Unexpected dependency: ' + args.path);
          return { contents: stubs[args.path], loader: 'js' };
        });
      },
    },
  ],
});
const { suggestReplies } = await import(
  'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')
);

test('suggestions use exactly the supplied Messenger or Discord conversation', async () => {
  globalThis.__testVeyraPrompts = [];
  const messenger = makeVeyraThreadContext({
    channel: 'messenger',
    accountId: 'account-a',
    threadId: 'chat-1',
    name: 'A',
    messages: [{ sender: 'An', text: 'Tin A', self: false }],
  });
  const discord = makeVeyraThreadContext({
    channel: 'discord',
    accountId: 'account-b',
    threadId: 'chat-2',
    name: 'B',
    messages: [{ sender: 'Bình', text: 'Tin B', self: false }],
  });
  await suggestReplies('Bản nháp A', new AbortController().signal, null, messenger);
  await suggestReplies('Bản nháp B', new AbortController().signal, null, discord);
  assert.match(globalThis.__testVeyraPrompts[0], /Tin A/);
  assert.doesNotMatch(globalThis.__testVeyraPrompts[0], /Tin B/);
  assert.match(globalThis.__testVeyraPrompts[1], /Tin B/);
  assert.doesNotMatch(globalThis.__testVeyraPrompts[1], /Tin A/);
  assert.match(globalThis.__testVeyraPrompts[0], /Bản nháp A/);
});

test('missing explicit conversation refuses to use another context or call the model', async () => {
  globalThis.__testVeyraPrompts = [];
  await assert.rejects(suggestReplies('Gợi ý', new AbortController().signal, null, null), /Chưa mở hội thoại/);
  assert.equal(globalThis.__testVeyraPrompts.length, 0);
});

test('exact Veyra message command passes its text and selected chat to a mocked model', async () => {
  globalThis.__testVeyraPrompts = [];
  const commandBundle = await build({ plugins: [esbuildToml],
    entryPoints: ['src/features/agent/veyraCommands.ts'], bundle: true, alias: { '@': './src' },
    platform: 'node', format: 'esm', write: false, logLevel: 'silent',
  });
  const { veyraIntent, matchingVeyraCommands, suggestionFromDraft } = await import(
    'data:text/javascript;base64,' + Buffer.from(commandBundle.outputFiles[0].text).toString('base64')
  );
  const typed = '@veyra gợi ý tin nhắn yêu em';
  const intent = veyraIntent(typed);
  assert.equal(matchingVeyraCommands(typed), null);
  assert.deepEqual(intent, { kind: 'reply', mode: 'review', needsText: true, text: 'yêu em' });
  const { request } = suggestionFromDraft(typed, intent.text, intent.mode === 'review');
  const context = makeVeyraThreadContext({ channel: 'discord', accountId: 'fake-a', threadId: 'fake-t', name: 'Test', messages: [{ sender: 'Bạn', text: 'Tin giả', self: false }] });
  const options = await suggestReplies(request, new AbortController().signal, null, context);
  const sent = JSON.parse(globalThis.__testVeyraPrompts[0]);
  assert.deepEqual(sent.request, { type: 'review', text: 'yêu em', extra: '' });
  assert.match(sent.context, /Tin giả/);
  assert.deepEqual(options, ['Gợi ý một', 'Gợi ý hai']);
});

test('another set passes the same source and chat context with prior suggestions to a mocked model', async () => {
  globalThis.__testVeyraPrompts = [];
  const commands = await build({ plugins: [esbuildToml],
    entryPoints: ['src/features/agent/veyraCommands.ts'], bundle: true, alias: { '@': './src' },
    platform: 'node', format: 'esm', write: false, logLevel: 'silent',
  });
  const { replyReviewRequest } = await import(
    'data:text/javascript;base64,' + Buffer.from(commands.outputFiles[0].text).toString('base64')
  );
  const context = makeVeyraThreadContext({ channel: 'messenger', accountId: 'a', threadId: 't', name: 'Test', messages: [{ sender: 'An', text: 'Tin giả', self: false }] });
  const request = replyReviewRequest('anh yếu em', '');
  await suggestReplies(request, new AbortController().signal, null, context, ['Anh yêu em']);
  const sent = JSON.parse(globalThis.__testVeyraPrompts[0]);
  assert.deepEqual(sent.request, { type: 'review', text: 'anh yếu em', extra: '' });
  assert.deepEqual(sent.previous, ['Anh yêu em']);
  assert.match(sent.context, /Tin giả/);
});
