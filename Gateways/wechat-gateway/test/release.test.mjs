import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import manifest from '../package.json' with { type: 'json' };
import lock from '../package-lock.json' with { type: 'json' };
import { ILink } from '../src/ilink.mjs';

test('package metadata remains private, attributed and version-consistent', () => {
  assert.equal(manifest.private, true);
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.repository.url, 'git+https://github.com/Orbit-Labs-AI/orbit-tools.git');
  assert.equal(manifest.repository.directory, 'Gateways/wechat-gateway');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[''].version, manifest.version);
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
});
test('wire client version follows the package instead of a stale hard-coded version', async () => {
  let body;
  const api = new ILink({}, async (_url, options) => {
    body = JSON.parse(options.body);
    return new Response('{"ret":0}');
  });
  await api.request('ilink/bot/getupdates', { body: { get_updates_buf: '' } });
  assert.deepEqual(body.base_info, { channel_version: manifest.version, bot_agent: `PiWeChatGateway/${manifest.version}` });
});
test('configuration example has placeholders and no account secrets or obsolete tool filters', () => {
  const example = JSON.parse(fs.readFileSync(new URL('../config.example.json', import.meta.url)));
  assert.equal(example.modelSource, 'pi');
  assert.equal(example.maxConcurrentTasks, 3);
  assert.ok(example.piExecutable.startsWith('/absolute/path/'));
  assert.ok(example.cwd.startsWith('/absolute/path/'));
  assert.equal(example.readOnlyTools, undefined);
  for (const name of ['token', 'userId', 'botId', 'apiKey', 'password']) assert.equal(example[name], undefined);
});
