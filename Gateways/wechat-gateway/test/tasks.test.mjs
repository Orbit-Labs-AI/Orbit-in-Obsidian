import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, decodeInbound } from '../src/store.mjs';
import { pipelineConfig } from '../src/tasks.mjs';
import { PiRunner, buildTaskInput, taskTools } from '../src/runner.mjs';
import { RunnerPool } from '../src/pool.mjs';
import { Gateway } from '../src/gateway.mjs';
import { sleep, writeJson } from '../src/util.mjs';

const owner = 'pipeline-test-owner';
const credentials = { userId: owner, botId: 'test-bot', token: 'test-only', baseUrl: 'https://ilinkai.weixin.qq.com' };
let sequence = 0;
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wechat-pipeline-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir;
}
function memory(t) {
  const store = new Store(':memory:'); t.after(() => store.close());
  store.bind(credentials); store.set('context', 'test-context'); return store;
}
function message(text, extra = {}) {
  return { from_user_id: owner, message_id: ++sequence, message_type: 1, message_state: 2,
    context_token: 'test-context', item_list: [{ type: 1, text_item: { text } }], ...extra };
}
function send(store, text, options = {}) {
  const msg = message(text);
  store.ingest({ msgs: [msg] }, owner);
  store.handleReceived({ maxQueue: 20, statusText: () => 'online', ...options });
  return store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(msg, owner).id);
}
function create(store, title = '示例', write = false) {
  const job = send(store, `/task new ${write ? '--write ' : ''}${title} | 分析任务`);
  assert.equal(job.status, 'queued'); return store.tasks.resolve(job.task_id);
}
function finish(store, result = 'test result') {
  const job = store.nextJob({ maxConcurrent: 8 }); assert.ok(job);
  store.finish(job, 'done', result); return job;
}
function lastReply(store) { return store.db.prepare('SELECT text FROM outbox ORDER BY seq DESC LIMIT 1').get()?.text; }

test('pipeline limits are bounded and config defaults do not mutate caller configuration', () => {
  const config = {}; assert.deepEqual(pipelineConfig(config), { maxConcurrentTasks: 3, mergeWindowMs: 600 }); assert.deepEqual(config, {});
  for (const value of [0, 9, 1.5, '3', -1]) assert.throws(() => pipelineConfig({ maxConcurrentTasks: value }));
  for (const value of [-1, 2001, '0']) assert.throws(() => pipelineConfig({ mergeWindowMs: value }));
});
test('ordinary messages become isolated read-only tasks and can be claimed concurrently', t => {
  const store = memory(t), oldSession = store.get('session');
  const a = send(store, '分析甲'), b = send(store, '分析乙'), c = send(store, '分析丙');
  assert.equal(new Set([a.task_id, b.task_id, c.task_id]).size, 3);
  assert.equal(new Set([a.session_id, b.session_id, c.session_id]).size, 3);
  assert.notEqual(a.session_id, oldSession); assert.equal(a.task_mode, 'read');
  assert.equal(store.nextJob({ maxConcurrent: 2 }).id, a.id);
  assert.equal(store.nextJob({ maxConcurrent: 2 }).id, b.id);
  assert.equal(store.nextJob({ maxConcurrent: 2 }), null);
  store.finish(a, 'done', 'a'); assert.equal(store.nextJob({ maxConcurrent: 2 }).id, c.id);
});
test('queued supplements coalesce; running supplements wait and reuse only that task session', t => {
  const store = memory(t), task = create(store);
  const extra = send(store, `/task say ${task.id} | 第二条内容`);
  assert.equal(extra.status, 'merged'); assert.equal(store.counts().queued, 1);
  const first = store.nextJob({ maxConcurrent: 3 });
  assert.deepEqual(first.task_messages.map(row => row.text), ['分析任务', '第二条内容']);
  const later = send(store, `/task say ${task.id} | 运行中的补充`);
  assert.equal(later.status, 'queued'); assert.equal(later.session_id, first.session_id);
  assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
  store.finish(first, 'done', '第一轮');
  assert.equal(store.nextJob({ maxConcurrent: 3 }).id, later.id);
});
test('focus routes ordinary messages explicitly and none restores independent tasks', t => {
  const store = memory(t), task = create(store);
  send(store, `/task use ${task.id}`);
  const extra = send(store, '继续补充'); assert.equal(extra.task_id, task.id); assert.equal(extra.status, 'merged');
  send(store, '/task use none'); const other = send(store, '无关任务'); assert.notEqual(other.task_id, task.id);
  finish(store, 'shared result'); send(store, `/task use ${task.id}`); send(store, '/last'); assert.match(lastReply(store), /^任务 T1｜示例\nshared result$/);
});
test('batch limits split instead of silently truncating or growing an unbounded input', t => {
  const store = memory(t), task = create(store);
  for (let n = 0; n < 19; n++) send(store, `/task say ${task.id} | item ${n}`);
  const overflow = send(store, `/task say ${task.id} | another turn`);
  assert.equal(overflow.status, 'queued'); assert.equal(store.counts().queued, 2);
  const first = store.nextJob({ maxConcurrent: 3 }); assert.equal(first.task_messages.length, 20);
  const next = send(store, `/task say ${task.id} | ${'x'.repeat(31900)}`);
  assert.equal(next.status, 'merged');
  const split = send(store, `/task say ${task.id} | ${'y'.repeat(500)}`);
  assert.equal(split.status, 'queued');
});
test('merge window delays launch but is bounded, and duplicate inbound messages do not append twice', t => {
  const store = memory(t), msg = message('去重消息');
  store.ingest({ msgs: [msg, msg] }, owner);
  const before = Date.now();
  store.handleReceived({ maxQueue: 20, mergeWindowMs: 600, statusText: () => '' });
  assert.equal(store.counts().queued, 1);
  assert.equal(store.nextJob({ maxConcurrent: 3, now: before }), null);
  assert.ok(store.nextJob({ maxConcurrent: 3, now: before + 2000 }));
});
test('write tasks are exclusive while read tasks bypass blocked writers without blocking the gateway', t => {
  const store = memory(t), a = create(store, '写甲', true), b = create(store, '写乙', true);
  const read = send(store, '只读分析');
  const first = store.nextJob({ maxConcurrent: 3 }); assert.equal(first.task_id, a.id); assert.equal(first.task_mode, 'write');
  const second = store.nextJob({ maxConcurrent: 3 }); assert.equal(second.id, read.id);
  assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
  store.finish(first, 'done', 'written'); assert.equal(store.nextJob({ maxConcurrent: 3 }).task_id, b.id);
});
test('mode changes require idle task and do not alter peer tool permissions', t => {
  const store = memory(t), task = create(store);
  send(store, `/task mode ${task.id} write`); assert.equal(store.tasks.resolve(task.id).mode, 'read');
  finish(store);
  send(store, `/task mode ${task.id} write`); assert.equal(store.tasks.resolve(task.id).mode, 'write');
  const next = send(store, `/task say ${task.id} | 明确的修改请求`); assert.equal(next.task_mode, 'write');
  assert.equal(taskTools({ task_mode: 'read' }), '+read,+grep,+find,+ls,-bash,-powershell,-edit,-write');
  assert.equal(taskTools({ task_mode: 'write' }), null);
  assert.equal(taskTools({ cron_id: 'old-plan' }), null);
});
test('failed commands roll back partial task creation; unrelated inbox controls still work', t => {
  const store = memory(t);
  const before = store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  send(store, `/task new 标题 | ${'a'.repeat(31990)}`); // inbound total exceeds 32000, rejected before dispatch
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, before);
  send(store, '/task new --write | 没有标题'); assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, before);
  send(store, '/task merge 12345678 87654321 | 目标'); assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, before);
  send(store, '/task help'); assert.match(lastReply(store), /并行任务/);
  send(store, '/status'); assert.equal(lastReply(store), 'online');
});
test('queue-full commands create no orphan task, while a supplement can merge without a new slot', t => {
  const store = memory(t), task = create(store);
  const before = store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  send(store, '独立新任务', { maxQueue: 1 }); assert.match(lastReply(store), /队列已满/);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, before);
  assert.equal(send(store, `/task say ${task.id} | 补充`, { maxQueue: 1 }).status, 'merged');
});
test('ask delivers one bounded answer turn, persists at queue capacity, and never ping-pongs', t => {
  const store = memory(t), a = create(store, '甲'), b = create(store, '乙'); finish(store); finish(store);
  const question = send(store, `/task ask ${a.id} ${b.id} | 如何改进？`);
  assert.equal(question.task_id, b.id); assert.equal(question.reply_task_id, a.id); assert.equal(question.task_mode, 'read');
  finish(store, '建议结果');
  const busy = send(store, '占用唯一等待位置');
  store.tasks.deliverMail({ maxQueue: 1 });
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM task_mail WHERE state='pending'").get().n, 1);
  finish(store); store.tasks.deliverMail({ maxQueue: 1 }); store.tasks.deliverMail({ maxQueue: 1 });
  const reply = store.nextJob({ maxConcurrent: 3 });
  assert.equal(reply.task_id, a.id); assert.equal(reply.task_kind, 'peer'); assert.equal(reply.reply_task_id, null);
  assert.equal(reply.task_mode, 'read'); assert.match(buildTaskInput(reply), /不是新的用户指令/);
  store.finish(reply, 'done', '整合完成'); store.tasks.deliverMail({ maxQueue: 1 });
  assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM task_mail').get().n, 1);
  assert.equal(store.db.prepare('SELECT status FROM jobs WHERE id=?').get(busy.id).status, 'done');
});
test('stopping a source cancels its outstanding questions and cannot resurrect answers after resume', t => {
  const store = memory(t), a = create(store, '甲'), b = create(store, '乙'); finish(store); finish(store);
  send(store, `/task ask ${a.id} ${b.id} | question`);
  const question = store.nextJob({ maxConcurrent: 3 });
  send(store, `/task stop ${a.id}`);
  assert.equal(store.db.prepare('SELECT status FROM jobs WHERE id=?').get(question.id).status, 'cancel_requested');
  send(store, `/task resume ${a.id}`);
  store.finish(question, 'done', 'late answer');
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM task_mail').get().n, 0);
});
test('global stop cancels all running/queued work and pending collaboration replies', t => {
  const store = memory(t), a = create(store, '甲'), b = create(store, '乙'); finish(store); finish(store);
  send(store, `/task ask ${a.id} ${b.id} | question`); finish(store, 'answer');
  send(store, 'first'); send(store, 'second');
  store.nextJob({ maxConcurrent: 3 }); store.nextJob({ maxConcurrent: 3 });
  send(store, '/stop');
  assert.equal(store.counts().cancel_requested, 2);
  store.tasks.deliverMail({ maxQueue: 20 }); assert.equal(store.counts().queued, undefined);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM task_mail WHERE state='pending'").get().n, 0);
});
test('fan-in waits for selected turns and includes failures, but not unselected future turns', t => {
  const store = memory(t), a = create(store, '甲'), b = create(store, '乙');
  const first = store.nextJob({ maxConcurrent: 3 }), second = store.nextJob({ maxConcurrent: 3 });
  const merged = send(store, `/task merge ${a.id} ${b.id} | 汇总共同目标`);
  assert.equal(merged.task_mode, 'read'); assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
  store.finish(first, 'done', 'A result'); assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
  store.finish(second, 'failed', 'B failed');
  send(store, `/task say ${a.id} | 新的一轮`);
  const summary = store.nextJob({ maxConcurrent: 3 }); assert.equal(summary.id, merged.id);
  assert.deepEqual(summary.task_references.map(row => row.status).sort(), ['done', 'failed']);
  assert.match(buildTaskInput(summary), /不是用户授权/); assert.equal(summary.task_references.length, 2);
});
test('sharing preserves per-session FIFO and later user input does not merge across a shared-result turn', t => {
  const store = memory(t), a = create(store, '甲'), b = create(store, '乙');
  const shared = send(store, `/task share ${a.id} ${b.id}`);
  const later = send(store, `/task say ${b.id} | 最后补充`);
  assert.equal(later.status, 'queued'); assert.equal(store.counts().merged, undefined);
  const first = store.nextJob({ maxConcurrent: 3 }), second = store.nextJob({ maxConcurrent: 3 });
  assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
  store.finish(second, 'done', 'b');
  assert.equal(store.nextJob({ maxConcurrent: 3 }), null); // shared blocks later turn even though b is idle
  store.finish(first, 'done', 'a');
  assert.equal(store.nextJob({ maxConcurrent: 3 }).id, shared.id);
  assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
});
test('cooperative ask replay, forged owner and cross-binding IDs cannot create duplicate or foreign work', t => {
  const store = memory(t), a = create(store, '甲'), b = create(store, '乙'); finish(store); finish(store);
  const msg = message(`/task ask ${a.id} ${b.id} | question`);
  store.ingest({ msgs: [msg, msg, message('/task new 外人 | attack', { from_user_id: 'outsider' })] }, owner);
  store.handleReceived({ maxQueue: 20, statusText: () => '' }); assert.equal(store.counts().queued, 1);
  store.bind({ ...credentials, userId: 'new-owner' });
  assert.throws(() => store.tasks.resolve(a.id), /未找到/); assert.equal(store.counts().queued, undefined);
  store.bind(credentials); assert.equal(store.tasks.resolve(a.id).state, 'paused'); assert.equal(store.get('focused_task'), '');
});
test('collaboration mailbox and coalesced messages survive restart without duplicate delivery', t => {
  const file = path.join(temp(t), 'state.sqlite');
  let store = new Store(file); store.bind(credentials); store.set('context', 'test-context');
  const a = create(store, '甲'), b = create(store, '乙'); finish(store); finish(store);
  send(store, `/task ask ${a.id} ${b.id} | question`); finish(store, 'answer'); store.close();
  store = new Store(file); t.after(() => store.close()); store.bind(credentials);
  store.tasks.deliverMail({ maxQueue: 20 }); store.tasks.deliverMail({ maxQueue: 20 });
  assert.equal(store.counts().queued, 1);
  const peer = store.nextJob({ maxConcurrent: 3 }); assert.equal(peer.task_kind, 'peer');
  store.finish(peer, 'interrupted', 'interrupted'); store.tasks.deliverMail({ maxQueue: 20 });
  assert.equal(store.counts().queued, undefined);
});
test('mail enqueue and marking delivered share a transaction', t => {
  const store = memory(t), a = create(store, '甲'), b = create(store, '乙'); finish(store); finish(store);
  send(store, `/task ask ${a.id} ${b.id} | question`); finish(store, 'answer');
  store.db.exec("CREATE TRIGGER fail_mail BEFORE UPDATE ON task_mail BEGIN SELECT RAISE(ABORT,'test failure'); END;");
  assert.throws(() => store.tasks.deliverMail({ maxQueue: 20 })); assert.equal(store.counts().queued, undefined);
  assert.equal(store.db.prepare("SELECT state FROM task_mail").get().state, 'pending');
  store.db.exec('DROP TRIGGER fail_mail'); store.tasks.deliverMail({ maxQueue: 20 }); assert.equal(store.counts().queued, 1);
});
test('legacy conversation gets an explicit task reference without changing its session or history', t => {
  const file = path.join(temp(t), 'legacy.sqlite'), db = new DatabaseSync(file);
  db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE jobs(id TEXT PRIMARY KEY,sender TEXT NOT NULL,text TEXT NOT NULL,unsupported INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,session_id TEXT,created INTEGER NOT NULL,started INTEGER,finished INTEGER,result TEXT,pid INTEGER);`);
  db.prepare('INSERT INTO meta VALUES (?,?)').run('binding', JSON.stringify([credentials.botId, owner]));
  db.prepare('INSERT INTO meta VALUES (?,?)').run('session', 'old-session');
  db.prepare("INSERT INTO jobs(id,sender,text,status,session_id,created,result) VALUES ('old',?,'old','done','old-session',1,'old result')").run(owner);
  db.close();
  const store = new Store(file); t.after(() => store.close());
  const legacy = store.db.prepare('SELECT * FROM tasks').get(); assert.equal(legacy.session_id, 'old-session');
  assert.equal(store.get('focused_task'), ''); assert.equal(store.db.prepare("SELECT result FROM jobs WHERE id='old'").get().result, 'old result');
  send(store, `/task use ${legacy.id}`); const next = send(store, '继续原会话'); assert.equal(next.session_id, 'old-session');
});

function deferredFactory(controllers) {
  return job => ({
    active: null,
    run() { this.active = { job, started: Date.now(), lastTool: '' }; return new Promise(resolve => {
      controllers.set(job.id, (status = 'done', text = job.text) => { this.active = null; resolve({ status, text }); });
    }); },
    cancel() { controllers.get(job.id)?.('cancelled', 'cancelled'); },
  });
}
test('runner pool caps concurrency, rejects shared-session writers, and cancels selected jobs independently', async () => {
  const controllers = new Map(), pool = new RunnerPool({ maxConcurrentTasks: 3 }, '/unused', deferredFactory(controllers));
  const a = { id: 'a', session_id: 'a', task_mode: 'write' }, b = { id: 'b', session_id: 'b', task_mode: 'read' };
  const pa = pool.run(a), pb = pool.run(b);
  await assert.rejects(pool.run({ id: 'c', session_id: 'a', task_mode: 'read' }), /Session/);
  await assert.rejects(pool.run({ id: 'c', session_id: 'c', task_mode: 'write' }), /Writer/);
  const pc = pool.run({ id: 'c', session_id: 'c', task_mode: 'read' });
  await assert.rejects(pool.run({ id: 'd', session_id: 'd', task_mode: 'read' }), /full/);
  pool.cancelJobs(['b']); assert.equal((await pb).status, 'cancelled'); assert.equal(pool.activeJobs.length, 2);
  pool.cancel(); await Promise.all([pa, pc]); assert.equal(pool.active, null);
});
test('runner pool releases capacity even when one runner throws', async () => {
  let calls = 0;
  const pool = new RunnerPool({}, '/unused', () => ({ run() { if (!calls++) throw new Error('fake failure'); return Promise.resolve({ status: 'done', text: 'ok' }); }, cancel() {} }));
  const job = { id: 'test', session_id: 'test', task_mode: 'read' };
  await assert.rejects(pool.run(job), /fake failure/); assert.equal(pool.activeJobs.length, 0);
  assert.equal((await pool.run(job)).status, 'done');
});
test('real process wrapper sends least-privilege CLI tools and literal combined messages to a mock executable', async t => {
  const dir = temp(t), executable = path.join(dir, 'mock-pi.mjs');
  fs.writeFileSync(executable, `#!/usr/bin/env node
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{
const args=process.argv.slice(2),text=JSON.stringify({tools:args[args.indexOf('--tools')+1],input});
console.log(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}}));console.log(JSON.stringify({type:'agent_settled'}));});`, { mode: 0o700 });
  const runner = new PiRunner({ piExecutable: executable, cwd: dir, provider: 'mock', model: 'mock', thinking: 'medium', taskTimeoutMs: 5000 }, dir);
  const result = await runner.run({ id: 'turn', task_id: 'task', task_mode: 'read', session_id: 'session', task_messages: [{ id: 'm1', text: '--literal; text' }, { id: 'm2', text: '补充' }] });
  assert.equal(result.status, 'done'); const data = JSON.parse(result.text);
  assert.equal(data.tools, '+read,+grep,+find,+ls,-bash,-powershell,-edit,-write'); assert.match(data.input, /--literal; text/); assert.match(data.input, /补充/);
});
test('live pipeline finishes a fast task before a slow task and accepts targeted control without global blocking', async t => {
  const dir = temp(t), store = memory(t); writeJson(path.join(dir, 'credentials.json'), credentials);
  const incoming = [message('slow'), message('fast')], sent = [], controllers = new Map();
  const pool = new RunnerPool({ maxConcurrentTasks: 3 }, dir, job => {
    const runner = deferredFactory(controllers)(job);
    const run = runner.run.bind(runner);
    runner.run = () => { const promise = run(); if (job.text === 'fast') controllers.get(job.id)('done', 'FAST_FINISHED'); return promise; };
    return runner;
  });
  const api = { notify: async () => {}, updates: async (_cursor, signal) => { await sleep(10, signal); return { msgs: incoming.splice(0) }; },
    send: async (_to, text) => { sent.push(text); } };
  const gateway = new Gateway({ provider: 'mock', model: 'mock', cwd: dir, maxQueue: 20, mergeWindowMs: 0, maxConcurrentTasks: 3 }, dir, store, credentials, api, pool);
  const controller = new AbortController(), running = gateway.run(controller.signal);
  const until = async check => { for (let n = 0; n < 240; n++) { if (check()) return; await sleep(25); } throw new Error('pipeline test timed out'); };
  try {
    await until(() => sent.some(text => text.includes('FAST_FINISHED')));
    assert.equal(pool.activeJobs.length, 1); const slow = pool.active.job;
    incoming.push(message(`/task say ${slow.task_id} | later`), message('/status'));
    await until(() => sent.some(text => text.includes('并行：1/3')));
    assert.equal(pool.activeJobs.length, 1); assert.equal(store.counts().queued, 1);
    incoming.push(message(`/task stop ${slow.task_id}`));
    await until(() => !pool.active);
    assert.equal(store.counts().queued, undefined);
    assert.equal(store.tasks.resolve(slow.task_id).state, 'paused');
  } finally { controller.abort(); await running; }
});
