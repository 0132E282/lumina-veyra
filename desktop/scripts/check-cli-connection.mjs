import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import {
  connectedCliPort, connectCli, disconnectCli, downloadLuminaBlob, pollLuminaEvents, requestLuminaCli, uploadLuminaBlob,
} from '../src/shared/luminaCli.ts';
import { appConfig } from '../src/shared/config.ts';

const token = randomBytes(32).toString('hex');
const seen = [];
let accept = true;
let invalidEnvelope = false;
let bytes = Buffer.alloc(0);
const routes = appConfig.routes;

async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const handlers = {
  async [routes.dispatch](request, reply) {
    const call = JSON.parse(await body(request));
    seen.push(call.command);
    const requestId = invalidEnvelope ? 'wrong-request' : call.requestId;
    reply.end(JSON.stringify({ requestId, schemaVersion: 1, data: { appVersion: '1.0', platform: 'test' } }));
  },
  async [routes.events](_request, reply) {
    reply.end(JSON.stringify({ events: [{ id: 1, topic: 'hello', event: {} }], latest: 1, lost: false }));
  },
  async '/v1/projects/test%2Fproject/blobs/icon%23one'(request, reply) {
    if (request.method === 'PUT') bytes = await body(request);
    reply.end(bytes);
  },
};

const server = createServer((request, reply) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  assert.ok(!request.url.includes(token));
  if (!accept || request.headers.authorization !== 'Bearer ' + token) {
    reply.writeHead(401).end();
    return;
  }
  assert.ok(Object.hasOwn(handlers, path));
  void handlers[path](request, reply);
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const port = String(server.address().port);
try {
  await assert.rejects(requestLuminaCli('app_ping', {}), /kết nối/);
  for (const invalid of ['http://remote.test', '0', '65536', port + '/test']) {
    await assert.rejects(connectCli(invalid, token), /Cổng/);
  }
  await assert.rejects(connectCli(port, ''), /Token/);
  assert.equal(seen.length, 0);
  await assert.rejects(connectCli(port, '0'.repeat(64)), /Không kết nối/);
  invalidEnvelope = true;
  await assert.rejects(connectCli(port, token), /Không kết nối/);
  assert.equal(connectedCliPort(), null);

  invalidEnvelope = false;
  await connectCli(port, token);
  assert.equal(connectedCliPort(), Number(port));
  assert.deepEqual(await requestLuminaCli('app_ping', {}), { appVersion: '1.0', platform: 'test' });
  assert.equal((await pollLuminaEvents(0)).events[0].topic, 'hello');
  await uploadLuminaBlob('test/project', 'icon#one', Uint8Array.of(4, 2));
  assert.deepEqual(new Uint8Array(await downloadLuminaBlob('test/project', 'icon#one')), Uint8Array.of(4, 2));
  disconnectCli();
  await assert.rejects(requestLuminaCli('app_ping', {}), /kết nối/);
  assert.equal(server.listening, true);
  await connectCli(port, token);

  accept = false;
  await assert.rejects(pollLuminaEvents(0), /401/);
  assert.equal(connectedCliPort(), null);
  console.log('PASS: authenticated loopback attach, dispatch, events, blobs, disconnect, reconnect and revoked token');
} finally {
  disconnectCli();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
