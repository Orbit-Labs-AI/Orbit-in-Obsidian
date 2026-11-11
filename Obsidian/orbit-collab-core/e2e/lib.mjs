// Shared steps for e2e scenarios. Page functions passed to host.eval are serialized: they use only their arguments
// and page globals (window.app). Prefer public plugin APIs (api.version === 1); where a scenario must use a plugin's
// internals, the helper says so and feature-detects, so a renamed method shows up as BLOCKED, not as a false pass.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { git as gitRaw } from './env.mjs';

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export class Blocked extends Error {}

export function diskPath(device, rel) { return path.join(device.vault, ...rel.split('/')); }
export async function readDisk(device, rel) { try { return await readFile(diskPath(device, rel), 'utf8'); } catch { return null; } }
export async function exists(device, rel) { try { await access(diskPath(device, rel)); return true; } catch { return false; } }
export const git = (device, args, extraEnv = {}) => gitRaw(device.vault, args, device.home, extraEnv);

// The actor Identity resolved from the vault's Git user.email.
export async function actor(host) {
  return host.eval(() => { const api = window.app.plugins.plugins['orbit-identity']?.api; try { return api?.getActor?.() || null; } catch { return null; } });
}
export async function syncStatus(host) {
  return host.eval(() => { const api = window.app.plugins.plugins['orbit-sync']?.api; return api ? api.status() : null; });
}
// Runs one Orbit Sync cycle (saving open editors first, as the engine does) and returns the status after it.
export async function syncNow(host, { tries = 3 } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await host.eval(async () => {
      const api = window.app.plugins.plugins['orbit-sync']?.api;
      if (!api) return { state: 'missing' };
      try { await api.syncNow(); } catch (error) { return { ...api.status(), thrown: String(error?.message || error) }; }
      return api.status();
    });
    if (last && ['synced', 'idle'].includes(last.state) && !last.thrown) return last;
    await sleep(1500);
  }
  return last;
}
// Waits until Orbit Sync reports a finished cycle (startup cycle).
export async function waitSynced(host, timeout = 60000) {
  return host.waitFor(() => { const s = window.app.plugins.plugins['orbit-sync']?.api?.status(); return s && s.state === 'synced' ? s : null; }, [], { timeout, label: 'Orbit Sync synced' });
}
export async function pauseSync(host) { return host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return window.app.plugins.plugins['orbit-sync'].api.status().state; }); }
export async function resumeSync(host) { return host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.resume(); return window.app.plugins.plugins['orbit-sync'].api.status().state; }); }

// Writes a note through the vault API (fires the same vault events as an editor save).
export async function writeNote(host, rel, content) {
  return host.eval(async (rel, content) => {
    const vault = window.app.vault, file = vault.getAbstractFileByPath(rel);
    if (file) await vault.modify(file, content);
    else { const dir = rel.split('/').slice(0, -1).join('/'); if (dir && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir).catch(() => {}); await vault.create(rel, content); }
    return true;
  }, rel, content);
}
export async function readNote(host, rel) {
  return host.eval(async rel => { const f = window.app.vault.getAbstractFileByPath(rel); return f ? window.app.vault.read(f) : null; }, rel);
}
// Opens a note in the main area and puts the cursor on the line after the first line matching `after` (or at the end).
export async function openAndPlaceCursor(host, rel, after) {
  return host.eval(async (rel, after) => {
    const file = window.app.vault.getAbstractFileByPath(rel); if (!file) return false;
    const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(file, { active: true });
    await new Promise(r => setTimeout(r, 300));
    const editor = leaf.view.editor; if (!editor) return false;
    const lines = editor.getValue().split('\n'); let line = lines.length - 1;
    if (after) { const i = lines.findIndex(l => l.includes(after)); if (i >= 0) line = i; }
    editor.focus(); editor.setCursor({ line, ch: editor.getLine(line).length });
    return { line, text: editor.getLine(line) };
  }, rel, after);
}
// Notify's public agent request: { actor, feed, activity: [...], todo: [...] }.
export async function notifyList(host) {
  return host.eval(async () => { const api = window.app.plugins.plugins['orbit-notify']?.api; if (!api) return null; try { return await api.request({ operation: 'notify.list' }); } catch (error) { return { error: String(error?.message || error) }; } });
}
export async function notifyRefresh(host) {
  return host.eval(async () => { const api = window.app.plugins.plugins['orbit-notify']?.api; try { await api?.refresh(); } catch {} return true; });
}
export async function banners(host) { return host.eval(() => (window.__e2eBanners || []).slice()); }
// Opens Notify's inbox in the right sidebar and returns its visible text.
export async function openInbox(host) {
  return host.eval(async () => { const api = window.app.plugins.plugins['orbit-notify']?.api; if (!api) return null; const view = await api.open(); await new Promise(r => setTimeout(r, 800));
    const el = view?.containerEl || document.querySelector('.workspace-leaf-content[data-type="orbit-notify-inbox"]'); return el ? el.innerText.slice(0, 4000) : null; });
}
export async function runCommand(host, id) {
  return host.eval(id => window.app.commands.executeCommandById(id), id);
}
export async function commandIds(host, prefix) {
  return host.eval(prefix => Object.keys(window.app.commands.commands).filter(id => id.startsWith(prefix)), prefix);
}
// Clicks the first visible element that matches `selector` the way a person does: the pointer moves to its center and
// holds the button down there for 100 ms (DevTools input events, so the page gets pointerdown, mousedown, mouseup and
// click on whatever is on top at that point, frames run in between, and plugins see input). Returns false when nothing
// visible matches.
export async function clickElement(host, selector) {
  const point = await host.eval(selector => {
    const node = [...document.querySelectorAll(selector)].find(item => item.getClientRects().length > 0);
    if (!node) return null;
    node.scrollIntoView({ block: 'nearest' });
    const box = node.getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }, selector);
  if (!point) return false;
  const send = type => host.cdp.send('Input.dispatchMouseEvent', { type, ...point, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  await send('mouseMoved'); await send('mousePressed'); await sleep(100); await send('mouseReleased');
  return true;
}
// Commit log of a device's clone: [{ sha, author, email, subject, body }].
export async function log(device, range = 'HEAD', max = 50) {
  const out = await git(device, ['log', `--max-count=${max}`, '--format=%H%x1f%an%x1f%ae%x1f%s%x1f%b%x1e', range]);
  return out.split('\x1e').map(s => s.trim()).filter(Boolean).map(s => { const [sha, author, email, subject, body] = s.split('\x1f'); return { sha, author, email, subject, body: body || '' }; });
}
export const hasMarkers = text => /^(<{7}|={7}|>{7})( |$)/m.test(text || '');

// Writes files straight to a device's clone and commits them with Git while Orbit Sync is paused, dated `ageMs` in the
// past (author and committer date), then resumes. A commit older than STALE_MS is a finished change on arrival, so
// receivers notify at once instead of holding it (brief §2.2). Orbit Sync pushes it with its next cycle.
export async function commitOld(host, device, files, message, ageMs) {
  await host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return true; });
  for (const [rel, content] of Object.entries(files)) { const file = diskPath(device, rel); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, content); }
  const date = new Date(Date.now() - ageMs).toISOString();
  await git(device, ['add', '--', ...Object.keys(files)]);
  await git(device, ['commit', '-q', '-m', message, '--', ...Object.keys(files)], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  await host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.resume(); return true; });
  return date;
}

// Installs the build of this checkout (env.nextBuild, present when the run started with --from) into a device's vault
// the way a maintainer installs a build in the team vault: Orbit Sync paused, the three build files of every plugin
// copied, the plugin list and the ignore rules extended for plugins the older build did not have, one commit by the
// device's login, then the sync resumed, which pushes it. Other devices receive the build through Orbit Sync.
// Returns { commit, plugins, added } (added: plugin ids the older build did not have).
export async function installNextBuild(host, device, env) {
  if (!env.nextBuild) throw new Blocked('this run has no newer build to install (start it with --from <ref>)');
  const { cp } = await import('node:fs/promises');
  await host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return true; });
  const added = env.nextPlugins.filter(id => !env.plugins.includes(id));
  for (const id of env.nextPlugins) {
    const target = diskPath(device, `.obsidian/plugins/${id}`);
    await mkdir(target, { recursive: true });
    for (const name of ['main.js', 'manifest.json', 'styles.css']) await cp(path.join(env.nextBuild, id, name), path.join(target, name));
  }
  await writeFile(diskPath(device, '.obsidian/community-plugins.json'), JSON.stringify(env.nextPlugins, null, 2) + '\n');
  if (added.length) {
    const ignore = await readDisk(device, '.gitignore') || '';
    const marker = '.obsidian/plugins/*/*';
    const lines = added.map(id => `!.obsidian/plugins/${id}/`).filter(line => !ignore.includes(line));
    if (lines.length) await writeFile(diskPath(device, '.gitignore'), ignore.includes(marker) ? ignore.replace(marker, `${lines.join('\n')}\n${marker}`) : `${ignore}${lines.join('\n')}\n`);
  }
  await git(device, ['add', '--', '.obsidian/plugins', '.obsidian/community-plugins.json', '.gitignore']);
  await git(device, ['commit', '-q', '-m', 'feat(obsidian): install the next Orbit Collab build']);
  const commit = (await git(device, ['rev-parse', 'HEAD'])).trim();
  await host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.resume(); return true; });
  return { commit, plugins: env.nextPlugins, added };
}
// Turns every listed plugin off and on again on a device (what "reload the plugins" means after an install), Identity
// first, and enables plugins that the device did not run before. Returns the ids that are loaded afterwards.
export async function reloadPlugins(host, ids) {
  return host.eval(async ids => {
    const plugins = window.app.plugins;
    for (const id of ids) { if (plugins.plugins[id]) await plugins.disablePlugin(id); }
    await plugins.loadManifests?.();
    for (const id of ids) { try { await plugins.enablePluginAndSave(id); } catch { /* Reported by the caller's check. */ } }
    await new Promise(resolve => setTimeout(resolve, 1500));
    return ids.filter(id => Boolean(plugins.plugins[id]));
  }, ids);
}
// The suite build a device runs, as Identity reports it (for example "0.0.9+2026.11.11-dev.5").
export async function buildOf(host) {
  return host.eval(() => { try { return window.app.plugins.plugins['orbit-identity']?.api?.build || null; } catch { return null; } });
}
