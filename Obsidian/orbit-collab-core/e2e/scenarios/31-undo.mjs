import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readDisk, syncNow, sleep, writeNote, git, pauseSync } from '../lib.mjs';

const DIR = '产品与研发/撤销测试';
const FIRST = '第一行内容。', SECOND = '第二段，用来对照。', BOB = 'bob 补充。';
const OTHER = `${DIR}/对照.md`;
const FRONT = '---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n';
const noteText = () => `${FRONT}${FIRST}\n\n${SECOND}\n`;
const largeText = () => `${FRONT}${FIRST}\n\n${Array.from({ length: 4000 }, (_, i) => `- 第 ${i} 行：团队在这里记录进度、问题和下一步计划，line ${i} keeps notes on progress, issues and the next step.`).join('\n')}\n\n${SECOND}\n`;
const DIAGNOSIS = (process.env.ORBIT_E2E_UNDO_PASSES || '').split(',').filter(Boolean);
const ONLY = (process.env.ORBIT_E2E_UNDO_ONLY || '').split(',').filter(Boolean);
const OBSERVE_MS = DIAGNOSIS.length ? 10000 : 6000;

function install() {
  const app = window.app;
  const U = window.__undo || (window.__undo = { writes: [], keys: [], idc: [], long: [], marker: '', t0: 0, undo: [] });
  U.view = rel => app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).find(view => view?.file?.path === rel) || null;
  U.has = text => typeof text === 'string' && Boolean(U.marker) && text.includes(U.marker);
  U.snap = rel => {
    const view = U.view(rel);
    if (!view) return { open: false };
    let viewData = null; try { viewData = view.getViewData(); } catch {}
    return { open: true, mode: view.getMode(), editor: U.has(view.editor?.getValue?.()), data: U.has(view.data), viewData: U.has(viewData), lastSaved: U.has(view.lastSavedData), dirty: Boolean(view.dirty) };
  };
  if (U.wrapped) return true;
  U.wrapped = true;
  const relevant = p => typeof p === 'string' && p.includes('撤销测试');
  const asText = d => { try { if (typeof d === 'string') return d; if (d instanceof ArrayBuffer || ArrayBuffer.isView(d)) return new TextDecoder().decode(d); return String(d ?? ''); } catch { return ''; } };
  U.frames = stack => String(stack || '').split('\n').slice(1).map(line => line.trim()).filter(line => !line.includes('__undoWrap')).slice(0, 16);
  U.rec = (fn, p, d, stack) => { if (!relevant(p)) return; const s = asText(d); U.writes.push({ at: Date.now(), fn, path: String(p), head: s.slice(0, 80), marker: U.has(s), stack: U.frames(stack) }); };
  const wrap = (obj, name, label, pathOf, dataOf) => {
    const orig = obj && obj[name];
    if (typeof orig !== 'function') return;
    const wrapper = obj[name] = function __undoWrap(...args) { try { U.rec(label, pathOf(args), dataOf(args), new Error().stack); } catch {} return orig.apply(this, args); };
    U.undo.push(() => { if (obj[name] === wrapper) obj[name] = orig; });
  };
  const wrapProcess = (obj, label, pathOf) => {
    const orig = obj && obj.process;
    if (typeof orig !== 'function') return;
    const wrapper = obj.process = function __undoWrap(target, fn, options) { const stack = new Error().stack; return orig.call(this, target, data => { const out = fn(data); try { U.rec(label, pathOf(target), out, stack); } catch {} return out; }, options); };
    U.undo.push(() => { if (obj.process === wrapper) obj.process = orig; });
  };
  const vault = app.vault, adapter = vault.adapter;
  wrap(vault, 'modify', 'vault.modify', a => a[0]?.path, a => a[1]);
  wrapProcess(vault, 'vault.process', file => file?.path);
  wrap(adapter, 'write', 'adapter.write', a => a[0], a => a[1]);
  wrap(adapter, 'writeBinary', 'adapter.writeBinary', a => a[0], a => a[1]);
  wrapProcess(adapter, 'adapter.process', p => p);
  wrap(app.fileManager, 'processFrontMatter', 'fileManager.processFrontMatter', a => a[0]?.path, () => '(front matter)');
  for (const name of ['fs', 'original-fs']) {
    let fs = null; try { fs = require(name); } catch { continue; }
    if (fs.__undoWrapped) continue;
    fs.__undoWrapped = true;
    U.undo.push(() => { delete fs.__undoWrapped; });
    wrap(fs.promises, 'writeFile', `${name}.promises.writeFile`, a => String(a[0]), a => a[1]);
    wrap(fs.promises, 'rename', `${name}.promises.rename`, a => String(a[1]), a => `(rename from ${a[0]})`);
    wrap(fs, 'writeFileSync', `${name}.writeFileSync`, a => String(a[0]), a => a[1]);
    wrap(fs, 'writeFile', `${name}.writeFile`, a => String(a[0]), a => a[1]);
    wrap(fs, 'renameSync', `${name}.renameSync`, a => String(a[1]), a => `(rename from ${a[0]})`);
  }
  const onKey = event => { if (event.key === 'F8') U.keys.push({ at: Date.now(), key: event.key }); };
  window.addEventListener('keydown', onKey, true);
  U.undo.push(() => window.removeEventListener('keydown', onKey, true));
  try { const observer = new PerformanceObserver(list => { for (const entry of list.getEntries()) U.long.push({ at: Math.round(performance.timeOrigin + entry.startTime), ms: Math.round(entry.duration) }); }); observer.observe({ type: 'longtask' }); U.undo.push(() => observer.disconnect()); } catch {}
  return true;
}
function tapView(rel) {
  const U = window.__undo, view = U.view(rel);
  if (!view) return false;
  let proto = Object.getPrototypeOf(view);
  while (proto && !Object.prototype.hasOwnProperty.call(proto, 'writeData')) proto = Object.getPrototypeOf(proto);
  if (proto && !proto.writeData.__undoWrapped) {
    const orig = proto.writeData;
    const wrapper = function __undoWrap(file, data, previous) { try { U.rec('TextFileView.writeData', file?.path, data, new Error().stack); } catch {} return orig.call(this, file, data, previous); };
    wrapper.__undoWrapped = true; proto.writeData = wrapper;
    U.undo.push(() => { if (proto.writeData === wrapper) proto.writeData = orig; });
  }
  if (!view.__undoIdc) {
    view.__undoIdc = true;
    const orig = view.onInternalDataChange;
    view.onInternalDataChange = function () { U.idc.push(Date.now()); return orig.apply(this, arguments); };
    U.undo.push(() => { if (Object.getPrototypeOf(view).onInternalDataChange === orig) delete view.onInternalDataChange; else view.onInternalDataChange = orig; delete view.__undoIdc; });
  }
  return true;
}
function tapSync() {
  const U = window.__undo, engine = window.app.plugins.plugins['orbit-sync']?.engine;
  if (!engine || engine.__undoTapped) return Boolean(engine);
  engine.__undoTapped = true;
  U.undo.push(() => { delete engine.__undoTapped; });
  const log = what => U.writes.push({ at: Date.now(), fn: 'sync', path: '', head: what, marker: false, stack: [] });
  const run = engine.git.run;
  U.undo.push(() => { engine.git.run = run; });
  engine.git.run = function (args, options) { if (['merge', 'commit', 'checkout', 'reset', 'restore', 'stash'].includes(args?.[0])) log(`git ${args.slice(0, 3).join(' ')}`); return run.call(this, args, options); };
  for (const name of ['saveEditors', 'editors']) {
    const hook = engine.hooks[name];
    if (typeof hook === 'function') { engine.hooks[name] = function (...args) { log(`hooks.${name}`); return hook.apply(this, args); }; U.undo.push(() => { engine.hooks[name] = hook; }); }
  }
  return true;
}
export function uninstall() {
  const U = window.__undo;
  if (!U) return false;
  for (const restore of (U.undo || []).splice(0).reverse()) {
    try { restore(); } catch (error) { console.warn('undo instruments', error); }
  }
  delete window.__undo;
  return true;
}
function writer(entry) {
  const top = entry.stack.slice(0, 4).map(line => line.replace(/^at /, '').replace(/app:\/\/obsidian\.md\//, '').replace(/\s+/g, ' ')).join(' < ');
  const caller = entry.stack.find(line => !/app:\/\/obsidian\.md\/app\.js|node:internal/.test(line));
  return `${!caller ? 'obsidian' : /plugin:[\w-]+/.exec(caller)?.[0] || (/<anonymous>/.test(caller) ? 'scenario hook' : 'other')} [${top}]`;
}

export default {
  name: 'undo', fixture: 'teamhub', devices: ['maint', 'bob1'], timeout: 45 * 60000,
  title: 'Undo: text typed and undone stays gone through a wait, a mode switch, a sync cycle and a pull; Orbit Sync\'s editor merge keeps an undo',
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1, device = ctx.device('maint');
    ctx.defer(() => Promise.all([maint, bob].map(host => host.eval(uninstall))));
    ctx.defer(() => maint.eval(async () => { const api = window.app.plugins.plugins['orbit-sync']?.api; if (api?.status().state === 'paused') await api.resume(); return true; }));
    const all = [...ctx.env.plugins], report = { obsidian: null, cases: [] };
    report.obsidian = await maint.eval(() => { try { return require('electron').ipcRenderer.sendSync('version'); } catch { return navigator.userAgent; } });
    await maint.eval(install);
    await writeNote(maint, OTHER, `${SECOND}\n`);
    await syncNow(maint); await syncNow(bob);

    let count = 0;
    const again = async step => { for (let i = 0; ; i++) { try { return await step(); } catch (error) { if (i >= 2 || !/Promise was collected|context/i.test(error.message)) throw error; await sleep(700); } } };
    const runCase = async (pass, variant, steps) => {
      if (ONLY.length && !ONLY.includes(variant)) return null;
      const rel = `${DIR}/${pass}-${variant}.md`, marker = `ZQ${String(++count).padStart(3, '0')}x`;
      await again(() => maint.eval(() => { for (const leaf of window.app.workspace.getLeavesOfType('markdown')) leaf.detach(); return true; }));
      await sleep(300);
      await again(() => writeNote(maint, rel, steps.content ? steps.content() : noteText()));
      await maint.waitFor(rel => { const f = window.app.vault.getAbstractFileByPath(rel); return f && window.app.metadataCache.getFileCache(f)?.frontmatter ? true : null; }, [rel], { timeout: 8000, label: 'front matter' }).catch(() => null);
      if (await again(() => maint.eval(() => Boolean(window.app.plugins.plugins['orbit-sync']?.api)))) await again(() => syncNow(maint));
      if (steps.prepare) await steps.prepare(rel);
      await again(() => maint.eval(async (rel, first) => {
        const app = window.app, leaf = app.workspace.getLeaf(false);
        await leaf.openFile(app.vault.getAbstractFileByPath(rel), { active: true, state: { mode: 'source', source: false } });
        const editor = leaf.view.editor, line = editor.getValue().split('\n').indexOf(first);
        editor.focus(); editor.setCursor({ line, ch: editor.getLine(line).length });
        return line;
      }, rel, FIRST));
      await again(() => maint.eval(tapView, rel));
      await maint.eval(tapSync).catch(() => false);
      await sleep(800);
      const t0 = await maint.eval(marker => { const U = window.__undo; U.marker = marker; U.writes = []; U.keys = []; U.idc = []; U.long = []; U.t0 = Date.now(); return U.t0; }, marker);
      if (!steps.noType) await maint.type(marker);
      const typed = await maint.eval((rel, first) => window.__undo.view(rel)?.editor.getValue().split('\n').find(line => line.startsWith(first)) || null, rel, FIRST);
      const timeline = {};
      await steps.run({ rel, marker, t0, timeline });
      const samples = [], end = Date.now() + OBSERVE_MS;
      while (Date.now() < end) {
        const [page, disk] = await Promise.all([maint.eval(rel => ({ now: Date.now(), ...window.__undo.snap(rel) }), rel), readDisk(device, rel)]);
        const sample = { t: page.now - t0, mode: page.mode || (page.open ? '?' : 'closed'), editor: page.editor, data: page.data, viewData: page.viewData, disk: Boolean(disk?.includes(marker)) };
        const last = samples.at(-1);
        if (!last || ['mode', 'editor', 'data', 'viewData', 'disk'].some(key => last[key] !== sample[key])) samples.push(sample);
        await sleep(250);
      }
      const page = await maint.eval(() => ({ writes: window.__undo.writes, keys: window.__undo.keys, idc: window.__undo.idc, long: window.__undo.long }));
      const writes = page.writes.map(w => ({ t: w.at - t0, fn: w.fn, path: w.path.split('/').pop(), marker: w.marker, head: w.head, writer: w.fn === 'sync' ? '' : writer(w), stack: w.stack }));
      const commits = [];
      for (const sha of (await git(device, ['log', '--format=%H', '--', rel]).catch(() => '')).split('\n').filter(Boolean)) commits.push({ sha: sha.slice(0, 8), marker: (await git(device, ['show', `${sha}:${rel}`]).catch(() => '')).includes(marker) });
      const disk = await readDisk(device, rel), final = samples.at(-1);
      const reappeared = samples.some((s, i) => s.disk && samples.slice(0, i).some(earlier => !earlier.disk));
      const back = Boolean(final.disk || final.editor || final.data || final.viewData || reappeared);
      const bobs = { disk: Boolean(disk?.includes(BOB)), other: Boolean((await readDisk(device, OTHER))?.includes('bob 另一篇的修改')) };
      const result = { pass, variant, rel, marker, typed, timeline, samples, writes, commits, back, bobs,
        keys: page.keys.map(k => k.at - t0), idc: page.idc.map(at => at - t0), long: page.long.map(task => ({ t: task.at - t0, ms: task.ms })) };
      report.cases.push(result);
      const markerWrites = writes.filter(w => w.marker && w.fn !== 'sync');
      ctx.note(`[${pass}] ${variant}: ${back
        ? `BACK, on disk ${samples.find(s => s.disk) ? `from +${samples.find(s => s.disk).t} ms` : 'never'}, at the end editor=${final.editor} data=${final.data} view=${final.viewData} disk=${final.disk}; last write with it: ${markerWrites.length ? `${markerWrites.at(-1).fn} +${markerWrites.at(-1).t} ms by ${markerWrites.at(-1).writer}` : 'none recorded'}; commits with it ${commits.filter(c => c.marker).length}`
        : `gone over ${OBSERVE_MS / 1000} s (${writes.filter(w => w.fn !== 'sync').length} writes)`} | ${JSON.stringify(timeline).slice(0, 260)}`);
      return result;
    };

    const page = step => async ({ rel, timeline }) => { await sleep(450); Object.assign(timeline, await maint.eval(async (rel, other, step) => {
      const app = window.app, U = window.__undo, view = U.view(rel), leaf = view.leaf, file = view.file, out = {};
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      view.editor.undo(); out.undo = Date.now() - U.t0; out.afterUndo = U.snap(rel);
      if (step.save) { await view.save(); out.saved = Date.now() - U.t0; }
      if (step.delay) await wait(step.delay);
      if (step.switch === 'openFile') await leaf.openFile(file, { active: true, state: { mode: 'preview' } });
      else if (step.switch === 'command') { out.command = app.commands.executeCommandById('markdown:toggle-preview'); await wait(0); }
      else if (step.switch === 'other') await leaf.openFile(app.vault.getAbstractFileByPath(other), { active: true });
      if (step.switch) { out.switched = Date.now() - U.t0; out.afterSwitch = U.snap(rel); }
      return out;
    }, rel, OTHER, step)); };
    const busy = async ({ rel, timeline }) => {
      await sleep(450);
      await maint.eval(() => {
        const U = window.__undo;
        if (!U.f8) { U.f8 = true; window.addEventListener('keydown', event => { if (event.key === 'F8') { window.app.commands.executeCommandById('markdown:toggle-preview'); event.preventDefault(); } }, true); }
        return true;
      });
      const undo = maint.eval(rel => { const U = window.__undo; U.view(rel).editor.undo(); U.busy = { undo: Date.now() - U.t0 }; for (const end = Date.now() + 150; Date.now() < end;) {} U.busy.end = Date.now() - U.t0; return true; }, rel);
      await sleep(30);
      const key = { key: 'F8', code: 'F8', windowsVirtualKeyCode: 119, nativeVirtualKeyCode: 100 };
      const sent = maint.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key }, 5000).then(() => maint.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }, 5000)).catch(error => error.message);
      await Promise.all([undo, sent]);
      await sleep(50);
      timeline.busy = await maint.eval(() => window.__undo.busy);
    };
    const undoOnly = rel => maint.eval(rel => { window.__undo.view(rel).editor.undo(); return Date.now() - window.__undo.t0; }, rel);
    const sync = async timeline => { timeline.sync = (await syncNow(maint))?.state; };
    const variants = {
      'wait': { run: page({}) },
      'openFile-save-now': { run: page({ save: true, switch: 'openFile' }) },
      'openFile-now': { run: page({ switch: 'openFile' }) },
      'openFile-60ms': { run: page({ delay: 60, switch: 'openFile' }) },
      'command-now': { run: page({ switch: 'command' }) },
      'command-60ms': { run: page({ delay: 60, switch: 'command' }) },
      'busy-key-30ms': { run: busy },
      'other-note-now': { run: page({ switch: 'other' }) },
      'wait-large': { content: largeText, run: page({}) },
      'sync-before-undo': { run: async ({ rel, t0, timeline }) => { await sleep(100); await sync(timeline); const wait = 450 - (Date.now() - t0); if (wait > 0) await sleep(wait); timeline.undo = await undoOnly(rel); } },
      'sync-between-undo-and-save': { run: async ({ rel, timeline }) => { await sleep(450); timeline.undo = await undoOnly(rel); await sync(timeline); } },
      'sync-after-save': { run: async ({ rel, timeline }) => { await sleep(450); timeline.undo = await undoOnly(rel); await sleep(2500); await sync(timeline); } },
      'openFile-now-then-sync': { run: async input => { await page({ switch: 'openFile' })(input); await sync(input.timeline); } },
      'external-then-undo': { run: async ({ rel, t0, timeline }) => {
        await sleep(100);
        timeline.external = await maint.eval(async (rel, second, added) => {
          const fs = require('fs'), full = require('path').join(window.app.vault.adapter.getBasePath(), ...rel.split('/')), view = window.__undo.view(rel);
          fs.writeFileSync(full, fs.readFileSync(full, 'utf8').replace(second, `${second}${added}`));
          for (const until = Date.now() + 3000; Date.now() < until && !view.editor.getValue().includes(added);) await new Promise(resolve => setTimeout(resolve, 20));
          return { at: Date.now() - window.__undo.t0, inEditor: view.editor.getValue().includes(added) };
        }, rel, SECOND, BOB);
        const wait = 450 - (Date.now() - t0); if (wait > 0) await sleep(wait);
        timeline.undo = await undoOnly(rel);
        timeline.afterUndo = await maint.eval((rel, added) => { const text = window.__undo.view(rel).editor.getValue(); return { typing: window.__undo.has(text), external: text.includes(added) }; }, rel, BOB);
      } },
    };
    const resumeMaint = () => maint.eval(async () => { const api = window.app.plugins.plugins['orbit-sync'].api; await api.resume(); return api.status().state; });
    const prepareBob = async rel => {
      await syncNow(maint); await syncNow(bob);
      const pulledAt = Date.now();
      await bob.waitFor((rel, other) => Boolean(window.app.vault.getAbstractFileByPath(rel) && window.app.vault.getAbstractFileByPath(other)), [rel, OTHER], { timeout: 15000, interval: 50, label: `${rel} in bob1's vault after the pull` });
      ctx.note(`bob1's vault listed the pulled note ${Date.now() - pulledAt} ms after its sync returned`);
      await pauseSync(maint);
      await bob.eval(async (rel, other, second, added) => {
        const app = window.app;
        await app.vault.process(app.vault.getAbstractFileByPath(rel), text => text.replace(second, `${second}${added}`));
        await app.vault.process(app.vault.getAbstractFileByPath(other), text => `${text}bob 另一篇的修改 ${Date.now()}\n`);
        return true;
      }, rel, OTHER, SECOND, BOB);
      await syncNow(bob);
    };
    const pull = moment => ({ prepare: prepareBob, run: async ({ rel, t0, timeline }) => {
      if (moment === 'before-undo') { await sleep(100); timeline.pull = await resumeMaint(); const wait = 450 - (Date.now() - t0); if (wait > 0) await sleep(wait); timeline.undo = await undoOnly(rel); }
      if (moment === 'between') { await sleep(450); timeline.undo = await undoOnly(rel); timeline.pull = await resumeMaint(); }
      if (moment === 'after-save') { await sleep(450); timeline.undo = await undoOnly(rel); await sleep(2500); timeline.pull = await resumeMaint(); }
    } });
    Object.assign(variants, { 'pull-before-undo': pull('before-undo'), 'pull-between-undo-and-save': pull('between'), 'pull-after-save': pull('after-save') });
    const merge = ({ overwritten = false, patched = false }) => ({ noType: true, prepare: prepareBob, run: async ({ rel, marker, timeline }) => {
      if (patched) await maint.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-sync'], original = Object.getPrototypeOf(plugin).editorSession;
        plugin.editorSession = async function (list) {
          const session = await original.call(this, list);
          if (!session) return session;
          const read = session.read;
          session.read = async path => {
            const state = await read(path), view = this.markdownViews().find(v => v.file?.path === path && v.containerEl?.isConnected);
            return state && typeof state.text === 'string' && view && state.seen?.length && view.lastSavedData === state.seen.at(-1) ? { ...state, seen: [] } : state;
          };
          return session;
        };
        return true;
      });
      await maint.eval((rel, marker, first, overwritten) => {
        const U = window.__undo, engine = window.app.plugins.plugins['orbit-sync'].engine, view = U.view(rel), run = engine.git.run;
        engine.git.run = async function (args, options) {
          if (!(args?.[0] === 'merge' && args.includes('--ff-only'))) return run.call(this, args, options);
          engine.git.run = run;
          const editor = view.editor, line = editor.getValue().split('\n').indexOf(first), held = [];
          view.loadFileInternal = (...input) => { held.push(input); return Promise.resolve(); };
          editor.replaceRange(marker, { line, ch: editor.getLine(line).length });
          U.merge = { typed: Date.now() - U.t0 };
          const result = await run.call(this, args, options);
          const fs = require('fs'), full = require('path').join(window.app.vault.adapter.getBasePath(), ...rel.split('/')), pulled = fs.readFileSync(full, 'utf8');
          await view.save();
          U.merge.saved = Date.now() - U.t0;
          if (!overwritten) { editor.undo(); U.merge.undone = Date.now() - U.t0; U.merge.editorAfterUndo = U.has(editor.getValue()); }
          delete view.loadFileInternal;
          for (const input of held) await view.loadFileInternal(...input);
          U.merge.held = held.length;
          if (overwritten) {
            fs.writeFileSync(full, pulled);
            for (const until = Date.now() + 3000; Date.now() < until && editor.getValue() !== pulled.replace(/\r\n/g, '\n');) await new Promise(resolve => setTimeout(resolve, 20));
            U.merge.reloaded = editor.getValue() === pulled.replace(/\r\n/g, '\n');
          }
          return result;
        };
        return true;
      }, rel, marker, FIRST, overwritten);
      timeline.pull = await resumeMaint();
      timeline.merge = await maint.eval(() => window.__undo.merge);
      if (patched) await maint.eval(() => { delete window.app.plugins.plugins['orbit-sync'].editorSession; return true; });
    } });
    Object.assign(variants, { 'merge-undo': merge({}), 'merge-undo-patched': merge({ patched: true }), 'merge-overwritten': merge({ overwritten: true }), 'merge-overwritten-patched': merge({ overwritten: true, patched: true }) });
    variants['merge-typing'] = { noType: true, prepare: prepareBob, run: async ({ rel, marker, timeline }) => {
      await maint.eval((rel, late, first) => {
        const plugin = window.app.plugins.plugins['orbit-sync'], original = Object.getPrototypeOf(plugin).editorSession, U = window.__undo;
        plugin.editorSession = async function (list) {
          const session = await original.call(this, list);
          if (!session) return session;
          const read = session.read;
          let typed = false;
          session.read = async path => {
            const state = await read(path);
            if (path === rel && !typed && typeof state?.text === 'string') {
              typed = true;
              const editor = U.view(rel).editor, line = editor.getValue().split('\n').findIndex(text => text.startsWith(first));
              editor.replaceRange(late, { line, ch: editor.getLine(line).length });
              U.merge = { ...(U.merge || {}), late: Date.now() - U.t0 };
            }
            return state;
          };
          return session;
        };
        return true;
      }, rel, marker.replace('ZQ', 'QZ'), FIRST);
      await maint.eval((rel, marker, first) => {
        const U = window.__undo, engine = window.app.plugins.plugins['orbit-sync'].engine, view = U.view(rel), run = engine.git.run;
        engine.git.run = async function (args, options) {
          if (!(args?.[0] === 'merge' && args.includes('--ff-only'))) return run.call(this, args, options);
          engine.git.run = run;
          const editor = view.editor, line = editor.getValue().split('\n').indexOf(first);
          editor.replaceRange(marker, { line, ch: editor.getLine(line).length });
          U.merge = { typed: Date.now() - U.t0 };
          return run.call(this, args, options);
        };
        return true;
      }, rel, marker, FIRST);
      timeline.pull = await resumeMaint();
      timeline.merge = await maint.eval(() => window.__undo.merge);
      await maint.eval(() => { delete window.app.plugins.plugins['orbit-sync'].editorSession; return true; });
    } };
    const resumed = () => maint.eval(async () => { const api = window.app.plugins.plugins['orbit-sync']?.api; if (api?.status().state === 'paused') await api.resume(); return true; });

    if (!DIAGNOSIS.length) {
      const stays = ['wait', 'command-60ms', 'sync-between-undo-and-save', 'pull-between-undo-and-save'];
      for (const name of stays) {
        const result = await runCase('all', name, variants[name]);
        if (!result) continue;
        ctx.check(`${name}: the undone text stays gone in the editor, the view and on disk`, result.typed?.includes(result.marker) && !result.back, { typed: result.typed, samples: result.samples.slice(0, 4), writes: result.writes.filter(w => w.marker).map(w => `${w.fn} +${w.t} ${w.writer}`) });
        if (name.startsWith('pull')) ctx.check(`${name}: bob's change to the same note and to the other note arrived`, result.bobs.disk && result.bobs.other, result.bobs);
      }
      const undone = await runCase('all', 'merge-undo', variants['merge-undo']);
      if (undone) ctx.check('Orbit Sync\'s editor merge: an undo right after Obsidian\'s save stays undone, and bob\'s change stays', !undone.back && undone.bobs.disk,
        { merge: undone.timeline.merge, writes: undone.writes.filter(w => w.marker).map(w => `${w.fn} +${w.t} ${w.writer}`), bobs: undone.bobs });
      const kept = await runCase('all', 'merge-overwritten', variants['merge-overwritten']);
      if (kept) ctx.check('Orbit Sync\'s editor merge: typing whose save Git\'s write overwrote comes back, with bob\'s change', kept.samples.at(-1).disk && kept.samples.at(-1).editor && kept.bobs.disk, { merge: kept.timeline.merge, bobs: kept.bobs });
      const typing = await runCase('all', 'merge-typing', variants['merge-typing']);
      if (typing) {
        const late = typing.marker.replace('ZQ', 'QZ'), disk = (await readDisk(device, typing.rel)) || '';
        const editor = (await maint.eval(rel => window.__undo.view(rel)?.editor?.getValue() ?? null, typing.rel)) || '';
        ctx.check('Orbit Sync\'s editor merge: text typed while the merge ran survives in the editor and on disk, with bob\'s change', [typing.marker, late, BOB].every(text => disk.includes(text) && editor.includes(text)),
          { merge: typing.timeline.merge, line: editor.split('\n').find(text => text.startsWith(FIRST)), bobs: typing.bobs });
      }
      await resumed();
      return;
    }

    const diagnose = ['wait', 'openFile-save-now', 'openFile-now', 'openFile-60ms', 'command-now', 'command-60ms', 'busy-key-30ms', 'other-note-now', 'wait-large', 'external-then-undo'];
    if (DIAGNOSIS.includes('all')) {
      for (const name of [...diagnose, 'sync-before-undo', 'sync-between-undo-and-save', 'sync-after-save', 'openFile-now-then-sync', 'pull-before-undo', 'pull-between-undo-and-save', 'pull-after-save']) await runCase('all', name, variants[name]);
      await resumed();
    }
    if (DIAGNOSIS.includes('d1')) {
      for (const name of ['merge-undo', 'merge-undo-patched', 'merge-overwritten', 'merge-overwritten-patched']) await runCase('all', name, variants[name]);
      await resumed();
    }
    const setPlugins = wanted => maint.eval(async (wanted, all) => {
      const plugins = window.app.plugins, errors = {};
      for (const id of all.filter(id => !wanted.includes(id) && plugins.plugins[id]).sort((a, b) => (a === 'orbit-identity') - (b === 'orbit-identity'))) { try { await plugins.disablePlugin(id); } catch (error) { errors[id] = String(error?.message || error); } }
      for (const id of wanted) if (!plugins.plugins[id]) { try { await plugins.enablePlugin(id); } catch (error) { errors[id] = String(error?.message || error); } }
      await new Promise(resolve => setTimeout(resolve, 2000));
      return { loaded: all.filter(id => plugins.plugins[id]), errors };
    }, wanted, all);
    if (DIAGNOSIS.includes('none')) {
      ctx.note(`pass none: ${JSON.stringify(await setPlugins([]))}`);
      for (const name of diagnose) await runCase('none', name, variants[name]);
    }
    for (const id of DIAGNOSIS.includes('single') ? all : []) {
      const state = await setPlugins([id]);
      ctx.note(`pass only-${id}: ${JSON.stringify(state)}`);
      for (const name of ['openFile-save-now', 'openFile-60ms', 'wait']) await runCase(`only-${id}`, name, variants[name]);
      if (id === 'orbit-sync' && state.loaded.includes(id)) {
        await syncNow(maint);
        for (const name of ['sync-between-undo-and-save', 'openFile-now-then-sync']) await runCase(`only-${id}`, name, variants[name]);
      }
    }
    if (DIAGNOSIS.some(pass => ['none', 'single'].includes(pass))) await setPlugins(all);
    await writeFile(path.join(ctx.results, 'undo-diagnostics.json'), JSON.stringify(report, null, 2) + '\n');
    ctx.note(`details: ${path.join(ctx.results, 'undo-diagnostics.json')}`);
    for (const result of report.cases) {
      if (result.variant === 'merge-undo-patched') ctx.check('with the proposed fix, an undo right after Obsidian\'s save stays undone, and bob\'s change stays', !result.back && result.bobs.disk, result.timeline.merge);
      else if (result.variant.startsWith('merge-overwritten')) ctx.check(`${result.variant}: typing whose save Git's write overwrote comes back, with bob's change`, result.samples.at(-1).disk && result.bobs.disk, result.timeline.merge);
      else if (!/-now$|busy-key|^merge-undo$|-now-then-sync$|^external-then-undo$|^pull-before-undo$/.test(result.variant)) ctx.check(`[${result.pass}] ${result.variant}: the undone text stays gone`, result.typed?.includes(result.marker) && !result.back, result.samples.slice(0, 4));
    }
  },
};
