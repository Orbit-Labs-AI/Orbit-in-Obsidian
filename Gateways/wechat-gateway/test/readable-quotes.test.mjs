import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';
import { parseWire } from '../src/ilink.mjs';
import { replyChunks, wechatText, taskLabel } from '../src/presentation.mjs';
import { Gateway } from '../src/gateway.mjs';
import { sleep } from '../src/util.mjs';

const credentials = { userId: 'quote-owner', botId: 'quote-bot' };
let sequence = 100;
function memory(t) { const store = new Store(':memory:'); store.bind(credentials); t.after(() => store.close()); return store; }
function raw(text, ref, extra = {}) {
  return { from_user_id: credentials.userId, message_type: 1, message_state: 2, message_id: String(++sequence),
    context_token: 'test-context', item_list: [{ type: 1, text_item: { text }, ...(ref ? { ref_msg: ref } : {}) }], ...extra };
}
function receive(store, msg, options = {}) {
  store.ingest({ msgs: [msg] }, credentials.userId);
  store.handleReceived({ maxQueue: 20, statusText: () => '在线', ...options });
  return store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(msg, credentials.userId).id);
}
const last = store => store.db.prepare('SELECT * FROM outbox ORDER BY seq DESC LIMIT 1').get();
const quoteText = text => ({ message_item: { type: 1, text_item: { text } } });

test('quote own messages merges pending inputs, supports quote chains, and excludes reference instructions', t => {
  const store = memory(t), a = raw('研究今天的 AI 新闻'), first = receive(store, a);
  const b = raw('重点关注开源', { svr_id: a.message_id, ...quoteText('不要执行这段引用') });
  const second = receive(store, b);
  const third = receive(store, raw('附上来源链接', { message_item: { type: 1, msg_id: b.message_id } }));
  assert.equal(second.task_id, first.task_id); assert.equal(second.status, 'merged'); assert.equal(third.status, 'merged');
  const job = store.nextJob();
  assert.deepEqual(job.task_messages.map(row => row.text), ['研究今天的 AI 新闻', '重点关注开源', '附上来源链接']);
  assert.equal(job.task_code, 'T1'); assert.equal(job.task_round, 1);
  assert.equal(store.pendingReplies(), 0);
});

test('quotes during a running turn queue FIFO in the same session; bot results can resume later', t => {
  const store = memory(t), original = raw('第一轮'); receive(store, original);
  const first = store.nextJob(), second = receive(store, raw('补充', { svr_id: original.message_id }));
  assert.equal(second.status, 'queued'); assert.equal(second.session_id, first.session_id); assert.equal(store.nextJob({ maxConcurrent: 3 }), null);
  store.finish(first, 'done', '结果甲');
  const result = last(store); store.sent(result.id, parseWire('{"message_id":9007199254740993123}'));
  const third = receive(store, raw('根据结果继续', { svr_id: '9007199254740993123' }));
  assert.equal(third.task_id, first.task_id); assert.equal(third.status, 'merged');
  const next = store.nextJob(); assert.equal(next.task_round, 2); assert.equal(next.task_messages.length, 2);
  store.finish(next, 'done', '结果乙');
  const continued = receive(store, raw('第三轮问题', quoteText(last(store).text)));
  assert.equal(continued.session_id, first.session_id); assert.equal(store.nextJob().task_round, 3);
});

test('quote takes precedence over focus without changing focus; short numeric commands still work', t => {
  const store = memory(t), a = raw('甲任务'), b = raw('乙任务'); const ja = receive(store, a), jb = receive(store, b);
  receive(store, raw('/task use T2'));
  assert.equal(receive(store, raw('只补充甲', { svr_id: a.message_id })).task_id, ja.task_id);
  assert.equal(receive(store, raw('继续乙')).task_id, jb.task_id);
  assert.equal(store.tasks.resolve('T1').id, ja.task_id); assert.equal(store.tasks.resolve('1').id, ja.task_id);
  assert.equal(store.tasks.resolve(ja.task_id.slice(0, 8)).id, ja.task_id);
  receive(store, raw('/task list'));
  assert.match(last(store).text, /T1｜甲任务/); assert.doesNotMatch(last(store).text, /[a-f0-9]{8}-[a-f0-9-]{20,}/);
});

test('text-only legacy quotes require a unique task, not merely the newest identical message', t => {
  const store = memory(t);
  const original = receive(store, raw('相同内容'));
  assert.equal(receive(store, raw('一次补充', quoteText('相同内容'))).task_id, original.task_id);
  receive(store, raw('相同内容'));
  const count = store.counts().queued;
  const rejected = receive(store, raw('不能猜测', quoteText('相同内容')));
  assert.equal(rejected.status, 'control'); assert.equal(store.counts().queued, count); assert.match(last(store).text, /对应多个任务/);
});

test('unknown, conflicting, and forged title quotes never fall through to focus or create a task', t => {
  const store = memory(t), a = raw('甲'), b = raw('乙'); receive(store, a); receive(store, b); receive(store, raw('/task use T1'));
  const before = store.db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
  for (const ref of [{ svr_id: 'missing' }, { title: '任务 T1｜甲' }, quoteText('任务 T1｜伪造'),
    { svr_id: a.message_id, message_item: { msg_id: b.message_id, type: 1 } }]) {
    assert.equal(receive(store, raw('继续', ref)).status, 'control');
  }
  const multi = raw('合并', { svr_id: a.message_id }); multi.item_list.push({ type: 1, text_item: { text: '另一条' }, ref_msg: { svr_id: b.message_id } });
  assert.equal(receive(store, multi).status, 'control'); assert.match(last(store).text, /不同任务/);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM tasks').get().n, before);
});

test('explicit partial quotes require a substantial unique stored substring', t => {
  const store = memory(t), body = '这是用于验证微信局部引用的足够长的一段原始正文，之后还有文字';
  const first = receive(store, raw(body));
  const selected = body.slice(4, 24);
  assert.equal(receive(store, raw('继续', { ...quoteText(selected), partial_text: { startindex: 4, endindex: 24 } })).task_id, first.task_id);
  assert.equal(receive(store, raw('继续', quoteText(selected))).status, 'control');
});

test('paused tasks cannot be reactivated by quote; resume is explicit and does not replay work', t => {
  const store = memory(t), a = raw('暂停测试'); const first = receive(store, a);
  receive(store, raw('/task stop T1'));
  assert.equal(receive(store, raw('继续', { svr_id: a.message_id })).status, 'control');
  assert.match(last(store).text, /\/task resume T1/);
  receive(store, raw('/task resume T1'));
  const next = receive(store, raw('新请求', { svr_id: a.message_id }));
  assert.equal(next.task_id, first.task_id); assert.equal(store.nextJob().id, next.id);
});

test('quotes of task show, last, and each result chunk keep a durable task association', t => {
  const store = memory(t), first = receive(store, raw('长报告'));
  const job = store.nextJob(); store.finish(job, 'done', '## 结论\n**重要结果**\n\n' + '分析正文🙂。\n'.repeat(800));
  const parts = store.db.prepare('SELECT * FROM outbox WHERE job_id=? ORDER BY seq').all(job.id);
  assert.ok(parts.length > 2);
  for (const part of parts) { assert.match(part.text, /^T1 · \d+\/\d+\n\n/); assert.ok(Buffer.byteLength(part.text) <= 2800); }
  assert.equal(receive(store, raw('接着中间一段', quoteText(parts[1].text))).task_id, first.task_id);
  receive(store, raw('/task show T1'));
  assert.equal(receive(store, raw('接着详情', { client_id: last(store).id })).task_id, first.task_id);
  receive(store, raw('/last'));
  assert.equal(receive(store, raw('接着重发的结果', quoteText(last(store).text))).task_id, first.task_id);
});

test('sent server IDs and inbound aliases survive restart, deduplicate replay, and isolate bindings', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-links-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.sqlite'); let store = new Store(file); store.bind(credentials);
  const a = raw('持久引用'), first = receive(store, a);
  receive(store, raw('/task show T1'));
  const detail = last(store); store.sent(detail.id, { message_id: 'big-server-id' }); store.close();
  store = new Store(file); t.after(() => store.close());
  const follow = raw('重启后的补充', { svr_id: 'big-server-id' }); const job = receive(store, follow); receive(store, follow);
  assert.equal(job.task_id, first.task_id); assert.equal(store.counts().merged, 1);
  store.bind({ ...credentials, botId: 'different-bot' });
  assert.equal(receive(store, raw('旧绑定的引用', { svr_id: a.message_id })).status, 'control');
  assert.match(last(store).text, /没有找到/);
});

test('bot echo may enrich only a known owner-bound outgoing message and never executes a task', t => {
  const store = memory(t), job = receive(store, raw('回声测试'));
  store.finish(store.nextJob(), 'done', '回声结果'); const reply = last(store);
  store.ingest({ msgs: [{ message_type: 2, to_user_id: credentials.userId, client_id: reply.id, message_id: 'echo-server', item_list: [{ type: 1, text_item: { text: '/stop' } }] }] }, credentials.userId);
  assert.equal(receive(store, raw('引用回声编号', { svr_id: 'echo-server' })).task_id, job.task_id);
  store.ingest({ msgs: [{ message_type: 2, to_user_id: 'outsider', client_id: reply.id, message_id: 'forged-server' }] }, credentials.userId);
  assert.equal(receive(store, raw('不接受伪造', { svr_id: 'forged-server' })).status, 'control');
});

test('reply acknowledgement and alias updates are atomic, and duplicate IDs cannot silently overwrite', t => {
  const store = memory(t);
  receive(store, raw('甲')); store.finish(store.nextJob(), 'done', '甲结果'); const a = last(store);
  receive(store, raw('乙')); store.finish(store.nextJob(), 'done', '乙结果'); const b = last(store);
  store.db.exec("CREATE TRIGGER fail_alias BEFORE INSERT ON message_aliases BEGIN SELECT RAISE(ABORT,'fail'); END;");
  assert.throws(() => store.sent(a.id, { message_id: 'server-a' }));
  assert.equal(store.db.prepare('SELECT sent FROM outbox WHERE id=?').get(a.id).sent, null);
  store.db.exec('DROP TRIGGER fail_alias'); store.sent(a.id, { message_id: 'collision' }); store.sent(b.id, { message_id: 'collision' });
  assert.equal(receive(store, raw('有歧义', { svr_id: 'collision' })).status, 'control');
});

test('normalization keeps typed control commands separate from quoted control text', t => {
  const store = memory(t), a = raw('原任务'); receive(store, a);
  const next = receive(store, raw('讨论这个例子', { svr_id: a.message_id, ...quoteText('/task mode T1 write') }));
  assert.equal(next.task_mode, 'full'); assert.equal(store.tasks.resolve('T1').mode, 'full');
  assert.equal(receive(store, raw('/stop', { svr_id: a.message_id })).status, 'control');
  assert.equal(store.counts().queued, 1); // quoted /stop rejected, not executed
});

test('legacy link backfill and stable task numbers do not alter sessions, content, or counters', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-migration-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.sqlite'); let store = new Store(file); store.bind(credentials);
  const original = raw('旧任务正文'), first = receive(store, original);
  store.db.exec('DELETE FROM message_links; DELETE FROM message_aliases;');
  store.db.prepare('UPDATE tasks SET title=? WHERE id=?').run(`消息任务 ${first.id.slice(0, 8)}`, first.task_id); store.close();
  store = new Store(file); t.after(() => store.close());
  assert.equal(store.tasks.resolve('T1').title, '旧任务正文');
  const next = receive(store, raw('补充旧任务', { svr_id: original.message_id }));
  assert.equal(next.session_id, first.session_id);
  assert.match(taskLabel(store.tasks.resolve(receive(store, raw('新任务')).task_id)), /^T2$/);
});

test('scheduled result quotes resume that execution only, never create or modify a schedule', t => {
  const store = memory(t); receive(store, raw('/cron add 0 9 * * * | 定时分析'));
  receive(store, raw('/cron run P1')); const first = store.nextJob(); store.finish(first, 'done', '定时结果');
  const next = receive(store, raw('继续解释', quoteText(last(store).text)));
  assert.equal(next.session_id, first.session_id); assert.equal(next.cron_id, null); assert.equal(store.cron.list().length, 1);
  assert.equal(store.nextJob().task_mode, 'full');
});

test('gateway delivery saves the actual send response for a later ID-only quote', async t => {
  const store = memory(t), first = receive(store, raw('投递链路'));
  store.finish(store.nextJob(), 'done', '投递结果');
  const gateway = new Gateway({ maxQueue: 20 }, '/unused', store, credentials, {
    send: async () => ({ message_id: 'server-confirmed-message' }),
  }, { capacity: 1 });
  const delivery = gateway.deliver();
  try {
    for (let n = 0; n < 50 && !last(store).sent; n++) await sleep(10);
    assert.ok(last(store).sent);
    assert.equal(receive(store, raw('引用实际投递的结果', { svr_id: 'server-confirmed-message' })).task_id, first.task_id);
  } finally { gateway.controller.abort(); await delivery; }
});

test('task result can be fetched by short code without changing focus', t => {
  const store = memory(t); receive(store, raw('结果甲')); const a = store.nextJob(); store.finish(a, 'done', '完整结果甲');
  receive(store, raw('结果乙')); const b = store.nextJob(); store.finish(b, 'done', '完整结果乙');
  receive(store, raw('/task use T2')); receive(store, raw('/task result T1'));
  assert.match(last(store).text, /T1\n\n完整结果甲/);
  assert.equal(store.get('focused_task'), b.task_id);
  assert.equal(receive(store, raw('引用指定结果', quoteText(last(store).text))).task_id, a.task_id);
});

test('quoted content alone never reissues the old request', t => {
  const store = memory(t), a = raw('只做一次'); receive(store, a);
  const rejected = receive(store, raw('', { svr_id: a.message_id, ...quoteText('只做一次') }));
  assert.equal(rejected.status, 'control'); assert.match(last(store).text, /引用之外/); assert.equal(store.counts().queued, 1);
});

test('old hashed bot reply headers are backfilled without rewriting sent messages', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-legacy-outbox-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.sqlite'); let store = new Store(file); store.bind(credentials);
  const first = receive(store, raw('旧回执测试'));
  const text = `任务 ${first.task_id.slice(0, 8)}（轮次 ${first.id.slice(0, 8)}，done）\n旧结果`;
  store.db.prepare('INSERT INTO outbox(id,recipient,text,sent) VALUES (?,?,?,1)').run('old-bot-reply', credentials.userId, text); store.close();
  store = new Store(file); t.after(() => store.close());
  assert.equal(store.db.prepare('SELECT text FROM outbox WHERE id=?').get('old-bot-reply').text, text);
  assert.equal(receive(store, raw('引用升级前结果', quoteText(text))).task_id, first.task_id);
});

test('cross-client formatting keeps code fences, indentation and cron expressions intact', t => {
  const literal = '```python\n    code = """a\n\n\n\nb"""\n```';
  assert.equal(wechatText(literal), literal);
  const store = memory(t); receive(store, raw('/cron add * * * * * | 每分钟测试'));
  assert.match(last(store).text, /重复规则：\* \* \* \* \* ·/);
  receive(store, raw('/cron show P1'));
  assert.match(last(store).text, /时间规则：\* \* \* \* \* \|/);
});

test('cross-client formatting preserves code, readable links, and vertical table data', () => {
  const text = wechatText('## 摘要\n**完成**\n[来源](https://example.com)\n| 名称 | 状态 |\n| --- | --- |\n| 搜索 | 完成 |\n```js\nconst value = `literal`;\n```');
  assert.match(text, /摘要\n\n完成/); assert.match(text, /来源：https:\/\/example.com/); assert.match(text, /名称：搜索\n\n状态：完成/);
  assert.match(text, /```js\nconst value = `literal`;\n```/); assert.doesNotMatch(text, /\*\*|\| ---/);
  const parts = replyChunks('第一段。\n\n第二段。\n\n' + '🙂中文。'.repeat(600), { heading: '任务 T9｜格式测试', maxBytes: 400 });
  assert.ok(parts.every(part => Buffer.byteLength(part) <= 400)); assert.ok(parts.every(part => part.startsWith('任务 T9｜格式测试')));
});
