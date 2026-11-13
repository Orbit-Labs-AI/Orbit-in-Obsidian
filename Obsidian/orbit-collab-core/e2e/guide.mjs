#!/usr/bin/env node
// Annotated screenshots for the members' guide (TeamHub 知识与指南/TeamHub 工作指南/新手指南.md). Builds this checkout
// into an isolated environment (env.mjs, fixture `teamhub`), turns the vault into a small invented team at work
// (guide/vault.mjs) with real records made through the plugins' own APIs (guide/seed.mjs), starts one isolated
// Obsidian per device (host.mjs), and runs the shots of guide/shots/: each shot sets up the window as a member would,
// marks its steps with numbered badges (guide/page.mjs) and captures one region as a PNG at the window's device pixel
// ratio. Writes the images and guide.json (the manifest the guide page is written from) to the output folder, then
// tears everything down. It never opens or writes a vault of the user.
//
// Usage: node e2e/guide.mjs [--list] [--only <id,id>] [--out <folder>] [--theme light|dark] [--watch]
//        node e2e/guide.mjs --markdown --out <folder> [--only <id,id>]
//   --list    the shots in page order: id, area, device and title; nothing starts
//   --only    regenerates just these shots; the manifest in --out keeps the other shots' entries (incremental update)
//   --markdown prints each shot of the manifest in --out as the page's block (image link and numbered steps); nothing
//             starts
//   --out     where the images and guide.json go (default: a new temporary folder, printed at the end); a folder inside
//             a vault (an ancestor holds .obsidian) or inside the Orbit Labs workspace's TeamHub is refused
//   --theme   Obsidian's light (default) or dark theme
//   --watch   after the shots, keep the environment and serve requests in <out>/.requests/ (see guide/README.md)
// Exit code: 0 when every chosen shot was written, 1 when one failed or teardown could not be verified.
import { mkdir, mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createEnv, destroyEnv } from './env.mjs';
import { Host } from './host.mjs';
import { syncNow, waitSynced, sleep, buildOf } from './lib.mjs';
import { writeTeamVault, calendar } from './guide/vault.mjs';
import { seedTeam } from './guide/seed.mjs';
import { capture } from './guide/annotate.mjs';
import { reset, setWindow, install, mainWindowActive, useInstaller, useLanguage } from './guide/ui.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const option = name => { const i = args.indexOf(name); if (i < 0) return null; const value = args[i + 1]; args.splice(i, 2); return value; };
const listOnly = flag('--list'), watch = flag('--watch'), markdown = flag('--markdown'), only = option('--only'), outOption = option('--out'), theme = option('--theme') || 'light';
if (args.length) { console.error(`Unknown arguments: ${args.join(' ')}. Usage: node e2e/guide.mjs [--list] [--only <id,id>] [--out <folder>] [--theme light|dark] [--watch] | --markdown --out <folder>`); process.exit(2); }
if (!['light', 'dark'].includes(theme)) { console.error('--theme takes light or dark'); process.exit(2); }

const loadShots = async (stamp = '') => (await import(`${pathToFileURL(path.join(here, 'guide', 'shots', 'index.mjs')).href}${stamp ? `?v=${stamp}` : ''}`)).loadShots(stamp);
const all = await loadShots();
if (listOnly) { for (const shot of all) console.log(`${shot.id.padEnd(22)} ${shot.area.padEnd(10)} ${(shot.device || 'bob1').padEnd(6)} ${shot.title}`); process.exit(0); }
const wanted = only ? only.split(',').map(id => id.trim()).filter(Boolean) : all.map(shot => shot.id);
const unknown = wanted.filter(id => !all.some(shot => shot.id === id));
if (unknown.length) { console.error(`Unknown shot: ${unknown.join(', ')}. Use --list.`); process.exit(2); }
// The guide page's block of each shot, as the manifest has it: the image (the page links the images from TeamHub's
// attachment folder of the guide) and the steps numbered as the badges are.
if (markdown) {
  if (!outOption) { console.error('--markdown reads the manifest in --out'); process.exit(2); }
  const shots = JSON.parse(await readFile(path.join(path.resolve(outOption), 'guide.json'), 'utf8')).shots.filter(entry => wanted.includes(entry.id));
  for (const entry of shots) console.log(`![${entry.title}](../../Attachments/知识与指南/新手指南/${entry.file})\n\n${entry.steps.map((text, i) => `${i + 1}. ${text}`).join('\n')}\n`);
  process.exit(0);
}

// The output folder: never inside a vault (any ancestor with .obsidian) and never inside the team vault's checkout.
async function outputFolder() {
  const out = outOption ? path.resolve(outOption) : await mkdtemp(path.join(os.tmpdir(), 'orbit-guide-shots-'));
  if (/Orbit Labs\/TeamHub(\/|$)/.test(out)) throw new Error(`Refusing to write into the team vault: ${out}`);
  for (let dir = out; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.obsidian'))) throw new Error(`Refusing to write inside a vault: ${dir}`);
    if (path.dirname(dir) === dir) break;
  }
  await mkdir(out, { recursive: true });
  return out;
}
const out = await outputFolder();
const say = text => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
say(`Shots: ${wanted.join(', ')} → ${out}`);

const devices = [{ name: 'maint', login: 'maint' }, { name: 'bob1', login: 'bob' }];
const env = await createEnv({ devices, fixture: 'teamhub' });
const hosts = {}, failed = [], written = [];
let exitCode = 0, manifest = { schema: 1, shots: [] }, seed = null, suiteBuild = null;
try {
  manifest = JSON.parse(await readFile(path.join(out, 'guide.json'), 'utf8'));
  if (!Array.isArray(manifest.shots)) manifest = { schema: 1, shots: [] };
} catch { manifest = { schema: 1, shots: [] }; }

async function runShots(shots, seed, defined = all) {
  for (const shot of shots) {
    const host = hosts[shot.device || 'bob1'], file = path.join(out, `${shot.id}.png`), started = Date.now();
    // One context per shot: prepare may leave what its cleanup needs on it.
    const ctx = { host, hosts, env, seed, cal: seed.cal, theme, sleep };
    try {
      for (const h of Object.values(hosts)) { await reset(h); await mainWindowActive(h); }
      await shot.prepare(ctx);
      const result = await capture(host, shot, file);
      const entry = { id: shot.id, area: shot.area, title: shot.title, file: path.basename(file), width: result.width, height: result.height, bytes: result.bytes, dpr: result.dpr,
        device: shot.device || 'bob1', theme, steps: shot.steps.map(step => step.text) };
      manifest.shots = [...manifest.shots.filter(item => item.id !== shot.id), entry];
      written.push(entry);
      say(`✓ ${shot.id} ${result.width}×${result.height} ${(result.bytes / 1024).toFixed(0)} KB (${((Date.now() - started) / 1000).toFixed(1)}s; badges ${result.badges.join(', ')})`);
    } catch (error) {
      const message = String(error?.message || error).startsWith('shot ') ? error.message : `shot ${shot.id}: ${error?.message || error}`;
      failed.push({ id: shot.id, error: message });
      say(`✗ ${message}`);
      if (process.env.ORBIT_GUIDE_DEBUG) console.error(error?.stack);
      try { await host.screenshot(`failed-${shot.id}`); } catch { /* Best effort. */ }
    } finally {
      try { await shot.cleanup?.(ctx); } catch (error) { say(`  cleanup of ${shot.id}: ${error.message}`); }
    }
  }
  // Shots in the order of the definitions, so the manifest reads like the page. An entry whose shot no longer exists
  // (renamed or removed) is dropped; its picture stays in the folder for the person who renamed it.
  const order = defined.map(shot => shot.id), gone = manifest.shots.filter(item => !order.includes(item.id)).map(item => item.id);
  if (gone.length) say(`Dropped from guide.json (no such shot): ${gone.join(', ')}`);
  manifest.shots = manifest.shots.filter(item => order.includes(item.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  manifest.generated = new Date().toISOString();
  // The suite build the pictures show, as Identity reports it (for example 0.0.9+2026.11.14-dev.7).
  manifest.build = suiteBuild;
  await writeFile(path.join(out, 'guide.json'), JSON.stringify(manifest, null, 2) + '\n');
}

// Watch mode: <out>/.requests/<name>.json holds { shots: [ids] } (re-imports the shot files and runs them),
// { probe: "/abs/file.mjs" } (runs its default export with the context and writes the result) or { quit: true }.
// Each answer goes to <out>/.requests/<name>.answer.json.
async function serve(seed) {
  const box = path.join(out, '.requests');
  await mkdir(box, { recursive: true });
  say(`Watching ${box} (write {"quit": true} to stop)`);
  for (;;) {
    const names = (await readdir(box)).filter(name => name.endsWith('.json') && !name.endsWith('.answer.json')).sort();
    for (const name of names) {
      const file = path.join(box, name);
      let request = {};
      try { request = JSON.parse(await readFile(file, 'utf8')); } catch { await sleep(300); continue; }
      await rm(file, { force: true });
      let answer;
      try {
        if (request.quit) { await writeFile(file.replace(/\.json$/, '.answer.json'), '{"ok":true}\n'); return; }
        const stamp = String(Date.now());
        for (const host of Object.values(hosts)) await host.eval(() => { delete window.__guide; return true; });
        useInstaller((await import(`${pathToFileURL(path.join(here, 'guide', 'page.mjs')).href}?v=${stamp}`)).installGuide);
        if (request.probe) {
          const probe = (await import(`${pathToFileURL(request.probe).href}?v=${stamp}`)).default;
          answer = { ok: true, value: await probe({ hosts, env, seed, out, sleep, install }) };
        } else if (request.shots) {
          const fresh = await loadShots(stamp), before = failed.length;
          await runShots(fresh.filter(shot => request.shots.includes(shot.id)), seed, fresh);
          answer = { ok: failed.length === before, failed: failed.slice(before) };
        }
      } catch (error) { answer = { ok: false, error: String(error?.stack || error) }; }
      await writeFile(file.replace(/\.json$/, '.answer.json'), JSON.stringify(answer, null, 2) + '\n');
    }
    await sleep(700);
  }
}

try {
  const vault = await writeTeamVault(env, { theme });
  say(`Environment ${env.root}: team vault with ${vault.commits} saves; plugins ${Object.entries(env.versions).map(([id, v]) => `${id}@${v}`).join(', ')}`);
  // A failed shot leaves a picture of the whole window in <out>/.failed/ for the person who fixes it.
  for (const device of env.devices) hosts[device.name] = new Host(device, { shots: path.join(out, '.failed'), log: say });
  await Promise.all(Object.values(hosts).map(async host => {
    await host.launch(); await host.openVault();
    await useLanguage(host, 'zh');
    const size = await setWindow(host);
    const enabled = await host.enablePlugins(env.plugins);
    await mainWindowActive(host);
    const who = await host.waitFor(login => { try { return window.app.plugins.plugins['orbit-identity']?.api?.getActor?.() === login ? login : null; } catch { return null; } }, [host.device.login], { timeout: 60000, label: 'Identity actor' });
    const synced = await waitSynced(host, 90000).then(s => s.state);
    say(`${host.name}: ${size.width}×${size.height} @${size.dpr}x ${size.theme}; plugins ${enabled.enabled.length}/${env.plugins.length}${enabled.missing.length ? ` (missing ${enabled.missing.join(', ')})` : ''}; actor ${who}; sync ${synced}`);
  }));
  for (let round = 0; round < 2; round++) for (const host of Object.values(hosts)) await syncNow(host);
  suiteBuild = await buildOf(hosts.bob1);
  seed = await seedTeam({ env, hosts, say, cal: calendar() });
  // Team activity opens once by itself after the first sync with news; let that happen before the shots, so it never
  // takes the focus from a shot's note. (Internal flag of Orbit Notify; without it the wait just ends.)
  for (const host of Object.values(hosts)) await host.waitFor(() => window.app.plugins.plugins['orbit-notify']?.bulletinStarted === true, [], { timeout: 30000, label: 'team activity on start' }).catch(() => {});
  await sleep(1500);
  await runShots(all.filter(shot => wanted.includes(shot.id)), seed);
  if (watch) await serve(seed);
} catch (error) {
  say(`Guide error: ${error?.stack || error}`); exitCode = 1;
} finally {
  await seed?.close?.().catch(() => {});
  for (const host of Object.values(hosts)) {
    const t = await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false }));
    say(`teardown ${host.name}: ${t.how || ''} gone=${t.gone} portClosed=${t.portClosed}${t.error ? ` ${t.error}` : ''}`);
    if (!t.gone || !t.portClosed) exitCode = 1;
  }
  await destroyEnv(env.root).catch(error => say(`Could not remove ${env.root}: ${error.message}`));
}
if (failed.length) exitCode = 1;
console.log(`\n${written.map(entry => `ok      ${entry.id.padEnd(22)} ${entry.width}×${entry.height} ${(entry.bytes / 1024).toFixed(0)} KB`).join('\n')}${failed.length ? `\n${failed.map(item => `FAILED  ${item.error}`).join('\n')}` : ''}\nImages and guide.json: ${out}`);
process.exit(exitCode);
