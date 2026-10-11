import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.mjs';
import { Gateway } from '../src/gateway.mjs';
import { PiRunner } from '../src/runner.mjs';
import { feedbackDate } from '../src/feedback.mjs';
import { memoryContext, memoryCandidates, selectMemories, validateProposal } from '../src/memory-policy.mjs';
import { SUMMARY_TEXT_LIMIT, JOURNAL_CONTEXT_LIMIT, DAILY_CONTEXT_LIMIT, JOURNAL_LIMIT,
  JOURNAL_RETENTION_DAYS, excerpt, validateTaskSummary, taskSummaryChannel, selectTaskSummaries } from '../src/memory-journal-policy.mjs';

const owner = 'journal-owner', credentials = { userId: owner, botId: 'journal-bot' }, DAY = 86400000;
let sequence = 0;
function temp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-journal-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function setup(t, file = ':memory:') { const store = new Store(file); store.bind(credentials); t.after(() => store.close()); return store; }
const command = (store, text) => store.tx(() => store.memory.command(text, owner));
function receive(store, text) {
  store.ingest({ msgs: [{ from_user_id: owner, message_type: 1, message_state: 2, message_id: String(++sequence),
    context_token: 'fixture', item_list: [{ type: 1, text_item: { text } }] }] }, owner);
  store.handleReceived({ maxQueue: 20, statusText: () => 'fixture' });
}
function start(store, text) { receive(store, text); const job = store.nextJob({ maxConcurrent: 8 }); job.memory_snapshot = store.memory.snapshot(job); return job; }
function finish(store, text = '整理了论文提纲。', proposed = null, status = 'done', input = '请整理这篇论文的提纲') {
  const job = start(store, input); store.finish(job, status, text, [], [], proposed); return job;
}
function plan(store, prompt = '提醒吃午饭') {
  const now = Date.now();
  store.tx(() => store.cron.save({ expression: '0 12 * * *', prompt }, owner, now));
  store.tx(() => store.cron.enqueue(store.cron.list().at(-1), now, now));
  const job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job); return job;
}
const rows = store => store.memory.journal.rows();
const days = store => store.db.prepare('SELECT * FROM daily_memories WHERE binding=? ORDER BY day').all(store.get('binding'));
const remember = (job, key, text = job.memory_snapshot.sources[0].text) => ({ key, text, source: job.memory_snapshot.sources[0].id });

// These tests use only synthetic data. Summary generation/consolidation never calls a provider.
test('every finished turn records one private summary and updates the same T without another chat message', t => {
  const store = setup(t), first = finish(store, '整理了三个提纲要点。', { summary: '为论文整理了三个提纲要点。', nextStep: '用户可选择一个要点展开。' });
  assert.equal(store.pendingReplies(), 1); assert.equal(rows(store).length, 1);
  const summary = rows(store)[0];
  assert.equal(summary.method, 'model'); assert.equal(summary.task_id, first.task_id); assert.equal(summary.status, 'done');
  assert.equal(summary.next_step, '用户可选择一个要点展开。'); assert.equal(summary.day, feedbackDate(summary.finished));
  const second = start(store, '/task say T1 | 展开第二个要点');
  store.finish(second, 'done', '展开了第二个要点。');
  assert.equal(store.pendingReplies(), 2); assert.equal(rows(store).length, 2);
  assert.equal(rows(store)[0].method, 'extractive');
  const daily = JSON.parse(days(store)[0].payload);
  assert.equal(daily.tasks, 1); assert.equal(daily.turns, 2); assert.equal(daily.summaryIds.length, 1);
  assert.equal(daily.summaryIds[0], `S${rows(store)[0].id}`);
  assert.match(command(store, '/memory tasks show S1'), /T1/);
  assert.match(command(store, `/memory daily show ${summary.day}`), /1 个任务，2 轮/);
});

test('missing, unsafe and malformed model summaries fall back without losing the result', t => {
  for (const proposed of [null, { summary: '' }, { summary: 'x'.repeat(SUMMARY_TEXT_LIMIT + 1) }, { summary: 'password=fixture-only' }, { summary: 'safe', extra: 'not allowed' }]) {
    const store = setup(t); finish(store, '已生成一个简短提纲。', proposed);
    assert.equal(rows(store)[0].summary, '已生成一个简短提纲。'); assert.equal(rows(store)[0].method, 'extractive');
    assert.equal(store.nextReply().text, 'T1\n\n已生成一个简短提纲。');
  }
});

test('bounded excerpts preserve Unicode code points and omit fenced code', () => {
  const text = 'a'.repeat(318) + '🙂more';
  assert.equal(excerpt(text, 320), 'a'.repeat(318) + '…');
  assert.equal(excerpt('before ```js\nfixture()\n``` after', 320), 'before [代码省略] after');
});

test('failure, cancellation and interruption retain their actual outcome instead of a proposed success', t => {
  for (const status of ['failed', 'cancelled', 'interrupted']) {
    const store = setup(t); finish(store, '本轮未完成。', { summary: '错误的成功声称' }, status);
    assert.equal(rows(store)[0].status, status); assert.equal(rows(store)[0].summary, '本轮未完成。');
    assert.equal(rows(store)[0].method, 'extractive'); assert.equal(store.pendingReplies(), 1);
  }
  const store = setup(t), job = start(store, '可能被停止的工作');
  store.db.prepare("UPDATE jobs SET status='cancel_requested' WHERE id=?").run(job.id);
  store.finish(job, 'done', '已生成部分内容。', [], [], { summary: '不要采用这份成功摘要' });
  assert.equal(rows(store)[0].status, 'cancelled'); assert.equal(rows(store)[0].method, 'extractive');
});

test('daily briefs are durable and idempotent across midnight, offline gaps and multiple rounds', t => {
  const file = path.join(temp(t), 'state.sqlite'); let store = new Store(file); store.bind(credentials);
  finish(store); const saved = rows(store)[0], day = saved.day;
  const before = days(store)[0]; assert.equal(before.finalized, 0);
  store.tx(() => store.memory.journal.tick(saved.finished + DAY));
  assert.equal(days(store)[0].finalized, 1);
  const finalized = { ...days(store)[0] };
  store.tx(() => store.memory.journal.tick(saved.finished + 2 * DAY));
  assert.deepEqual({ ...days(store)[0] }, finalized); assert.equal(rows(store).length, 1);
  store.close(); store = setup(t, file);
  assert.equal(days(store)[0].day, day); assert.equal(rows(store)[0].source_job, saved.source_job);
  assert.equal(store.memory.journal.snapshot({ cron_id: 'fixture' }, '论文', saved.finished + DAY).daily[0].finalized, true);
});

test('daily dates use Shanghai midnight rather than UTC or the later rollup time', t => {
  const store = setup(t), job = start(store, '跨日测试');
  store.db.prepare("UPDATE jobs SET status='done' WHERE id=?").run(job.id);
  const before = Date.parse('2026-10-11T15:59:59.999Z');
  store.tx(() => store.memory.journal.record(job, 'done', '前一天的结果', null, job.memory_snapshot, before));
  assert.equal(rows(store)[0].day, '2026-10-11');
  store.tx(() => store.memory.journal.tick(before + 1));
  assert.equal(days(store)[0].day, '2026-10-11'); assert.equal(days(store)[0].finalized, 1);
});

test('goals use exact user evidence, remain distinct from preferences, and appear in the daily memory update', t => {
  const store = setup(t), input = '我的目标是完成论文初稿。';
  const job = start(store, input), p = remember(job, 'goal.thesis');
  assert.deepEqual(validateProposal(p, job.memory_snapshot), p);
  store.finish(job, 'done', '给出了可以分步推进的计划。', [], [p]);
  assert.equal(store.memory.list()[0].key, 'goal.thesis');
  assert.match(command(store, '/memory goals'), /goal.thesis/);
  assert.doesNotMatch(command(store, '/memory preferences'), /goal.thesis/);
  assert.deepEqual(JSON.parse(days(store)[0].payload).goals, ['M1']);
  const update = start(store, '我已经完成论文初稿。');
  const completed = remember(update, 'goal.thesis');
  assert.deepEqual(validateProposal(completed, update.memory_snapshot), completed);
  store.finish(update, 'done', '收到你的进展。', [], [completed]);
  assert.equal(store.memory.list().length, 1); assert.equal(store.memory.list()[0].text, completed.text);
  for (const text of ['我已经完成午饭。', '我已经完成我的目标。', '请记住，我已经完成午饭。']) {
    const unrelated = start(store, text);
    assert.throws(() => validateProposal(remember(unrelated, 'goal.thesis'), unrelated.memory_snapshot), /对应已有目标/);
    store.finish(unrelated, 'done', '需要先明确对应的目标。');
  }
});

test('goal candidates allow explicit near-term plans but reject inferred completion, quoted goals and opt-outs', () => {
  const state = text => ({ learning: true, sources: [{ id: 'source', text }], memories: [] });
  for (const text of ['我计划今天整理论文提纲。', 'My goal is to finish the thesis.', 'I plan to prepare an outline today.']) {
    assert.ok(memoryCandidates(state(text)).some(row => row.text === text));
    assert.equal(validateProposal({ key: 'goal.thesis', text, source: 'source' }, state(text)).text, text);
  }
  for (const text of ['帮我整理一个提纲。', '我可能计划完成论文。', '他说“我的目标是完成论文。”', '我的目标是完成论文。不要记录。', '我已经完成论文。', '请记住，我已经完成论文。']) {
    assert.throws(() => validateProposal({ key: 'goal.thesis', text, source: 'source' }, state(text)), text);
  }
});

test('goal declarations cannot be mislabeled as preferences and record opt-outs cover both', () => {
  const snapshot = text => ({ learning: true, sources: [{ id: 'source', text }], memories: [] });
  const text = '我的目标是完成论文。';
  assert.throws(() => validateProposal({ key: 'preference.style', text, source: 'source' }, snapshot(text)), /goal/);
  for (const input of ['我喜欢简短回复。不要记录。', 'I prefer short answers. Do not record this.']) assert.deepEqual(memoryCandidates(snapshot(input)), []);
});

test('daily references never present a later goal revision as an older day update', t => {
  const store = setup(t); command(store, '/memory set goal.thesis | 阅读论文'); finish(store);
  const day = days(store)[0], current = store.memory.journal.dailyView(day);
  assert.equal(current.goals.length, 1); assert.ok(current.goals[0].updated);
  store.db.prepare('UPDATE memories SET updated=updated+?').run(DAY);
  assert.deepEqual(store.memory.journal.dailyView(day).goals, []);
});

test('goals retain recall space alongside name, language, style and relevant projects', () => {
  const now = Date.now();
  const items = [['profile.name', '小林'], ['preference.language', '中文'], ['preference.style', '简短'], ['goal.thesis', '我的目标是完成论文。'],
    ...Array.from({ length: 20 }, (_, n) => [`project.gateway${n}`, '网关测试项目'])].map(([key, text], id) => ({ id, key, text, origin: 'learned', updated: now }));
  const selected = selectMemories(items, '网关测试', now);
  assert.deepEqual(selected.slice(0, 3).map(row => row.key), ['profile.name', 'preference.language', 'preference.style']);
  assert.ok(selected.some(row => row.key === 'goal.thesis')); assert.ok(selected.some(row => row.key.startsWith('project.')));
});

test('each scheduled run gets fresh goals, recent task context and daily memory without enabling feedback', t => {
  const store = setup(t); command(store, '/memory set preference.style | 温和简短');
  command(store, '/memory set goal.thesis | 我的目标是完成论文初稿。');
  finish(store, '整理好了论文大纲。');
  const job = plan(store), snapshot = job.memory_snapshot;
  assert.equal(snapshot.scheduled, true); assert.equal(snapshot.learning, false);
  assert.ok(snapshot.memories.some(row => row.key === 'goal.thesis'));
  assert.equal(snapshot.journal.tasks[0].assistantReport, '整理好了论文大纲。');
  assert.equal(snapshot.journal.daily.length, 1); assert.equal(snapshot.feedback, null);
  const context = memoryContext([{ role: 'user', content: job.text }], snapshot)[0].content;
  assert.match(context, /轻量询问|简短的话/); assert.match(context, /不改变原计划/); assert.match(context, /不是用户现实活动完成证明/);
  assert.match(context, /固定原文/); assert.match(context, /我的目标是完成论文初稿/);
  store.finish(job, 'done', '午饭时间到了，之后可以继续整理提纲。');
  assert.equal(rows(store)[0].kind, 'scheduled');
  command(store, '/memory set goal.thesis | 我已经完成论文初稿。');
  const fresh = plan(store);
  assert.ok(fresh.memory_snapshot.memories.some(row => row.text === '我已经完成论文初稿。'));
  assert.ok(!fresh.memory_snapshot.journal.tasks.some(row => row.assistantReport.includes('午饭时间')));
  assert.equal(store.memory.feedback.status().enabled, false);
});

test('ordinary task memory never bypasses separately scoped hourly feedback', t => {
  const store = setup(t); command(store, '/memory feedback on');
  const secretActivityMarker = 'FEEDBACK_SCOPE_FIXTURE_ONLY';
  finish(store, `回顾 ${secretActivityMarker}`, { summary: `回顾 ${secretActivityMarker}` }, 'done', `小时反馈：${secretActivityMarker}`);
  assert.equal(rows(store)[0].method, 'metadata');
  const ordinary = plan(store);
  assert.equal(ordinary.memory_snapshot.feedback, null);
  assert.ok(!JSON.stringify(ordinary.memory_snapshot).includes(secretActivityMarker));
  assert.ok(!JSON.stringify(days(store)).includes(secretActivityMarker));
});

test('scoped feedback reviews and later continuations cannot promote activity into general task memory', t => {
  const store = setup(t), marker = 'PRIVATE_REVIEW_FIXTURE_ONLY';
  command(store, '/memory feedback on');
  finish(store, '收到', null, 'done', `小时反馈：${marker}`);
  const now = Date.now() + 1;
  store.tx(() => store.cron.save({ expression: '0 22 * * *', prompt: '复盘反馈', feedback: 'day' }, owner, now));
  store.tx(() => store.cron.enqueue(store.cron.list()[0], now, now));
  const review = store.nextJob(); review.memory_snapshot = store.memory.snapshot(review, now);
  assert.equal(review.memory_snapshot.journal.recording, false);
  store.finish(review, 'done', `复盘报告 ${marker}`);
  const task = rows(store)[0]; assert.equal(task.method, 'metadata');
  const follow = start(store, `/task say T${task.display_no} | 继续解释报告`);
  assert.equal(follow.memory_snapshot.journal.recording, false);
  store.finish(follow, 'done', `进一步解释 ${marker}`);
  const reminder = plan(store);
  assert.ok(!JSON.stringify(reminder.memory_snapshot).includes(marker));
  assert.ok(!JSON.stringify(rows(store)).includes(marker));
});

test('conversational feedback reads and their collaboration derivatives remain scope-restricted', t => {
  const store = setup(t), marker = 'PRIVATE_TOOL_RECALL_FIXTURE_ONLY';
  command(store, '/memory feedback on'); finish(store, '收到', null, 'done', `小时反馈：${marker}`);
  const read = start(store, '查看 F1 的内容');
  const result = store.control.execute(read, { operation: 'feedback-read', kind: 'memory', action: 'feedback_show', id: 'F1', evidence: read.task_messages[0].text });
  assert.equal(result.ok, true); assert.ok(result.text.includes(marker));
  store.finish(read, 'done', `查询结果 ${marker}`);
  assert.equal(rows(store)[0].method, 'metadata');
  finish(store, '另一个任务结果', null, 'done', '独立任务');
  const shared = start(store, '/task share T2 T3');
  assert.equal(shared.memory_snapshot.journal.recording, false);
  store.finish(shared, 'done', `协作解读 ${marker}`);
  const follow = start(store, '/task say T3 | 继续');
  assert.equal(follow.memory_snapshot.journal.recording, false);
  store.finish(follow, 'done', `继续解读 ${marker}`);
  assert.ok(!JSON.stringify(rows(store)).includes(marker));
});

test('an explicit request not to save creates no task summary or daily entry', t => {
  const store = setup(t);
  finish(store, '只回答本轮问题。', null, 'done', '请处理这段话，不要记录或保存。');
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
  assert.equal(store.pendingReplies(), 1);
});

test('secrets and sensitive content retain only non-content status metadata', t => {
  for (const [input, output] of [['我的密码是 fixture-secret-value', '已处理'], ['请处理一份报告', '诊断信息 fixture-private-marker']]) {
    const store = setup(t); finish(store, output, { summary: '不应采用的摘要' }, 'done', input);
    assert.equal(rows(store)[0].redacted, 1); assert.equal(rows(store)[0].method, 'metadata');
    assert.doesNotMatch(JSON.stringify(rows(store)), /fixture-secret-value|fixture-private-marker|不应采用/);
  }
});

test('pause/off and epoch changes reject pending summaries even after memory is reenabled', t => {
  for (const action of ['pause', 'off', 'clear confirm']) {
    const store = setup(t), job = start(store, '不要漏掉这次测试');
    command(store, `/memory ${action}`); command(store, '/memory on');
    store.finish(job, 'done', '不能补存的旧结果'); assert.equal(rows(store).length, 0);
  }
  const store = setup(t); finish(store);
  command(store, '/memory pause');
  let job = start(store, '继续论文提纲'); assert.equal(job.memory_snapshot.journal.recording, false);
  assert.equal(job.memory_snapshot.journal.tasks.length, 1);
  store.finish(job, 'done', '暂停期间的内容'); assert.equal(rows(store).length, 1);
  command(store, '/memory off'); job = plan(store);
  assert.deepEqual(job.memory_snapshot.memories, []); assert.deepEqual(job.memory_snapshot.journal.tasks, []);
  assert.deepEqual(job.memory_snapshot.journal.daily, []); assert.equal(job.memory_snapshot.journal.recording, false);
});

test('input received while disabled or under an old schema is not backfilled into summaries or goal evidence', t => {
  const store = setup(t); command(store, '/memory off'); receive(store, '停用期间输入'); command(store, '/memory on');
  const job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job);
  assert.equal(job.memory_snapshot.journal.recording, false); assert.equal(job.memory_snapshot.learning, false);
  store.finish(job, 'done', '完成'); assert.equal(rows(store).length, 0);
  const legacy = start(store, '旧版本已排队'); store.db.prepare("UPDATE jobs SET summary_epoch='' WHERE id=?").run(legacy.id);
  legacy.memory_snapshot = store.memory.snapshot(legacy); assert.equal(legacy.memory_snapshot.learning, false);
  store.finish(legacy, 'done', '旧任务'); store.tx(() => store.memory.journal.tick());
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
});

test('additive migration preserves old tasks, sessions, results and queues without importing old memory', t => {
  const file = path.join(temp(t), 'legacy.sqlite'), old = new Store(file); old.bind(credentials);
  finish(old); receive(old, '我的目标是整理旧版本里已经排队的材料。');
  const tasks = old.db.prepare('SELECT id,display_no,session_id FROM tasks ORDER BY display_no').all();
  const jobs = old.db.prepare('SELECT id,task_id,status,result FROM jobs ORDER BY rowid').all();
  old.db.exec('DROP TABLE task_memories; DROP TABLE daily_memories; ALTER TABLE jobs DROP COLUMN summary_epoch; ALTER TABLE tasks DROP COLUMN memory_private;');
  old.close();
  const store = setup(t, file);
  assert.deepEqual(store.db.prepare('SELECT id,display_no,session_id FROM tasks ORDER BY display_no').all(), tasks);
  assert.deepEqual(store.db.prepare('SELECT id,task_id,status,result FROM jobs ORDER BY rowid').all(), jobs);
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0); assert.equal(store.pendingReplies(), 1);
  const queued = store.nextJob(); queued.memory_snapshot = store.memory.snapshot(queued);
  assert.equal(queued.memory_snapshot.learning, false); assert.equal(queued.memory_snapshot.journal.recording, false);
  store.finish(queued, 'done', '旧排队任务正常完成，但不补建记忆。');
  assert.equal(rows(store).length, 0); assert.equal(store.pendingReplies(), 2);
});

test('owner binding changes cannot leak or accept previous-owner task summaries', t => {
  const store = setup(t), old = start(store, '旧绑定任务'); store.finish(old, 'done', '旧绑定内容');
  const pending = start(store, '旧绑定运行中');
  store.bind({ userId: 'different-owner', botId: 'different-bot' });
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
  assert.equal(store.memory.journal.snapshot({ ...pending, sender: 'different-owner' }, '任务').recording, false);
  store.bind(credentials);
  assert.equal(rows(store).length, 1);
});

test('forgetting a task summary removes dependent summaries and rollups without deleting original task results', t => {
  const store = setup(t), first = finish(store), firstId = rows(store)[0].id;
  const related = start(store, '继续研究论文提纲'); assert.ok(related.memory_snapshot.journal.refs.s.includes(`S${firstId}`));
  store.finish(related, 'done', '依赖前一份摘要的结果'); assert.equal(rows(store).length, 2);
  assert.match(command(store, `/memory tasks forget S${firstId}`), /派生摘要/);
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
  assert.equal(store.db.prepare('SELECT result FROM jobs WHERE id=?').get(first.id).result, '整理了论文提纲。');
  store.finish(first, 'done', '不会补建摘要'); assert.equal(rows(store).length, 0);
});

test('forget cascades through same-session history even when relevance recall omitted the old summary', t => {
  const store = setup(t); finish(store);
  const follow = start(store, '/task say T1 | Explain photosynthesis');
  assert.equal(follow.memory_snapshot.journal.tasks.length, 0);
  store.finish(follow, 'done', 'Photosynthesis explanation.');
  command(store, '/memory tasks forget S1');
  assert.equal(rows(store).length, 0);
  const later = start(store, '/task say T1 | One more question');
  assert.equal(later.memory_snapshot.journal.recording, false);
  store.finish(later, 'done', 'A new reply in the old private session.');
  assert.equal(rows(store)[0].method, 'metadata');
  assert.doesNotMatch(rows(store)[0].summary, /private session/);
});

test('forgetting a preference or goal also removes source/derived summaries that could reintroduce it', t => {
  const store = setup(t), first = start(store, '我的目标是完成论文初稿。');
  store.finish(first, 'done', '讨论了论文目标', [], [remember(first, 'goal.thesis')]);
  finish(store, '根据目标列出了提纲。');
  assert.equal(rows(store).length, 2);
  command(store, '/memory forget M1');
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0); assert.equal(store.memory.list().length, 0);
});

test('daily forget removes old sources without preventing new independent tasks on that day', t => {
  const store = setup(t); finish(store); const date = rows(store)[0].day;
  assert.match(command(store, '/memory daily forget'), /明确日期/);
  assert.equal(rows(store).length, 1);
  assert.match(command(store, `/memory daily forget ${date}`), /不会从旧任务补建/);
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
  store.tx(() => store.memory.journal.tick()); assert.equal(days(store).length, 0);
  finish(store, '同一天的新结果'); store.tx(() => store.memory.journal.tick());
  assert.equal(rows(store).length, 1); assert.equal(days(store).length, 1);
  assert.equal(rows(store)[0].summary, '同一天的新结果');
  assert.equal(JSON.parse(days(store)[0].payload).tasks, 1);
});

test('clearing unified memory removes all categories while preserving task history', t => {
  const store = setup(t); command(store, '/memory set goal.study | 阅读两篇论文'); finish(store);
  command(store, '/memory feedback on'); receive(store, '小时反馈：完成了目录。');
  assert.equal(store.memory.feedback.status().count, 1);
  assert.match(command(store, '/memory clear confirm'), /统一记忆/);
  assert.equal(store.memory.list().length, 0); assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
  assert.equal(store.memory.feedback.status().count, 0); assert.equal(store.memory.settings().mode, 'off');
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM jobs WHERE result IS NOT NULL").get().n, 1);
});

test('journal writes and daily updates roll back together with task result delivery', t => {
  const store = setup(t), job = start(store, '需要原子提交的任务');
  const enqueue = store.enqueueReply; store.enqueueReply = () => { throw new Error('fixture'); };
  assert.throws(() => store.finish(job, 'done', '结果'));
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0); assert.equal(store.running().length, 1);
  store.enqueueReply = enqueue; store.finish(job, 'done', '结果'); assert.equal(rows(store).length, 1);
});

test('recall is bounded, deduplicates T identities, excludes background echoes and honors time bounds', () => {
  const now = Date.now();
  const input = Array.from({ length: 50 }, (_, n) => ({ id: n + 1, task_id: 'task-' + Math.floor(n / 2), display_no: n + 1,
    day: feedbackDate(now), kind: n === 0 ? 'scheduled' : 'user', status: 'done', request: '论文提纲',
    summary: '简短结果'.repeat(60), next_step: '', method: 'extractive', finished: now - n * 1000 }));
  const selected = selectTaskSummaries(input, '论文提纲', { now });
  assert.ok(selected.length <= 4); assert.ok(JSON.stringify(selected).length <= JOURNAL_CONTEXT_LIMIT);
  assert.ok(!selected.some(row => row.id === 'S1'));
  assert.equal(selectTaskSummaries(input, 'unrelated', { now }).length, 0);
  assert.ok(selectTaskSummaries(input, 'unrelated', { now, scheduled: true }).length > 0);
  assert.equal(selectTaskSummaries(input, 'unrelated', { now: now + 8 * DAY, scheduled: true }).length, 0);
  assert.equal(selectTaskSummaries(input, '论文', { now: now - DAY }).length, 0);
});

test('relevance cannot resurrect an older task plan after a later outcome or privacy restriction', () => {
  const now = Date.now(), base = { task_id: 'task', display_no: 1, kind: 'user', status: 'done', request: '', next_step: '', method: 'extractive', day: feedbackDate(now) };
  const old = { ...base, id: 1, finished: now - 1000, summary: '论文提纲计划' };
  const fresh = { ...base, id: 2, finished: now, summary: '已完成最新阶段。' };
  assert.equal(selectTaskSummaries([old, fresh], '论文提纲', { now, scheduled: true })[0].id, 'S2');
  assert.deepEqual(selectTaskSummaries([old, { ...fresh, redacted: 1 }], '论文提纲', { now, scheduled: true }), []);
});

test('daily context fits its own budget and reports omissions rather than pretending to cover every task', t => {
  const store = setup(t);
  for (let n = 0; n < 24; n++) finish(store, `任务 ${n} 的报告` + '长'.repeat(300));
  const job = plan(store), day = job.memory_snapshot.journal.daily[0];
  assert.equal(day.tasks, 24); assert.ok(day.omittedTasks > 0);
  assert.ok(JSON.stringify(day).length <= DAILY_CONTEXT_LIMIT);
  assert.equal(JSON.parse(days(store)[0].payload).omittedTasks, 4);
});

test('automatic retention/capacity never deletes original task history or stable goals', t => {
  const store = setup(t); command(store, '/memory set goal.study | 阅读论文'); finish(store);
  const original = rows(store)[0];
  const insert = store.db.prepare(`INSERT INTO task_memories(binding,source_job,task_id,display_no,day,kind,status,request,summary,next_step,method,refs_json,finished)
    VALUES (?,?,?,?,?,'user','done','synthetic','synthetic','','extractive','{"m":[],"s":[]}',?)`);
  store.tx(() => { for (let n = 0; n < JOURNAL_LIMIT; n++) insert.run(store.get('binding'), `synthetic-${n}`, original.task_id, 1, original.day, original.finished + n + 1); });
  store.tx(() => store.memory.journal.prune(original.finished + JOURNAL_LIMIT + 1));
  assert.equal(rows(store).length, JOURNAL_LIMIT);
  store.tx(() => store.memory.journal.tick(original.finished + (JOURNAL_RETENTION_DAYS + 2) * DAY));
  assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
  assert.equal(store.memory.list().length, 1); assert.equal(store.db.prepare('SELECT COUNT(*) n FROM jobs').get().n, 1);
});

test('retention still prunes paused/off journals and expired daily data is not recalled', t => {
  for (const mode of ['pause', 'off']) {
    const store = setup(t); finish(store); const future = Date.now() + (JOURNAL_RETENTION_DAYS + 2) * DAY;
    command(store, '/memory ' + mode);
    assert.deepEqual(store.memory.journal.snapshot({ cron_id: 'fixture' }, '论文', future).daily, []);
    store.tx(() => store.memory.journal.tick(future));
    assert.equal(rows(store).length, 0); assert.equal(days(store).length, 0);
  }
});

test('summary tool validates once, persists no recalled context and cannot mutate other memory types', async () => {
  const entries = [], snapshot = { journal: { recording: true } };
  const execute = taskSummaryChannel({ appendEntry: (kind, value) => entries.push({ kind, value }) }, () => snapshot);
  await execute('fixture', { summary: '整理了论文提纲。', nextStep: '下一步可展开一个要点。' });
  assert.equal(entries.length, 1); assert.equal(entries[0].kind, 'wechat_task_summary');
  await assert.rejects(execute('again', { summary: '重复' }));
  assert.throws(() => validateTaskSummary({ summary: '摘要' }, { journal: { recording: false } }));
  assert.throws(() => validateTaskSummary({ summary: '摘要', goal: 'inferred' }, snapshot));
});

test('conversational journal reads need no extra receipt; deletion remains owner-only and atomic', t => {
  const store = setup(t); finish(store);
  const job = start(store, '查看任务摘要，然后删除 S1');
  const call = (action, params = {}) => store.control.execute(job, { operation: `op-${++sequence}`, kind: 'memory', action, evidence: job.task_messages[0].text, ...params });
  const pending = store.pendingReplies();
  const result = call('task_list'); assert.equal(result.ok, true); assert.equal(result.notified, false);
  assert.equal(store.pendingReplies(), pending);
  assert.match(call('task_show', { id: 'S1' }).text, /T1/);
  const enqueue = store.enqueueReply; store.enqueueReply = () => { throw new Error('fixture'); };
  assert.equal(call('task_forget', { id: 'S1' }).ok, false); assert.equal(rows(store).length, 1);
  store.enqueueReply = enqueue;
  assert.equal(call('task_forget', { id: 'S1' }).ok, true); assert.equal(rows(store).length, 0);
  store.db.prepare("UPDATE jobs SET task_kind='peer' WHERE id=?").run(job.id);
  assert.equal(call('daily_list').ok, false);
});

test('explicit memory inspection cannot create untracked copies that survive later forgetting', t => {
  const store = setup(t); command(store, '/memory set preference.style | 简短'); finish(store);
  const date = rows(store)[0].day;
  for (const params of [{ action: 'list' }, { action: 'preferences' }, { action: 'goals' }, { action: 'show', id: 'M1' },
    { action: 'task_list' }, { action: 'task_show', id: 'S1' }, { action: 'daily_list' }, { action: 'daily_show', date }]) {
    const job = start(store, '查看已保存的记忆。');
    const result = store.control.execute(job, { operation: `read-${++sequence}`, kind: 'memory', evidence: job.task_messages[0].text, ...params });
    assert.equal(result.ok, true);
    store.finish(job, 'done', 'RECALLED_CONTENT_MUST_NOT_BE_RECORDED');
    const saved = rows(store).find(row => row.source_job === job.id);
    assert.equal(saved.method, 'metadata'); assert.doesNotMatch(saved.summary, /RECALLED_CONTENT/);
  }
});

test('gateway passes a summary from its runner to the private memory transaction', async t => {
  const store = setup(t), dir = temp(t); receive(store, '生成提纲'); const job = store.nextJob();
  const gateway = new Gateway({}, dir, store, credentials, {}, { run: async prepared => {
    assert.equal(prepared.memory_snapshot.journal.recording, true);
    return { status: 'done', text: '提纲正文', summary: { summary: '生成了提纲。' } };
  } });
  await gateway.executeJob(job);
  assert.equal(rows(store)[0].method, 'model'); assert.equal(rows(store)[0].summary, '生成了提纲。');
  assert.equal(store.pendingReplies(), 1);
});

test('JSONL wrapper revalidates summary proposals and drops truncated ones', async t => {
  const dir = temp(t), executable = path.join(dir, 'fixture.mjs'), store = setup(t), job = start(store, '生成提纲');
  fs.writeFileSync(executable, `#!/usr/bin/env node
let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{
 const emit=value=>console.log(JSON.stringify(value));
 emit({type:'entry_appended',entry:{customType:'wechat_task_summary',data:{summary:'password=fixture'}}});
 emit({type:'entry_appended',entry:{customType:'wechat_task_summary',data:{summary:'生成了提纲。'}}});
 emit({type:'message_end',message:{role:'assistant',stopReason:input.includes('truncate')?'length':'stop',content:[{type:'text',text:'提纲正文'}]}});
 emit({type:'agent_settled'});
});`, { mode: 0o700 });
  const runner = new PiRunner({ piExecutable: executable, cwd: dir, taskTimeoutMs: 3000 }, dir);
  const result = await runner.run(job); assert.equal(result.status, 'done'); assert.deepEqual(result.summary, { summary: '生成了提纲。', nextStep: '' });
  assert.equal((await runner.run({ ...job, task_messages: [{ text: 'truncate' }] })).summary, null);
});
