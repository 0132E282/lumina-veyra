import { isZaloPopupAccountActive, scopedZaloAttachment } from '../src/features/inbox/zalo-attachment-scope.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeTextPreview, previewTextLines, textPreviewFromBytes, MAX_TEXT_PREVIEW_BYTES } from '../src/features/inbox/txt-preview.ts';
test('strict UTF-8 and size checks reject binary and oversized input',()=>{
  assert.equal(decodeTextPreview(new TextEncoder().encode('Việt\nNam')),'Việt\nNam');
  assert.throws(()=>decodeTextPreview(new Uint8Array([0xff])),/UTF-8/);
  assert.throws(()=>decodeTextPreview(new Uint8Array([0])),/UTF-8/);
  assert.throws(()=>decodeTextPreview(new Uint8Array(MAX_TEXT_PREVIEW_BYTES+1)),/1 MB/);
});
test('line preview is bounded and keeps markup as plain text',()=>{
  const result=previewTextLines('<script>bad()</script>\r\n'+'x\n'.repeat(250));
  assert.equal(result.lines[0],'<script>bad()</script>'); assert.equal(result.lines.length,200); assert.equal(result.truncated,true);
  assert.equal(previewTextLines('a'.repeat(20_000)).truncated,true);
  assert.throws(()=>previewTextLines('x'.repeat(MAX_TEXT_PREVIEW_BYTES+1)),/1 MB/);
});

test('local file preview uses the same decoding and bounds',()=>{
  assert.deepEqual(textPreviewFromBytes(new TextEncoder().encode('một\nhai')), {lines:['một','hai'],truncated:false});
  assert.throws(()=>textPreviewFromBytes(new Uint8Array([255])),/UTF-8/);
});

test('foreground attachment is never returned to a second account with the same thread and message IDs',()=>{
  const key='group:shared-thread:shared-message';
  const attachments={[key]:{textPreview:{lines:['account A private'],truncated:false}}};
  assert.equal(scopedZaloAttachment(attachments,'A','A',key)?.textPreview.lines[0],'account A private');
  assert.equal(scopedZaloAttachment(attachments,'B','A',key),undefined);
  assert.equal(scopedZaloAttachment(attachments,undefined,'A',key),undefined);
  assert.equal(scopedZaloAttachment(attachments,'A',null,key),undefined);
});

test('popup retains its owner across account changes and missing owner fails closed',()=>{
  const popup={accountId:'A',threadId:'same',group:true};
  assert.equal(isZaloPopupAccountActive(popup.accountId,'A'),true);
  assert.equal(isZaloPopupAccountActive(popup.accountId,'B'),false);
  assert.equal(isZaloPopupAccountActive(undefined,'B'),false);
  assert.equal(isZaloPopupAccountActive(popup.accountId,null),false);
});
