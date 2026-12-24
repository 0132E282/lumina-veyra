import test from 'node:test';
import assert from 'node:assert/strict';
import { removeChat, searchChats } from './ai-history.ts';

const chat = (id, question = id, answer = '') => ({ id, turns: [{ question, answer, time: 1 }] });

test('xóa cuộc đang chọn thì chọn cuộc kế tiếp, rồi cuộc trước, rồi rỗng', () => {
  const list = [chat('a'), chat('b'), chat('c')];
  assert.deepEqual(removeChat(list, 'b', 'b'), { chats: [list[0], list[2]], selected: 'c' });
  assert.equal(removeChat(list, 'c', 'c').selected, 'b');
  assert.deepEqual(removeChat([list[0]], 'a', 'a'), { chats: [], selected: '' });
});

test('xóa cuộc khác giữ nguyên lựa chọn; id lạ không đổi gì', () => {
  const list = [chat('a'), chat('b')];
  assert.equal(removeChat(list, 'a', 'b').selected, 'b');
  assert.equal(removeChat(list, 'x', 'b').chats, list);
});

test('tìm theo tiêu đề và nội dung lượt đầu', () => {
  const list = [chat('a', 'Viết bài Zalo'), chat('b', 'Hello', 'Kế hoạch tuần')];
  assert.equal(searchChats(list, '  ').length, 2);
  assert.deepEqual(
    searchChats(list, 'zalo').map((c) => c.id),
    ['a'],
  );
  assert.deepEqual(
    searchChats(list, 'KẾ HOẠCH').map((c) => c.id),
    ['b'],
  );
  assert.equal(searchChats(list, 'zzz').length, 0);
});
