// Bản dựng prompt dự phòng của trình duyệt phải giống hệt CLI: cùng kiểm theo cli/fixtures/ai-prompts.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { esbuildToml } from './toml.mjs';

const bundle = await build({ plugins: [esbuildToml],
  entryPoints: ['src/prompts/browser.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});
const { buildBrowserPrompt } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
);
const cases = JSON.parse(await readFile(new URL('../../cli/fixtures/ai-prompts.json', import.meta.url), 'utf8'));

test('browser prompts match the CLI fixtures byte for byte', () => {
  assert.ok(cases.length >= 50);
  for (const { name, spec, expected } of cases) assert.equal(buildBrowserPrompt(spec), expected, name);
});
