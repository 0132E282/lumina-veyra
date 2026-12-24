import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, foldName } from './ai-commands.ts';

test('local commands and writing aliases', () => {
  for (const input of ['/read', '/reading @A', '/group', '/profile']) assert.ok(parseCommand(input).local);
  for (const alias of ['/write', '/writing', '/reating']) {
    const result = parseCommand(alias + ' gửi lời cảm ơn');
    assert.equal(result.name, 'write');
    assert.equal(result.task, 'gửi lời cảm ơn');
  }
  assert.equal(parseCommand('Giải thích /read').name, undefined);
  assert.equal(foldName('Đức Anh'), 'duc anh');
});

import { parseMention } from './ai-commands.ts';
test('mentions preserve the second @ in a full email address', () => {
  assert.deepEqual(parseMention('/read @email minh@example.org'), {
    start: 6,
    channel: 'mail',
    query: 'minh@example.org',
  });
  assert.equal(parseMention('minh@example.org'), undefined);
  assert.equal(parseMention('@message Anh').channel, 'messenger');
  assert.equal(parseMention('@zalo Nhóm').query, 'nhom');
  assert.equal(parseCommand('/wrating Xin chào').name, 'write');
});

test('channel stays bound to a nested name mention', () => {
  assert.deepEqual(parseMention('/read @zalo @Tế'), { start: 6, channel: 'zalo', query: 'te' });
  assert.equal(parseMention('@message @duc').channel, 'messenger');
  assert.equal(parseMention('@email @duc@example.org').query, 'duc@example.org');
  assert.equal(parseMention('@te').query, 'te');
});

test('messaging drafts are composed by AI and never treated as a local read', () => {
  const command = parseCommand('/message chào bạn');
  assert.equal(command.task, 'chào bạn');
  assert.equal(command.local, false);
  assert.match(command.instruction, /Không gửi đi/);
});

import { matchesWords } from './ai-commands.ts';
test('sticker and GIF keywords match whole phrases and accent-free drafts', () => {
  assert.ok(matchesWords('Cảm ơn, thanks; tặng bạn', 'Mình cảm ơn nhé!'));
  assert.ok(matchesWords('Cảm ơn, thanks; tặng bạn', 'tang ban'));
  assert.ok(!matchesWords('xin lỗi, sorry', 'xin chào'));
  assert.ok(!matchesWords('hi', 'khi nào'));
  assert.ok(matchesWords('Chúc mừng', 'chuc', true));
});
