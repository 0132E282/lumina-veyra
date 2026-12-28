import test from 'node:test';
import assert from 'node:assert/strict';
import { clearSubmittedDraft, composerDraft, draftSession, moveComposerDraft } from '../src/features/chat/ai-draft.ts';

test('nháp tách theo tài khoản và cuộc trò chuyện', () => {
  const account = draftSession('test-account-one');
  const other = draftSession('test-account-two');
  composerDraft(account, '').text = 'nháp mới';
  composerDraft(account, 'chat-a').text = 'nháp A';
  composerDraft(account, 'chat-b').text = 'nháp B';
  assert.equal(composerDraft(draftSession('test-account-one'), 'chat-a').text, 'nháp A');
  assert.equal(composerDraft(account, 'chat-b').text, 'nháp B');
  assert.equal(composerDraft(other, 'chat-a').text, '');
  assert.equal(composerDraft(other, '').text, '');
});

test('chuyển nháp sang hội thoại mới và chỉ xóa bản chưa bị sửa sau khi gửi', () => {
  const account = draftSession('test-submission');
  const draft = composerDraft(account, '');
  draft.text = 'đã gửi';
  draft.revision = 3;
  moveComposerDraft(account, '', 'new-chat');
  assert.equal(composerDraft(account, '').text, '');
  assert.equal(composerDraft(account, 'new-chat').text, 'đã gửi');
  draft.revision++;
  draft.text = 'đã sửa';
  assert.equal(clearSubmittedDraft(account, 'new-chat', 3), false);
  assert.equal(composerDraft(account, 'new-chat').text, 'đã sửa');
  assert.equal(clearSubmittedDraft(account, 'new-chat', 4), true);
  assert.equal(composerDraft(account, 'new-chat').text, '');
});
