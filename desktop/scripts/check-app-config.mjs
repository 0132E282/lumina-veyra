import assert from 'node:assert/strict';
import { appConfig } from '../src/shared/config.ts';
import { messengerThreadPath, projectBlobPath } from '../src/shared/cli-routes.ts';

const secondImport = await import('../src/shared/config.ts');
assert.equal(secondImport.appConfig, appConfig);
for (const domain of ['aiPrompts', 'inbox', 'mail', 'publishing', 'routes', 'urls']) {
  assert.ok(Object.hasOwn(appConfig, domain), domain);
  assert.ok(Object.isFrozen(appConfig[domain]), domain);
}

const gmail = appConfig.mail.providers.gmail;
assert.ok(Object.isFrozen(appConfig));
assert.ok(Object.isFrozen(gmail.servers));
assert.throws(() => {
  gmail.servers.imapHost = 'changed';
}, TypeError);
assert.throws(() => {
  gmail.domains.push('changed');
}, TypeError);

assert.equal(projectBlobPath('d/1', 'ảnh#%2F.png'), '/v1/projects/d%2F1/blobs/%E1%BA%A3nh%23%252F.png');
assert.equal(messengerThreadPath('messengerMessages', 'a/b'), '/v1/messenger/personal/threads/a%2Fb/messages');
assert.equal(messengerThreadPath('messengerFiles', 'a/b'), '/v1/messenger/personal/threads/a%2Fb/files');
console.log('PASS: one immutable config, nested mail defaults, and encoded CLI route segments');
