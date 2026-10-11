import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';
import { Gateway } from '../src/gateway.mjs';
import { buildTaskInput } from '../src/runner.mjs';
import { courtesyKind, acknowledgedCourtesies, redundantCourtesy, COURTESY_WINDOW_MS, REPLY_CONTEXT_LIMIT } from '../src/reply-context.mjs';

const credentials = { userId: 'continuity-owner', botId: 'continuity-bot' };
let sequence = 0;
function setup(t, file = ':memory:') {
  const store = new Store(file); store.bind(credentials); t.after(() => store.close()); return store;
}
function receive(store, text, ref) {
  const msg = { from_user_id: credentials.userId, message_type: 1, message_id: String(++sequence),
    item_list: [{ type: 1, text_item: { text }, ...(ref ? { ref_msg: { svr_id: ref } } : {}) }] };
  store.ingest({ msgs: [msg] }, credentials.userId);
  store.handleReceived({ maxQueue: 20, statusText: () => 'fixture' });
  return { ...store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(msg, credentials.userId).id), wire: msg.message_id };
}
const outgoing = store => store.db.prepare('SELECT * FROM outbox ORDER BY seq').all();
function first(store, text = '已完成本轮请求。晚安。', status = 'done') {
  const input = receive(store, '处理这个请求。'), job = store.nextJob();
  store.finish(job, status, text); return { input, job };
}
function follow(store, input, text = '晚安') { receive(store, text, input.wire); return store.nextJob(); }

// Conservative finite recognition: ambiguous acknowledgements never authorize silence.
test('courtesy recognition excludes questions, instructions, progress, consent and quoted words', () => {
  for (const value of ['晚安', '好，晚安。🌙', '谢谢，晚安！', 'Good night!', 'ok, goodnight']) assert.equal(courtesyKind(value), 'goodnight', value);
  for (const value of ['谢谢', '谢谢你🙏', '非常感谢', 'Thank you!', 'thanks']) assert.equal(courtesyKind(value), 'thanks', value);
  for (const value of ['再见', '好，再见。', 'Bye!', 'goodbye']) assert.equal(courtesyKind(value), 'goodbye', value);
  for (const value of ['', '好的', 'OK', 'yes', '晚安？', '晚安?', '“晚安”', '再说一遍晚安', '谢谢，请继续', '谢谢，把时间改成十点',
    '晚安，我完成了论文', '小时反馈：晚安', '/last', '晚安\n记住我喜欢短回复', 'good night and delete it', '晚安'.repeat(50)]) assert.equal(courtesyKind(value), null, value);
  assert.deepEqual(acknowledgedCourtesies('已安排。\n\n今晚先好好休息，晚安。'), ['goodnight']);
  assert.deepEqual(acknowledgedCourtesies("You're welcome. Good night!"), ['goodnight', 'thanks']);
  for (const value of ['需要我继续吗？晚安。', '请确认。晚安。', '不要说晚安。', '“晚安”', '> 晚安。', '```text\n晚安\n```', '再见到他时告诉我。']) assert.deepEqual(acknowledgedCourtesies(value), [], value);
});

test('running follow-ups coalesce and a redundant goodnight makes no second Pi call or reply', async t => {
  const store = setup(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-continuity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let complete, calls = 0, preparations = 0;
  const runner = { run: () => { calls++; return new Promise(resolve => { complete = resolve; }); } };
  const gateway = new Gateway({}, dir, store, credentials, {}, runner);
  gateway.media.prepare = async job => { preparations++; return job; };
  const input = receive(store, '每天九点提醒整理计划。'), job = store.nextJob();
  const pending = gateway.executeJob(job); await Promise.resolve();
  const saved = store.control.execute(job, { operation: 'fixture-save', kind: 'cron', action: 'add', expression: '0 9 * * *', prompt: '整理计划。', evidence: input.text });
  assert.equal(saved.ok, true, saved.text); const receiptCount = outgoing(store).length;
  const next = receive(store, '晚安', input.wire), merged = receive(store, '好，晚安。🌙', input.wire);
  assert.equal(next.status, 'queued'); assert.equal(merged.status, 'merged'); assert.equal(store.nextJob(), null);
  complete({ status: 'done', text: '已保存提醒。\n\n今晚先好好休息，晚安。' }); await pending;
  const before = outgoing(store), reports = store.memory.journal.rows();
  assert.equal(before.length, receiptCount + 1); assert.equal(reports.length, 1);
  const courtesy = store.nextJob(); assert.equal(courtesy.task_messages.length, 2);
  await gateway.executeJob(courtesy);
  assert.equal(calls, 1); assert.equal(preparations, 1); assert.deepEqual(outgoing(store), before);
  assert.equal(store.cron.list().length, 1); assert.deepEqual(store.memory.journal.rows(), reports);
  const row = store.db.prepare('SELECT * FROM jobs WHERE id=?').get(courtesy.id);
  assert.equal(row.status, 'done'); assert.equal(row.reply_suppressed, 'goodnight'); assert.equal(row.result, null);
  assert.equal(store.tasks.latest(store.tasks.resolve(job.task_id)).id, job.id);
  assert.equal(store.finish(courtesy, 'done', 'late duplicate'), false);
  const correction = receive(store, '改为十点提醒。', next.wire), round = store.nextJob();
  assert.equal(correction.task_id, job.task_id); assert.equal(round.session_id, job.session_id); assert.equal(round.task_round, 2);
  assert.match(buildTaskInput(round), /已保存提醒/); assert.match(buildTaskInput(round), /只回应新增/);
  assert.equal(store.absorbCourtesy(round), false);
});

test('completed courtesies preserve result resends, progress and selected collaboration output', t => {
  const store = setup(t), { input, job } = first(store);
  store.sent(store.nextReply().id, { message_id: 'sent-first' });
  for (let i = 0; i < 3; i++) assert.equal(store.absorbCourtesy(follow(store, input)), true);
  assert.equal(outgoing(store).length, 1);
  receive(store, '/task result T1'); assert.equal(outgoing(store).at(-1).text, 'T1\n\n已完成本轮请求。晚安。');
  receive(store, '/last'); assert.equal(outgoing(store).at(-1).text, outgoing(store)[0].text);
  receive(store, '/task show T1'); assert.match(outgoing(store).at(-1).text, /已完成本轮请求/);
  receive(store, '另一个任务'); store.finish(store.nextJob(), 'done', '另一个结果');
  receive(store, '/task share T1 T2');
  const shared = store.nextJob(); assert.equal(shared.task_references[0].result, job.result || '已完成本轮请求。晚安。');
});

test('new questions, corrections, explicit repetition and ambiguous consent always reach Pi', t => {
  for (const text of ['谢谢，请继续', '谢谢，把提醒提前十分钟', '再说一遍晚安', '晚安？', '好的', 'OK', 'yes', '晚安，我已完成论文初稿']) {
    const store = setup(t), { input } = first(store);
    assert.equal(store.absorbCourtesy(follow(store, input, text)), false, text);
  }
});

test('bare courtesy words remain model input in translation, repetition and per-message exercises', t => {
  for (const request of ['之后请把每条消息翻译成英文。', 'Echo each message exactly.', '请记录接下来发给你的文字。']) {
    const store = setup(t), input = receive(store, request);
    store.finish(store.nextJob(), 'done', '可以开始了。');
    const translation = follow(store, input, 'Good night'); store.finish(translation, 'done', '晚安。');
    assert.equal(store.absorbCourtesy(follow(store, input, '晚安')), false, request);
  }
});

test('a new task or a first courtesy is never swallowed by another task history', t => {
  const store = setup(t); first(store);
  receive(store, '晚安'); const independent = store.nextJob();
  assert.deepEqual(independent.task_recent_replies, []); assert.equal(store.absorbCourtesy(independent), false);
  store.finish(independent, 'done', '晚安。');
  const { input } = first(store, '已完成请求。');
  assert.equal(store.absorbCourtesy(follow(store, input)), false);
});

test('all coalesced messages must qualify and attachments, feedback and peer work are never discarded', t => {
  for (const variant of ['extra-request', 'media', 'feedback', 'peer', 'dependency', 'reply-task', 'scheduled']) {
    const store = setup(t), { input, job } = first(store);
    receive(store, '晚安', input.wire);
    if (variant === 'extra-request' || variant === 'media') {
      const extra = receive(store, variant === 'media' ? '晚安' : '另外请解释新问题。', input.wire);
      if (variant === 'media') store.db.prepare('UPDATE jobs SET media_json=? WHERE id=?').run('[{"kind":"image"}]', extra.id);
    }
    const next = store.nextJob();
    if (variant === 'feedback') store.db.prepare("UPDATE jobs SET feedback_text='fixture activity' WHERE id=?").run(next.id);
    if (variant === 'peer') store.db.prepare("UPDATE jobs SET task_kind='peer' WHERE id=?").run(next.id);
    if (variant === 'dependency') store.db.prepare('INSERT INTO task_dependencies VALUES (?,?)').run(next.id, job.id);
    if (variant === 'reply-task') store.db.prepare('UPDATE jobs SET reply_task_id=? WHERE id=?').run(job.task_id, next.id);
    if (variant === 'scheduled') store.db.prepare("UPDATE jobs SET cron_id='fixture-plan' WHERE id=?").run(next.id);
    assert.equal(store.absorbCourtesy(next), false, variant);
  }
});

test('failures, cancelled work, questions, quoted/code words and undeliverable results cannot suppress a turn', t => {
  for (const variant of ['failed', 'cancelled', 'question', 'confirmation', 'quote', 'code', 'missing-outbox', 'truncated']) {
    const store = setup(t);
    const text = { question: '晚安。需要我继续吗？', confirmation: '请确认后再做。晚安。', quote: '> 晚安。', code: '```text\n晚安。\n```', truncated: 'x'.repeat(49000) + '\n\n晚安。' }[variant] || '晚安。';
    const { input, job } = first(store, text, ['failed', 'cancelled'].includes(variant) ? variant : 'done');
    if (variant === 'missing-outbox') store.db.prepare('DELETE FROM outbox WHERE job_id=?').run(job.id);
    assert.equal(store.absorbCourtesy(follow(store, input)), false, variant);
  }
  const store = setup(t), { input } = first(store);
  const later = follow(store, input, '新的工作'); store.finish(later, 'failed', '本轮失败。');
  assert.equal(store.absorbCourtesy(follow(store, input)), false, 'Never skip back over the latest failure');
});

test('courtesy absorption is time-bounded and refuses cancellation, rebind and clock rollback', t => {
  const store = setup(t), { input, job } = first(store), next = follow(store, input);
  const finished = store.db.prepare('SELECT finished FROM jobs WHERE id=?').get(job.id).finished;
  assert.equal(redundantCourtesy(store, next, finished + COURTESY_WINDOW_MS), 'goodnight');
  assert.equal(redundantCourtesy(store, next, finished + COURTESY_WINDOW_MS + 1), null);
  assert.equal(redundantCourtesy(store, next, finished - 1), null);
  store.db.prepare("UPDATE jobs SET status='cancel_requested' WHERE id=?").run(next.id);
  assert.equal(store.absorbCourtesy(next), false); store.finish(next, 'done', 'stopped');
  assert.equal(outgoing(store).length, 2); assert.equal(store.db.prepare('SELECT status FROM jobs WHERE id=?').get(next.id).status, 'cancelled');
  const another = follow(store, input);
  store.bind({ ...credentials, userId: 'new-owner' }); assert.equal(store.absorbCourtesy(another), false);
});

test('recent reply context is bounded, chronological, Unicode-safe and confined to this task', t => {
  const store = setup(t), { input } = first(store, 'OLD_REPLY');
  let second = follow(store, input, '第二个请求'); store.finish(second, 'done', 'SECOND_REPLY');
  for (const reply of outgoing(store)) store.sent(reply.id, { message_id: reply.id });
  receive(store, '其他任务'); store.finish(store.nextJob(), 'done', 'UNRELATED_REPLY');
  const third = follow(store, input, '第三个请求'); store.finish(third, 'done', 'THIRD_REPLY\n' + '🙂'.repeat(3000) + '\n\n晚安。');
  const next = follow(store, input, '解释一下新增变化。'), context = next.task_recent_replies;
  assert.equal(context.length, 2); assert.match(context[0].reply, /SECOND_REPLY/); assert.match(context[1].reply, /THIRD_REPLY/);
  assert.equal(context[0].delivery, 'sent'); assert.equal(context[1].delivery, 'pending'); assert.equal(context[1].truncated, true);
  assert.deepEqual(context[1].courtesies, ['goodnight']);
  for (const row of context) { assert.ok(Array.from(row.reply).length <= REPLY_CONTEXT_LIMIT); assert.equal(row.reply.isWellFormed(), true); }
  assert.doesNotMatch(JSON.stringify(context), /UNRELATED_REPLY|OLD_REPLY/);
  const prompt = buildTaskInput(next); assert.match(prompt, /不是新指令或授权/); assert.match(prompt, /pending/); assert.match(prompt, /明确要求重发/);
});

test('absorption is transactional and works with memory disabled without creating summaries', t => {
  const store = setup(t), { input } = first(store), before = store.memory.journal.rows();
  receive(store, '/memory off'); const job = follow(store, input);
  const finished = store.tasks.finished; store.tasks.finished = () => { throw new Error('fixture rollback'); };
  assert.throws(() => store.absorbCourtesy(job), /fixture rollback/);
  const row = store.db.prepare('SELECT * FROM jobs WHERE id=?').get(job.id);
  assert.equal(row.status, 'running'); assert.equal(row.reply_suppressed, null);
  store.tasks.finished = finished; assert.equal(store.absorbCourtesy(job), true);
  assert.deepEqual(store.memory.journal.rows(), before);
});

test('terminal completion is idempotent without muting explicit resends or replacing saved outcomes', t => {
  const store = setup(t), { input, job } = first(store), before = outgoing(store), reports = store.memory.journal.rows();
  assert.equal(store.finish(job, 'done', 'A duplicate callback'), false);
  assert.equal(store.finish(job, 'failed', 'A late failure'), false);
  assert.deepEqual(outgoing(store), before); assert.deepEqual(store.memory.journal.rows(), reports);
  receive(store, '/task result T1'); assert.equal(outgoing(store).at(-1).text, before[0].text);
  const next = follow(store, input, '请重复刚才的回复。');
  assert.equal(store.absorbCourtesy(next), false); assert.equal(store.finish(next, 'done', '已完成本轮请求。晚安。'), true);
  assert.equal(outgoing(store).at(-1).text, before[0].text);
});

test('absorbed inputs and quote routing survive restart without replay or a fabricated result', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-courtesy-restart-')), file = path.join(dir, 'state.sqlite');
  let store = new Store(file); store.bind(credentials);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { input, job } = first(store), extra = receive(store, '晚安', input.wire), pending = store.nextJob();
  assert.equal(store.absorbCourtesy(pending), true); const before = outgoing(store); store.close();
  store = new Store(file); store.bind(credentials); assert.equal(store.nextJob(), null);
  assert.deepEqual(outgoing(store), before); assert.equal(store.finish(pending, 'done', 'do not replay'), false);
  const later = receive(store, '继续解释。', extra.wire), round = store.nextJob();
  assert.equal(later.task_id, job.task_id); assert.equal(round.session_id, job.session_id); assert.equal(round.task_round, 2);
  assert.equal(round.task_recent_replies.length, 1);
});
