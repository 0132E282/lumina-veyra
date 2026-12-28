import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVeyraThreadContext } from '../src/features/agent/thread-context.ts';

test('Veyra context uses only the selected channel, account and conversation', () => {
  const messenger = makeVeyraThreadContext({
    channel: 'messenger',
    accountId: 'a',
    threadId: '1',
    name: 'A',
    messages: [{ sender: 'An', text: 'Tin A', self: false }],
  });
  const discord = makeVeyraThreadContext({
    channel: 'discord',
    accountId: 'b',
    threadId: '1',
    name: 'B',
    messages: [{ sender: 'Bình', text: 'Tin B', self: false }],
  });
  assert.notEqual(messenger.id, discord.id);
  assert.match(messenger.summary(), /Tin A/);
  assert.doesNotMatch(messenger.summary(), /Tin B/);
  assert.match(discord.summary(), /Tin B/);
  assert.doesNotMatch(discord.summary(), /Tin A/);
});

test('missing account or conversation cannot fall back to another chat', () => {
  assert.equal(makeVeyraThreadContext({ channel: 'messenger', threadId: '1', messages: [] }), null);
  assert.equal(makeVeyraThreadContext({ channel: 'discord', accountId: 'a', messages: [] }), null);
});
