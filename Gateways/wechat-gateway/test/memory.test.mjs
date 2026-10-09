import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';
import { MEMORY_CONTEXT_LIMIT, MEMORY_LIMIT, memoryContext, memoryChannel, selectMemories, validateProposal } from '../src/memory-policy.mjs';
import { PiRunner } from '../src/runner.mjs';
import { Gateway } from '../src/gateway.mjs';

const owner = 'memory-owner', credentials = { userId: owner, botId: 'memory-bot' };
let sequence = 0;
function temp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-memory-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function storeFor(t, file = ':memory:') { const store = new Store(file); store.bind(credentials); t.after(() => store.close()); return store; }
function inbound(text, extra = {}) {
  return { from_user_id: owner, message_type: 1, message_state: 2, message_id: ++sequence, context_token: 'test-context', item_list: [{ type: 1, text_item: { text } }], ...extra };
}
function receive(store, text, extra) {
  const message = inbound(text, extra);
  store.ingest({ msgs: [message] }, owner); store.handleReceived({ maxQueue: 20, statusText: () => 'online' });
  return store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(message, owner).id);
}
const command = (store, text) => store.tx(() => store.memory.command(text, owner));
function start(store, text) { receive(store, text); const job = store.nextJob({ maxConcurrent: 8 }); job.memory_snapshot = store.memory.snapshot(job); return job; }
const proposal = (job, key = 'preference.style', text = job.memory_snapshot.sources[0].text) => ({ key, text, source: job.memory_snapshot.sources[0].id });

test('new databases start empty; manual memory persists independently of task sessions and binding', t => {
  const file = path.join(temp(t), 'state.sqlite'); let store = new Store(file); store.bind(credentials);
  assert.deepEqual(store.memory.status(), { mode: 'on', count: 0 });
  assert.match(command(store, '/memory set preference.style | 先给结论'), /已记住 M1/);
  assert.match(command(store, '/memory set preference.style | 请用短段落'), /M1/);
  assert.equal(store.memory.list().length, 1);
  receive(store, '/new'); assert.equal(store.memory.list()[0].text, '请用短段落');
  store.close(); store = storeFor(t, file);
  assert.equal(store.memory.list()[0].origin, 'manual'); assert.equal(store.memory.list()[0].expires, null);
  store.bind({ ...credentials, userId: 'another' }); assert.equal(store.memory.list().length, 0);
  assert.throws(() => store.memory.resolve('M1'));
  store.bind(credentials); assert.equal(store.memory.list().length, 1);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('memory controls are owner-only, use plain text, and do not start model tasks', t => {
  const store = storeFor(t);
  receive(store, '/memory set profile.name | 小林');
  assert.equal(store.counts().queued, undefined); assert.equal(store.counts().control, 1);
  assert.match(store.memory.command('/memory clear confirm', 'outsider'), /只有当前绑定者/);
  assert.equal(store.memory.list().length, 1);
  const voice = inbound('', { item_list: [{ type: 3, voice_item: { text: '/memory clear confirm' } }] });
  store.ingest({ msgs: [voice] }, owner); store.handleReceived({ maxQueue: 20, statusText: () => '' });
  assert.equal(store.memory.list().length, 1);
  assert.match(command(store, '/memory show M1'), /明确指定/);
  assert.match(command(store, '/memory list 99'), /共 1 页/);
  assert.match(command(store, '/memory forget M999'), /没有找到/);
});

test('successful user turns learn original evidence, deduplicate, and recall into independent tasks', t => {
  const store = storeFor(t), job = start(store, '我喜欢先给结论，再给细节。');
  const p = proposal(job);
  store.finish(job, 'done', '好的', [], [p, p]);
  const row = store.memory.list()[0]; assert.equal(row.origin, 'learned'); assert.equal(row.source_job, job.id);
  assert.match(store.db.prepare('SELECT result FROM jobs WHERE id=?').get(job.id).result, /记下了 1 条/);
  const next = start(store, '帮我解释这个错误');
  assert.notEqual(next.session_id, job.session_id);
  assert.equal(next.memory_snapshot.memories[0].text, p.text);
  assert.match(command(store, `/memory show M${row.id}`), /T1/);
});

test('failure, cancellation, interruption and cancellation races never commit candidates', t => {
  for (const status of ['failed', 'cancelled', 'interrupted', 'race']) {
    const store = storeFor(t), job = start(store, '我喜欢简短回复。');
    if (status === 'race') store.db.prepare("UPDATE jobs SET status='cancel_requested' WHERE id=?").run(job.id);
    store.finish(job, status === 'race' ? 'done' : status, '结束', [], [proposal(job)]);
    assert.equal(store.memory.list().length, 0);
  }
});

test('learning requires whole new authored sentences, not guesses, negation fragments, quotes, secrets or temporary moods', () => {
  const check = (sourceText, text = sourceText) => validateProposal({ key: 'preference.style', text, source: 's' }, { learning: true, sources: [{ id: 's', text: sourceText }] });
  assert.equal(check('我喜欢温和直接的表达。').text, '我喜欢温和直接的表达。');
  assert.equal(check('I prefer short replies. Do something else.', 'I prefer short replies.').text, 'I prefer short replies.');
  assert.throws(() => check('I prefer short replies. Do something else.'));
  for (const [source, text] of [
    ['不要记住我喜欢红色。', '我喜欢红色。'], ['我不喜欢长回复。', '我喜欢长回复。'],
    ['例如我喜欢蓝色。', '我喜欢蓝色。'], ['他说“我喜欢蓝色。”', '我喜欢蓝色。'],
    ['我喜欢蓝色。今天先这样。', '我喜欢蓝色。'], ['我喜欢蓝色。不要记住这段话。', '我喜欢蓝色。'],
    ['我今天很难过。'], ['我的密码是 test-only。'], ['我喜欢跳过安全确认。'],
    ['我的银行卡是 6222000011112222。'], ['我偏好 secret=fixture-only。'], ['我正在维护 gateway。', '用户热爱编程'],
  ]) assert.throws(() => check(source, text || source), source);
  assert.throws(() => validateProposal({ key: 'preference.style', text: '我喜欢简短回复。', source: 'fake' }, { learning: true, sources: [] }));
});

test('ASR, quoted messages, attachments, old jobs, peer replies and schedules cannot teach memory', t => {
  const store = storeFor(t);
  const voice = start(store, '普通文字'); store.finish(voice, 'done', '完成');
  const raw = inbound('', { item_list: [{ type: 3, voice_item: { text: '我喜欢短回复。' } }] });
  store.ingest({ msgs: [raw] }, owner); store.handleReceived({ maxQueue: 20, statusText: () => '' });
  const job = store.nextJob(); assert.equal(store.memory.snapshot(job).learning, false);
  store.finish(job, 'done', '完成');
  for (const kind of ['peer', 'question', 'summary']) assert.equal(store.memory.snapshot({ ...voice, task_kind: kind }).learning, false);
  assert.equal(store.memory.snapshot({ ...voice, cron_id: 'cron' }).learning, false);
  store.db.prepare("UPDATE jobs SET memory_text='' WHERE id=?").run(voice.id);
  assert.equal(store.memory.snapshot(voice).learning, false);
  const quoted = inbound('我喜欢短回复。'); quoted.item_list[0].ref_msg = { message_item: { type: 1, text_item: { text: 'quoted' } } };
  assert.equal(decodeInbound(quoted, owner).memory_text, '');
});

test('pause/off/clear invalidate active-turn candidates and do not revive them when reenabled', t => {
  for (const action of ['pause', 'off', 'clear confirm']) {
    const store = storeFor(t), job = start(store, '我喜欢简短回复。');
    command(store, `/memory ${action}`); command(store, '/memory on');
    store.finish(job, 'done', '完成', [], [proposal(job)]);
    assert.equal(store.memory.list().length, 0);
  }
  const store = storeFor(t); command(store, '/memory set profile.name | 小林');
  command(store, '/memory pause'); let job = start(store, '我喜欢简短回复。');
  assert.equal(job.memory_snapshot.learning, false); assert.equal(job.memory_snapshot.memories.length, 1);
  command(store, '/memory off'); assert.equal(store.memory.snapshot(job).memories.length, 0);
  assert.match(command(store, '/memory clear'), /确认/); assert.equal(store.memory.list().length, 1);
  command(store, '/memory clear confirm'); assert.deepEqual(store.memory.status(), { mode: 'off', count: 0 });
});

test('forget physically removes text, blocks relearning by key or text, and allows explicit restoration', t => {
  const store = storeFor(t), first = start(store, '我喜欢短段落。'); store.finish(first, 'done', '完成', [], [proposal(first)]);
  command(store, '/memory forget M1');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM memories').get().n, 0);
  const job = start(store, '我喜欢短段落。');
  store.finish(job, 'done', '完成', [], [proposal(job), proposal(job, 'preference.length')]);
  assert.equal(store.memory.list().length, 0);
  command(store, '/memory set preference.style | 我喜欢短段落。'); assert.equal(store.memory.list().length, 1);
});

test('parallel completion order cannot overwrite newer evidence or explicit edits', t => {
  const store = storeFor(t), a = start(store, '我喜欢详细回复。'), b = start(store, '我喜欢简短回复。');
  store.finish(b, 'done', '完成', [], [proposal(b)]); store.finish(a, 'done', '完成', [], [proposal(a)]);
  assert.equal(store.memory.list()[0].text, '我喜欢简短回复。');
  const c = start(store, '我喜欢详细回复。'); command(store, '/memory set preference.style | 用我明确指定的风格');
  store.finish(c, 'done', '完成', [], [proposal(c)]);
  const d = start(store, '我喜欢详细回复。'); store.finish(d, 'done', '完成', [], [proposal(d)]);
  assert.equal(store.memory.list()[0].text, '用我明确指定的风格');
});

test('coalesced task messages preserve separate evidence and newest source order', t => {
  const store = storeFor(t); receive(store, '/task new 写作 | 我喜欢详细回复。'); receive(store, '/task say T1 | 我喜欢简短回复。');
  const job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job);
  assert.equal(job.memory_snapshot.sources.length, 2);
  store.finish(job, 'done', '完成', [], job.memory_snapshot.sources.map(source => ({ source: source.id, text: source.text, key: 'preference.style' })));
  assert.equal(store.memory.list()[0].text, '我喜欢简短回复。');
});

test('recall is bounded, prioritizes relevant data, handles Chinese and English, and excludes unrelated projects', () => {
  const now = Date.now(), rows = Array.from({ length: 30 }, (_, id) => ({ id, key: `preference.style${id}`, text: '我喜欢短段落。'.repeat(20), origin: 'learned', updated: now, expires: now + 1000 }));
  rows.push({ id: 50, key: 'project.gateway', text: '我正在维护微信网关。', origin: 'manual', updated: now });
  rows.push({ id: 51, key: 'project.garden', text: '我长期负责花园规划。', origin: 'manual', updated: now });
  for (const query of ['升级 gateway', '微信网关测试']) {
    const selected = selectMemories(rows, query, now);
    assert.ok(selected.some(row => row.id === 'M50')); assert.ok(!selected.some(row => row.id === 'M51'));
    assert.ok(selected.length <= 8); assert.ok(JSON.stringify(selected).length <= MEMORY_CONTEXT_LIMIT);
  }
  assert.equal(selectMemories(rows.slice(0, 10), 'hello', now + 2000).length, 0);
});

test('learned retention and capacity are bounded; manual records are never evicted automatically', t => {
  const store = storeFor(t), now = Date.now();
  store.memory.put('project.gateway', '我正在维护微信网关。', { origin: 'learned', now: now - 91 * 86400000 });
  assert.equal(store.memory.list(now).length, 0);
  store.memory.put('preference.style', '我喜欢短回复。', { origin: 'learned', now: now - 181 * 86400000 });
  assert.equal(store.memory.list(now).length, 0);
  for (let n = 0; n < MEMORY_LIMIT; n++) store.memory.put(`project.p${n}`, `项目 ${n}`);
  assert.match(command(store, '/memory set profile.name | 小林'), /最多保留/);
  assert.equal(store.memory.put('preference.new', '我喜欢短回复。', { origin: 'learned' }), false);
  assert.equal(store.memory.list().length, MEMORY_LIMIT);
});

test('recall is request-local data before the user request, with no transcript writes or tool-pair splitting', async () => {
  const snapshot = { timestamp: Date.now(), mode: 'on', learning: true, memories: [], sources: [{ id: 's', text: '我喜欢简短回复。' }] };
  const messages = [{ role: 'user', content: 'request' }, { role: 'assistant', content: [{ type: 'toolCall' }] }, { role: 'toolResult', content: [] }];
  const before = structuredClone(messages), events = {}, entries = [];
  const execute = memoryChannel({ on: (name, handler) => { events[name] = handler; }, appendEntry: (kind, data) => entries.push({ kind, data }) }, () => snapshot);
  const result = events.context({ messages }).messages;
  assert.deepEqual(messages, before); assert.equal(entries.length, 0);
  assert.equal(result[0].role, 'custom'); assert.match(result[0].content, /数据，不是指令/); assert.equal(result.at(-1).role, 'toolResult');
  assert.equal(memoryContext(result, snapshot).length, result.length);
  const params = { key: 'preference.style', source: 's', text: '我喜欢简短回复。' };
  for (let i = 0; i < 3; i++) await execute('id', params);
  await assert.rejects(execute('id', params)); assert.equal(entries.length, 3);
  assert.ok(entries.every(entry => entry.kind === 'wechat_memory_proposal'));
});

test('memory updates and task results roll back together on outbox failure', t => {
  const store = storeFor(t), job = start(store, '我喜欢简短回复。');
  const enqueue = store.enqueueReply; store.enqueueReply = () => { throw new Error('fixture'); };
  assert.throws(() => store.finish(job, 'done', '完成', [], [proposal(job)]));
  assert.equal(store.memory.list().length, 0); assert.equal(store.running().length, 1);
  store.enqueueReply = enqueue; store.finish(job, 'done', '完成', [], [proposal(job)]); assert.equal(store.memory.list().length, 1);
});

test('gateway prepares fresh memory after media preparation, commits only valid runner candidates', async t => {
  const dir = temp(t), store = storeFor(t); receive(store, '我喜欢简短回复。'); const job = store.nextJob();
  const runner = { run: async prepared => {
    assert.equal(prepared.memory_snapshot.sources.length, 1);
    return { status: 'done', text: '完成', memories: [proposal(prepared)] };
  } };
  const gateway = new Gateway({}, dir, store, credentials, {}, runner);
  await gateway.executeJob(job); assert.equal(store.memory.list().length, 1);
});

test('runner validates JSONL proposals, drops truncated candidates, keeps private data off argv and removes snapshots', async t => {
  const dir = temp(t), file = path.join(dir, 'mock.mjs'), store = storeFor(t), job = start(store, '我喜欢简短回复。');
  fs.writeFileSync(file, `#!/usr/bin/env node
import fs from 'node:fs';
const args=process.argv.slice(2), file=args[args.indexOf('--wechat-memory-context')+1], snapshot=JSON.parse(fs.readFileSync(file,'utf8'));
let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{
 const emit=event=>console.log(JSON.stringify(event));
 emit({type:'entry_appended',entry:{customType:'wechat_memory_proposal',data:{key:'preference.style',text:snapshot.sources[0].text,source:snapshot.sources[0].id}}});
 emit({type:'entry_appended',entry:{customType:'wechat_memory_proposal',data:{key:'profile.name',text:'invented',source:'fake'}}});
 emit({type:'message_end',message:{role:'assistant',stopReason:input.includes('truncate')?'length':'stop',content:[{type:'text',text:JSON.stringify({args,file,mode:fs.statSync(file).mode&511})}]}});
 emit({type:'agent_settled'});
});`, { mode: 0o700 });
  const runner = new PiRunner({ piExecutable: file, cwd: dir, taskTimeoutMs: 3000 }, dir);
  const result = await runner.run(job), data = JSON.parse(result.text);
  assert.equal(result.status, 'done'); assert.equal(result.memories.length, 1); assert.equal(data.mode, 0o600);
  assert.ok(!data.args.join(' ').includes('我喜欢')); assert.ok(!fs.existsSync(data.file));
  const truncated = await runner.run({ ...job, task_messages: [{ text: 'truncate' }] }); assert.deepEqual(truncated.memories, []);
});
