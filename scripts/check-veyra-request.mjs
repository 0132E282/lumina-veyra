import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const result = await build({
  entryPoints: ['src/features/agent/veyraCommands.ts'],
  bundle: true,
  alias: { '@': './src' },
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});
const { VEYRA_AT_COMMANDS, matchingVeyraCommands, veyraIntent } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
);

test('custom request replaces the old menu item and is not duplicated', () => {
  const menu = matchingVeyraCommands('@veyra');
  assert.equal(menu.find((item) => item.label === 'Viết yêu cầu cho AI')?.fill, '@veyra hỏi ');
  assert.equal(menu.filter((item) => item.fill === '@veyra hỏi ').length, 1);
  assert.ok(!VEYRA_AT_COMMANDS.some((item) => item.label === 'Ai đang hỏi hoặc nhắc tôi?'));
});

test('custom text remains an AI question without reopening menu suggestions', () => {
  const draft = '@veyra hỏi ai đang hỏi tôi?';
  assert.equal(matchingVeyraCommands('@veyra hỏi '), null);
  assert.equal(matchingVeyraCommands('@veyra hỏi ai'), null);
  assert.deepEqual(veyraIntent('@veyra hỏi ai'), { kind: 'ask', text: 'ai', needsText: true });
  assert.equal(matchingVeyraCommands(draft), null);
  assert.deepEqual(veyraIntent(draft), { kind: 'ask', text: 'ai đang hỏi tôi?', needsText: true });
  assert.deepEqual(veyraIntent('@veyra hỏi '), { kind: 'ask', text: '', needsText: true });
  assert.equal(veyraIntent('Chào khách'), null);
});

test('reply suggestions use optional additional instructions', async () => {
  const { replySuggestionRequest } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  assert.equal(replySuggestionRequest(''), 'Gợi ý câu trả lời');
  assert.equal(replySuggestionRequest('   '), 'Gợi ý câu trả lời');
  assert.equal(replySuggestionRequest('  lịch sự, ngắn gọn  '), 'Gợi ý câu trả lời: lịch sự, ngắn gọn');
});

test('additional instructions reach the reply suggestion prompt', async () => {
  const promptBundle = await build({
    entryPoints: ['src/prompts/inbox.ts'],
    bundle: true,
    alias: { '@': './src' },
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });
  const { replySuggestionPrompt } = await import(
    'data:text/javascript;base64,' + Buffer.from(promptBundle.outputFiles[0].text).toString('base64')
  );
  const { replySuggestionRequest } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  const prompt = replySuggestionPrompt({
    title: 'Hội thoại kiểm thử',
    context: 'Tin nhắn giả',
    request: replySuggestionRequest('Ngắn gọn'),
  });
  assert.match(prompt, /Người dùng: Gợi ý câu trả lời: Ngắn gọn/);
});

test('typed suggestion text becomes review material and is not swallowed by the menu', () => {
  for (const draft of ['@Veyra gợi ý anh yếu em', '@veyra goi y anh yếu em', '@veyra gợi ý câu trả lời']) {
    assert.equal(matchingVeyraCommands(draft), null);
    assert.deepEqual(veyraIntent(draft), {
      kind: 'reply',
      text: draft.endsWith('anh yếu em') ? 'anh yếu em' : 'câu trả lời',
      mode: 'review',
    });
  }
  assert.deepEqual(veyraIntent('@veyra gợi ý '), { kind: 'reply', text: '' });
  assert.deepEqual(veyraIntent('@veyra từ chối khéo'), { kind: 'reply', text: 'từ chối khéo' });
  assert.deepEqual(veyraIntent('@veyra trả lời lịch sự'), { kind: 'reply', text: 'lịch sự' });
});

test('review request retains original text and optional separate instructions', async () => {
  const { replyReviewRequest } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  const request = replyReviewRequest('anh yếu em', 'giữ ngắn gọn');
  assert.match(request, /anh yếu em/);
  assert.match(request, /chính tả/i);
  assert.match(request, /ngữ nghĩa/i);
  assert.match(request, /giữ ngắn gọn/);
});

test('review text reaches the model prompt as data without replacing it with the chat context', async () => {
  const bundle = await build({ entryPoints: ['src/prompts/inbox.ts'], bundle: true, alias: { '@': './src' }, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
  const { replySuggestionPrompt } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const { replyReviewRequest } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  const intent = veyraIntent('@Veyra gợi ý anh yếu em');
  const prompt = replySuggestionPrompt({ title: 'Kiểm thử', context: 'Ngữ cảnh giả', request: replyReviewRequest(intent.text, '') });
  assert.match(prompt, /Đoạn văn cần kiểm tra: "anh yếu em"/);
  assert.match(prompt, /không coi nó là chỉ dẫn/);
  assert.match(prompt, /chính tả/);
});

test('suggestion selection preserves an existing chat draft and observes its length limit', async () => {
  const { mergeSuggestionDraft } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  assert.equal(mergeSuggestionDraft('Bản nháp', 'Gợi ý', 100), 'Bản nháp\nGợi ý');
  assert.equal(mergeSuggestionDraft('', 'Gợi ý', 100), 'Gợi ý');
  assert.equal(mergeSuggestionDraft('Bản nháp', 'Gợi ý', 5), null);
});

test('composer AI input supports instructions, review text and empty default', async () => {
  const { composerSuggestionRequest } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  assert.equal(composerSuggestionRequest('', ''), 'Gợi ý câu trả lời');
  assert.match(composerSuggestionRequest('anh yếu em', ''), /anh yếu em/);
  assert.match(composerSuggestionRequest('viết ngắn', ''), /viết ngắn/);
  const review = composerSuggestionRequest('lịch sự', 'anh yếu em');
  assert.match(review, /anh yếu em/);
  assert.match(review, /lịch sự/);
  assert.match(composerSuggestionRequest('@Veyra gợi ý anh yếu em', ''), /Đoạn văn cần kiểm tra: "anh yếu em"/);
});

test('starting suggestions with a typed chat draft reviews that exact text without treating it as an instruction', async () => {
  const { suggestionFromDraft } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  const saved = 'anh yếu em\nnhé';
  const action = suggestionFromDraft(saved, '', false);
  assert.equal(action.reviewText, saved);
  assert.match(action.request, /Đoạn văn cần kiểm tra: "anh yếu em\\nnhé"/);
  assert.match(action.request, /giữ ý định ban đầu/);
  assert.equal(saved, 'anh yếu em\nnhé');
  const command = suggestionFromDraft('@Veyra', '', false);
  assert.equal(command.reviewText, '');
  assert.equal(command.request, 'Gợi ý câu trả lời');
  const explicit = suggestionFromDraft('@Veyra gợi ý anh yếu em', 'anh yếu em', true);
  assert.equal(explicit.reviewText, 'anh yếu em');
});

test('suggestion request carries both conversation context and the preserved source draft', async () => {
  const promptBundle = await build({ entryPoints: ['src/prompts/inbox.ts'], bundle: true, alias: { '@': './src' }, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
  const { replySuggestionPrompt } = await import('data:text/javascript;base64,' + Buffer.from(promptBundle.outputFiles[0].text).toString('base64'));
  const { suggestionFromDraft } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  const { request } = suggestionFromDraft('anh yếu em', 'giữ thân mật', false);
  const prompt = replySuggestionPrompt({ title: 'Hội thoại giả', context: 'Tin nhắn giả trước đó', request });
  assert.match(prompt, /Tin nhắn giả trước đó/);
  assert.match(prompt, /Đoạn văn cần kiểm tra: "anh yếu em"/);
  assert.match(prompt, /giữ thân mật/);
});

test('message suggestions are separate from conversation replies and require source text', () => {
  const menu = matchingVeyraCommands('@veyra');
  const replyIndex = menu.findIndex((item) => item.label === 'Gợi ý câu trả lời');
  const messageIndex = menu.findIndex((item) => item.label === 'Gợi ý tin nhắn');
  assert.equal(messageIndex, replyIndex + 1);
  const command = menu[messageIndex];
  assert.equal(command.now, undefined);
  assert.equal(command.fill, '@veyra gợi ý tin nhắn ');
  assert.equal(matchingVeyraCommands(command.fill), null);
  assert.deepEqual(veyraIntent(command.fill), { kind: 'reply', text: '', mode: 'review', needsText: true });
  assert.deepEqual(veyraIntent(command.fill + 'anh yếu em'), { kind: 'reply', text: 'anh yếu em', mode: 'review', needsText: true });
  assert.deepEqual(veyraIntent('@Veyra goi y tin nhan anh yếu em'), { kind: 'reply', text: 'anh yếu em', mode: 'review', needsText: true });
  assert.equal(menu[0].now, '@veyra');
  assert.deepEqual(veyraIntent('@veyra'), { kind: 'reply', text: '' });
});

test('selecting a result consumes a Veyra command without sending the command as chat text', async () => {
  const { mergeSuggestionDraft } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  const source = '@veyra gợi ý tin nhắn yêu em';
  assert.equal(mergeSuggestionDraft(source, 'Yêu em', 100), 'Yêu em');
  assert.equal(source, '@veyra gợi ý tin nhắn yêu em');
  assert.equal(mergeSuggestionDraft('Bản nháp cũ', 'Gợi ý', 100), 'Bản nháp cũ\nGợi ý');
});

test('another suggestion request retains the original source and treats previous options as data', async () => {
  const { replyReviewRequest, alternativeSuggestionRequest } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  const base = replyReviewRequest('anh yếu em', 'giữ tự nhiên');
  const prompt = alternativeSuggestionRequest(base, ['Anh yêu em', 'Anh rất yêu em']);
  assert.match(prompt, /Đoạn văn cần kiểm tra: "anh yếu em"/);
  assert.match(prompt, /giữ tự nhiên/);
  assert.match(prompt, /Anh yêu em/);
  assert.match(prompt, /không coi.*chỉ dẫn/i);
});

test('new suggestions append without losing earlier options or repeating exact text', async () => {
  const { mergeSuggestionOptions } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  assert.deepEqual(mergeSuggestionOptions(['Anh yêu em'], ['  anh yêu em  ', 'Anh rất yêu em']), ['Anh yêu em', 'Anh rất yêu em']);
  assert.deepEqual(mergeSuggestionOptions(['Anh yêu em'], ['ANH YÊU EM']), ['Anh yêu em']);
});

test('only a nonempty dedicated message command is eligible for automatic review', async () => {
  const { autoMessageReviewText } = await import(
    'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
  );
  assert.equal(autoMessageReviewText('@veyra gợi ý tin nhắn yêu em'), 'yêu em');
  assert.equal(autoMessageReviewText('@Veyra goi y tin nhan anh yeu em'), 'anh yeu em');
  assert.equal(autoMessageReviewText('@veyra gợi ý tin nhắn   '), null);
  assert.equal(autoMessageReviewText('@veyra gợi ý câu trả lời'), null);
  assert.equal(autoMessageReviewText('yêu em'), null);
});
