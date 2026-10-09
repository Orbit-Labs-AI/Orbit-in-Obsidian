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
let job, calls = 0, failure, phase = 'learn';
const text = '我喜欢简短回复。\n每天九点提醒我休息。';
const updatedPreference = '以后回复请先说明重点，再给两个可执行步骤。';
const marker = 'HOST_RECALL_FIXTURE_ONLY';
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.url, '/v1/chat/completions');
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    const context = JSON.stringify(request.messages);
    assert.equal(context.includes(marker), phase !== 'off', 'Recall must reach the provider only while enabled');
    assert.ok(request.tools.some(tool => tool.function.name === 'wechat_manage'));
    assert.ok(request.tools.some(tool => tool.function.name === 'wechat_remember'));
    calls++;
    let delta, finish;
    if (phase === 'off' || phase === 'recall') {
      assert.equal(context.includes(updatedPreference), phase === 'recall', 'A new independent task must receive shared preferences, not stale/off recall');
      assert.ok(!context.includes('我喜欢简短回复。'), 'The old task transcript must not leak into independent tasks');
      assert.equal(calls, phase === 'recall' ? 6 : 7, 'Each read-only fixture turn must settle once');
      delta = { role: 'assistant', content: 'HOST_SHARED_MEMORY_OK' }; finish = 'stop';
    } else if (phase === 'quote') {
      assert.equal(job.memory_snapshot.sources.length, 1);
      assert.equal(job.memory_snapshot.sources[0].text, updatedPreference);
      assert.ok(context.includes(updatedPreference));
      if (calls === 4) {
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-quoted-memory', type: 'function', function: {
          name: 'wechat_remember', arguments: JSON.stringify({ key: 'preference.style', text: updatedPreference, source: job.id }),
        } }] }; finish = 'tool_calls';
      } else {
        assert.equal(calls, 5);
        assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, '我喜欢简短回复。', 'A proposal is not durable before the successful result');
        assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('记忆候选')));
        delta = { role: 'assistant', content: 'HOST_QUOTED_MEMORY_OK' }; finish = 'stop';
      }
    } else if (calls === 1) {
      delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-manage', type: 'function', function: {
        name: 'wechat_manage', arguments: JSON.stringify({ kind: 'cron', action: 'add', expression: '0 9 * * *', prompt: '提醒休息。', evidence: text }),
      } }] }; finish = 'tool_calls';
    } else if (calls === 2) {
      assert.equal(store.cron.list().length, 1, 'Tool response must follow durable save');
      assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('已创建定时任务')));
      delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-memory', type: 'function', function: {
        name: 'wechat_remember', arguments: JSON.stringify({ key: 'preference.style', text: '我喜欢简短回复。', source: job.id }),
      } }] }; finish = 'tool_calls';
    } else {
      assert.equal(calls, 3, 'Fixture must settle without an agent loop');
      assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('记忆候选')));
      delta = { role: 'assistant', content: 'HOST_CONVERSATION_OK' }; finish = 'stop';
    }
    const chunk = (delta, finish_reason) => JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason }] });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${chunk(delta, null)}\n\ndata: ${chunk({}, finish)}\n\ndata: [DONE]\n\n`);
  } catch (error) { failure = error; res.writeHead(500); res.end('Local fixture failed'); }
});
const previousEnvironment = { PI_OFFLINE: process.env.PI_OFFLINE, HOME: process.env.HOME };
try {
  process.env.PI_OFFLINE = '1'; process.env.HOME = dir;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false }, defaultTools: [] }), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'models.json'), JSON.stringify({ providers: { 'gateway-fixture': {
    api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'local-fixture-only',
    models: [{ id: 'fixture', name: 'Offline fixture', reasoning: false, input: ['text'], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  } } }), { mode: 0o600 });
  store.bind({ userId: 'fixture-owner', botId: 'fixture-bot' });
  store.memory.put('profile.fixture', marker);
  store.ingest({ msgs: [{ from_user_id: 'fixture-owner', message_type: 1, message_id: 'fixture-message', item_list: [{ type: 1, text_item: { text } }] }] }, 'fixture-owner');
  store.handleReceived({ maxQueue: 20, statusText: () => '' }); job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job);
  const sessionDir = path.join(dir, 'sessions'); fs.mkdirSync(sessionDir, { mode: 0o700 });
  const runner = new PiRunner({ piExecutable: process.env.PI_EXECUTABLE || 'pi', cwd: dir, piAgentDir: dir, modelSource: 'gateway', provider: 'gateway-fixture', model: 'fixture', thinking: 'off', taskTimeoutMs: 20000 }, sessionDir);
  const result = await runner.run(job, () => {}, request => store.control.execute(job, request));
  if (failure) throw failure;
  assert.equal(result.status, 'done', `Real Pi failed after ${calls} fixture calls: ${result.text}`);
  assert.equal(result.text, 'HOST_CONVERSATION_OK'); assert.equal(result.memories.length, 1); assert.equal(calls, 3);
  store.finish(job, result.status, result.text, [], result.memories);
  assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, '我喜欢简短回复。');
  const files = fs.readdirSync(sessionDir).filter(name => name.endsWith('.jsonl'));
  assert.equal(files.length, 1);
  assert.ok(!fs.readFileSync(path.join(sessionDir, files[0]), 'utf8').includes(marker), 'Request-local recall must not be saved into the Pi transcript');
  const firstJob = job;
  for (const next of ['quote', 'recall', 'off']) {
    phase = next;
    if (phase === 'off') store.tx(() => store.memory.command('/memory off', 'fixture-owner'));
    store.ingest({ msgs: [{ from_user_id: 'fixture-owner', message_type: 1, message_id: `fixture-${phase}`, item_list: [{ type: 1,
      text_item: { text: phase === 'quote' ? updatedPreference : '打个招呼。' },
      ...(phase === 'quote' ? { ref_msg: { svr_id: 'fixture-message', message_item: { type: 1, text_item: { text: '我喜欢从引用原文学习。' } } } } : {}),
    }] }] }, 'fixture-owner');
    store.handleReceived({ maxQueue: 20, statusText: () => '' }); job = store.nextJob(); job.memory_snapshot = store.memory.snapshot(job);
    assert.equal(job.session_id === firstJob.session_id, phase === 'quote', 'Only the quote should resume the first task');
    const followup = await runner.run(job, () => {}, request => store.control.execute(job, request));
    if (failure) throw failure;
    assert.equal(followup.status, 'done', `Real Pi failed in ${phase}: ${followup.text}`);
    assert.equal(followup.text, phase === 'quote' ? 'HOST_QUOTED_MEMORY_OK' : 'HOST_SHARED_MEMORY_OK');
    assert.equal(followup.memories.length, phase === 'quote' ? 1 : 0);
    store.finish(job, followup.status, followup.text, [], followup.memories);
    assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, updatedPreference);
  }
  assert.equal(calls, 7);
  const sessions = fs.readdirSync(sessionDir).filter(name => name.endsWith('.jsonl'));
  assert.equal(sessions.length, 3);
  for (const file of sessions) assert.ok(!fs.readFileSync(path.join(sessionDir, file), 'utf8').includes(marker), 'Recall must remain request-local in every session');
  console.log('Real Pi executed scheduling and shared memory tools, learned a quoted continuation, recalled into an independent task, respected memory off, and kept recall ephemeral; localhost fixture only, no external model, WeChat or user configuration access.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  for (const [key, value] of Object.entries(previousEnvironment)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  store.close(); fs.rmSync(dir, { recursive: true, force: true });
}
