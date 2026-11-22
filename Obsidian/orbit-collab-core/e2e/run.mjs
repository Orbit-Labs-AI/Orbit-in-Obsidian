#!/usr/bin/env node
import { mkdir, writeFile, readdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createEnv, destroyEnv, PLUGINS } from './env.mjs';
import { Host } from './host.mjs';
import { Blocked, actor, syncNow, waitSynced, sleep } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const option = name => { const i = args.indexOf(name); if (i < 0) return null; const value = args[i + 1]; args.splice(i, 2); return value; };
const keep = flag('--keep'), listOnly = flag('--list'), syncJsonFile = option('--sync-json'), fixture = option('--fixture') || 'classic', from = option('--from');

const scenarioFiles = (await readdir(path.join(here, 'scenarios'))).filter(name => name.endsWith('.mjs')).sort();
const all = [];
for (const file of scenarioFiles) all.push((await import(path.join(here, 'scenarios', file))).default);
if (listOnly) { for (const s of all) console.log(`${s.name.padEnd(18)} ${(s.upgrade ? 'upgrade' : s.fixture || 'classic').padEnd(8)} ${s.title}`); process.exit(0); }
const unknown = args.filter(name => !all.some(s => s.name === name));
if (unknown.length) { console.error(`Unknown scenario: ${unknown.join(', ')}. Use --list.`); process.exit(2); }
const fits = s => (s.fixture || 'classic') === fixture && Boolean(s.upgrade) === Boolean(from);
const misfit = args.filter(name => !fits(all.find(s => s.name === name)));
if (misfit.length) { console.error(`Not for this environment (fixture ${fixture}${from ? `, from ${from}` : ''}): ${misfit.join(', ')}. Use --list.`); process.exit(2); }
const chosen = args.length ? all.filter(s => args.includes(s.name)) : all.filter(s => s.name !== 'smoke' && fits(s));
if (!chosen.length) { console.error('No scenario for this environment. Use --list.'); process.exit(2); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const results = path.join(process.env.ORBIT_E2E_TMP || os.tmpdir(), 'orbit-e2e-results', stamp);
await mkdir(results, { recursive: true });
const lines = [];
const say = text => { const line = `[${new Date().toISOString().slice(11, 19)}] ${text}`; lines.push(line); console.log(line); };

const order = ['maint', 'bob1', 'bob2'];
const wanted = [...new Set(chosen.flatMap(s => s.devices))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
const logins = { maint: 'maint', bob1: 'bob', bob2: 'bob' };
say(`Scenarios: ${chosen.map(s => s.name).join(', ')}; devices: ${wanted.join(', ')}`);
const env = await createEnv({ devices: wanted.map(name => ({ name, login: logins[name] || name })), syncJsonFile, fixture, from });
say(`Environment ${env.root} (fixture ${env.fixture}${env.from ? `, starting on ${env.from}` : ''}; plugins ${Object.entries(env.versions).map(([id, v]) => `${id}@${v}`).join(', ')})`);

const hosts = {}, report = { stamp, env: env.root, results, scenarios: [], teardown: [], setup: {} };
let exitCode = 0;
try {
  for (const device of env.devices) hosts[device.name] = new Host(device, { shots: path.join(results, 'shots'), log: say });
  await Promise.all(Object.values(hosts).map(async host => {
    await host.launch(); await host.openVault();
    const enabled = await host.enablePlugins(env.plugins);
    const who = await host.waitFor(login => { try { return window.app.plugins.plugins['orbit-identity']?.api?.getActor?.() === login ? login : null; } catch { return null; } }, [host.device.login], { timeout: 60000, label: 'Identity actor' }).catch(error => error.message);
    const synced = await waitSynced(host, 90000).then(s => s.state).catch(error => error.message);
    report.setup[host.name] = { enabled, actor: who, sync: synced };
    say(`${host.name}: plugins ${enabled.enabled.length}/${env.plugins.length}${enabled.missing.length ? ` (missing ${enabled.missing.join(', ')})` : ''}${Object.keys(enabled.errors).length ? ` errors ${JSON.stringify(enabled.errors)}` : ''}; actor ${who}; sync ${synced}`);
  }));
  for (let round = 0; round < 2; round++) for (const host of Object.values(hosts)) await syncNow(host);
  for (const host of Object.values(hosts)) {
    const notify = await host.waitFor(() => { const plugin = window.app.plugins.plugins['orbit-notify']; return !plugin ? 'absent' : plugin.cycled === true || typeof plugin.lastSignature === 'string' ? 'cycled' : null; },
      [], { timeout: 90000, label: 'Notify\'s first cycle' }).catch(() => 'not cycled');
    await host.waitFor(() => { const guide = window.app.plugins.plugins['orbit-identity']?.guide; return !guide || guide.status().value !== null; }, [], { timeout: 30000, label: 'the guide decided' }).catch(() => null);
    report.setup[host.name].start = await host.eval(notify => {
      const ring = window.app.orbitDiagnostics?.recent?.(500) || [], guide = window.app.plugins.plugins['orbit-identity']?.guide?.status?.() || null;
      const dialog = [...document.querySelectorAll('.modal.orbit-guide')].some(node => node.getClientRects().length > 0);
      return { at: Date.now(), notify, guide: guide && { ...guide, dialog }, ring: ring.length, records: ring.filter(record => record.level === 'warn' || record.level === 'error') };
    }, notify);
    const start = report.setup[host.name].start;
    say(`${host.name}: start — Notify ${start.notify}; guide ${JSON.stringify(start.guide)}; ${start.records.length} warnings or errors in ${start.ring} records`);
  }
  for (const scenario of chosen) {
    const started = Date.now(), checks = [], notes = [], shots = [];
    const ctx = {
      env, hosts, results, say, setup: report.setup,
      device: name => env.devices.find(d => d.name === name),
      check(label, ok, evidence = '') { checks.push({ label, ok: Boolean(ok), evidence: typeof evidence === 'string' ? evidence : JSON.stringify(evidence) }); say(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${evidence !== '' ? ` — ${(typeof evidence === 'string' ? evidence : JSON.stringify(evidence)).slice(0, 400)}` : ''}`); return Boolean(ok); },
      require(ok, reason) { if (!ok) throw new Blocked(reason); },
      note(text) { notes.push(text); say(`  · ${text}`); },
      async shot(host, name) { const file = await host.screenshot(`${scenario.name}-${host.name}-${name}`); if (file) shots.push(file); return file; },
      sleep,
    };
    say(`▶ ${scenario.name}: ${scenario.title}`);
    let status = 'PASS', error = null;
    try {
      await Promise.race([scenario.run(ctx), sleep(scenario.timeout || 600000).then(() => { throw new Error(`timed out after ${scenario.timeout || 600000} ms`); })]);
      if (!checks.length) status = 'FAIL', error = 'no checks recorded';
      else if (checks.some(c => !c.ok)) status = 'FAIL';
    } catch (caught) {
      if (caught instanceof Blocked) { status = checks.some(c => !c.ok) ? 'FAIL' : 'BLOCKED'; error = `blocked: ${caught.message}`; }
      else { status = 'FAIL'; error = caught?.stack || String(caught); }
      for (const host of Object.values(hosts)) if (scenario.devices.includes(host.name)) await ctx.shot(host, 'end').catch(() => {});
    }
    if (status === 'FAIL' && !error) for (const host of Object.values(hosts)) if (scenario.devices.includes(host.name)) await ctx.shot(host, 'end').catch(() => {});
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    say(`${status} ${scenario.name} (${seconds}s)${error ? ` — ${error.split('\n')[0]}` : ''}`);
    report.scenarios.push({ name: scenario.name, title: scenario.title, status, seconds: Number(seconds), error, checks, notes, shots });
  }
} catch (error) {
  say(`Harness error: ${error?.stack || error}`); exitCode = 1;
} finally {
  for (const host of Object.values(hosts)) {
    if (host.consoleErrors.length) await writeFile(path.join(results, `${host.name}-console-errors.txt`), host.consoleErrors.join('\n')).catch(() => {});
    const t = await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false }));
    report.teardown.push(t);
    say(`teardown ${host.name}: ${t.how || ''} gone=${t.gone} portClosed=${t.portClosed}${t.error ? ` ${t.error}` : ''}`);
    await copyFile(host.device.log, path.join(results, `${host.name}-obsidian.log`)).catch(() => {});
  }
  if (report.teardown.some(t => !t.gone || !t.portClosed)) { say('Teardown could not verify every instance is gone.'); exitCode = 1; }
  if (keep) say(`Kept environment ${env.root}`);
  else { await destroyEnv(env.root).catch(error => say(`Could not remove ${env.root}: ${error.message}`)); }
}
const statuses = report.scenarios.map(s => s.status);
if (!exitCode) exitCode = statuses.includes('FAIL') ? 1 : statuses.includes('BLOCKED') ? 2 : 0;
report.summary = Object.fromEntries(['PASS', 'FAIL', 'BLOCKED'].map(s => [s, statuses.filter(x => x === s).length]));
await writeFile(path.join(results, 'results.json'), JSON.stringify(report, null, 2) + '\n');
await writeFile(path.join(results, 'run.log'), lines.join('\n') + '\n');
console.log(`\n${report.scenarios.map(s => `${s.status.padEnd(7)} ${s.name}`).join('\n')}\nResults: ${results}`);
process.exit(exitCode);
