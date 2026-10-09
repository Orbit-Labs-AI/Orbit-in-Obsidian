import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';
import { PiRunner } from '../src/runner.mjs';
import { RunnerPool } from '../src/pool.mjs';
import { replyChunks } from '../src/presentation.mjs';

const credentials = { userId: 'conversation-owner', botId: 'test-bot' }, owner = credentials.userId;
const base = Date.parse('2026-10-09T00:00:00Z');
let sequence = 0;
function temp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-conversation-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function memory(t) { const store = new Store(':memory:'); store.bind(credentials); store.set('context', 'test'); t.after(() => store.close()); return store; }
function receive(store, text) {
  const msg = { from_user_id: owner, message_type: 1, message_state: 2, message_id: ++sequence, context_token: 'test', item_list: [{ type: 1, text_item: { text } }] };
  store.ingest({ msgs: [msg] }, owner); store.handleReceived({ maxQueue: 20, statusText: () => 'online' });
  return store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(msg, owner).id);
}
function start(store, text = '每天早上九点提醒我喝水') { receive(store, text); return store.nextJob({ maxConcurrent: 8 }); }
const request = (job, extra = {}) => ({ operation: 'call-1', kind: 'cron', action: 'add', evidence: job.task_messages[0].text, expression: '0 9 * * *', prompt: '提醒用户喝水。', ...extra });
const execute = (store, job, params, now = base) => store.control.execute(job, params, { maxQueue: 20, now });
function manage(store, job, kind, action, params = {}) {
  return execute(store, job, { operation: `call-${++sequence}`, kind, action, evidence: job.task_messages[0].text, ...params });
}

test('conversational creation is durable, default-timezoned, idempotent, and has an atomic owner receipt', t => {
  const store = memory(t), job = start(store), input = request(job);
  const result = execute(store, job, input); assert.equal(result.ok, true); assert.equal(result.notified, true);
  assert.match(result.text, /已创建定时任务 P1/);
  const row = store.cron.list()[0]; assert.equal(row.timezone, 'Asia/Shanghai'); assert.equal(row.next_run, base + 3600000);
  const replies = store.pendingReplies();
  assert.equal(execute(store, job, input).replay, true);
  assert.equal(execute(store, job, { ...input, operation: 'retry-with-new-tool-id' }).replay, true);
  assert.equal(store.cron.list().length, 1); assert.equal(store.pendingReplies(), replies);
  assert.equal(execute(store, job, { ...input, prompt: 'different' }).ok, false);
  store.finish(job, 'failed', '模型随后失败'); assert.equal(store.cron.list().length, 1);
  assert.ok(store.db.prepare('SELECT text FROM outbox').all().some(row => row.text.includes('已创建定时任务 P1')));
});

test('read tools need fresh owner input and have no unsolicited outbox receipt', t => {
  const store = memory(t), job = start(store, '看看我有哪些提醒');
  const count = store.pendingReplies();
  const result = manage(store, job, 'cron', 'list'); assert.equal(result.ok, true); assert.equal(result.notified, false);
  assert.equal(store.pendingReplies(), count);
  assert.equal(execute(store, job, { operation: 'bad', kind: 'cron', action: 'list', evidence: 'not this turn' }).ok, false);
});

test('management refuses background work, peer data, cancelled/finished jobs, cross-binding and partial evidence', t => {
  for (const mutation of ['cron', 'peer', 'question', 'summary', 'cancel_requested', 'done', 'binding']) {
    const store = memory(t), job = start(store);
    if (mutation === 'cron') store.db.prepare("UPDATE jobs SET cron_id='fixture' WHERE id=?").run(job.id);
    else if (['peer', 'question', 'summary'].includes(mutation)) store.db.prepare('UPDATE jobs SET task_kind=? WHERE id=?').run(mutation, job.id);
    else if (mutation === 'binding') store.bind({ ...credentials, userId: 'other' });
    else store.db.prepare('UPDATE jobs SET status=? WHERE id=?').run(mutation, job.id);
    assert.equal(execute(store, job, request(job)).ok, false, mutation); assert.equal(store.cron.list().length, 0);
  }
  const store = memory(t), job = start(store, '解释“每天提醒我喝水”这个例子');
  assert.equal(execute(store, job, request(job, { evidence: '每天提醒我喝水' })).ok, false);
});

test('invalid and irrelevant arguments leave no partial state or success claim', t => {
  const store = memory(t), job = start(store);
  for (const params of [
    { expression: '@daily' }, { timezone: 'Bad/Zone' }, { prompt: '' }, { at: '2026-10-10T09:00:00+08:00' },
    { id: 'P1' }, { action: 'update', id: undefined }, { key: 'profile.name' }, { action: 'shell' }, { timezone: 'UTC\n/cron delete all' },
  ]) {
    const input = request(job, { ...params, operation: `bad-${++sequence}` });
    for (const key of Object.keys(input)) if (input[key] === undefined) delete input[key];
    const result = execute(store, job, input); assert.equal(result.ok, false, JSON.stringify(params));
    assert.equal(store.cron.list().length, 0);
  }
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM gateway_operations').get().n, 0);
});

test('schedule mutation, idempotency journal and reply roll back together, hiding internal errors', t => {
  const store = memory(t), job = start(store), enqueue = store.enqueueReply;
  store.enqueueReply = () => { throw new Error('private-provider-token'); };
  const result = execute(store, job, request(job)); assert.equal(result.ok, false); assert.doesNotMatch(result.text, /private-provider/);
  assert.equal(store.cron.list().length, 0); assert.equal(store.db.prepare('SELECT COUNT(*) n FROM gateway_operations').get().n, 0);
  store.enqueueReply = enqueue; assert.equal(execute(store, job, request(job)).ok, true);
});

test('conversational update preserves identity and paused status, cancels queued old work, and validates before mutation', t => {
  const store = memory(t), job = start(store); execute(store, job, request(job));
  const row = store.cron.list()[0];
  store.tx(() => store.cron.enqueue(row, null, base));
  assert.equal(manage(store, job, 'cron', 'update', { id: 'P1', expression: 'bad', prompt: '新内容' }).ok, false);
  assert.equal(store.counts().queued, 1);
  const result = manage(store, job, 'cron', 'update', { id: 'P1', expression: '0 10 * * *', timezone: 'UTC', prompt: '新内容' });
  assert.equal(result.ok, true); assert.equal(store.counts().queued, undefined);
  assert.equal(store.cron.list()[0].id, row.id); assert.equal(store.cron.list()[0].next_run, base + 10 * 3600000);
  manage(store, job, 'cron', 'pause', { id: 'P1' });
  manage(store, job, 'cron', 'update', { id: 'P1', expression: '0 11 * * *', prompt: '仍然暂停' });
  assert.equal(store.cron.list()[0].enabled, 0);
  assert.equal(manage(store, job, 'cron', 'resume', { id: 'P1' }).ok, true);
  assert.equal(store.cron.list()[0].enabled, 1);
  assert.equal(manage(store, job, 'cron', 'delete', { id: 'P1' }).ok, true); assert.equal(store.cron.list().length, 0);
});

test('one-time reminders fire at most once, survive restart, and never become daily rules', t => {
  const dir = temp(t), file = path.join(dir, 'state.sqlite'); let store = new Store(file); store.bind(credentials); store.set('context', 'test');
  const job = start(store, '十分钟后提醒我喝水');
  const input = { operation: 'once', kind: 'cron', action: 'add', evidence: job.text, at: '2026-10-09T08:10:00+08:00', prompt: '提醒喝水。' };
  assert.equal(execute(store, job, input).ok, true); assert.equal(store.cron.list()[0].kind, 'once');
  store.finish(job, 'done', '已安排'); store.close(); store = new Store(file); t.after(() => store.close());
  assert.equal(store.cron.tick({ maxQueue: 20, now: base + 10 * 60000 }), 1);
  assert.equal(store.cron.list()[0].enabled, 0);
  const run = store.nextJob(); store.finish(run, 'done', '喝水提醒');
  assert.equal(store.cron.tick({ maxQueue: 20, now: base + 86400000 }), 0);
  const result = store.tx(() => store.cron.command('/cron resume P1', owner, { maxQueue: 20, now: base + 86400000 }));
  assert.match(result, /时间已过/);
});

test('one-time invalid, ambiguous, normalized impossible and past dates fail closed', t => {
  const store = memory(t), job = start(store);
  for (const at of ['tomorrow', '2026-10-09T09:00:00', '2026-10-08T09:00:00Z', '2027-02-30T09:00:00Z', '2026-10-10T24:00:00Z', '2026-13-01T09:00:00Z']) {
    const result = manage(store, job, 'cron', 'add', { at, prompt: '提醒' }); assert.equal(result.ok, false, at);
  }
  assert.equal(store.cron.list().length, 0);
});

test('missed/full/busy single reminders disable without offline replay; paused future once can resume', t => {
  for (const reason of ['missed', 'full', 'busy']) {
    const store = memory(t);
    store.tx(() => store.cron.save({ at: '2026-10-09T08:10:00+08:00', prompt: '提醒' }, owner, base));
    const row = store.cron.list()[0];
    if (reason === 'busy') store.tx(() => store.cron.enqueue(row, null, base));
    assert.equal(store.cron.tick({ maxQueue: reason === 'full' ? 0 : 20, now: row.next_run + (reason === 'missed' ? 60000 : 0) }), 0);
    assert.equal(store.cron.list()[0].enabled, 0); assert.equal(store.cron.list()[0].last_skip_reason, reason);
    assert.match(store.nextReply().text, /单次提醒 P1 未能执行/);
    assert.equal(store.cron.tick({ maxQueue: 20, now: row.next_run + 86400000 }), 0);
  }
  const store = memory(t);
  store.tx(() => store.cron.save({ at: '2026-10-09T08:10:00+08:00', prompt: '提醒' }, owner, base));
  store.tx(() => store.cron.command('/cron pause P1', owner, { maxQueue: 20, now: base }));
  assert.match(store.tx(() => store.cron.command('/cron resume P1', owner, { maxQueue: 20, now: base + 60000 })), /已恢复/);
});

test('natural memory management supports set/list/forget/pause/off/on and explicit clear confirmation', t => {
  const store = memory(t), job = start(store, '记住我的回复偏好是简洁温和');
  assert.equal(manage(store, job, 'memory', 'set', { key: 'preference.style', text: '简洁温和' }).ok, true);
  assert.match(manage(store, job, 'memory', 'list').text, /简洁温和/);
  assert.equal(manage(store, job, 'memory', 'clear').ok, false); assert.equal(store.memory.list().length, 1);
  for (const action of ['pause', 'off', 'on']) { assert.equal(manage(store, job, 'memory', action).ok, true); assert.equal(store.memory.status().mode, action); }
  assert.equal(manage(store, job, 'memory', 'forget', { id: 'M1' }).ok, true); assert.equal(store.memory.list().length, 0);
  manage(store, job, 'memory', 'set', { key: 'profile.name', text: '小林' }); store.finish(job, 'done', '完成');
  const clear = start(store, '确认清空全部记忆'); assert.equal(manage(store, clear, 'memory', 'clear').ok, true);
  assert.deepEqual(store.memory.status(), { mode: 'off', count: 0 });
});

test('clear confirmation cannot be quoted, negated or hidden inside a longer sentence', t => {
  for (const text of ['不要确认清空全部记忆', '解释“确认清空全部记忆”是什么意思', '确认删除记忆 M1', 'Someone said confirm clear all memories']) {
    const store = memory(t), job = start(store, text);
    store.memory.put('profile.name', '小林');
    assert.equal(manage(store, job, 'memory', 'clear').ok, false); assert.equal(store.memory.list().length, 1);
  }
});

test('conversational memory rejects injected keys instead of silently changing the saved value', t => {
  const store = memory(t), job = start(store, '记住我的回复偏好');
  const result = manage(store, job, 'memory', 'set', { key: 'preference.style | altered', text: 'intended' });
  assert.equal(result.ok, false); assert.equal(store.memory.list().length, 0);
});

test('coalesced message receipt timestamps remain available after queue delays for relative reminders', t => {
  const store = memory(t); const first = receive(store, '/task new reminder | 十分钟后提醒我喝水');
  store.db.prepare('UPDATE jobs SET created=? WHERE id=?').run(base, first.id);
  const job = store.nextJob(); assert.equal(job.task_messages[0].receivedAt, new Date(base).toISOString());
  assert.ok(store.memory.snapshot(job).timestamp > base);
});

test('lightweight task receipts and multipart result identities have no dividers', t => {
  const store = memory(t), job = start(store, '测试新任务');
  assert.equal(store.nextReply().text, '任务 T1 已开启。'); store.finish(job, 'done', '完成');
  assert.equal(store.db.prepare('SELECT text FROM outbox ORDER BY seq DESC LIMIT 1').get().text, 'T1\n\n完成');
  const parts = replyChunks('中文🙂'.repeat(1000), { heading: 'T3', maxBytes: 300 });
  assert.ok(parts.length > 1); assert.ok(parts.every(text => text.startsWith('T3 · ') && !text.includes('────') && Buffer.byteLength(text) <= 300));
});

test('private inherited management channel returns actual gateway state through runner and pool, without shell or public ports', async t => {
  const dir = temp(t), file = path.join(dir, 'pi-fixture.mjs'), store = memory(t), job = start(store);
  const channelUrl = new URL('../src/control-channel.mjs', import.meta.url).href;
  fs.writeFileSync(file, `#!/usr/bin/env node
import {controlClient} from ${JSON.stringify(channelUrl)};
let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',async()=>{
 const client=controlClient();
 const emit=event=>console.log(JSON.stringify(event));
 try {
  const request=${JSON.stringify(request(job))}; delete request.operation;
  const result=await client.request('fixture-tool',request);
  emit({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:JSON.stringify(result)}]}});
  emit({type:'agent_settled'});
 }finally{client.close();}
});`, { mode: 0o700 });
  const pool = new RunnerPool({ piExecutable: file, cwd: dir, taskTimeoutMs: 5000 }, dir);
  const result = await pool.run(job, () => {}, req => execute(store, job, req));
  assert.equal(result.status, 'done'); assert.equal(JSON.parse(result.text).ok, true); assert.equal(store.cron.list().length, 1);
  const standalone = new PiRunner({ piExecutable: file, cwd: dir, taskTimeoutMs: 5000 }, dir);
  const denied = await standalone.run(job); assert.equal(JSON.parse(denied.text).ok, false); assert.equal(store.cron.list().length, 1);
});
