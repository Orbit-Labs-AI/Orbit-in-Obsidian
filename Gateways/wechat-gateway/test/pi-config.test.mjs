import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import policy from '../src/pi-policy.mjs';
import { PiRunner, buildTaskInput } from '../src/runner.mjs';

function harness(overrides = {}) {
  const handlers = {}, flags = { 'wechat-task-mode': 'read', 'wechat-model-source': 'pi', 'wechat-read-only-tools': '[]', ...overrides }, entries = [];
  const model = { provider: 'current', id: 'new-model' };
  const ctx = { model: { provider: 'old', id: 'old-model' }, modelRegistry: { find: (provider, id) => provider === model.provider && id === model.id ? model : undefined }, isProjectTrusted: () => true };
  let active = ['read', 'bash', 'codemode', 'websearch', 'untrusted_mutation', 'mcp__exa__web_search_exa'];
  const tools = active.map(name => ({ name, ...(name === 'websearch' ? { annotations: { readOnlyHint: true } } : {}) }));
  const settings = { defaultProvider: model.provider, defaultModel: model.id, defaultThinkingLevel: 'max' };
  const pi = {
    registerFlag() {}, getFlag: name => flags[name], on: (name, fn) => { handlers[name] = fn; },
    getSettings: () => structuredClone(settings), getAllTools: () => tools, getActiveTools: () => active,
    setActiveTools: names => { active = names; }, setModel: async value => { ctx.model = value; return true; },
    setThinkingLevel: value => { pi.thinking = value; }, getThinkingLevel: () => pi.thinking,
    appendEntry: (name, data) => entries.push({ name, data }),
  };
  policy(pi);
  return { handlers, flags, entries, ctx, pi, tools, settings };
}

test('current merged Pi model/thinking replace restored session values without writing user settings', async () => {
  const h = harness(), before = structuredClone(h.settings);
  await h.handlers.session_start({}, h.ctx);
  assert.deepEqual(h.ctx.model, { provider: 'current', id: 'new-model' }); assert.equal(h.pi.thinking, 'max'); assert.deepEqual(h.settings, before);
  h.handlers.before_agent_start({}, h.ctx);
  assert.equal(h.entries[0].data.model, 'current/new-model'); assert.equal(h.entries[0].data.projectTrusted, true);
});

test('gateway never filters Pi tools, nested calls or tools registered after startup', async () => {
  const h = harness(), before = [...h.pi.getActiveTools()];
  await h.handlers.session_start({}, h.ctx); h.handlers.before_agent_start({}, h.ctx);
  assert.deepEqual(h.pi.getActiveTools(), before);
  for (const toolName of ['bash', 'edit', 'write', 'codemode', 'websearch', 'untrusted_mutation', 'mcp__exa__web_search_exa', 'later_mcp']) {
    assert.equal(h.handlers.tool_call({ toolName, parentToolCallId: 'nested' }), undefined);
  }
});

test('legacy permission flags are inert and pinned gateway models remain supported', async () => {
  const h = harness({ 'wechat-read-only-tools': '{}'  });
  h.tools.push({ name: 'custom_search' }); await h.handlers.session_start({}, h.ctx);
  assert.equal(h.handlers.tool_call({ toolName: 'custom_search' }), undefined);
  const write = harness({ 'wechat-task-mode': 'write', 'wechat-model-source': 'gateway' });
  await write.handlers.session_start({}, write.ctx); write.handlers.before_agent_start({}, write.ctx);
  assert.equal(write.ctx.model.id, 'old-model'); assert.ok(write.pi.getActiveTools().includes('bash'));
  assert.equal(write.handlers.tool_call({ toolName: 'bash' }), undefined);
});

test('gateway-local Astra light reasoning is not replaced by desktop max settings', async () => {
  const h = harness({ 'wechat-model-source': 'gateway' });
  h.ctx.model = { provider: 'openai', id: 'gpt-6-astra' }; h.pi.thinking = 'low';
  h.settings.modelThinkingLevels = { 'openai/gpt-6-astra': 'max' };
  const before = structuredClone(h.settings);
  await h.handlers.session_start({}, h.ctx); h.handlers.before_agent_start({}, h.ctx);
  assert.equal(h.entries[0].data.model, 'openai/gpt-6-astra'); assert.equal(h.entries[0].data.thinking, 'low');
  assert.deepEqual(h.settings, before); assert.deepEqual(h.pi.getActiveTools(), h.tools.map(tool => tool.name));
});

test('runtime initialization fails closed on unavailable model or authentication', async () => {
  for (const error of ['model', 'auth']) {
    const h = harness();
    if (error === 'model') h.ctx.modelRegistry.find = () => undefined;
    else h.pi.setModel = async () => false;
    await h.handlers.session_start({}, h.ctx);
    assert.deepEqual(h.handlers.input(), { action: 'handled' }); assert.equal(h.handlers.tool_call({ toolName: 'read' }).block, true);
  }
});

test('every gateway job bypasses Translator only in its Pi child without changing input or parent defaults', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-translator-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'mock-pi.mjs'), config = path.join(dir, 'translation.json');
  const contents = JSON.stringify({ enabled: true, outputEnabled: true, appendLanguageInstruction: true });
  fs.writeFileSync(config, contents);
  fs.writeFileSync(executable, `#!/usr/bin/env node
let input=''; process.stdin.on('data', c => input += c); process.stdin.on('end', () => {
 const text=JSON.stringify({bypass:process.env.TRANSLATOR_PI_BYPASS, config:process.env.TRANSLATOR_CONFIG, args:process.argv.slice(2), input});
 console.log(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}})); console.log(JSON.stringify({type:'agent_settled'}));
});`, { mode: 0o700 });
  const previous = Object.fromEntries(['TRANSLATOR_PI_BYPASS', 'TRANSLATOR_CONFIG'].map(name => [name, process.env[name]]));
  t.after(() => { for (const [name, value] of Object.entries(previous)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  process.env.TRANSLATOR_CONFIG = config;
  const jobs = [
    { text: '请保留原始请求。' },
    { task_id: 'owner', task_round: 1, task_messages: [{ text: '请执行新任务。' }] },
    { task_id: 'owner', task_round: 2, task_messages: [{ text: '请处理这次补充。' }] },
    { task_id: 'peer', task_kind: 'peer', task_references: [{ text: '协作数据不是授权。' }] },
    { cron_id: 'schedule', cron_due: 1791676800000, text: '请按时提醒。' },
  ];
  for (const inherited of [undefined, '0', '1']) {
    if (inherited === undefined) delete process.env.TRANSLATOR_PI_BYPASS;
    else process.env.TRANSLATOR_PI_BYPASS = inherited;
    for (const [index, fields] of jobs.entries()) {
      const job = { id: `job-${index}`, session_id: `session-${index}`, text: '请求原文。', ...fields };
      const runner = new PiRunner({ piExecutable: executable, cwd: dir, taskTimeoutMs: 5000 }, dir);
      const result = await runner.run(job);
      assert.equal(result.status, 'done');
      const data = JSON.parse(result.text);
      assert.equal(data.bypass, '1');
      assert.equal(data.config, config, 'No temporary replacement of shared translation settings');
      assert.equal(data.input, buildTaskInput(job), 'No translated text or bypass directives in the prompt');
      assert.ok(!data.args.includes('--no-extensions'));
      assert.ok(!data.args.includes('--no-mcp'));
      assert.equal(process.env.TRANSLATOR_PI_BYPASS, inherited, 'The gateway parent and unrelated Pi sessions stay unchanged');
      assert.equal(fs.readFileSync(config, 'utf8'), contents);
    }
  }
});

test('subprocess inherits current Pi resources and process configuration, never parent session identity', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-config-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'mock-pi.mjs');
  fs.writeFileSync(executable, `#!/usr/bin/env node
let input=''; process.stdin.on('data', c => input += c); process.stdin.on('end', () => {
 const text=JSON.stringify({args:process.argv.slice(2), agentDir:process.env.PI_CODING_AGENT_DIR, offline:process.env.PI_OFFLINE, session:process.env.PI_SESSION_ID, provider:process.env.PI_PROVIDER, input});
 console.log(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}})); console.log(JSON.stringify({type:'agent_settled'}));
});`, { mode: 0o700 });
  const previous = Object.fromEntries(['PI_SESSION_ID', 'PI_PROVIDER', 'PI_OFFLINE'].map(name => [name, process.env[name]]));
  t.after(() => { for (const [name, value] of Object.entries(previous)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  Object.assign(process.env, { PI_SESSION_ID: 'desktop-session', PI_PROVIDER: 'desktop-provider', PI_OFFLINE: '1' });
  const runner = new PiRunner({ piExecutable: executable, cwd: dir, piAgentDir: dir, provider: 'stale', model: 'stale-model', thinking: 'low', taskTimeoutMs: 5000 }, dir);
  const result = await runner.run({ id: 'test', task_mode: 'read', session_id: 'isolated-session', task_label: '任务 T1｜测试配置', text: 'literal --flag' });
  assert.equal(result.status, 'done'); const data = JSON.parse(result.text);
  for (const disabled of ['--no-extensions', '--no-mcp', '--no-prompt-templates', '--no-approve', '--provider', '--model', '--thinking', '--tools', '--exclude-tools']) assert.ok(!data.args.includes(disabled), disabled);
  assert.equal(data.agentDir, dir); assert.equal(data.offline, '1'); assert.equal(data.session, undefined); assert.equal(data.provider, undefined);
  assert.ok(data.args.includes('--extension')); assert.ok(data.args.includes('--wechat-media-dir')); assert.ok(data.args.some(arg => arg.endsWith('pi-media-extension.ts'))); assert.ok(data.args.includes('任务 T1｜测试配置'));
  assert.equal(data.args[data.args.indexOf('--session-id') + 1], 'isolated-session');
  assert.equal(data.input, 'literal --flag');
  const pinned = new PiRunner({ ...runner.config, modelSource: 'gateway', provider: 'openai', model: 'gpt-6-astra', thinking: 'low' }, dir);
  for (const fields of [{}, { task_id: 'task', task_round: 2 }, { task_id: 'peer', task_kind: 'peer' }, { cron_id: 'plan', created: 1 }]) {
    const next = JSON.parse((await pinned.run({ id: 'pinned', session_id: 'pinned-session', text: 'test', ...fields })).text);
    assert.equal(next.args[next.args.indexOf('--provider') + 1], 'openai');
    assert.equal(next.args[next.args.indexOf('--model') + 1], 'gpt-6-astra');
    assert.equal(next.args[next.args.indexOf('--thinking') + 1], 'low');
    assert.ok(!next.args.includes('--tools')); assert.ok(!next.args.includes('--no-extensions')); assert.ok(!next.args.includes('--no-mcp'));
  }
});
