import test from 'node:test';
import assert from 'node:assert/strict';
import { getSignatures, saveSignatures, withSignature } from './mail-signature.ts';

test('Preserve old signatures, separate account defaults and per-message choices', (t) => {
  let data = JSON.stringify({ 'a@example.org': { text: 'Old', replies: false } });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => data,
      setItem: (_, value) => {
        data = value;
      },
    },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });
  const a = 'A@example.org';
  const book = getSignatures(a);
  assert.equal(withSignature(a, 'replies', 'Hi').text, 'Hi');
  book.items.push({ id: 'work', name: 'Work', text: '<Office>' });
  saveSignatures(a, { ...book, replies: 'work' });
  assert.equal(withSignature(a, 'newMail', 'Hi').text, 'Hi\n\nOld');
  assert.match(withSignature(a, 'replies', 'Hi').html, /&lt;Office&gt;/);
  assert.equal(withSignature(a, 'newMail', 'Hi', undefined, '').text, 'Hi');
  assert.equal(withSignature(a, 'newMail', 'Hi', undefined, 'work').text, 'Hi\n\n<Office>');
  assert.equal(withSignature('b@example.org', 'newMail', 'Hi').text, 'Hi');
});
