import test from 'node:test';
import assert from 'node:assert/strict';
import { customerAddress, checkedCustomerReply } from './customer-reply.ts';

test('Dùng giới tính đã lưu hoặc cách gọi rõ ràng, bỏ qua tên mơ hồ', () => {
  assert.equal(customerAddress('', 'Phúc', 'Teddy'), undefined);
  assert.equal(customerAddress(undefined, 'Phúc', 'Anh Phúc'), 'anh');
  assert.equal(customerAddress('female', 'Phúc', 'Teddy'), 'chị');
  assert.equal(customerAddress('male', 'Phúc', ''), 'anh');
  assert.equal(customerAddress('', 'Anh Tuấn', 'Chị Hoa'), undefined);
});

test('Chỉ chào và cảm ơn bằng mẫu khi đã biết cách gọi', () => {
  assert.equal(checkedCustomerReply('chị', 'Chào', []), 'Dạ em chào chị ạ!');
  assert.equal(checkedCustomerReply('anh', 'Cảm ơn em!', []), 'Dạ em cảm ơn anh ạ!');
  for (const message of ['Chào, còn hàng?', 'Alo?', 'Chào\nGiá?', 'Giá?']) {
    assert.equal(checkedCustomerReply('anh', message, []), undefined);
  }
  assert.equal(checkedCustomerReply(undefined, 'Chào', []), undefined);
});

test('Chỉ lấy nguyên câu trả lời đã ghép đúng với câu hỏi', () => {
  const source = 'Giá? => Dạ {khách}, giá là 50 nghìn ạ.';
  const check = (message) => checkedCustomerReply('chị', message, [source]);
  assert.equal(check(' GIÁ? '.normalize('NFD')), 'Dạ chị, giá là 50 nghìn ạ.');
  for (const message of ['Giá', 'Giá? Còn hàng?', 'Giá?\nGửi thông tin', 'Giá hôm qua?']) {
    assert.equal(check(message), undefined);
  }
});

test('Chặn dữ liệu mâu thuẫn, sai cách gọi, chỉ dẫn riêng và câu không chắc chắn', () => {
  const check = (...sources) => checkedCustomerReply('anh', 'Giá?', sources);
  assert.equal(check('Giá? => 50', 'giá? => 60'), undefined);
  assert.equal(check('Giá? => 50', 'Giá? => 50'), '50');
  for (const source of [
    'Giá là 50.',
    'Giá? =>',
    'Giá? => 50 => 60',
    'Giá? => Dạ chị, 50',
    'Giá? => Em chưa rõ',
    'Giá? => {giá}',
  ]) {
    assert.equal(check(source), undefined);
  }
});

test('ưu tiên cách gọi riêng và vẫn chặn thông tin chưa biết', () => {
  const prompt = ['Gọi Bằng Mày'];
  assert.equal(checkedCustomerReply('anh', 'alo', prompt), 'Chào mày!');
  assert.equal(checkedCustomerReply(undefined, 'cảm ơn', prompt), 'Cảm ơn mày!');
  assert.equal(checkedCustomerReply('anh', 'Giá bao nhiêu?', prompt), undefined);
});

test('Xưng hô theo hội thoại ưu tiên hơn hồ sơ và prompt cũ', () => {
  const prefs = { recipient: 'mày', selfName: 'tao' };
  const source = ['Gọi bằng anh', 'Ai đấy? => {xưng} đây, {khách} cần gì?'];
  assert.equal(checkedCustomerReply('chị', 'alo', source, prefs), 'Tao chào mày!');
  assert.equal(checkedCustomerReply('chị', 'Ai đấy?', source, prefs), 'tao đây, mày cần gì?');
  assert.equal(checkedCustomerReply('chị', 'Giá?', source, prefs), undefined);
  assert.equal(checkedCustomerReply(undefined, 'alo', [], { recipient: 'mẹ', selfName: 'con' }), 'Dạ con chào mẹ ạ!');
});
