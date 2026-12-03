import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitSynced } from '../lib.mjs';

const AGENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../agent.mjs');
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
  name: 'qa-bridge', fixture: 'teamhub', title: 'QA: the agent CLI against the test instances: the reference\'s invocation, results, parameters and refusal codes (qa-8, qa-18, qa-19)', devices: ['maint', 'bob1'], timeout: 600000,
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
    const reference = await readFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/agent/orbit-collab/agent-bridge-reference.md'), 'utf8');

    await ctx.step('the invocation and the result format of the reference', async () => {
      ctx.check('the reference documents node agent.mjs --vault --path --input', /agent\.mjs --vault <registered-name> --path <absolute-vault-root> --input <request\.json>/.test(reference), 'section 1.1');
      const identity = await call('maint', { operation: 'identity.get' });
      ctx.check('qa-8: identity.get answers through the documented invocation with the documented actor and member roster', identity.ok && identity.value?.actor === 'maint' && Array.isArray(identity.value?.members), identity.ok ? Object.keys(identity.value || {}) : identity.raw);
      ctx.check('qa-8: a success prints the bare result (no envelope), as section 1.3 says', identity.ok && !('ok' in (identity.value || {})), identity.raw.slice(0, 120));
      const positional = await run([AGENT, 'path=' + devices.maint.vault, 'identity.get', '{}'], { ...process.env, HOME: devices.maint.home });
      ctx.check('qa-8: any other invocation fails with INVALID_ARGUMENT and the --help hint, as section 1.1 says', positional.code !== 0 && /\[INVALID_ARGUMENT[\]/]/.test(positional.stderr + positional.stdout) && /--help/.test(positional.stderr + positional.stdout), (positional.stderr || positional.stdout).slice(0, 160));
    });

    await ctx.step('the documented parameters of common operations', async () => {
      const page = '产品与研发/示例项目/项目说明.md';
      const cases = [
        ['access.check', { action: 'edit', path: page }, value => typeof value?.ok === 'boolean' && 'effective' in value],
        ['task.create', { values: { title: 'QA 桥接任务', assignees: ['bob'] } }, value => Boolean(value?.id) && (value.assignees || value.values?.assignees || []).includes('bob')],
        ['notify.list', {}, value => ['actor', 'feed', 'activity', 'todo'].every(key => key in (value || {}))],
        ['history.query', { limit: 2 }, value => Array.isArray(value) && value.length <= 2],
      ];
      for (const [operation, params, shape] of cases) {
        const answer = await call('maint', { operation, ...params });
        ctx.check('qa-8: ' + operation + ' takes the parameters the reference lists ' + JSON.stringify(Object.keys(params)) + ' and answers the documented shape', answer.ok && Boolean(shape(answer.value)), answer.ok ? JSON.stringify(answer.value).slice(0, 160) : answer.raw);
      }
      const operations = [...new Set([...reference.matchAll(/^\| \x60([a-z]+\.[a-zA-Z.]+)\x60 \|/gm)].map(match => match[1]))].filter(operation => READ_ONLY.test(operation));
      const ignored = [];
      for (const operation of operations) {
        const answer = await call('maint', { operation, qaUnknown: 1 });
        if (answer.ok || answer.code.split('/')[0] !== 'INVALID_ARGUMENT' || !/qaUnknown/.test(answer.message)) ignored.push(operation + ' -> ' + (answer.ok ? 'answered' : answer.code + ' ' + answer.message.slice(0, 60)));
      }
      ctx.check('qa-19: every read operation of the reference refuses an unknown parameter with INVALID_ARGUMENT and names it', operations.length >= 10 && ignored.length === 0, { operations: operations.length, ignored: ignored.slice(0, 8) });
    });

    await ctx.step('refusals and their codes', async () => {
      const refusals = [
        ['bob1', { operation: 'document.create', path: '../outside.md', content: 'x' }, 'a path that climbs out of the vault', ['HIDDEN_PATH']],
        ['bob1', { operation: 'document.create', path: 'Archive/qa-hidden.md', content: 'x' }, 'a path in Archive/', ['HIDDEN_PATH']],
        ['bob1', { operation: 'document.create', path: '私有/qa-private.md', content: 'x' }, 'a path in 私有/', ['HIDDEN_PATH']],
        ['bob1', { operation: 'document.create', path: 'Guides/qa-guide.md', content: 'x' }, 'a protected path', ['HIDDEN_PATH']],
        ['bob1', { operation: 'team.set', tieBreaker: 'bob' }, 'a team setting for a member', ['FORBIDDEN']],
        ['bob1', { operation: 'projects.set', projects: {} }, 'project bindings for a member', ['FORBIDDEN']],
        ['bob1', { operation: 'access.set', path: '产品与研发/', rule: { owners: ['bob'] } }, 'folder rules for a member', ['FORBIDDEN']],
        ['bob1', { operation: 'history.compact', dryRun: false }, 'history compaction for a member', ['FORBIDDEN']],
        ['bob1', { operation: 'sync.pause', minutes: -5 }, 'a negative pause', ['INVALID_ARGUMENT']],
        ['bob1', { operation: 'task.create', values: { title: 'x'.repeat(301) } }, 'a 301-character title', ['INVALID_ARGUMENT']],
        ['maint', { operation: 'qa.unknown' }, 'an unknown operation', ['UNKNOWN_OPERATION']],
      ];
      for (const [name, request, what, expected] of refusals) {
        const answer = await call(name, request);
        const code = answer.code.split('/')[0];
        ctx.check('the bridge refuses ' + what + ' with a stable code', !answer.ok && STABLE.includes(code), answer.raw);
        ctx.check('qa-18: the code for ' + what + ' is the one the reference documents (' + expected.join(' or ') + ')', expected.includes(code), answer.raw);
      }
    });
  },
};
