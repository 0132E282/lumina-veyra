import assert from 'node:assert/strict';
import test from 'node:test';
import { replyTone } from './reply-tone.ts';

test('Khách hàng được ưu tiên khi có cả nhãn bạn bè', () => {
  const tone = replyTone(['Bạn bè', ' KHÁCH HÀNG ']);
  assert.equal(tone, replyTone(['Khach hang']));
  for (const word of ['em', 'anh', 'chị', 'Dạ', 'thưa', 'ạ']) assert.ok(tone.includes('“' + word + '”'));
  assert.doesNotMatch(tone, /mày/);
});

test('Bạn bè dùng cách nói thân mật, công việc giữ lịch sự', () => {
  assert.match(replyTone(['Bạn bè']), /xưng “tao”, gọi “mày”/);
  assert.doesNotMatch(replyTone(['Công việc', 'Bạn bè']), /mày/);
});

test('Gia đình dựa trên vai vế, không đoán khi thiếu dữ liệu', () => {
  const family = replyTone(['Gia đình', 'Bạn bè']);
  assert.match(family, /xưng “con”/);
  assert.match(family, /xưng “em”/);
  assert.match(family, /không đoán/);
  assert.equal(replyTone(['Mẹ']), family);
  assert.equal(replyTone([]), '');
  assert.doesNotMatch(replyTone(['Trả lời sau']), /mày/);
});

test('Nhãn vai vế được ưu tiên hơn nhãn gia đình chung', () => {
  for (const [role, pronoun] of [
    ['Cha mẹ', 'con'],
    ['Anh chị', 'em'],
    ['Em trai', 'anh'],
    ['Em gái', 'chị'],
    ['Ông bà', 'cháu'],
  ]) {
    const tone = replyTone(['Gia đình', role, 'Bạn bè']);
    assert.notEqual(tone, replyTone(['Gia đình']));
    assert.ok(tone.includes('“' + pronoun + '”'));
    assert.doesNotMatch(tone, /mày/);
  }
});
