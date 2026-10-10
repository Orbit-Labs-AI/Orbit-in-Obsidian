import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.mjs';
import { memoryCandidates } from '../src/memory-policy.mjs';

const owner = 'integrated-memory-fixture';
let sequence = 0;
function setup(t) {
  const store = new Store(':memory:'); store.bind({ userId: owner, botId: 'fixture-bot' });
  t.after(() => store.close()); return store;
}
function receive(store, text, extra = []) {
  store.ingest({ msgs: [{ from_user_id: owner, message_type: 1, message_id: ++sequence,
    item_list: [{ type: 1, text_item: { text } }, ...extra] }] }, owner);
  store.handleReceived({ maxQueue: 20, statusText: () => '' });
  const job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job); return job;
}
const proposals = job => memoryCandidates(job.memory_snapshot).map(({ id, text }) => ({ key: 'preference.style', source: id, text }));

test('feedback is durable before execution while a lasting preference in the same input waits for success', t => {
  const store = setup(t), preference = '我更喜欢先看结论。';
  store.tx(() => store.memory.command('/memory feedback on', owner));
  const input = `小时反馈：完成目录。\n${preference}`;
  const failed = receive(store, input);
  assert.deepEqual(failed.memory_snapshot.feedbackCapture.saved, ['F1']);
  assert.equal(store.memory.feedback.status().count, 1); assert.equal(store.memory.list().length, 0);
  assert.deepEqual(proposals(failed).map(row => row.text), [preference]);
  store.finish(failed, 'failed', 'Synthetic failure', [], proposals(failed));
  assert.equal(store.memory.feedback.status().count, 1); assert.equal(store.memory.list().length, 0);
  const successful = receive(store, input);
  store.finish(successful, 'done', 'Synthetic success', [], proposals(successful));
  assert.equal(store.memory.feedback.status().count, 2); assert.equal(store.memory.list()[0].text, preference);
  const ordinary = receive(store, '解释一个概念。');
  assert.equal(ordinary.memory_snapshot.feedback, null); assert.equal(ordinary.memory_snapshot.feedbackCapture, null);
  assert.equal(ordinary.memory_snapshot.memories[0].text, preference);
  assert.ok(!JSON.stringify(ordinary.memory_snapshot.memories).includes('完成目录'));
  store.finish(ordinary, 'done', 'Synthetic answer');
  store.tx(() => store.memory.command('/memory clear confirm', owner));
  assert.equal(store.memory.feedback.status().count, 0); assert.equal(store.memory.list().length, 0);
  assert.equal(store.memory.settings().mode, 'off'); assert.equal(store.memory.feedback.status().enabled, false);
});

test('broader caption learning neither enables feedback nor broadens its text-only consent boundary', t => {
  for (const feedbackEnabled of [false, true]) {
    const store = setup(t), preference = '我更喜欢纵向条目。';
    if (feedbackEnabled) store.tx(() => store.memory.command('/memory feedback on', owner));
    const job = receive(store, `小时反馈：完成布局。\n${preference}`, [{ type: 2, image_item: { media: { encrypt_query_param: 'fixture-only' } } }]);
    assert.equal(job.memory_snapshot.learning, true);
    assert.deepEqual(proposals(job).map(row => row.text), [preference]);
    assert.equal(store.memory.feedback.status().enabled, feedbackEnabled);
    assert.equal(store.memory.feedback.status().count, 0);
    assert.equal(job.memory_snapshot.feedbackCapture, null);
    store.finish(job, 'done', 'Synthetic media completion', [], proposals(job));
    assert.equal(store.memory.list()[0].text, preference);
    assert.equal(store.memory.feedback.status().count, 0); assert.equal(store.cron.list().length, 0);
  }
});
