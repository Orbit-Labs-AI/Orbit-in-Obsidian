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
let job, phase = 'conversation', failure, expectedThinking = 'high';
const calls = { conversation: 0, quote: 0, goal: 0, recall: 0, reminder: 0, feedback: 0, off: 0 };
const text = '我喜欢简短回复。\n每天九点根据当天已保存的小时反馈做复盘。';
const updatedPreference = '以后回复请先说明重点，再给两个可执行步骤。';
const goal = '我的目标是完成论文初稿。', summaryMarker = 'HOST_WORK_BRIEF_FIXTURE_ONLY';
const marker = 'HOST_RECALL_FIXTURE_ONLY', feedbackMarker = 'HOST_FEEDBACK_FIXTURE_ONLY';
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.url, '/v1/chat/completions');
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body), context = JSON.stringify(request.messages);
    assert.equal(request.reasoning_effort, expectedThinking, 'Gateway-local reasoning must override both desktop max and restored session thinking');
    if (translationExtension) assert.doesNotMatch(JSON.stringify(request.messages[0]), /prompt translator|response translator/,
      'Gateway made a translation request; use a Translator build supporting TRANSLATOR_PI_BYPASS');
    assert.equal(context.includes(marker), phase !== 'off', 'Recall must reach the provider only while enabled');
    assert.equal(context.includes(feedbackMarker), phase === 'feedback', 'Only scoped reviews may receive activity records');
    assert.ok(request.tools.some(tool => tool.function.name === 'wechat_manage'));
    assert.ok(request.tools.some(tool => tool.function.name === 'wechat_remember'));
    assert.ok(request.tools.some(tool => tool.function.name === 'wechat_summarize_task'));
    const count = ++calls[phase];
    let delta, finish;
    if (count === ({ conversation: 4, quote: 3, goal: 3 }[phase])) {
      const reply = request.messages.find(message => message.role === 'tool' && message.tool_call_id === `host-summary-${phase}`);
      assert.ok(JSON.stringify(reply)?.includes('已提出本轮内部摘要'), `Summary tool did not succeed: ${JSON.stringify(reply)}`);
    }
    const summarize = () => {
      assert.equal(job.memory_snapshot.journal.recording, true);
      assert.ok(!store.memory.journal.rows().some(row => row.source_job === job.id), 'A proposed summary is not yet durable');
      delta = { role: 'assistant', tool_calls: [{ index: 0, id: `host-summary-${phase}`, type: 'function', function: {
        name: 'wechat_summarize_task', arguments: JSON.stringify({ summary: `${summaryMarker}_${phase}`, nextStep: '可以选择下一步。' }),
      } }] }; finish = 'tool_calls';
    };
    if (phase === 'reminder') {
      assert.equal(count, 1); assert.ok(context.includes(goal)); assert.ok(context.includes(summaryMarker));
      assert.match(context, /轻量询问/); assert.match(context, /不改变原计划/);
      assert.equal(job.memory_snapshot.learning, false);
      delta = { role: 'assistant', content: 'HOST_PERSONAL_REMINDER_OK' }; finish = 'stop';
    } else if (phase === 'goal') {
      if (count === 1) {
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-goal', type: 'function', function: {
          name: 'wechat_remember', arguments: JSON.stringify({ key: 'goal.thesis', text: goal, source: job.id }),
        } }] }; finish = 'tool_calls';
      } else if (count === 2) summarize();
      else { assert.equal(count, 3); delta = { role: 'assistant', content: 'HOST_GOAL_OK' }; finish = 'stop'; }
    } else if (phase === 'feedback') {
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
      assert.match(context, /本任务近期回复/); assert.match(context, /HOST_CONVERSATION_OK/);
      assert.match(context, /只回应新增/); assert.equal(job.task_recent_replies[0].delivery, 'pending');
      if (count === 1) {
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'host-quoted-memory', type: 'function', function: {
          name: 'wechat_remember', arguments: JSON.stringify({ key: 'preference.style', text: updatedPreference, source: job.id }),
        } }] }; finish = 'tool_calls';
      } else if (count === 2) summarize();
      else {
        assert.equal(count, 3);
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
      } else if (count === 3) summarize();
      else {
        assert.equal(count, 4, 'Fixture must settle without an agent loop');
        assert.ok(request.messages.some(message => message.role === 'tool' && JSON.stringify(message).includes('记忆候选')));
        delta = { role: 'assistant', content: 'HOST_CONVERSATION_OK\n\n晚安。' }; finish = 'stop';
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
    defaultThinkingLevel: 'max', modelThinkingLevels: { 'gateway-fixture/fixture': 'max' },
    extensions: translationExtension ? [translationExtension] : [] }), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'models.json'), JSON.stringify({ providers: { 'gateway-fixture': {
    api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'local-fixture-only',
    models: [{ id: 'fixture', name: 'Offline fixture', reasoning: true, input: ['text'], contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  } } }), { mode: 0o600 });
  store.bind({ userId: 'fixture-owner', botId: 'fixture-bot' });
  store.memory.put('profile.fixture', marker);
  store.tx(() => store.memory.handleCommand('/memory feedback on', 'fixture-owner'));
  receive('fixture-feedback', `小时反馈：${feedbackMarker}`);
  store.finish(store.nextJob(), 'failed', 'Synthetic model failure after durable feedback capture.');
  assert.equal(store.memory.feedback.status().count, 1);
  const sessionDir = path.join(dir, 'sessions'); fs.mkdirSync(sessionDir, { mode: 0o700 });
  const runner = new PiRunner({ piExecutable: process.env.PI_EXECUTABLE || 'pi', cwd: dir, piAgentDir: dir, modelSource: 'gateway', provider: 'gateway-fixture', model: 'fixture', thinking: 'high', taskTimeoutMs: 20000 }, sessionDir);
  const run = async (expected, memories) => {
    const result = await runner.run(job, () => {}, request => store.control.execute(job, request));
    if (failure) throw failure;
    assert.equal(result.status, 'done', `Real Pi failed in ${phase}: ${result.text}`);
    assert.equal(result.text, expected); assert.equal(result.memories.length, memories);
    assert.equal(result.runtime.thinking, expectedThinking); assert.equal(result.runtime.model, 'gateway-fixture/fixture');
    if (['conversation', 'quote', 'goal'].includes(phase)) assert.equal(result.summary?.summary, `${summaryMarker}_${phase}`);
    store.finish(job, result.status, result.text, [], result.memories, result.summary);
  };
  receive('fixture-message', text); claim(); const firstJob = job;
  await run('HOST_CONVERSATION_OK\n\n晚安。', 1);
  const beforeCourtesy = store.pendingReplies(), beforeReports = store.memory.journal.rows().length;
  receive('fixture-courtesy', '晚安', { svr_id: 'fixture-message' }); claim();
  assert.equal(store.absorbCourtesy(job), true); assert.equal(store.pendingReplies(), beforeCourtesy);
  assert.equal(store.memory.journal.rows().length, beforeReports); assert.equal(calls.conversation, 4);
  runner.config.thinking = expectedThinking = 'low'; // Resume a high-thinking session at Light, despite max desktop preferences.
  assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, '我喜欢简短回复。');
  for (const next of ['quote', 'goal', 'recall', 'reminder', 'feedback', 'off']) {
    phase = next;
    if (phase === 'feedback' || phase === 'reminder') {
      const cutoff = Date.now() + 1;
      if (phase === 'reminder') store.tx(() => store.cron.save({ expression: '0 12 * * *', prompt: '提醒吃午饭，简短自然。' }, 'fixture-owner', cutoff));
      store.tx(() => store.cron.enqueue(phase === 'feedback' ? store.cron.list()[0] : store.cron.list().at(-1), cutoff, cutoff)); claim(cutoff);
      if (phase === 'feedback') assert.equal(job.memory_snapshot.feedback.records.length, 1);
      else { assert.equal(job.memory_snapshot.feedback, null); assert.ok(job.memory_snapshot.journal.tasks.length > 0); }
      await run(phase === 'feedback' ? 'HOST_FEEDBACK_OK' : 'HOST_PERSONAL_REMINDER_OK', 0);
    } else {
      if (phase === 'off') store.tx(() => store.memory.command('/memory off', 'fixture-owner'));
      receive(`fixture-${phase}`, phase === 'quote' ? updatedPreference : phase === 'goal' ? goal : '打个招呼。', phase === 'quote'
        ? { svr_id: 'fixture-message', message_item: { type: 1, text_item: { text: '我喜欢从引用原文学习。' } } } : null);
      claim(); assert.equal(job.session_id === firstJob.session_id, phase === 'quote', 'Only a quote resumes the original task');
      await run(phase === 'quote' ? 'HOST_QUOTED_MEMORY_OK' : phase === 'goal' ? 'HOST_GOAL_OK' : 'HOST_SHARED_MEMORY_OK', ['quote', 'goal'].includes(phase) ? 1 : 0);
    }
    assert.equal(store.memory.list().find(row => row.key === 'preference.style')?.text, updatedPreference);
  }
  assert.deepEqual(calls, { conversation: 4, quote: 3, goal: 3, recall: 1, reminder: 1, feedback: 2, off: 1 });
  assert.equal(store.memory.list().find(row => row.key === 'goal.thesis')?.text, goal);
  assert.equal(store.memory.journal.rows().filter(row => row.method === 'model').length, 3);
  assert.ok(store.db.prepare('SELECT COUNT(*) n FROM daily_memories').get().n > 0);
  const files = fs.readdirSync(sessionDir).filter(name => name.endsWith('.jsonl'));
  assert.equal(files.length, 6);
  for (const file of files) {
    const transcript = fs.readFileSync(path.join(sessionDir, file), 'utf8');
    assert.ok(!transcript.includes(marker) && !transcript.includes(feedbackMarker), 'Request-local recall must not be saved into Pi transcripts');
  }
  if (translationExtension) {
    for (const name of ['prompt-translations', 'output-translations']) assert.equal(fs.existsSync(path.join(sessionDir, name)), false);
    assert.equal(fs.existsSync(path.join(dir, 'history')), false);
    console.log('Translator loaded with input/output enabled; gateway turns completed without translation requests or journals.');
  }
  const finalSettings = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.equal(finalSettings.defaultThinkingLevel, 'max'); assert.equal(finalSettings.modelThinkingLevels['gateway-fixture/fixture'], 'max');
  console.log('Real Pi verified gateway-local Light reasoning on fresh and resumed turns without changing desktop max, same-task continuity and silent repeated courtesy, durable scheduling, quoted preferences, goals, internal task summaries, daily memory and personalized reminder context, scoped feedback, memory off and background-write denial with ephemeral context. Localhost fixture only; no external model, WeChat or user configuration access.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  for (const [key, value] of Object.entries(previousEnvironment)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  store.close(); fs.rmSync(dir, { recursive: true, force: true });
}
