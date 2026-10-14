import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';
import { ILink, parseWire, trustedBase } from '../src/ilink.mjs';
import { chunkText, writeJson, sleep } from '../src/util.mjs';
import { createJsonlParser, PiRunner } from '../src/runner.mjs';
import { Gateway, validateCredentials, acquireLock, runGateway } from '../src/gateway.mjs';

const owner = 'owner@im.wechat';
const credentials = { userId: owner, botId: 'bot', token: 'private-token', baseUrl: 'https://ilinkai.weixin.qq.com' };
const message = (text, id = 1, extra = {}) => ({ message_type: 1, message_state: 2,
  from_user_id: owner, message_id: id, context_token: `context-${id}`,
  item_list: [{ type: 1, text_item: { text } }], ...extra });
const batch = (...msgs) => ({ msgs, get_updates_buf: 'next-cursor' });
function dispatch(store) { return store.handleReceived({ maxQueue: 2, statusText: () => 'online' }); }
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wechat-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function memory(t) { const store = new Store(':memory:'); t.after(() => store.close()); store.bind(credentials); return store; }

test('iLink endpoints are HTTPS Tencent hosts only', () => {
  assert.equal(trustedBase('https://ilinkai.weixin.qq.com'), 'https://ilinkai.weixin.qq.com');
  for (const url of ['http://ilinkai.weixin.qq.com', 'https://weixin.qq.com.evil.test', 'https://evilweixin.qq.com',
    'https://ilinkai.weixin.qq.com:444', 'https://user:secret@ilinkai.weixin.qq.com', 'https://ilinkai.weixin.qq.com/path', 'http://127.0.0.1']) {
    assert.throws(() => trustedBase(url));
  }
});
test('large wire message IDs are lossless', () => {
  assert.equal(parseWire('{"message_id":9007199254740993}').message_id, '9007199254740993');
  assert.equal(parseWire('{"message_id":9007199254740994}').message_id, '9007199254740994');
});
test('fail closed without scanner identity', () => {
  assert.throws(() => validateCredentials({ ...credentials, userId: undefined }));
  assert.throws(() => validateCredentials({ ...credentials, token: '' }));
});
test('protocol checks HTTP and business errors, disables redirects, requires context', async () => {
  let request;
  const api = new ILink(credentials, async (url, options) => { request = { url, options }; return new Response('{"ret":0}'); });
  await api.send(owner, '你好', 'ctx', 'stable-id');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.headers.Authorization, 'Bearer private-token');
  assert.equal(JSON.parse(request.options.body).msg.context_token, 'ctx');
  assert.throws(() => api.send(owner, 'hello', '', 'id'), /MISSING_CONTEXT/);
  const broken = new ILink(credentials, async () => new Response('{"ret":-2,"errmsg":"do not leak"}'));
  await assert.rejects(broken.send(owner, 'x', 'ctx', 'id'), error => error.code === -2 && !error.message.includes('leak'));
});
test('only bound owner direct complete USER messages are accepted', () => {
  assert.ok(decodeInbound(message('hello'), owner));
  for (const extra of [{ from_user_id: 'attacker' }, { group_id: 'group' }, { message_type: 2 }, { message_state: 1 }]) {
    assert.equal(decodeInbound(message('/stop', 1, extra), owner), null);
  }
  assert.equal(decodeInbound(message('x', undefined, { message_id: undefined }), owner), null);
});
test('malformed attachment with text is refused instead of partially executed', t => {
  const store = memory(t);
  const msg = message('delete it'); msg.item_list.push({ type: 2, image_item: {} });
  store.ingest(batch(msg), owner); dispatch(store);
  assert.equal(store.counts().queued, undefined);
  assert.match(store.nextReply().text, /附件未能完整读取/);
});
test('dedupe and cursor are durable, owner contexts cannot be overwritten by outsiders', t => {
  const store = memory(t);
  store.ingest(batch(message('task')), owner); store.ingest(batch(message('task')), owner);
  store.ingest(batch(message('/stop', 2, { from_user_id: 'attacker' })), owner);
  assert.equal(store.counts().received, 1); assert.equal(store.get('cursor'), 'next-cursor');
  assert.equal(store.get('context'), 'context-1');
  dispatch(store); assert.equal(store.counts().queued, 1);
  const job = store.nextJob(); assert.ok(job.session_id); assert.equal(store.nextJob(), null);
});
test('replayed old messages cannot roll back the newest reply context', t => {
  const store = memory(t);
  store.ingest(batch(message('first', 1), message('second', 2)), owner);
  store.ingest(batch(message('first', 1)), owner);
  assert.equal(store.get('context'), 'context-2');
  assert.equal(store.counts().received, 2);
});
test('batch rollback does not advance cursor or persist half a batch', t => {
  const store = memory(t);
  const poison = { get from_user_id() { throw new Error('invalid'); } };
  assert.throws(() => store.ingest(batch(message('task'), poison), owner));
  assert.equal(store.get('cursor'), ''); assert.deepEqual(store.counts(), {});
});
test('queue cap, stop, new session and last result', t => {
  const store = memory(t);
  store.ingest(batch(message('a'), message('b', 2), message('c', 3)), owner); dispatch(store);
  assert.equal(store.counts().queued, 2);
  const job = store.nextJob();
  const session = store.get('session');
  store.ingest(batch(message('/new', 4)), owner); dispatch(store);
  assert.equal(store.get('session'), session);
  store.ingest(batch(message('/stop', 5)), owner); assert.equal(dispatch(store), true);
  assert.equal(store.counts().queued, undefined); assert.equal(store.counts().cancel_requested, 1);
  store.finish(job, 'cancelled', 'stopped');
  store.ingest(batch(message('/last', 6)), owner); dispatch(store);
  store.ingest(batch(message('/new', 7)), owner); dispatch(store);
  assert.notEqual(store.get('session'), session);
});
test('account rebind clears queued messages, outbox, context and conversation', t => {
  const store = memory(t);
  store.ingest(batch(message('task')), owner); dispatch(store);
  const session = store.get('session');
  store.bind({ ...credentials, userId: 'other' });
  assert.equal(store.pendingReplies(), 0); assert.equal(store.get('context'), '');
  assert.equal(store.counts().queued, undefined); assert.notEqual(store.get('session'), session);
});
test('SQLite restart preserves queued tasks and stable outgoing IDs', t => {
  const file = path.join(temp(t), 'state.sqlite');
  let store = new Store(file); store.bind(credentials);
  store.ingest(batch(message('task')), owner); dispatch(store);
  assert.equal(store.nextReply(), null);
  store.ingest(batch(message('/task show T1', 2)), owner); dispatch(store);
  const id = store.nextReply().id; store.retry(store.nextReply()); store.close();
  store = new Store(file); t.after(() => store.close());
  assert.equal(store.counts().queued, 1); assert.equal(store.nextReply(), null);
  store.ingest(batch(message('/status', 3)), owner);
  assert.equal(store.nextReply().id, id); assert.equal(store.get('context'), 'context-3');
});
test('UTF-8 splitting and LF framing preserve Chinese, emoji, U+2028 and U+2029', () => {
  const text = '你好🙂\u2028\u2029'.repeat(1000);
  const chunks = chunkText(text, 101);
  assert.equal(chunks.join(''), text); assert.ok(chunks.every(chunk => Buffer.byteLength(chunk) <= 101));
  const events = [];
  const parse = createJsonlParser(event => events.push(event), error => { throw error; });
  const wire = JSON.stringify({ text }) + '\r\n';
  for (let i = 0; i < wire.length; i += 11) parse(wire.slice(i, i + 11));
  assert.equal(events[0].text, text); assert.equal(events.length, 1);
});
test('single instance lock excludes a second process', t => {
  const dir = temp(t), release = acquireLock(dir);
  try { assert.throws(() => acquireLock(dir), /already running/); } finally { release(); }
  acquireLock(dir)();
});

function mockExecutable(t) {
  const dir = temp(t), file = path.join(dir, 'mock-pi.mjs');
  fs.writeFileSync(file, `#!/usr/bin/env node
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{
 if(input==='hang'){setInterval(()=>{},1000);return;}
 const emit=x=>process.stdout.write(JSON.stringify(x)+'\\n');
 emit({type:'message_end',message:{role:'assistant',stopReason:input==='error'?'error':'stop',content:[{type:'text',text:'你好\\u2028🙂 '+input}]}});
 if(input!=='unsettled')emit({type:'agent_settled'});
});`, { mode: 0o700 });
  // Semantic/protocol tests need startup headroom under parallel media tests.
  // The timeout regression below still overrides this with its deliberate 80ms limit.
  return { piExecutable: file, cwd: dir, provider: 'mock', model: 'mock', thinking: 'low', taskTimeoutMs: 5000 };
}
test('runner inspects stopReason even with zero exit, waits for settled, passes literal stdin', async t => {
  const config = mockExecutable(t); const runner = new PiRunner(config, config.cwd);
  for (const text of ['--flag; echo owned', 'error', 'unsettled']) {
    const result = await runner.run({ id: 'mock', session_id: 'mock-id', text });
    assert.equal(result.status, text.startsWith('--') ? 'done' : 'failed');
  }
});
test('runner timeout terminates task and is not reported as success', async t => {
  const config = mockExecutable(t); config.taskTimeoutMs = 80;
  const runner = new PiRunner(config, config.cwd);
  const result = await runner.run({ id: 'mock', session_id: 'mock-id', text: 'hang' });
  assert.equal(result.status, 'failed'); assert.match(result.text, /超时/); assert.equal(runner.active, null);
});
test('gateway continues receiving /status and /stop while task is running', async t => {
  const dir = temp(t), store = memory(t);
  writeJson(path.join(dir, 'credentials.json'), credentials);
  const incoming = [batch(message('slow task'))], sent = [];
  const api = {
    notify: async () => {},
    updates: async (_cursor, signal) => { await sleep(10, signal); return incoming.shift() || { msgs: [] }; },
    send: async (_to, text) => { sent.push(text); },
  };
  let runs = 0, resolveRun;
  const runner = {
    active: null,
    run(job) { runs++; this.active = { job, started: Date.now() }; return new Promise(resolve => { resolveRun = resolve; }); },
    cancel() { if (this.active) { this.active = null; resolveRun({ status: 'cancelled', text: 'stopped' }); } },
  };
  const controller = new AbortController();
  const gateway = new Gateway({ provider: 'mock', model: 'mock', cwd: dir, maxQueue: 20 }, dir, store, credentials, api, runner);
  const running = gateway.run(controller.signal);
  const until = async condition => { for (let n = 0; n < 120; n++) { if (condition()) return; await sleep(25); } throw new Error('timed out'); };
  try {
    await until(() => runner.active);
    incoming.push(batch(message('/status', 2), message('/stop', 3)));
    await until(() => store.counts().cancelled === 1);
    await until(() => sent.some(text => text.includes('当前任务')));
    incoming.push(batch(message('slow task')));
    await sleep(250); assert.equal(runs, 1);
  } finally { controller.abort(); await running; }
});
test('offline status names the model source the way the online status does', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-status-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const status = () => JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8'));
  await runGateway({ modelSource: 'pi', cwd: dir }, dir, AbortSignal.abort());
  assert.equal(status().phase, 'stopped'); assert.equal(status().model, '跟随 Pi 当前配置');
  await runGateway({ modelSource: 'gateway', provider: 'openai', model: 'gpt-6-astra', cwd: dir }, dir, AbortSignal.abort());
  assert.equal(status().model, 'openai/gpt-6-astra');
});
