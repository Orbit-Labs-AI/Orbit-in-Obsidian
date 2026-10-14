import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.mjs';
import { CronInputError, MAX_SCHEDULES, nextCronTime } from '../src/cron.mjs';
import { buildTaskInput } from '../src/runner.mjs';
import { Gateway } from '../src/gateway.mjs';
import { writeJson, sleep } from '../src/util.mjs';

const owner = 'cron-owner@im.wechat';
const credentials = { userId: owner, botId: 'test-bot', token: 'test-only', baseUrl: 'https://ilinkai.weixin.qq.com' };
const base = Date.parse('2026-10-08T00:00:00Z');
const minute = 60000;
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-wechat-cron-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function memory(t) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.bind(credentials); store.set('context', 'test-context');
  return store;
}
function command(store, text, now = base, maxQueue = 20, sender = owner) {
  return store.tx(() => store.cron.command(text, sender, { maxQueue, now }));
}
function add(store, expression = '* * * * *', prompt = '只报告测试结果', now = base) {
  assert.match(command(store, `/cron add ${expression} | ${prompt}`, now), /已创建/);
  return store.cron.list().at(-1);
}
function jobs(store) { return store.db.prepare('SELECT * FROM jobs WHERE cron_id IS NOT NULL ORDER BY rowid').all(); }
function message(text, id, extra = {}) {
  return { message_type: 1, message_state: 2, from_user_id: owner, message_id: id,
    context_token: `test-context-${id}`, item_list: [{ type: 1, text_item: { text } }], ...extra };
}
function receive(store, ...msgs) {
  store.ingest({ msgs, get_updates_buf: 'test-cursor' }, owner);
  return store.handleReceived({ maxQueue: 20, statusText: () => 'online' });
}

test('five-field cron, Beijing default, lists/ranges/steps and strict future occurrence', () => {
  assert.equal(nextCronTime('0 9 * * *', 'Asia/Shanghai', base), Date.parse('2026-10-08T01:00:00Z'));
  assert.equal(nextCronTime('0 9 * * *', 'UTC', base), Date.parse('2026-10-08T09:00:00Z'));
  assert.equal(nextCronTime('*/15 * * * *', 'UTC', base), base + 15 * minute);
  assert.equal(nextCronTime('5,10 1-3 * * *', 'UTC', base), base + 65 * minute);
  assert.equal(nextCronTime('0 9 * * 1-5', 'UTC', Date.parse('2026-10-09T10:00:00Z')), Date.parse('2026-10-12T09:00:00Z'));
  assert.equal(nextCronTime('0 9 * * 0', 'UTC', base), nextCronTime('0 9 * * 7', 'UTC', base));
  assert.equal(nextCronTime('* * * * *', 'UTC', base + 59123), base + minute);
});
test('day-of-month and weekday use conventional OR; timezone respects DST', () => {
  assert.equal(nextCronTime('0 9 1 * 0', 'UTC', base), Date.parse('2026-10-11T09:00:00Z'));
  assert.equal(nextCronTime('0 9 * * *', 'America/New_York', Date.parse('2026-03-07T14:00:00Z')), Date.parse('2026-03-08T13:00:00Z'));
  assert.equal(nextCronTime('0 9 * * *', 'America/New_York', Date.parse('2026-10-31T13:00:00Z')), Date.parse('2026-11-01T14:00:00Z'));
});
test('invalid, seconds, hashed and unbounded syntax is rejected without parser internals', () => {
  for (const expression of ['', '* * * * * *', '@daily', 'H * * * *', '0 9 * JAN MON', '60 * * * *', '*/0 * * * *', '0 0 31 2 *', '*'.repeat(201)]) {
    assert.throws(() => nextCronTime(expression, 'UTC', base), CronInputError, expression);
  }
  for (const tz of ['Not/A_Timezone', '', 'UTC;touch /tmp/x', 'x'.repeat(81)]) {
    assert.throws(() => nextCronTime('* * * * *', tz, base), /时区/);
  }
});
test('add/list/show accept task pipes and custom zones, commands never become model tasks', t => {
  const store = memory(t);
  receive(store, message('/cron add --tz UTC 0 9 * * * | 保留 a | b，不执行 shell', 1));
  const row = store.cron.list()[0];
  assert.equal(row.timezone, 'UTC'); assert.equal(row.prompt, '保留 a | b，不执行 shell');
  assert.equal(store.counts().queued, undefined); assert.equal(store.counts().control, 1);
  assert.match(command(store, '/cron list'), new RegExp(`计划 P${row.display_no}`));
  assert.equal(store.cron.resolve(`P${row.display_no}`).id, row.id);
  assert.match(command(store, `/cron show ${row.id.slice(0, 8)}`), /暂无/);
  assert.match(command(store, '/cron help'), /五字段/);
  assert.match(command(store, '/cron'), /保留 a/);
});
test('only complete bound-owner private messages can create schedules; replays deduplicate', t => {
  const store = memory(t), text = '/cron add * * * * * | 示例';
  receive(store, message(text, 1, { from_user_id: 'outsider' }), message(text, 2, { group_id: 'group' }),
    message(text, 3, { message_type: 2 }), message(text, 4, { message_state: 1 }));
  assert.equal(store.cron.list().length, 0);
  const mixed = message(text, 5); mixed.item_list.push({ type: 2 });
  receive(store, mixed); assert.equal(store.cron.list().length, 0);
  receive(store, message(text, 6)); receive(store, message(text, 6));
  assert.equal(store.cron.list().length, 1);
  assert.match(command(store, '/cron list', base, 20, 'outsider'), /只有当前绑定者/);
});
test('invalid commands, prompt limits and schedule limits leave no partial schedule', t => {
  const store = memory(t);
  for (const text of ['/cron add * * * * *', '/cron add * * * * * | ', `/cron add * * * * * | ${'x'.repeat(4001)}`,
    '/cron add * * * * * * | x', '/cron add --tz Missing/Zone * * * * * | x']) {
    assert.doesNotMatch(command(store, text), /已创建/);
    assert.equal(store.cron.list().length, 0);
  }
  assert.match(command(store, '/cron delete %'), /编号/);
  assert.match(command(store, '/cron pause 12345678'), /没有找到/);
  for (let n = 0; n < MAX_SCHEDULES; n++) add(store, '0 9 * * *', `任务 ${n}`);
  assert.match(command(store, '/cron add * * * * * | 多余任务'), /最多保存/);
  assert.equal(store.cron.list().length, MAX_SCHEDULES);
});
test('inbox command, schedule and reply commit atomically and can safely retry', t => {
  const store = memory(t);
  store.ingest({ msgs: [message('/cron add * * * * * | 示例', 1)] }, owner);
  const enqueue = store.enqueueReply;
  store.enqueueReply = () => { throw new Error('test write failure'); };
  assert.throws(() => store.handleReceived({ maxQueue: 20, statusText: () => '' }));
  assert.equal(store.cron.list().length, 0); assert.equal(store.counts().received, 1);
  store.enqueueReply = enqueue;
  store.handleReceived({ maxQueue: 20, statusText: () => '' });
  assert.equal(store.cron.list().length, 1); assert.equal(store.counts().control, 1);
});
test('each due occurrence queues once, with an independent session and DB uniqueness guard', t => {
  const store = memory(t), originalSession = store.get('session'), row = add(store);
  assert.equal(store.cron.tick({ maxQueue: 20, now: base }), 0);
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run }), 1);
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run }), 0);
  const job = jobs(store)[0];
  assert.equal(job.cron_due, row.next_run); assert.equal(job.sender, owner);
  assert.notEqual(job.session_id, originalSession);
  assert.throws(() => store.cron.enqueue(row, row.next_run, row.next_run));
  store.finish(store.nextJob(), 'done', '完成测试');
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run + minute }), 1);
  assert.notEqual(jobs(store)[1].session_id, job.session_id);
  assert.equal(store.get('session'), originalSession);
  assert.match(command(store, `/cron show ${row.id}`), /等待中/);
  const replies = store.db.prepare('SELECT text FROM outbox').all();
  assert.ok(replies.some(reply => /^T\d+\n\n完成测试/.test(reply.text)));
});
test('clock rollback plus resume does not execute an already handled timestamp or crash', t => {
  const store = memory(t), row = add(store);
  store.cron.tick({ maxQueue: 20, now: row.next_run });
  store.finish(store.nextJob(), 'done', 'already handled');
  command(store, `/cron pause ${row.id}`, base);
  command(store, `/cron resume ${row.id}`, base);
  assert.equal(store.cron.resolve(row.id).next_run, row.next_run);
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run }), 0);
  assert.equal(store.cron.resolve(row.id).last_skip_reason, 'duplicate');
  assert.equal(jobs(store).length, 1);
});
test('schedule cursor rolls back with a failed queue insertion', t => {
  const store = memory(t), row = add(store), enqueue = store.cron.enqueue;
  store.cron.enqueue = function (...args) { enqueue.apply(this, args); throw new Error('test failure'); };
  assert.throws(() => store.cron.tick({ maxQueue: 20, now: row.next_run }));
  assert.equal(store.cron.resolve(row.id).next_run, row.next_run); assert.equal(jobs(store).length, 0);
  store.cron.enqueue = enqueue;
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run }), 1);
});
test('queued, running and stopping instances prevent overlapping copies', t => {
  for (const status of ['queued', 'running', 'cancel_requested']) {
    const store = memory(t), row = add(store);
    store.cron.tick({ maxQueue: 20, now: row.next_run });
    store.db.prepare('UPDATE jobs SET status=? WHERE cron_id=?').run(status, row.id);
    assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run + minute }), 0);
    assert.equal(store.cron.resolve(row.id).last_skip_reason, 'busy'); assert.equal(jobs(store).length, 1);
  }
});
test('queue cap skips a due run; /stop retains its original one-shot semantics', t => {
  const store = memory(t), row = add(store);
  receive(store, message('普通任务', 1));
  assert.equal(store.cron.tick({ maxQueue: 1, now: row.next_run }), 0);
  assert.equal(store.cron.resolve(row.id).last_skip_reason, 'full');
  assert.equal(receive(store, message('/stop', 2)), true);
  assert.equal(store.cron.resolve(row.id).enabled, 1);
  assert.equal(store.cron.tick({ maxQueue: 1, now: row.next_run + minute }), 1);
});
test('missed schedules fast-forward without catch-up; no context means no scheduled execution', t => {
  const store = memory(t), row = add(store);
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run + 10 * minute }), 0);
  assert.equal(jobs(store).length, 0);
  const updated = store.cron.resolve(row.id);
  assert.equal(updated.last_skip_reason, 'missed'); assert.ok(updated.next_run > row.next_run + 10 * minute);
  store.set('context', '');
  assert.equal(store.cron.tick({ maxQueue: 20, now: updated.next_run }), 0);
  store.set('context', 'refreshed-test-context');
  assert.equal(store.cron.tick({ maxQueue: 20, now: updated.next_run + 59999 }), 1);
});
test('invalid persisted schedule is paused with one safe notification, not an endless error loop', t => {
  const store = memory(t), row = add(store);
  store.db.prepare("UPDATE cron_schedules SET expression='broken' WHERE id=?").run(row.id);
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run }), 0);
  assert.equal(store.cron.resolve(row.id).enabled, 0);
  assert.equal(store.pendingReplies(), 1);
  store.cron.tick({ maxQueue: 20, now: row.next_run + minute });
  assert.equal(store.pendingReplies(), 1);
});
test('pause/delete cancel queued runs, preserve history and do not terminate running work', t => {
  const store = memory(t), first = add(store), second = add(store);
  store.cron.tick({ maxQueue: 20, now: base + minute });
  const running = store.nextJob();
  assert.match(command(store, `/cron pause ${first.id}`), /已暂停/);
  assert.equal(store.running()[0].id, running.id);
  command(store, `/cron delete ${second.id}`);
  assert.equal(store.cron.list().length, 1);
  assert.equal(jobs(store).find(job => job.cron_id === second.id).status, 'cancelled');
  assert.equal(jobs(store).length, 2);
  command(store, '/cron pause all'); assert.equal(store.cron.counts().enabled, 0);
  const now = base + 60 * minute;
  command(store, `/cron resume ${first.id}`, now);
  assert.ok(store.cron.resolve(first.id).next_run > now);
  const next = store.cron.resolve(first.id).next_run;
  command(store, `/cron resume ${first.id}`, now + 1);
  assert.equal(store.cron.resolve(first.id).next_run, next);
});
test('run-now is literal, non-overlapping, repeat-safe and leaves the schedule paused', t => {
  const store = memory(t), row = add(store);
  command(store, `/cron pause ${row.id}`);
  receive(store, message(`/cron run ${row.id}`, 1));
  receive(store, message(`/cron run ${row.id}`, 1));
  assert.equal(jobs(store).length, 1);
  assert.equal(jobs(store)[0].cron_due, null);
  assert.equal(store.cron.resolve(row.id).enabled, 0);
  assert.equal(store.cron.resolve(row.id).next_run, row.next_run);
  assert.match(command(store, `/cron run ${row.id}`), /不重复/);
  store.finish(store.nextJob(), 'done', 'test');
  receive(store, message('占用队列', 2));
  assert.match(command(store, `/cron run ${row.id}`, base, 1), /队列已满/);
});
test('rebind pauses old schedules and isolates lists, IDs and jobs; token refresh does not', t => {
  const store = memory(t), row = add(store);
  store.bind({ ...credentials, token: 'refreshed-test-token' });
  assert.equal(store.cron.resolve(row.id).enabled, 1);
  store.cron.tick({ maxQueue: 20, now: row.next_run });
  store.bind({ ...credentials, userId: 'different-owner' });
  assert.equal(store.cron.list().length, 0); assert.equal(store.counts().queued, undefined);
  assert.throws(() => store.cron.resolve(row.id), /没有找到/);
  store.bind(credentials);
  assert.equal(store.cron.resolve(row.id).enabled, 0);
  assert.equal(store.get('context'), '');
});
test('restart preserves schedules and occurrence deduplication; missed downtime is not replayed', t => {
  const file = path.join(temp(t), 'test.sqlite');
  let store = new Store(file); store.bind(credentials); store.set('context', 'test-context');
  const row = add(store);
  store.cron.tick({ maxQueue: 20, now: row.next_run });
  store.close();
  store = new Store(file); t.after(() => store.close()); store.bind(credentials);
  assert.equal(store.cron.resolve(row.id).enabled, 1);
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run }), 0);
  assert.equal(jobs(store).length, 1);
  const job = store.nextJob(); store.finish(job, 'interrupted', 'test interruption');
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run }), 0);
  assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run + 60 * minute }), 0);
  assert.equal(jobs(store).length, 1);
});
test('additive migration of a pre-cron database preserves history and is idempotent', t => {
  const file = path.join(temp(t), 'old-test.sqlite'), old = new DatabaseSync(file);
  old.exec(`CREATE TABLE jobs (
    id TEXT PRIMARY KEY, sender TEXT NOT NULL, text TEXT NOT NULL,
    unsupported INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
    session_id TEXT, created INTEGER NOT NULL, started INTEGER, finished INTEGER,
    result TEXT, pid INTEGER
  ); INSERT INTO jobs(id,sender,text,status,session_id,created,result) VALUES ('old','owner','old task','done','old-session',1,'old result');`);
  old.close();
  let store = new Store(file); store.close(); store = new Store(file); t.after(() => store.close());
  const oldJob = store.db.prepare("SELECT * FROM jobs WHERE id='old'").get();
  assert.equal(oldJob.result, 'old result'); assert.equal(oldJob.session_id, 'old-session'); assert.equal(oldJob.cron_id, null);
  assert.equal(store.cron.counts().total, 0);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});
test('scheduled runner input is unattended and scoped; ordinary message input is unchanged', () => {
  const text = '--flag; literal task';
  assert.equal(buildTaskInput({ text }), text);
  const input = buildTaskInput({ text, cron_id: 'test-plan', cron_due: base, created: base });
  assert.match(input, /独立、无人值守/); assert.match(input, /不自行新增/); assert.match(input, /后续确认/);
  assert.ok(input.endsWith(text));
});
test('live gateway loop queues cron during a long task, handles controls, then delivers its result', async t => {
  const dir = temp(t), store = memory(t);
  writeJson(path.join(dir, 'credentials.json'), credentials);
  // A yearly plan forced due now runs once: an every-minute plan would run again
  // whenever the test crossed a minute boundary on the real clock.
  const row = add(store, '0 0 1 1 *');
  receive(store, message('long manual task', 1));
  store.db.prepare('UPDATE cron_schedules SET next_run=? WHERE id=?').run(Date.now(), row.id);
  const incoming = [], sent = [], ran = [];
  const api = {
    notify: async () => {},
    updates: async (_cursor, signal) => { await sleep(10, signal); return { msgs: incoming.splice(0) }; },
    send: async (_to, text) => { sent.push(text); },
  };
  let finishManual;
  const runner = {
    active: null,
    run(job) {
      ran.push(job);
      if (job.cron_id) return Promise.resolve({ status: 'done', text: 'CRON_TEST_RESULT' });
      this.active = { job, started: Date.now() };
      return new Promise(resolve => { finishManual = () => { this.active = null; resolve({ status: 'done', text: 'manual done' }); }; });
    },
    cancel() { if (this.active) finishManual(); },
  };
  const controller = new AbortController();
  const gateway = new Gateway({ provider: 'mock', model: 'mock', cwd: dir, maxQueue: 20 }, dir, store, credentials, api, runner);
  const running = gateway.run(controller.signal);
  const until = async check => { for (let n = 0; n < 240; n++) { if (check()) return; await sleep(25); } throw new Error('test timed out'); };
  try {
    await until(() => runner.active && jobs(store).length === 1);
    incoming.push(message('/cron list', 2), message('/status', 3));
    await until(() => sent.some(text => text.includes('定时计划：')));
    assert.equal(ran.length, 1);
    finishManual();
    await until(() => sent.some(text => text.includes('CRON_TEST_RESULT')));
    assert.equal(ran.length, 2); assert.equal(ran[1].cron_id, row.id);
    assert.notEqual(ran[0].session_id, ran[1].session_id);
  } finally { controller.abort(); await running; }
});
