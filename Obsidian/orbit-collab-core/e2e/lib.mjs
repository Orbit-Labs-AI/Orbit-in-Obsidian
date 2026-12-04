import { readFile, writeFile, mkdir, access, cp } from 'node:fs/promises';
import path from 'node:path';
import { git as gitRaw, BUILD_FILES } from './env.mjs';
import { scopedSleep } from './scope.mjs';

export const sleep = scopedSleep;
export class Blocked extends Error {}
export const POLL_TRIES = 20;
export const POLL_WAIT_MS = 1000;
export const DIAGNOSTICS_RING_FALLBACK = 500;
export const PANES_AT_IDLE_WAIT_MS = 45000;

export function diskPath(device, rel) { return path.join(device.vault, ...rel.split('/')); }
export async function readDisk(device, rel) { try { return await readFile(diskPath(device, rel), 'utf8'); } catch { return null; } }
export async function exists(device, rel) { try { await access(diskPath(device, rel)); return true; } catch { return false; } }
export const git = (device, args, extraEnv = {}) => gitRaw(device.vault, args, device.home, extraEnv);

export async function actor(host) {
  return host.eval(() => { const api = window.app.plugins.plugins['orbit-identity']?.api; try { return api?.getActor?.() || null; } catch { return null; } });
}
export async function syncStatus(host) {
  return host.eval(() => { const api = window.app.plugins.plugins['orbit-sync']?.api; return api ? api.status() : null; });
}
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
export async function waitSynced(host, timeout = 60000) {
  return host.waitFor(() => { const s = window.app.plugins.plugins['orbit-sync']?.api?.status(); return s && s.state === 'synced' ? s : null; }, [], { timeout, label: 'Orbit Sync synced' });
}
export async function pauseSync(host) { return host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return window.app.plugins.plugins['orbit-sync'].api.status().state; }); }
export async function resumeSync(host) { return host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.resume(); return window.app.plugins.plugins['orbit-sync'].api.status().state; }); }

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
export async function notifyList(host) {
  return host.eval(async () => { const api = window.app.plugins.plugins['orbit-notify']?.api; if (!api) return null; try { return await api.request({ operation: 'notify.list' }); } catch (error) { return { error: String(error?.message || error) }; } });
}
export async function notifyRefresh(host) {
  return host.eval(async () => { const api = window.app.plugins.plugins['orbit-notify']?.api; try { await api?.refresh(); } catch {} return true; });
}
export async function banners(host) { return host.eval(() => (window.__e2eBanners || []).slice()); }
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
export async function clickElement(host, selector) {
  const point = await host.eval(selector => {
    const node = [...document.querySelectorAll(selector)].find(item => item.getClientRects().length > 0);
    if (!node) return null;
    node.scrollIntoView({ block: 'nearest' });
    const box = node.getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }, selector);
  if (!point) return false;
  return clickPoint(host, point, { holdMs: 100 });
}
export async function clickPoint(host, point, { holdMs = 0 } = {}) {
  const send = type => host.cdp.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  await send('mouseMoved'); await send('mousePressed');
  if (holdMs) await sleep(holdMs);
  await send('mouseReleased');
  return true;
}
export async function pollUntil(test, { tries = POLL_TRIES, waitMs = POLL_WAIT_MS } = {}) {
  for (let attempt = 0; attempt < tries; attempt++) {
    let value = null;
    try { value = await test(); } catch (error) { if (error?.name === 'Aborted') throw error; value = null; }
    if (value) return value;
    if (attempt < tries - 1) await sleep(waitMs);
  }
  return null;
}
export async function waitForPanes(host, types, timeoutMs = PANES_AT_IDLE_WAIT_MS) {
  return host.waitFor(types => types.every(type => window.app.workspace.getLeavesOfType(type).length > 0), [types],
    { timeout: timeoutMs, label: `the panes ${types.join(', ')} (a new device opens them at idle)` }).then(() => true, () => false);
}
export async function liftAccessRules(host, paths) {
  return host.eval(async paths => {
    const access = window.app.plugins.plugins['orbit-identity']?.api?.access;
    if (!access) return false;
    for (const path of paths) await access.remove(path).catch(() => null);
    return access.setEnforce(false).then(() => true, () => false);
  }, paths);
}
export async function pluginRequest(host, plugin, body) {
  return host.eval(async (plugin, body) => {
    try { return { ok: true, value: await window.app.plugins.plugins[plugin].api.request(body) }; }
    catch (error) { return { ok: false, error: String(error?.message || error) }; }
  }, plugin, body);
}
export async function afterFrames(host, count = 2) {
  return host.eval(count => new Promise(resolve => { const next = left => (left ? requestAnimationFrame(() => next(left - 1)) : resolve(true)); next(count); }), count);
}
export async function log(device, range = 'HEAD', max = 50) {
  const out = await git(device, ['log', `--max-count=${max}`, '--format=%H%x1f%an%x1f%ae%x1f%s%x1f%b%x1e', range]);
  return out.split('\x1e').map(s => s.trim()).filter(Boolean).map(s => { const [sha, author, email, subject, body] = s.split('\x1f'); return { sha, author, email, subject, body: body || '' }; });
}
export const hasMarkers = text => /^(<{7}|={7}|>{7})( |$)/m.test(text || '');

export async function commitOld(host, device, files, message, ageMs) {
  await host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return true; });
  try {
    for (const [rel, content] of Object.entries(files)) { const file = diskPath(device, rel); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, content); }
    const date = new Date(Date.now() - ageMs).toISOString();
    await git(device, ['add', '--', ...Object.keys(files)]);
    await git(device, ['commit', '-q', '-m', message, '--', ...Object.keys(files)], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    return date;
  } finally {
    await host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.resume(); return true; });
  }
}

export async function installNextBuild(host, device, env) {
  if (!env.nextBuild) throw new Blocked('this run has no newer build to install (start it with --from <ref>)');
  await host.eval(async () => { await window.app.plugins.plugins['orbit-sync'].api.pause(0); return true; });
  const added = env.nextPlugins.filter(id => !env.plugins.includes(id));
  for (const id of env.nextPlugins) {
    const target = diskPath(device, `.obsidian/plugins/${id}`);
    await mkdir(target, { recursive: true });
    for (const name of BUILD_FILES) await cp(path.join(env.nextBuild, id, name), path.join(target, name));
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
export async function reloadPlugins(host, ids) {
  await host.waitForPluginLoads(ids);
  return host.eval(async ids => {
    const plugins = window.app.plugins, reload = ids.filter(id => plugins.plugins[id] || plugins.loadingPluginId !== id);
    for (const id of reload) { if (plugins.plugins[id]) await plugins.disablePlugin(id); }
    await plugins.loadManifests?.();
    for (const id of reload) { try { await plugins.enablePluginAndSave(id); } catch {} }
    await new Promise(resolve => setTimeout(resolve, 1500));
    return ids.filter(id => Boolean(plugins.plugins[id]));
  }, ids);
}
export async function buildOf(host) {
  return host.eval(() => { try { return window.app.plugins.plugins['orbit-identity']?.api?.build || null; } catch { return null; } });
}
