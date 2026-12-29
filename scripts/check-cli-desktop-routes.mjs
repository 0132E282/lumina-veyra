import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function catalog(project) {
  const file = new URL(`../${project}/configs/routes.json`, import.meta.url);
  return JSON.parse(await readFile(file, 'utf8'));
}

test('the CLI serves the route templates used by the desktop client', async () => {
  const [client, server] = await Promise.all([catalog('desktop'), catalog('cli')]);
  assert.ok(Object.keys(client).length > 0, 'the desktop route catalog must contain its client endpoints');
  for (const [name, template] of Object.entries(client)) {
    assert.ok(Object.hasOwn(server, name), `missing CLI route for ${name}`);
    assert.equal(server[name], template, `incompatible route template for ${name}`);
  }
});
