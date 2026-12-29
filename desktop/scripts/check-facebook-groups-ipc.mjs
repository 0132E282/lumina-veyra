import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const [cli, caller, build, capability] = await Promise.all([
  readFile('../cli/src/services/social.rs', 'utf8'), readFile('src/features/publishing/FacebookGroupsShare.tsx', 'utf8'),
  readFile('src-tauri/build.rs', 'utf8'), readFile('src-tauri/capabilities/main.json', 'utf8').then(JSON.parse),
]);
for (const command of ['messenger_sync_facebook_groups', 'messenger_facebook_groups_status', 'messenger_open_facebook']) {
  assert.ok(cli.includes(`"${command}"`), `${command}: missing CLI command`);
  assert.ok(!build.includes(`"${command}"`), `${command}: stale app manifest entry`);
  assert.ok(!capability.permissions.includes('allow-' + command.replaceAll('_', '-')), `${command}: stale capability`);
}
assert.ok(caller.includes("from '@/shared/cliBridge'"), 'Facebook group sharing must call the CLI');
console.log('PASS: three Messenger commands are served by the CLI and no longer exposed to the web view');
