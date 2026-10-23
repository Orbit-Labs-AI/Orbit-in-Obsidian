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
