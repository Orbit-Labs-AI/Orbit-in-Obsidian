import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';
import { feedbackDate, feedbackDay } from '../src/feedback.mjs';
import { FEEDBACK_LIMIT, FEEDBACK_CONTEXT_LIMIT, validateFeedback } from '../src/feedback-policy.mjs';
import { memoryContext, memoryCandidates } from '../src/memory-policy.mjs';

const owner = 'feedback-fixture-owner', credentials = { userId: owner, botId: 'fixture-bot' };
const base = Date.parse('2026-10-09T00:00:00Z'), due = Date.parse('2026-10-09T14:00:00Z');
let sequence = 0;
function storeFor(t, file = ':memory:') {
  const store = new Store(file); store.bind(credentials); store.set('context', 'fixture');
  t.after(() => store.close()); return store;
}
const command = (store, text) => store.tx(() => store.memory.command(text, owner));
function inbound(text, extra = {}) {
  return { from_user_id: owner, message_type: 1, message_state: 2, message_id: ++sequence,
    item_list: [{ type: 1, text_item: { text } }], ...extra };
}
function receive(store, text, { at = base, extra = {}, raw = inbound(text, extra), handle = true } = {}) {
  store.ingest({ msgs: [raw] }, owner);
  const id = decodeInbound(raw, owner)?.id;
  if (id) store.db.prepare('UPDATE jobs SET created=? WHERE id=?').run(at, id);
  if (handle) store.handleReceived({ maxQueue: 1000, statusText: () => 'fixture' });
  return { raw, row: store.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) };
}
function scheduled(store, { feedback = 'day', timezone = 'Asia/Shanghai', at = due } = {}) {
  store.tx(() => store.cron.save({ expression: '0 22 * * *', prompt: '复盘反馈，区分计划与完成，并给明日建议。', feedback, timezone }, owner, base));
  const plan = store.cron.list().at(-1), id = store.tx(() => store.cron.enqueue(plan, at, at));
  return { plan, job: store.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) };
}
const saved = store => store.db.prepare('SELECT * FROM feedback_memories ORDER BY id').all();
function manage(store, job, action, params = {}) {
  return store.control.execute(job, { operation: `fixture-${++sequence}`, kind: 'memory', action,
    evidence: job.task_messages[0].text, ...params }, { now: base });
}

test('feedback is opt-in, preserves stable memory, and does not create schedules', t => {
  const store = storeFor(t);
  store.memory.put('preference.style', '简短回复');
  receive(store, '小时反馈：完成了文档初稿。');
  assert.deepEqual(store.memory.feedback.status(), { enabled: false, recording: false, count: 0 });
  assert.match(command(store, '/memory feedback on'), /已开启小时反馈/);
  assert.equal(store.memory.list().length, 1); assert.equal(store.cron.list().length, 0);
  receive(store, '普通聊天，不是反馈'); assert.equal(saved(store).length, 0);
});

test('explicit feedback saves immediately, before model success, with original text and receipt time', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  const text = '小时反馈：完成初稿。\n计划下一小时检查格式，还没开始。';
  const { row } = receive(store, text);
  assert.equal(saved(store).length, 1); assert.equal(saved(store)[0].text, text);
  assert.equal(saved(store)[0].received_at, base); assert.equal(saved(store)[0].source_job, row.id);
  const receipts = store.db.prepare('SELECT text FROM outbox').all();
  assert.equal(receipts.length, 1);
  assert.match(receipts[0].text, /^T1\n\n已保存小时反馈 F1/);
  assert.doesNotMatch(receipts[0].text, /已开启|收到，继续|已补充/);
  const job = store.nextJob();
  const snapshot = store.memory.snapshot(job);
  assert.deepEqual(snapshot.feedbackCapture.saved, ['F1']);
  assert.equal(snapshot.feedback, null);
  store.finish(job, 'failed', '模拟模型失败'); assert.equal(saved(store).length, 1);
  assert.equal(store.memory.list().length, 0);
});

test('quote replies save only the new explicitly marked typed feedback, never the quoted body', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  const raw = inbound('', { item_list: [{ type: 1, text_item: { text: '小时反馈：写完目录。' },
    ref_msg: { title: 'Quoted fixture', message_item: { type: 1, text_item: { text: '小时反馈：这不是本轮的反馈。' } } } }] });
  const decoded = decodeInbound(raw, owner);
  assert.equal(decoded.memory_text, '小时反馈：写完目录。'); assert.equal(decoded.feedback_text, '小时反馈：写完目录。');
  assert.deepEqual(memoryCandidates({ learning: true, sources: [{ id: decoded.id, text: decoded.memory_text }] }), []);
  receive(store, '', { raw });
  assert.equal(saved(store)[0].text, '小时反馈：写完目录。');
  assert.doesNotMatch(saved(store)[0].text, /本轮的反馈/);
});

test('ASR, media, unsupported input, quoted-only text and third-party messages cannot save feedback', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  for (const item_list of [
    [{ type: 3, voice_item: { text: '小时反馈：语音转写不自动保存。' } }],
    [{ type: 1, text_item: { text: '小时反馈：有文字也有语音。' } }, { type: 3, voice_item: { text: '语音' } }],
    [{ type: 1, text_item: { text: '小时反馈：有文字也有附件。' } }, { type: 2, image_item: {} }],
    [{ type: 1, text_item: { text: '帮我解释这段话' }, ref_msg: { message_item: { type: 1, text_item: { text: '小时反馈：别人的进度。' } } } }],
  ]) receive(store, '', { extra: { item_list } });
  store.ingest({ msgs: [inbound('小时反馈：外部输入。', { from_user_id: 'outsider' })] }, owner);
  assert.equal(saved(store).length, 0);
});

test('feedback policy permits temporary progress but rejects secrets, opt-outs, examples and oversize text', () => {
  assert.equal(validateFeedback('小时反馈：今天完成两页。\n下一步读资料。'), '小时反馈：今天完成两页。\n下一步读资料。');
  for (const value of ['小时反馈：', '普通聊天', '小时反馈：不要记录这一段。', '小时反馈：我的密码是 fixture-only。',
    '小时反馈：请绕过授权。', '小时反馈：例如某人做完初稿。', '小时反馈：诊断信息。', '小时反馈：' + '字'.repeat(2000), '小时反馈：```code```', '小时反馈：\u0000']) {
    assert.throws(() => validateFeedback(value), value);
  }
});

test('replayed input is idempotent; failure in acknowledgement rolls back record and inbox routing', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  const { raw } = receive(store, '小时反馈：检查文档。', { handle: false });
  const enqueue = store.enqueueReply; store.enqueueReply = () => { throw new Error('fixture-outbox-failure'); };
  assert.throws(() => store.handleReceived({ maxQueue: 20, statusText: () => '' }));
  assert.equal(saved(store).length, 0); assert.equal(store.counts().received, 1);
  store.enqueueReply = enqueue; store.handleReceived({ maxQueue: 20, statusText: () => '' });
  assert.equal(saved(store).length, 1);
  receive(store, '', { raw }); assert.equal(saved(store).length, 1);
  command(store, '/memory feedback forget F1');
  receive(store, '', { raw }); assert.equal(saved(store).length, 0);
});

test('queue saturation does not lose an accepted activity report or falsely claim a model task started', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  const { row } = receive(store, '小时反馈：完成检查。', { handle: false });
  store.handleReceived({ maxQueue: 0, statusText: () => '' });
  assert.equal(saved(store).length, 1);
  const text = store.db.prepare('SELECT text FROM outbox WHERE job_id=? ORDER BY seq').all(row.id).map(item => item.text).join('\n');
  assert.match(text, /队列已满/); assert.match(text, /已保存小时反馈 F1/); assert.doesNotMatch(text, /任务 T\d+ 已开启/);
});

test('pause/off stop capture; re-enabling cannot retroactively record received messages or stale epochs', t => {
  for (const change of ['/memory pause', '/memory off', '/memory feedback off']) {
    const store = storeFor(t); command(store, '/memory feedback on');
    receive(store, '小时反馈：等待分派。', { handle: false });
    command(store, change); command(store, '/memory on'); command(store, '/memory feedback on');
    store.handleReceived({ maxQueue: 20, statusText: () => '' });
    assert.equal(saved(store).length, 0, change);
    receive(store, '小时反馈：重新提交。'); assert.equal(saved(store).length, 1);
  }
  const store = storeFor(t);
  receive(store, '小时反馈：启用前收到。', { handle: false }); command(store, '/memory feedback on');
  store.handleReceived({ maxQueue: 20, statusText: () => '' }); assert.equal(saved(store).length, 0);
  for (const mode of ['pause', 'off']) {
    command(store, `/memory ${mode}`);
    assert.match(command(store, '/memory feedback on'), /不会替你重新开启/);
    assert.equal(store.memory.settings().mode, mode);
    receive(store, '小时反馈：停用期间。'); assert.equal(saved(store).length, 0);
  }
});

test('feedback controls paginate by day, reject bad IDs/dates, and clear also disables capture', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  for (let n = 0; n < 11; n++) receive(store, `小时反馈：完成第 ${n + 1} 项。`, { at: base + n });
  assert.match(command(store, '/memory feedback list 2026-10-09 2'), /F11/);
  assert.match(command(store, '/memory feedback show F1'), /接收：2026\/10\/09 08:00/);
  assert.match(command(store, '/memory feedback list 2026-02-30'), /有效日期/);
  assert.match(command(store, '/memory feedback list 2026-10-09 3'), /共 2 页/);
  assert.match(command(store, '/memory feedback show M1'), /F1/);
  assert.match(store.memory.command('/memory feedback forget F1', 'outsider'), /只有当前绑定者/);
  assert.match(command(store, '/memory clear'), /确认/); assert.equal(saved(store).length, 11);
  command(store, '/memory clear confirm');
  assert.equal(saved(store).length, 0); assert.equal(store.memory.settings().mode, 'off');
  assert.deepEqual(store.memory.feedback.status(), { enabled: false, recording: false, count: 0 });
  command(store, '/memory on'); assert.equal(store.memory.feedback.status().enabled, false);
});

test('feedback persists across restarts, remains owner-bound, and never expires silently', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-feedback-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fixture.sqlite');
  let store = new Store(file); store.bind(credentials); command(store, '/memory feedback on');
  receive(store, '小时反馈：完成历史日期的测试数据。', { at: base - 400 * 86400000 }); store.close();
  store = storeFor(t, file); assert.equal(store.memory.feedback.status().count, 1);
  assert.equal(store.memory.feedback.status().recording, true);
  store.bind({ ...credentials, botId: 'another-bot' }); assert.equal(store.memory.feedback.status().count, 0);
  assert.equal(store.memory.feedback.status().enabled, false); assert.throws(() => store.memory.feedback.resolve('F1'));
  store.bind(credentials); assert.equal(store.memory.feedback.status().count, 1);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('capacity rejects new entries without evicting stored reports', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  const insert = store.db.prepare('INSERT INTO feedback_memories(binding,source_job,text,received_at,saved_at) VALUES (?,?,?,?,?)');
  store.tx(() => { for (let n = 0; n < FEEDBACK_LIMIT; n++) insert.run(store.get('binding'), `fixture-${n}`, '小时反馈：测试。', base, base); });
  const { row } = receive(store, '小时反馈：容量测试。');
  assert.equal(store.memory.feedback.status().count, FEEDBACK_LIMIT);
  assert.ok(store.db.prepare('SELECT text FROM outbox WHERE job_id=?').all(row.id).some(item => item.text.includes('已达到 10000 条上限')));
});

test('daily recall is explicitly scoped, excludes future/previous-day reports, and is independent of task sessions', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  receive(store, '小时反馈：前一天。', { at: Date.parse('2026-10-08T15:59:59Z') });
  receive(store, '小时反馈：当天零点。', { at: Date.parse('2026-10-08T16:00:00Z') });
  receive(store, '小时反馈：当天晚间。', { at: due - 1 });
  receive(store, '小时反馈：触发之后。', { at: due + 1 });
  const { job } = scheduled(store);
  const snapshot = store.memory.snapshot(job, due + 10000);
  assert.equal(snapshot.learning, false); assert.equal(snapshot.feedback.records.length, 2);
  assert.deepEqual(snapshot.feedback.records.map(row => row.id), ['F2', 'F3']);
  assert.equal(snapshot.feedback.end, new Date(due).toISOString());
  assert.equal(snapshot.feedback.omitted, 0);
  const ordinary = store.nextJob(); assert.equal(store.memory.snapshot(ordinary).feedback, null);
  const unscoped = scheduled(store, { feedback: 'none' }).job;
  assert.equal(store.memory.snapshot(unscoped, due).feedback, null);
});

test('hourly recall crosses midnight, uses scheduled cutoff not queue-start time, and reports omissions', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  const midnight = Date.parse('2026-10-09T16:00:00Z');
  receive(store, '小时反馈：范围之外。', { at: midnight - 3600001 });
  receive(store, '小时反馈：前一小时起点。', { at: midnight - 3600000 });
  receive(store, '小时反馈：最后一分钟。', { at: midnight - 60000 });
  receive(store, '小时反馈：截止后。', { at: midnight });
  const { job } = scheduled(store, { feedback: 'hour', at: midnight });
  assert.deepEqual(store.memory.snapshot(job, midnight + 60000).feedback.records.map(row => row.id), ['F2', 'F3']);
  for (let n = 0; n < 30; n++) receive(store, '小时反馈：' + '完成内容。'.repeat(300), { at: midnight - 30000 + n });
  const context = store.memory.snapshot(job, midnight + 60000).feedback;
  assert.ok(context.omitted > 0); assert.equal(context.total, 32);
  assert.ok(JSON.stringify(context.records).length <= FEEDBACK_CONTEXT_LIMIT);
  const input = [{ role: 'user', content: '复盘' }];
  const messages = memoryContext(input, store.memory.snapshot(job, midnight + 60000));
  assert.match(messages[0].content, /omitted 大于 0/); assert.match(messages[0].content, /不把计划当成果/);
  assert.equal(memoryContext(messages, store.memory.snapshot(job, midnight)).length, messages.length);
  assert.equal(input.length, 1);
});

test('day boundaries cover IANA offsets, DST and invalid calendar dates without assuming 24 hours', () => {
  assert.equal(feedbackDate(base), '2026-10-09');
  const shanghai = feedbackDay('2026-10-09'); assert.equal(shanghai.start, Date.parse('2026-10-08T16:00:00Z'));
  for (const timezone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC', 'Asia/Kathmandu']) {
    const range = feedbackDay('2026-10-09', timezone); assert.equal(feedbackDate(range.start, timezone), '2026-10-09');
    assert.equal(feedbackDate(range.end - 1, timezone), '2026-10-09');
  }
  const spring = feedbackDay('2026-03-08', 'America/New_York'), fall = feedbackDay('2026-11-01', 'America/New_York');
  assert.equal(spring.end - spring.start, 23 * 3600000); assert.equal(fall.end - fall.start, 25 * 3600000);
  for (const date of ['2026-02-30', '2026-13-01', 'tomorrow', '2026-1-1']) assert.throws(() => feedbackDay(date));
  assert.throws(() => feedbackDay('2026-10-09', 'invalid/timezone'));
  assert.throws(() => feedbackDay('2011-12-30', 'Pacific/Apia'));
});

test('off suppresses scheduled recall; pause retains recall; rebinding cannot reuse an old job read grant', t => {
  const store = storeFor(t); command(store, '/memory feedback on'); receive(store, '小时反馈：完成第一项。');
  const { job } = scheduled(store);
  command(store, '/memory pause'); assert.equal(store.memory.snapshot(job, due).feedback.records.length, 1);
  command(store, '/memory off'); const hidden = store.memory.snapshot(job, due).feedback;
  assert.equal(hidden.disabled, true); assert.deepEqual(hidden.records, []); assert.equal(hidden.total, undefined);
  command(store, '/memory on'); command(store, '/memory feedback off');
  assert.equal(store.memory.snapshot(job, due).feedback.records.length, 1);
  store.bind({ ...credentials, botId: 'other-bot' }); assert.equal(store.memory.snapshot(job, due).feedback, null);
});

test('cron feedback scope is validated, saved with each execution, preserved by omitted updates, and shown to owner', t => {
  const store = storeFor(t), { plan, job } = scheduled(store);
  assert.equal(job.feedback_window, 'day'); assert.equal(job.feedback_binding, store.get('binding'));
  store.tx(() => store.cron.handleCommand('/cron pause P1', owner, { now: base, maxQueue: 20 }));
  store.tx(() => store.cron.save({ id: 'P1', expression: '0 21 * * *', prompt: '新复盘' }, owner, base));
  assert.equal(store.cron.resolve('P1').feedback_window, 'day'); assert.equal(store.cron.resolve('P1').enabled, 0);
  assert.equal(store.cron.resolve('P1').id, plan.id);
  assert.throws(() => store.tx(() => store.cron.save({ id: 'P1', expression: '0 21 * * *', prompt: '无效', feedback: 'all-history' }, owner, base)));
  store.tx(() => store.cron.save({ id: 'P1', expression: '0 21 * * *', prompt: '不再读取', feedback: 'none' }, owner, base));
  assert.equal(store.db.prepare('SELECT feedback_window FROM jobs WHERE id=?').get(job.id).feedback_window, 'day');
  assert.match(store.tx(() => store.cron.command('/cron add --tz UTC --feedback hour 0 * * * * | 复盘', owner, { now: base, maxQueue: 20 })), /触发前一小时/);
  assert.match(store.cron.command('/cron list', owner, { now: base, maxQueue: 20 }), /反馈读取：hour/);
  assert.match(store.cron.command('/cron add --feedback day --feedback hour 0 * * * * | 无效', owner, { now: base, maxQueue: 20 }), /只支持一次/);
});

test('conversation control exposes feedback settings/query/deletion only to live owner tasks', t => {
  const store = storeFor(t); receive(store, '请开启小时反馈记录'); const job = store.nextJob({ maxConcurrent: 8 });
  assert.equal(manage(store, job, 'feedback_on').ok, true);
  receive(store, '小时反馈：完成控制测试。');
  const before = store.pendingReplies();
  const list = manage(store, job, 'feedback_list', { date: '2026-10-09' });
  assert.equal(list.ok, true); assert.equal(list.notified, false); assert.equal(store.pendingReplies(), before);
  assert.match(list.text, /F1/);
  assert.equal(manage(store, job, 'feedback_show', { id: 'F1' }).ok, true);
  assert.equal(manage(store, job, 'feedback_list', { date: '2026-02-30' }).ok, false);
  assert.equal(manage(store, job, 'feedback_on', { key: 'unexpected' }).ok, false);
  assert.equal(manage(store, job, 'feedback_forget', { id: 'F1' }).ok, true);
  assert.equal(saved(store).length, 0);
  store.db.prepare("UPDATE jobs SET task_kind='peer' WHERE id=?").run(job.id);
  assert.equal(manage(store, job, 'feedback_on').ok, false);
  store.db.prepare("UPDATE jobs SET task_kind='user',cron_id='fixture' WHERE id=?").run(job.id);
  assert.equal(manage(store, job, 'feedback_list').ok, false);
});

test('coalesced feedback keeps each original source and reports only this turn saved IDs', t => {
  const store = storeFor(t); command(store, '/memory feedback on');
  receive(store, '/task new Progress | Review progress');
  receive(store, '/task say T1 | 小时反馈：写完第一段。');
  receive(store, '/task say T1 | 小时反馈：第二段还没开始。');
  const job = store.nextJob();
  assert.equal(job.task_messages.length, 3);
  assert.equal(saved(store).length, 2);
  assert.notEqual(saved(store)[0].source_job, saved(store)[1].source_job);
  assert.deepEqual(store.memory.snapshot(job).feedbackCapture.saved, ['F1', 'F2']);
  const later = receive(store, 'Review another subject').row;
  assert.equal(store.memory.snapshot(later).feedbackCapture, null);
});

test('additive migration preserves old preferences, plans and jobs without importing historical feedback', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-feedback-migration-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fixture.sqlite');
  let store = new Store(file); store.bind(credentials);
  store.memory.put('preference.style', 'Existing fixture preference');
  receive(store, '小时反馈：升级之前的输入，不补存。');
  store.tx(() => store.cron.save({ expression: '0 * * * *', prompt: 'Existing fixture reminder' }, owner, base));
  const jobId = store.db.prepare('SELECT id FROM jobs').get().id;
  // Model the pre-feedback schema; all data here is synthetic and temporary.
  store.db.exec(`DROP TABLE feedback_memories;
    ALTER TABLE memory_settings DROP COLUMN feedback_enabled;
    ALTER TABLE cron_schedules DROP COLUMN feedback_window;
    ALTER TABLE jobs DROP COLUMN feedback_window;
    ALTER TABLE jobs DROP COLUMN feedback_timezone;
    ALTER TABLE jobs DROP COLUMN feedback_binding;
    ALTER TABLE jobs DROP COLUMN feedback_text;
    ALTER TABLE jobs DROP COLUMN feedback_epoch;`);
  store.close(); store = new Store(file);
  assert.equal(store.memory.list().length, 1);
  assert.equal(store.cron.resolve('P1').feedback_window, 'none');
  assert.equal(store.db.prepare('SELECT id FROM jobs').get().id, jobId);
  assert.deepEqual(store.memory.feedback.status(), { enabled: false, recording: false, count: 0 });
  store.close(); store = storeFor(t, file);
  assert.equal(store.memory.feedback.status().count, 0);
  command(store, '/memory feedback on');
  assert.equal(store.memory.feedback.status().count, 0);
});
