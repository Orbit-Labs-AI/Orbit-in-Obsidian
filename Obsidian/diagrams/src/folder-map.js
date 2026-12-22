'use strict';

const { Component, MarkdownRenderChild, MarkdownRenderer, Notice } = require('obsidian');
const { C } = require('./plugin');
const { agentFolderOf, isNeverMappedPath } = require('../../orbit-core/collab/vault-paths');
const { fencedBlocks } = require('../../orbit-core/markdown/fences');

let order = null;
const collator = () => (order ||= new Intl.Collator('zh-CN', { numeric: true }));
const mapLabel = (name) => String(name).replace(/"/g, "'").replace(/</g, '‹').replace(/>/g, '›').replace(/[\r\n]+/g, ' ');
const firstLine = (err) => String(err?.message || err).split('\n')[0];
const mappable = (f) => Boolean(f) && !f.name.startsWith('.') && !(f.parent?.isRoot?.() && isNeverMappedPath(f.name)) && !f.path.split('/').some((p) => p.startsWith('.'));

function scanMapSource(src, strict, vault) {
  const opts = { root: '', depth: Infinity, agent: 'top' };
  let rootFolder = null, noneLine = 0;
  const fail = (n, msg) => { if (strict) throw new Error(`L${n}: ${msg}`); };
  String(src ?? '').split(/\r?\n/).forEach((raw, idx) => {
    const n = idx + 1, line = raw.trim();
    if (!line || line[0] === '#' || line.startsWith('%%')) return;
    const m = /^([a-z]+)\s*:\s*(.*?)\s*$/i.exec(line);
    if (!m) return fail(n, 'bad key');
    const key = m[1].toLowerCase(), val = m[2];
    if (key === 'root') {
      const p = val.replace(/^\/+|\/+$/g, '');
      if (isNeverMappedPath(p)) fail(n, `"${p}" never mapped`);
      if (strict && p && vault) {
        const target = vault.get(p);
        if (!target || !Array.isArray(target.children)) fail(n, `"${p}" not found`);
        if (isNeverMappedPath(target.path)) fail(n, `"${p}" never mapped`);
        rootFolder = target;
      }
      opts.root = p;
    } else if (key === 'depth') {
      const all = /^all$/i.test(val);
      if (!all && (!/^\d+$/.test(val) || +val < 1 || +val > 20)) fail(n, 'depth');
      opts.depth = all ? Infinity : Math.max(1, Math.min(20, +val || 1));
    } else if (key === 'agent') {
      if (!/^(top|none|all)$/i.test(val)) return fail(n, 'agent');
      opts.agent = val.toLowerCase();
      if (opts.agent === 'none') noneLine = n;
    } else fail(n, 'unknown');
  });
  if (rootFolder && noneLine && agentFolderOf(rootFolder.path) !== null) fail(noneLine, 'agent: none');
  return opts;
}

const parseFolderMap = (src) => scanMapSource(src, false, null);
const validateFolderMapSource = (src, vault) => scanMapSource(src, true, vault);

function folderByName(root, path) {
  let folder = root;
  for (const part of String(path || '').split('/').filter(Boolean)) {
    const next = (folder?.children || []).find((c) => Array.isArray(c.children) && c.name.toLowerCase() === part.toLowerCase());
    if (!next) return null;
    folder = next;
  }
  return folder === root ? null : folder;
}

function vaultLookup(vault) {
  const root = vault.getRoot?.();
  return { root, name: vault.getName?.(), get: (path) => vault.getAbstractFileByPath(path) ?? folderByName(root, path) };
}

function folderMapText(vault, opts, split, labels) {
  const lines = ['flowchart LR'];
  const edges = [];
  const kinds = [];
  const ids = new Map();
  let seq = 0;

  const idOf = (folder) => {
    if (!ids.has(folder.path)) ids.set(folder.path, `f${seq++}`);
    return ids.get(folder.path);
  };
  const ask = (m, a) => { try { return split?.[m]?.(a) ?? null; } catch { return null; } };
  const isAgent = (folder) => {
    const section = split && ask('sectionOf', folder.path);
    return section === 'agent' ? true : section === 'human' ? false : agentFolderOf(folder.path) !== null;
  };
  const cmp = collator();
  const subs = (folder) => (folder.children || [])
    .filter((c) => Array.isArray(c.children) && mappable(c))
    .sort((a, b) => cmp.compare(a.name, b.name));

  const draw = (folder, level, indent, agent, limit) => {
    const node = idOf(folder);
    lines.push(`${indent}${node}["${mapLabel(folder.name)}"]`);
    if (ask('kindOf', folder.path)) kinds.push(node);
    if (level >= limit) return;
    for (const child of subs(folder)) {
      if (agent || !isAgent(child)) {
        draw(child, level + 1, indent, agent, limit);
        edges.push(`  ${node} --> ${idOf(child)}`);
      }
    }
  };

  const top = vault.root;
  const start = opts.root ? vault.get(opts.root) : top;
  if (!start || !Array.isArray(start.children) || (start !== top && isNeverMappedPath(start.path))) {
    return `flowchart LR\n  f0["${mapLabel(opts.root || vault.name)} ?"]`;
  }

  const rootNode = idOf(start);
  lines.push(`  ${rootNode}["${mapLabel(start === top ? vault.name : start.name)}"]`);
  const panes = start === top ? ask('paneFolders') : null;
  const pick = (paths) => (paths || []).map((p) => vault.get(p)).filter((f) => f && mappable(f));
  const groups = panes
    ? [
      { label: labels.upper, folders: pick(panes.upper) },
      { label: labels.middle, folders: pick(panes.middle) },
      ...(opts.agent !== 'none' ? [{ label: labels.agent, folders: pick(panes.agent), agent: true }] : []),
    ]
    : start !== top && isAgent(start)
      ? [{ label: '', folders: opts.agent === 'none' ? [] : subs(start), agent: true, limit: opts.agent === 'top' ? 1 : opts.depth }]
      : [{ label: '', folders: start === top && opts.agent === 'none' ? subs(start).filter((f) => !isAgent(f)) : subs(start) }];

  groups.forEach((group, idx) => {
    if (!group.folders.length) return;
    if (group.label) lines.push(`  subgraph g${idx}["${mapLabel(group.label)}"]`);
    for (const folder of group.folders) {
      const ag = Boolean(group.agent || (start === top && isAgent(folder)));
      draw(folder, 1, group.label ? '    ' : '  ', ag, group.limit ?? (ag && opts.agent === 'top' ? 1 : opts.depth));
      edges.push(`  ${rootNode} --> ${idOf(folder)}`);
    }
    if (group.label) lines.push('  end');
  });

  lines.push(...edges);
  if (kinds.length) lines.push('  classDef orbitKind stroke-dasharray: 4 3', `  class ${kinds.join(',')} orbitKind`);
  return lines.join('\n');
}

function folderMapTextFor(plugin, src) {
  const vault = plugin.app.vault;
  const words = plugin.t();
  const name = vault.getName();
  const split = plugin.pluginApi('orbit-split-explorer');
  const cached = plugin.folderTexts.get(src);
  if (cached && cached.rev === plugin.folderRevision && cached.w === words && cached.split === split && cached.name === name) {
    return cached.text;
  }
  const labels = { upper: words.mapUpper, middle: words.mapMiddle, agent: words.mapAgent };
  const text = folderMapText(vaultLookup(vault), parseFolderMap(src), split, labels);
  C.lruSet(plugin.folderTexts, src, { rev: plugin.folderRevision, w: words, split, name, text }, 64);
  return text;
}

class FolderMap extends MarkdownRenderChild {
  constructor(plugin, containerEl, source, sourcePath) {
    super(containerEl);
    Object.assign(this, { plugin, source, sourcePath, text: null, version: 0, stale: false });
  }

  onload() {
    const el = this.containerEl;
    const win = C.winOf(el);
    el.addClass('orbit-folder-map');
    this.plugin.folderMaps.add(this);
    if (win.IntersectionObserver) {
      this.observer = new win.IntersectionObserver((entries) => {
        this.visible = entries[entries.length - 1].isIntersecting;
        if (this.visible && this.stale) this.draw();
      }, { rootMargin: C.LAZY_MARGIN });
      this.observer.observe(el);
    }
    this.draw();
  }

  onunload() {
    this.unloaded = true;
    this.version += 1;
    this.cancelPending?.();
    this.observer?.disconnect();
    this.plugin.folderMaps.delete(this);
    this.drawn?.unload();
    this.drawn = null;
  }

  changed() {
    if (this.unloaded || this.plugin.unloaded) return;
    this.stale = true;
    if (this.containerEl.isConnected && this.visible !== false) this.draw();
  }

  async draw() {
    const plugin = this.plugin;
    if (this.unloaded || plugin.unloaded) return;
    this.stale = false;
    const t0 = performance.now();
    const text = plugin.folderMapText(this.source);
    if (text === this.text) return;
    this.text = text;
    const ver = ++this.version;
    this.cancelPending?.();
    const current = () => !this.unloaded && !plugin.unloaded && ver === this.version;
    const host = this.containerEl;
    const old = host.firstElementChild;
    const forget = (err) => {
      if (!current()) return;
      this.text = null;
      this.stale = true;
      if (!err || !host.isConnected) return;
      C.warn(plugin, 'folder-map-error', { name: err.name });
      if (!this.drawn) C.showErr(host, plugin.folderMapError());
      else if (!this.warned && typeof Notice === 'function') new Notice(plugin.folderMapError());
      this.warned = true;
    };
    const handle = this.drawn && plugin.peleMode && plugin.handles.get(old?.querySelector('.mermaid'));
    if (handle) {
      try {
        handle.update(text);
        if (handle.error) return forget(handle.error);
      } catch (err) { return forget(err); }
    } else {
      const next = host.createDiv({ cls: 'orbit-folder-map-body' });
      const comp = new Component();
      if (old) next.addClass('is-pending');
      let cancelFrames;
      const drop = this.cancelPending = () => {
        if (this.cancelPending !== drop) return;
        this.cancelPending = null;
        cancelFrames?.();
        comp.unload();
        next.remove();
      };
      try {
        comp.load();
        await MarkdownRenderer.render(plugin.app, `\`\`\`mermaid\n${text}\n\`\`\``, next, this.sourcePath, comp);
        if (old && current() && host.isConnected) {
          const { nextFrame } = require('../../orbit-core/runtime/frame');
          const win = host.ownerDocument?.defaultView;
          await new Promise((resolve) => {
            let cancel = nextFrame(win, () => { cancel = nextFrame(win, resolve); });
            cancelFrames = () => { cancel(); resolve(); };
          });
        }
        if (!current() || !host.isConnected || next.parentElement !== host) { drop(); return forget(); }
        if (old?.querySelector('svg') && !next.querySelector('svg')) throw new Error('missing-drawing');
      } catch (err) {
        drop();
        return forget(err);
      }
      this.cancelPending = null;
      old?.remove();
      next.removeClass('is-pending');
      this.drawn?.unload();
      this.drawn = comp;
    }
    this.warned = false;
    C.perf(plugin, 'folder-map', t0, { folders: (text.match(/\["/g) || []).length });
  }
}

function peleErrorText(err) {
  const lines = String(err?.message || err).split('\n').map((l) => l.trim()).filter(Boolean);
  const expect = lines.slice(1).find((l) => /^Expecting\b/.test(l));
  return expect ? `${lines[0]} ${expect}` : lines[0] || 'Error';
}

function toEntry(cached, line, count, isFile) {
  if (cached.ok) return { line, ok: true, type: cached.type };
  const entry = { line, ok: false, error: cached.error };
  if (cached.rl > 0) {
    entry.errorLine = (isFile ? line : 0) + Math.min(cached.rl, count);
    if (cached.rc > 0 && cached.rl <= count) entry.errorColumn = cached.rc;
  }
  return entry;
}

async function validateChart(plugin, src, line, count, isFile) {
  const cache = (plugin.checkCache ||= new Map());
  const eng = plugin.peleMode ? plugin.peleOriginal : plugin.mermaid;
  const prefix = plugin.peleMode ? `p:${plugin.styleVersion || 0}:${Number(Boolean(plugin.settings?.theme))}` : `m:${plugin.signature || ''}`;
  const key = `${prefix}\0${src}`;
  const hit = C.lruGet(cache, key);
  if (hit?.eng === eng) return toEntry(hit, line, count, isFile);

  let rec;
  if (plugin.peleMode) {
    try {
      let type;
      if (C.heatmapSource(src)) {
        require('./heatmap').parseHeatmapSource(src);
        type = 'heatmap';
      } else {
        const res = plugin.peleOriginal.render(src, plugin.mountOptions({}));
        type = res.mermaidType || res.type;
      }
      rec = { eng, ok: true, type };
    } catch (err) {
      rec = { eng, ok: false, error: peleErrorText(err), rl: Number.isInteger(err?.line) ? err.line : 0, rc: Number.isInteger(err?.column) ? err.column : 0 };
    }
  } else {
    const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
    tmp.style.cssText = 'width:700px;visibility:hidden;position:absolute';
    const remove = () => tmp.remove();
    plugin.lifetime.signal.addEventListener('abort', remove, { once: true });
    try {
      const type = plugin.mermaid.detectType(src);
      await plugin.mermaid.render(`mcheck${Math.random().toString(16).slice(2, 12)}`, src, tmp);
      rec = { eng, ok: true, type };
    } catch (err) {
      rec = { eng, ok: false, error: String(err?.message || err).split('\n').slice(0, 3).join(' ') };
    } finally {
      plugin.lifetime.signal.removeEventListener('abort', remove);
      remove();
    }
  }
  if (!plugin.unloaded) C.lruSet(cache, key, rec, 256);
  return toEntry(rec, line, count, isFile);
}

function runCheck(plugin, pathOrText) {
  const input = String(pathOrText ?? '');
  const runId = plugin.checkRunId + 1;
  const failure = error => ({ path: input, blocks: 0, failed: 1, results: [{ line: 0, ok: false, error }] });
  const cancelled = { status: 'cancelled', runId, ...failure('Diagrams was unloaded.') };
  if (plugin.unloaded) return Promise.resolve(cancelled);
  plugin.checkRunId = runId;
  const target = typeof window !== 'undefined' ? window : globalThis;
  const running = target.orbitDiagramsCheck = { status: 'running', runId, path: input };
  const finish = (result) => {
    const full = plugin.unloaded ? cancelled : { status: 'done', runId, ...result };
    if (target.orbitDiagramsCheck === running) target.orbitDiagramsCheck = full;
    return full;
  };
  const fail = (error) => finish(failure(error));

  const run = async () => {
    if (plugin.unloaded) return cancelled;
    const vault = plugin.app.vault;
    const file = vault.getAbstractFileByPath(input);
    if (file && !('extension' in file)) return fail('Folder, not a note.');
    if (!file && !input.includes('\n') && /\.(md|canvas)$/i.test(input.trim())) return fail('Note not found.');
    if (!(await plugin.loadRenderer())) return fail('Renderer unavailable.');
    if (plugin.unloaded) return cancelled;
    if (!plugin.peleMode && plugin.app.loadLocalStorage?.('mermaid-vault-trust') !== true) return fail('Vault not trusted.');
    const source = file ? await vault.cachedRead(file) : input;
    if (plugin.unloaded) return cancelled;
    const blocks = file
      ? fencedBlocks(source).flatMap((b) => {
        const lang = String(b.info || '').trim().split(/\s+/)[0].toLowerCase();
        return lang === 'mermaid' || lang === C.FOLDER_MAP ? [{ line: b.line + 1, lang, src: b.body, n: b.body.split('\n').length }] : [];
      })
      : [{ line: 1, lang: 'mermaid', src: input, n: input.split('\n').length }];

    const lookup = file ? vaultLookup(vault) : null;
    const results = [];
    for (const block of blocks) {
      if (plugin.unloaded) return cancelled;
      if (block.lang !== C.FOLDER_MAP) {
        results.push(await validateChart(plugin, block.src, block.line, block.n, Boolean(file)));
        continue;
      }
      try {
        validateFolderMapSource(block.src, lookup);
        const res = await validateChart(plugin, plugin.folderMapText(block.src), block.line, block.n, Boolean(file));
        results.push(res.ok
          ? { line: block.line, ok: true, type: C.FOLDER_MAP }
          : { line: block.line, ok: false, type: C.FOLDER_MAP, error: res.error });
      } catch (err) {
        results.push({ line: block.line, ok: false, type: C.FOLDER_MAP, error: firstLine(err) });
      }
    }
    return finish({ path: file ? file.path : null, engine: plugin.peleMode ? 'pele' : 'mermaid', blocks: results.length, failed: results.filter((r) => !r.ok).length, results });
  };

  const settled = () => run().catch((err) => fail(firstLine(err)));
  const { signal } = plugin.lifetime;
  let cancel;
  const stopped = new Promise(resolve => {
    cancel = () => resolve(finish());
    signal.addEventListener('abort', cancel, { once: true });
  });
  const queued = plugin.checkQueue.then(settled, settled);
  plugin.checkQueue = Promise.race([queued, stopped]).finally(() => signal.removeEventListener('abort', cancel));
  return plugin.checkQueue;
}

module.exports = { parseFolderMap, validateFolderMapSource, folderByName, folderMapText, folderMapTextFor, FolderMap, runCheck };
