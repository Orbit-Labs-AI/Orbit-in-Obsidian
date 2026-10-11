// Real Pi + localhost-only deterministic provider. No external model or WeChat.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { Store } from '../src/store.mjs';
import { PiRunner } from '../src/runner.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-conversation-host-'));
const store = new Store(':memory:');
let job, phase = 'conversation', failure;
const calls = { conversation: 0, quote: 0, recall: 0, feedback: 0, off: 0 };
const text = '我喜欢简短回复。\n每天九点根据当天已保存的小时反馈做复盘。';
const updatedPreference = '以后回复请先说明重点，再给两个可执行步骤。';
const marker = 'HOST_RECALL_FIXTURE_ONLY', feedbackMarker = 'HOST_FEEDBACK_FIXTURE_ONLY';
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.url, '/v1/chat/completions');
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body), context = JSON.stringify(request.messages);
    if (translationExtension) assert.doesNotMatch(JSON.stringify(request.messages[0]), /prompt translator|response translator/,
      'Gateway made a translation request; use a Translator build supporting TRANSLATOR_PI_BYPASS');
    assert.equal(context.includes(marker), phase !== 'off', 'Recall must reach the provider only while enabled');
    assert.equal(context.includes(feedbackMarker), phase === 'feedback', 'Only scoped reviews may receive activity records');
    assert.ok(request.tools.some(tool => tool.function.name === 'wechat_manage'));
    assert.ok(request.tools.some(tool => tool.function.name === 'wechat_remember'));
    const count = ++calls[phase];
    let delta, finish;
    if (phase === 'feedback') {
      assert.ok(context.includes(updatedPreference), 'Shared preferences and scoped feedback must coexist');
      if (count === 1) {
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-feedback-denied', type: 'function', function: {
          name: 'wechat_manage', arguments: JSON.stringify({ kind: 'memory', action: 'feedback_off', evidence: job.text }),
        } }] }; finish = 'tool_calls';
      } else {
        assert.equal(count, 2);
        assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('只有当前绑定者')));
        assert.equal(store.memory.feedback.status().enabled, true, 'Background management must remain denied');
        delta = { role: 'assistant', content: 'HOST_FEEDBACK_OK' }; finish = 'stop';
      }
    } else if (phase === 'off' || phase === 'recall') {
      assert.equal(count, 1, 'Each read-only fixture turn must settle once');
      assert.equal(context.includes(updatedPreference), phase === 'recall', 'Independent tasks receive shared preferences, not stale/off recall');
      assert.ok(!context.includes('我喜欢简短回复。'), 'The old task transcript must not leak into independent tasks');
      delta = { role: 'assistant', content: 'HOST_SHARED_MEMORY_OK' }; finish = 'stop';
    } else if (phase === 'quote') {
      assert.equal(job.memory_snapshot.sources.length, 1);
      assert.equal(job.memory_snapshot.sources[0].text, updatedPreference);
      assert.ok(context.includes(updatedPreference));
      if (count === 1) {
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-quoted-memory', type: 'function', function: {
          name: 'wechat_remember', arguments: JSON.stringify({ key: 'preference.style', text: updatedPreference, source: job.id }),
        } }] }; finish = 'tool_calls';
      } else {
        assert.equal(count, 2);
        assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, '我喜欢简短回复。', 'A proposal is not durable before successful completion');
        assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('记忆候选')));
        delta = { role: 'assistant', content: 'HOST_QUOTED_MEMORY_OK' }; finish = 'stop';
      }
    } else {
      assert.equal(phase, 'conversation');
      if (count === 1) {
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-manage', type: 'function', function: {
          name: 'wechat_manage', arguments: JSON.stringify({ kind: 'cron', action: 'add', expression: '0 9 * * *', feedback: 'day', prompt: '根据当天反馈复盘。', evidence: text }),
        } }] }; finish = 'tool_calls';
      } else if (count === 2) {
        assert.equal(store.cron.list().length, 1, 'Tool response must follow durable save');
        assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('已创建定时任务')));
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-memory', type: 'function', function: {
          name: 'wechat_remember', arguments: JSON.stringify({ key: 'preference.style', text: '我喜欢简短回复。', source: job.id }),
        } }] }; finish = 'tool_calls';
      } else {
        assert.equal(count, 3, 'Fixture must settle without an agent loop');
        assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('记忆候选')));
        delta = { role: 'assistant', content: 'HOST_CONVERSATION_OK' }; finish = 'stop';
      }
    }
    const chunk = (delta, finish_reason) => JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason }] });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${chunk(delta, null)}\n\ndata: ${chunk({}, finish)}\n\ndata: [DONE]\n\n`);
  } catch (error) { failure = error; res.writeHead(500); res.end('Local fixture failed'); }
});
const translationExtension = process.env.TRANSLATOR_EXTENSION;
const previousEnvironment = { PI_OFFLINE: process.env.PI_OFFLINE, HOME: process.env.HOME, TRANSLATOR_CONFIG: process.env.TRANSLATOR_CONFIG };
function receive(id, text, ref) {
  store.ingest({ msgs: [{ from_user_id: 'fixture-owner', message_type: 1, message_id: id,
    item_list: [{ type: 1, text_item: { text }, ...(ref ? { ref_msg: ref } : {}) }] }] }, 'fixture-owner');
  store.handleReceived({ maxQueue: 20, statusText: () => '' });
}
function claim(now = Date.now()) { job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job, now); }
try {
  process.env.PI_OFFLINE = '1'; process.env.HOME = dir;
  if (translationExtension) {
    assert.ok(path.isAbsolute(translationExtension) && fs.existsSync(translationExtension), 'TRANSLATOR_EXTENSION must name an existing absolute Pi extension path');
    process.env.TRANSLATOR_CONFIG = path.join(dir, 'translation.json');
    fs.writeFileSync(process.env.TRANSLATOR_CONFIG, JSON.stringify({ enabled: true, outputEnabled: true, appendLanguageInstruction: true, cacheEnabled: false }), { mode: 0o600 });
  }
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false }, defaultTools: [],
    extensions: translationExtension ? [translationExtension] : [] }), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'models.json'), JSON.stringify({ providers: { 'gateway-fixture': {
    api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'local-fixture-only',
    models: [{ id: 'fixture', name: 'Offline fixture', reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  } } }), { mode: 0o600 });
  store.bind({ userId: 'fixture-owner', botId: 'fixture-bot' });
  store.memory.put('profile.fixture', marker);
  store.tx(() => store.memory.handleCommand('/memory feedback on', 'fixture-owner'));
  receive('fixture-feedback', `小时反馈：${feedbackMarker}`);
  store.finish(store.nextJob(), 'failed', 'Synthetic model failure after durable feedback capture.');
  assert.equal(store.memory.feedback.status().count, 1);
  const sessionDir = path.join(dir, 'sessions'); fs.mkdirSync(sessionDir, { mode: 0o700 });
  const runner = new PiRunner({ piExecutable: process.env.PI_EXECUTABLE || 'pi', cwd: dir, piAgentDir: dir, modelSource: 'gateway', provider: 'gateway-fixture', model: 'fixture', thinking: 'off', taskTimeoutMs: 20000 }, sessionDir);
  const run = async (expected, memories) => {
    const result = await runner.run(job, () => {}, request => store.control.execute(job, request));
    if (failure) throw failure;
    assert.equal(result.status, 'done', `Real Pi failed in ${phase}: ${result.text}`);
    assert.equal(result.text, expected); assert.equal(result.memories.length, memories);
    store.finish(job, result.status, result.text, [], result.memories);
  };
  receive('fixture-message', text); claim(); const firstJob = job;
  await run('HOST_CONVERSATION_OK', 1);
  assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, '我喜欢简短回复。');
  for (const next of ['quote', 'recall', 'feedback', 'off']) {
    phase = next;
    if (phase === 'feedback') {
      const cutoff = Date.now() + 1;
      store.tx(() => store.cron.enqueue(store.cron.list()[0], cutoff, cutoff)); claim(cutoff);
      assert.equal(job.memory_snapshot.feedback.records.length, 1);
      await run('HOST_FEEDBACK_OK', 0);
    } else {
      if (phase === 'off') store.tx(() => store.memory.command('/memory off', 'fixture-owner'));
      receive(`fixture-${phase}`, phase === 'quote' ? updatedPreference : '打个招呼。', phase === 'quote'
        ? { svr_id: 'fixture-message', message_item: { type: 1, text_item: { text: '我喜欢从引用原文学习。' } } } : null);
      claim(); assert.equal(job.session_id === firstJob.session_id, phase === 'quote', 'Only a quote resumes the original task');
      await run(phase === 'quote' ? 'HOST_QUOTED_MEMORY_OK' : 'HOST_SHARED_MEMORY_OK', phase === 'quote' ? 1 : 0);
    }
    assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, updatedPreference);
  }
  assert.deepEqual(calls, { conversation: 3, quote: 2, recall: 1, feedback: 2, off: 1 });
  const files = fs.readdirSync(sessionDir).filter(name => name.endsWith('.jsonl'));
  assert.equal(files.length, 4);
  for (const file of files) {
    const transcript = fs.readFileSync(path.join(sessionDir, file), 'utf8');
    assert.ok(!transcript.includes(marker) && !transcript.includes(feedbackMarker), 'Request-local recall must not be saved into Pi transcripts');
  }
  if (translationExtension) {
    for (const name of ['prompt-translations', 'output-translations']) assert.equal(fs.existsSync(path.join(sessionDir, name)), false);
    assert.equal(fs.existsSync(path.join(dir, 'history')), false);
    console.log('Translator loaded with input/output enabled; gateway turns completed without translation requests or journals.');
  }
  console.log('Real Pi verified durable scheduling, quoted preference learning, independent-task recall, scoped feedback, memory off and background-write denial with ephemeral context. Localhost fixture only; no external model, WeChat or user configuration access.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  for (const [key, value] of Object.entries(previousEnvironment)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  store.close(); fs.rmSync(dir, { recursive: true, force: true });
}
