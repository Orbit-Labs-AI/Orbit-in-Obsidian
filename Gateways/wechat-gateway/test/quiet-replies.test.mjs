import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, decodeInbound } from '../src/store.mjs';

const credentials = { userId: 'quiet-owner', botId: 'quiet-bot' };
let sequence = 0;
function memory(t) {
  const store = new Store(':memory:'); store.bind(credentials);
  t.after(() => store.close()); return store;
}
function message(text, ref) {
  return { from_user_id: credentials.userId, message_type: 1, message_state: 2,
    message_id: String(++sequence), context_token: 'fixture',
    item_list: [{ type: 1, text_item: { text }, ...(ref ? { ref_msg: ref } : {}) }] };
}
function receive(store, input, options = {}) {
  const msg = typeof input === 'string' ? message(input) : input;
  store.ingest({ msgs: [msg] }, credentials.userId);
  store.handleReceived({ maxQueue: 20, statusText: () => 'fixture status', ...options });
  return store.db.prepare('SELECT * FROM jobs WHERE id=?').get(decodeInbound(msg, credentials.userId).id);
}
const replies = store => store.db.prepare('SELECT text FROM outbox ORDER BY seq').all().map(row => row.text);

for (const input of ['请生成一份简短结果', '/task new 报告 | 请生成一份简短结果']) {
  test(`accepted task waits for its result without an acknowledgement: ${input.startsWith('/') ? 'command' : 'ordinary message'}`, t => {
    const store = memory(t), queued = receive(store, input);
    assert.equal(queued.status, 'queued'); assert.deepEqual(replies(store), []);
    const job = store.nextJob();
    assert.equal(job.id, queued.id); assert.equal(store.nextReply(), null);
    store.finish(job, 'done', '生成的结果。');
    assert.deepEqual(replies(store), ['T1\n\n生成的结果。']);
    assert.equal(store.nextReply().task_id, job.task_id);
    assert.equal(store.nextReply().job_id, job.id);
  });
}

test('quoted, merged, running and focused follow-ups add no routine acknowledgement', t => {
  const store = memory(t), original = message('第一轮请求'), first = receive(store, original);
  const quote = text => message(text, { svr_id: original.message_id });
  assert.equal(receive(store, quote('开始前补充')).status, 'merged');
  assert.equal(receive(store, '/task say T1 | 再补充').status, 'merged');
  assert.deepEqual(replies(store), []);
  const job = store.nextJob();
  assert.equal(job.task_messages.length, 3);
  const next = receive(store, quote('运行中补充'));
  assert.equal(next.status, 'queued'); assert.equal(next.task_id, first.task_id);
  assert.equal(store.nextJob({ maxConcurrent: 3 }), null); assert.deepEqual(replies(store), []);
  store.finish(job, 'done', '第一轮结果');
  receive(store, '/task use T1'); // Explicit focus changes still receive a confirmation.
  const before = replies(store);
  assert.equal(receive(store, '选中任务后补充').status, 'merged');
  assert.deepEqual(replies(store), before);
  const second = store.nextJob();
  assert.equal(second.session_id, job.session_id); assert.equal(second.task_round, 2);
  store.finish(second, 'done', '第二轮结果');
  assert.equal(replies(store).at(-1), 'T1\n\n第二轮结果');
});

test('accepted collaboration commands and peer turns wait for numbered results', t => {
  for (const command of ['/task ask T1 T2 | 问题', '/task share T1 T2', '/task merge T1 T2 | 汇总']) {
    const store = memory(t);
    receive(store, '甲任务'); store.finish(store.nextJob(), 'done', '甲结果');
    receive(store, '乙任务'); store.finish(store.nextJob(), 'done', '乙结果');
    const before = replies(store), queued = receive(store, command);
    assert.equal(queued.status, 'queued'); assert.deepEqual(replies(store), before);
    const job = store.nextJob(); store.finish(job, 'done', '协作结果');
    assert.equal(replies(store).at(-1), `${job.task_code}\n\n协作结果`);
    if (command.startsWith('/task ask')) {
      const afterAnswer = replies(store);
      store.tasks.deliverMail({ maxQueue: 20 });
      assert.deepEqual(replies(store), afterAnswer);
      const peer = store.nextJob(); assert.equal(peer.task_kind, 'peer');
      store.finish(peer, 'done', '整合结果');
      assert.equal(replies(store).at(-1), 'T1\n\n整合结果');
    }
  }
});

test('failures, cancellation and interruption still deliver a task-numbered outcome', t => {
  for (const status of ['failed', 'cancelled', 'interrupted']) {
    const store = memory(t); receive(store, '执行测试任务');
    const job = store.nextJob(); assert.deepEqual(replies(store), []);
    store.finish(job, status, '本轮未完成。');
    assert.deepEqual(replies(store), ['T1\n\n本轮未完成。']);
    assert.equal(store.db.prepare('SELECT status FROM jobs WHERE id=?').get(job.id).status, status);
  }
});

test('rejections and explicit status or task controls are not silenced', t => {
  const store = memory(t);
  assert.equal(receive(store, '没有队列空间', { maxQueue: 0 }).status, 'control');
  assert.match(replies(store).at(-1), /队列已满/);
  receive(store, '/task say T999 | 找不到任务'); assert.match(replies(store).at(-1), /未找到/);
  receive(store, '/status'); assert.equal(replies(store).at(-1), 'fixture status');
  receive(store, '等待中的任务');
  receive(store, '/task list'); assert.match(replies(store).at(-1), /T1｜等待中的任务/);
  receive(store, '/task stop T1'); assert.match(replies(store).at(-1), /已暂停/);
  receive(store, '/task resume T1'); assert.match(replies(store).at(-1), /已恢复/);
});

test('silent queued work and inbound quote identities survive restart and replay', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-quiet-replies-'));
  const file = path.join(dir, 'state.sqlite'); let store = new Store(file);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.bind(credentials);
  const original = message('重启后继续的任务'), first = receive(store, original);
  assert.deepEqual(replies(store), []); store.close(); store = new Store(file);
  receive(store, original);
  const follow = receive(store, message('重启后的补充', { svr_id: original.message_id }));
  assert.equal(follow.task_id, first.task_id); assert.equal(follow.status, 'merged');
  assert.equal(store.counts().queued, 1); assert.equal(store.counts().merged, 1);
  assert.deepEqual(replies(store), []);
  const job = store.nextJob(); assert.equal(job.task_messages.length, 2);
  store.finish(job, 'done', '恢复后的结果');
  assert.deepEqual(replies(store), ['T1\n\n恢复后的结果']);
});

test('previously persisted start receipts retain their quote identities without creating new ones', t => {
  const store = memory(t), first = receive(store, '兼容旧回执');
  store.enqueueReply(credentials.userId, '任务 T1 已开启。', { taskId: first.task_id, jobId: first.id });
  const legacy = store.nextReply(); store.sent(legacy.id, { message_id: 'legacy-start-receipt' });
  const before = replies(store);
  const follow = receive(store, message('引用旧回执继续', { svr_id: 'legacy-start-receipt' }));
  assert.equal(follow.task_id, first.task_id); assert.equal(follow.status, 'merged');
  assert.deepEqual(replies(store), before);
});
