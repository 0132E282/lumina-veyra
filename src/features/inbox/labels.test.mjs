import assert from 'node:assert/strict';
import test from 'node:test';

test('Giữ liên kết cũ và không khôi phục nhãn đã xóa khi mở lại', async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved = {
    labels: [
      { id: 'old', name: 'Khách hàng', color: '#123456', pinnedIn: ['zalo'], prompts: { account: 'Dạ' } },
      { id: 'family', name: 'Nhóm riêng', color: '#abcdef' },
    ],
    assigned: { chat: ['old', 'family'] },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => JSON.stringify(saved),
      setItem: (_, value) => {
        saved = JSON.parse(value);
      },
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  const store = await import('./labels.ts');
  store.updateLabel('old', { color: '#654321' });
  const fixed = saved.labels.filter(store.isFixedLabel);
  assert.equal(fixed.length, 6);
  assert.equal(new Set(saved.labels.map((l) => l.id)).size, saved.labels.length);
  for (const label of fixed) {
    store.updateLabel(label.id, { name: 'Đổi tên' });
  }
  store.deleteLabel('family');
  assert.deepEqual(saved.labels, fixed);
  assert.deepEqual(saved.assigned.chat, ['old']);
  const customer = saved.labels.find((l) => l.id === 'old');
  assert.equal(customer.color, '#654321');
  assert.equal(store.labelPrompt(customer, 'account'), 'Dạ');
  assert.deepEqual(customer.pinnedIn, ['zalo']);
  store.deleteLabel('old');
  store.deleteLabel(fixed.find((l) => l.name === 'Gia đình').id);
  assert.deepEqual(saved.assigned, {});
  const restored = await import('./labels.ts?deleted');
  restored.moveLabel('friends', 'work');
  assert.equal(saved.labels.length, 4);
  assert.equal(
    saved.labels.some((l) => ['Khách hàng', 'Gia đình'].includes(l.name)),
    false,
  );
  assert.equal(
    saved.labels.some((l) => l.name === 'Cha mẹ'),
    false,
  );
});

test('Lưu thứ tự nhãn sau khi mở lại', async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved = null;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => saved,
      setItem: (_, value) => {
        saved = value;
      },
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  const store = await import('./labels.ts?sort');
  store.moveLabel('customer', 'family');
  const restored = await import('./labels.ts?reload');
  restored.toggleLabel('chat', 'family');
  const { labels, assigned } = JSON.parse(saved);
  assert.deepEqual(
    labels.map((l) => l.id),
    ['customer', 'family', 'work', 'friends', 'later', 'colleague'],
  );
  assert.deepEqual(assigned.chat, ['family']);
});

test('Gộp nhãn vai vế cũ, giữ nhãn tự tạo trùng tên', async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved = {
    version: 2,
    labels: [
      { id: 'family', name: 'Gia đình', color: '#123456' },
      { id: 'parents', name: 'Cha mẹ', color: '#123456' },
      { id: 'custom', name: 'Ông bà', color: '#123456' },
    ],
    assigned: { a: ['parents'], b: ['parents', 'family', 'custom'] },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => JSON.stringify(saved),
      setItem: (_, value) => {
        saved = JSON.parse(value);
      },
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  const store = await import('./labels.ts?flatten');
  store.moveLabel('custom', 'family');
  assert.deepEqual(
    saved.labels.map((l) => l.id),
    ['custom', 'family'],
  );
  assert.deepEqual(saved.assigned, { a: ['family'], b: ['family', 'custom'] });
});
