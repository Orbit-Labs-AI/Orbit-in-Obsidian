import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import policy, { readToolAllowed } from '../src/pi-policy.mjs';
import { PiRunner } from '../src/runner.mjs';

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

test('read policy preserves websearch, enforces nested tool calls, and handles tools registered after startup', async () => {
  const h = harness(); await h.handlers.session_start({}, h.ctx); h.handlers.before_agent_start({}, h.ctx);
  assert.deepEqual(h.pi.getActiveTools(), ['read', 'codemode', 'websearch', 'mcp__exa__web_search_exa']);
  for (const toolName of ['bash', 'write', 'untrusted_mutation', 'not_registered']) assert.equal(h.handlers.tool_call({ toolName, parentToolCallId: 'nested' }).block, true);
  for (const toolName of ['codemode', 'websearch', 'mcp__exa__web_search_exa']) assert.equal(h.handlers.tool_call({ toolName }), undefined);
  h.tools.push({ name: 'later_mcp', annotations: { readOnlyHint: true } });
  assert.equal(h.handlers.tool_call({ toolName: 'later_mcp' }), undefined);
  assert.equal(readToolAllowed({ name: 'bash', annotations: { readOnlyHint: true } }, ['bash']), false);
  assert.equal(readToolAllowed({ name: 'danger', annotations: { readOnlyHint: true, destructiveHint: true } }), false);
  assert.equal(readToolAllowed({ name: 'unreviewed' }), false);
});

test('explicitly reviewed custom read tools work, while pinned gateway models and write tasks remain supported', async () => {
  const h = harness({ 'wechat-read-only-tools': '["custom_search"]' });
  h.tools.push({ name: 'custom_search' }); await h.handlers.session_start({}, h.ctx);
  assert.equal(h.handlers.tool_call({ toolName: 'custom_search' }), undefined);
  const write = harness({ 'wechat-task-mode': 'write', 'wechat-model-source': 'gateway' });
  await write.handlers.session_start({}, write.ctx); write.handlers.before_agent_start({}, write.ctx);
  assert.equal(write.ctx.model.id, 'old-model'); assert.ok(write.pi.getActiveTools().includes('bash'));
  assert.equal(write.handlers.tool_call({ toolName: 'bash' }), undefined);
});

test('policy initialization fails closed on unavailable current model or invalid allowlist', async () => {
  for (const error of ['model', 'allowlist']) {
    const h = harness(error === 'allowlist' ? { 'wechat-read-only-tools': '{}' } : {});
    if (error === 'model') h.ctx.modelRegistry.find = () => undefined;
    await h.handlers.session_start({}, h.ctx);
    assert.deepEqual(h.handlers.input(), { action: 'handled' }); assert.equal(h.handlers.tool_call({ toolName: 'read' }).block, true);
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
  for (const disabled of ['--no-extensions', '--no-mcp', '--no-prompt-templates', '--no-approve', '--provider', '--model', '--thinking']) assert.ok(!data.args.includes(disabled), disabled);
  assert.equal(data.agentDir, dir); assert.equal(data.offline, '1'); assert.equal(data.session, undefined); assert.equal(data.provider, undefined);
  assert.ok(data.args.includes('--extension')); assert.ok(data.args.includes('--exclude-tools')); assert.ok(data.args.includes('任务 T1｜测试配置'));
  assert.equal(data.args[data.args.indexOf('--session-id') + 1], 'isolated-session');
  assert.equal(data.input, 'literal --flag');
  const pinned = new PiRunner({ ...runner.config, modelSource: 'gateway' }, dir);
  const next = JSON.parse((await pinned.run({ id: 'pinned', session_id: 'pinned-session', task_mode: 'write', text: 'test' })).text);
  assert.equal(next.args[next.args.indexOf('--model') + 1], 'stale-model'); assert.ok(!next.args.includes('--tools'));
});
