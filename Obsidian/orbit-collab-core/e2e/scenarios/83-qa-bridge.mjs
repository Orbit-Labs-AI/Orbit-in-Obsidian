import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitSynced } from '../lib.mjs';

const AGENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../agent.mjs');
const REFERENCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/agent/orbit-collab/agent-bridge-reference.md');
function referenceRow(text, operation) {
  const row = text.split('\n').find(line => line.startsWith('| `' + operation + '` |'));
  if (!row) return null;
  const cells = row.slice(2, -2).split(' | ');
  return { params: [...(cells[1] || '').matchAll(/`([^`]+)`/g)].map(match => match[1]), text: cells.slice(2).join(' | ') };
}
const run = (args, env) => new Promise(resolve => {
  execFile(process.execPath, args, { env, timeout: 120000, maxBuffer: 16 * 1048576 }, (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
});
const obsidianCli = (device, args) => new Promise(resolve => {
  execFile('obsidian', args, { env: { ...process.env, HOME: device.home }, timeout: 20000 }, (error, stdout) => resolve({ code: error ? 1 : 0, stdout: String(stdout || '') }));
});
async function bridge(device, folder, request) {
  const input = path.join(folder, Math.random().toString(36).slice(2) + '.json');
  await writeFile(input, JSON.stringify(request));
  const result = await run([AGENT, '--vault', path.basename(device.vault), '--path', device.vault, '--input', input], { ...process.env, HOME: device.home });
  await rm(input, { force: true });
  let value = null;
  try { value = JSON.parse(result.stdout); } catch { value = null; }
  const refusal = /Orbit agent request(?: \[([^\]]+)\])?: (.*)/.exec(result.stderr || result.stdout);
  return { ok: result.code === 0, value, code: refusal?.[1] || '', message: refusal?.[2] || '', raw: (result.stderr || result.stdout).slice(0, 300) };
}

const STABLE = ['INVALID_ARGUMENT', 'UNKNOWN_OPERATION', 'FORBIDDEN', 'HIDDEN_PATH', 'NOT_FOUND', 'CONFLICT', 'NOT_READY', 'PLUGIN_DISABLED', 'TRANSPORT_ERROR', 'FAILED'];
const READ_ONLY = /\.(get|list|query|status|stats|catalog|recent|timeline|receipts|capacity|cold)$/;

export default {
  name: 'qa-bridge', fixture: 'teamhub', title: 'QA: the agent CLI against the test instances: the documented calls, the refusals and their codes (qa-8, qa-18, qa-19)', devices: ['maint', 'bob1'], timeout: 600000,
  async run(ctx) {
    const { maint, bob1 } = ctx.hosts;
    await waitSynced(maint); await waitSynced(bob1);
    const folder = await mkdtemp(path.join(os.tmpdir(), 'orbit-e2e-bridge-'));
    ctx.defer(() => rm(folder, { recursive: true, force: true }));
    const devices = { maint: ctx.device('maint'), bob1: ctx.device('bob1') };
    for (const [name, host] of Object.entries({ maint, bob1 })) {
      const before = await host.eval(() => require('electron').ipcRenderer.sendSync('cli', null));
      await host.eval(() => require('electron').ipcRenderer.sendSync('cli', true));
      ctx.defer(() => host.eval(state => require('electron').ipcRenderer.sendSync('cli', state), Boolean(before)));
      const info = await obsidianCli(devices[name], ['vault=' + path.basename(devices[name].vault), 'vault', 'info=path']);
      ctx.require(info.stdout.trim().split(/\r?\n/).pop() === devices[name].vault, name + ': the obsidian CLI with this device\'s HOME reaches the test instance and names its vault (' + info.stdout.trim().slice(0, 120) + ')');
    }
    const call = (name, request) => bridge(devices[name], folder, request);

    const reference = await readFile(REFERENCE, 'utf8');
    await ctx.step('the documented invocation and result', async () => {
      const syntax = /```bash\n(node Obsidian\/orbit-collab-core\/agent\.mjs [^\n]+)\n```/.exec(reference)?.[1] || '';
      ctx.check('qa-8: the reference documents the invocation agent.mjs --vault <name> --path <vault> --input <request.json>', ['--vault', '--path', '--input'].every(flag => syntax.includes(flag)), syntax);
      const identity = await call('maint', { operation: 'identity.get' });
      ctx.check('qa-8: the invocation the reference documents works', identity.ok, identity.raw);
      const positional = await run([AGENT, 'path=' + devices.maint.vault, 'identity.get', '{}'], { ...process.env, HOME: devices.maint.home });
      ctx.check('qa-8: a positional operation is refused as the reference says, before anything is sent', positional.code !== 0 && /Use --help for the exact arguments/.test(positional.stderr + positional.stdout), (positional.stderr || positional.stdout).slice(0, 200));
      const row = referenceRow(reference, 'identity.get');
      ctx.check('qa-8: identity.get answers what the reference documents (the actor and the member roster)', identity.ok && Boolean(row) && /Actor and merged member roster/.test(row.text) && 'actor' in (identity.value || {}) && 'members' in (identity.value || {}), identity.value && Object.keys(identity.value));
      ctx.check('qa-8: a success prints the result itself, as the reference documents (no envelope)', identity.ok && /no envelope/.test(reference) && !('ok' in (identity.value || {})) && !('result' in (identity.value || {})), identity.raw.slice(0, 120));
    });

    await ctx.step('the documented parameters of the common operations', async () => {
      const page = '产品与研发/示例项目/项目说明.md';
      const task = { id: '', heads: [], hash: '' };
      const cases = [
        ['access.check', () => ({ action: 'edit', path: page }), value => value && 'effective' in value],
        ['document.author', () => ({ path: page, member: 'bob' }), value => Array.isArray(value?.authors) && value.authors.includes('bob')],
        ['task.create', () => ({ values: { title: 'QA 桥接任务', assignees: ['bob'] } }), value => { task.id = value?.id || ''; task.heads = Array.isArray(value?.heads) ? value.heads : []; task.hash = value?.source?.documentHash || ''; return Boolean(task.id); }],
        ['comment.add', () => ({ topicKind: 'task', topicId: task.id, text: 'QA 桥接评论', expectedTopicHeads: task.heads, expectedSourceHash: task.hash }), value => Boolean(value && (value.comment || value.id))],
        ['notify.list', () => ({}), value => Array.isArray(value?.todo) && Array.isArray(value?.activity)],
        ['sync.status', () => ({}), value => Boolean(value && 'conflicts' in value)],
        ['history.query', () => ({ id: 'unknown-entity', limit: 2 }), value => Array.isArray(value?.events ?? value) && (value.events ?? value).length === 0],
      ];
      for (const [operation, paramsOf, shape] of cases) {
        const params = paramsOf(), row = referenceRow(reference, operation);
        const undocumented = Object.keys(params).filter(key => !(row && (row.params.includes(key) || row.text.includes('`' + key + '`'))));
        ctx.check('qa-8: the reference lists ' + operation + ' with the parameters ' + JSON.stringify(Object.keys(params)), Boolean(row) && undocumented.length === 0, row ? { undocumented, documented: row.params } : 'no row');
        const answer = await call('maint', { operation, ...params });
        ctx.check('qa-8: ' + operation + ' accepts the documented parameters ' + JSON.stringify(Object.keys(params)) + ' and answers the documented shape', answer.ok && Boolean(shape(answer.value)), answer.ok ? JSON.stringify(answer.value).slice(0, 160) : answer.raw);
      }
      const operations = [...new Set([...reference.matchAll(/^\| \x60([a-z]+\.[a-zA-Z.]+)\x60 \|/gm)].map(match => match[1]))].filter(operation => READ_ONLY.test(operation));
      const ignored = [];
      for (const operation of operations) {
        const answer = await call('maint', { operation, qaUnknown: 1 });
        if (answer.ok || answer.code.split('/')[0] !== 'INVALID_ARGUMENT' || !/qaUnknown/.test(answer.message)) ignored.push(operation + ' -> ' + (answer.ok ? 'answered' : answer.code + ' ' + answer.message.slice(0, 60)));
      }
      ctx.check('qa-19: every read operation of the reference refuses an unknown parameter with INVALID_ARGUMENT and names it', operations.length >= 10 && ignored.length === 0, { operations: operations.length, ignored: ignored.slice(0, 8) });
    });

    await ctx.step('refusals: paths, roles, stale heads, and their codes', async () => {
      const refusals = [
        ['bob1', { operation: 'document.create', path: '../outside.md', content: 'x' }, 'a path that climbs out of the vault', 'INVALID_ARGUMENT'],
        ['bob1', { operation: 'document.create', path: '/tmp/absolute.md', content: 'x' }, 'an absolute path', 'INVALID_ARGUMENT'],
        ['bob1', { operation: 'document.create', path: 'Archive/qa-hidden.md', content: 'x' }, 'a path in Archive/', 'HIDDEN_PATH'],
        ['bob1', { operation: 'document.create', path: '私有/qa-private.md', content: 'x' }, 'a path in 私有/', 'HIDDEN_PATH'],
        ['bob1', { operation: 'document.create', path: 'Guides/qa-guide.md', content: 'x' }, 'a protected path', 'FORBIDDEN'],
        ['bob1', { operation: 'team.set', tieBreaker: 'bob' }, 'a team setting for a member', 'FORBIDDEN'],
        ['bob1', { operation: 'projects.set', projects: {} }, 'project bindings for a member', 'FORBIDDEN'],
        ['bob1', { operation: 'access.set', path: '产品与研发/', rule: { owners: ['bob'] } }, 'folder rules for a member', 'FORBIDDEN'],
        ['bob1', { operation: 'history.compact', dryRun: false }, 'history compaction for a member', 'FORBIDDEN'],
        ['bob1', { operation: 'sync.pause', minutes: -5 }, 'a negative pause', 'INVALID_ARGUMENT'],
        ['bob1', { operation: 'task.create', values: { title: 'x'.repeat(301) } }, 'a 301-character title', 'INVALID_ARGUMENT'],
      ];
      const codes = [];
      for (const [name, request, what, documented] of refusals) {
        const answer = await call(name, request);
        ctx.check('the bridge refuses ' + what, !answer.ok && Boolean(answer.message), answer.raw);
        codes.push([what, answer.code]);
        ctx.check('qa-18: the code for ' + what + ' is ' + documented + ', as the reference\'s codes table documents', STABLE.includes(answer.code.split('/')[0]) && answer.code.split('/')[0] === documented, answer.raw);
      }
      ctx.check('qa-8: every refusal carries a stable error code an agent can branch on', codes.every(([, code]) => Boolean(code)), codes);
      const unknown = await call('maint', { operation: 'qa.unknown' });
      ctx.check('an unknown operation is refused with a code', !unknown.ok && Boolean(unknown.code), unknown.raw);
      ctx.check('qa-18: an unknown operation is refused with UNKNOWN_OPERATION', unknown.code.split('/')[0] === 'UNKNOWN_OPERATION', unknown.raw);
    });
  },
};