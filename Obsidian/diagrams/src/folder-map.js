'use strict';

const { Component, MarkdownRenderChild, MarkdownRenderer } = require('obsidian');
const { C } = require('./plugin');
const { agentFolderOf, isNeverMappedPath } = require('../../orbit-core/collab/vault-paths');
const { fencedBlocks } = require('../../orbit-core/markdown/fences');

let order = null;
const collator = () => (order ||= new Intl.Collator('zh-CN', { numeric: true }));
const mapLabel = (name) => String(name).replace(/"/g, "'").replace(/</g, '‹').replace(/>/g, '›').replace(/[\r\n]+/g, ' ');
const firstLine = (err) => String(err?.message || err).split('\n')[0];
const mappable = (folder) => Boolean(folder)
  && !folder.name.startsWith('.')
  && !(folder.parent?.isRoot?.() && isNeverMappedPath(folder.name))
  && !folder.path.split('/').some((part) => part.startsWith('.'));

function scanMapSource(src, strict, vault) {
  const opts = { root: '', depth: Infinity, agent: 'top' };
  let rootFolder = null;
  let noneLine = 0;
  const fail = (lineNo, msg) => {
    if (strict) throw new Error(`L${lineNo}: ${msg}`);
  };
  String(src ?? '').split(/\r?\n/).forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = raw.trim();
    if (!line || line[0] === '#' || line.startsWith('%%')) return;
    const match = /^([a-z]+)\s*:\s*(.*?)\s*$/i.exec(line);
    if (!match) return fail(lineNo, 'bad key');
    const key = match[1].toLowerCase();
    const val = match[2];
    if (key === 'root') {
      const path = val.replace(/^\/+|\/+$/g, '');
      if (isNeverMappedPath(path)) fail(lineNo, `"${path}" never mapped`);
      if (strict && path && vault) {
        const target = vault.get(path);
        if (!target || !Array.isArray(target.children)) fail(lineNo, `"${path}" not found`);
        if (isNeverMappedPath(target.path)) fail(lineNo, `"${path}" never mapped`);
        rootFolder = target;
      }
      opts.root = path;
    } else if (key === 'depth') {
      const all = /^all$/i.test(val);
      if (!all && (!/^\d+$/.test(val) || +val < 1 || +val > 20)) fail(lineNo, 'depth');
      opts.depth = all ? Infinity : Math.max(1, Math.min(20, +val || 1));
    } else if (key === 'agent') {
      if (!/^(top|none|all)$/i.test(val)) return fail(lineNo, 'agent');
      opts.agent = val.toLowerCase();
      if (opts.agent === 'none') noneLine = lineNo;
    } else {
      fail(lineNo, 'unknown');
    }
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
  const ask = (method, arg) => {
    try {
      return split?.[method]?.(arg) ?? null;
    } catch {
      return null;
    }
  };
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
    const dead = () => this.unloaded || plugin.unloaded;
    if (dead()) return;
    this.stale = false;
    const t0 = performance.now();
    const text = plugin.folderMapText(this.source);
    if (text === this.text) return;
    this.text = text;
    const ver = ++this.version;
    const host = this.containerEl;
    const old = host.firstElementChild;
    const handle = this.drawn && plugin.peleMode && plugin.handles.get(old?.querySelector('.mermaid'));
    if (handle) {
      try {
        handle.update(text);
      } catch (err) {
        C.warn(plugin, 'folder-map-error', { name: err?.name });
      }
      return C.perf(plugin, 'folder-map', t0, { folders: (text.match(/\["/g) || []).length });
    }
    const next = host.createDiv({ cls: 'orbit-folder-map-body' });
    const comp = new Component();
    if (old) next.addClass('is-pending');
    comp.load();
    let failed = false;
    try {
      await MarkdownRenderer.render(plugin.app, `\`\`\`mermaid\n${text}\n\`\`\``, next, this.sourcePath, comp);
    } catch (err) {
      failed = true;
      C.warn(plugin, 'folder-map-error', { name: err?.name });
    }
    const drop = () => {
      comp.unload();
      next.remove();
    };
    const forget = () => {
      this.text = null;
      this.stale = true;
    };
    if (dead() || ver !== this.version) return drop();
    if (!host.isConnected) {
      drop();
      return forget();
    }
    if (old) {
      const { nextFrame } = require('../../orbit-core/runtime/frame');
      const win = host.ownerDocument?.defaultView;
      await new Promise((resolve) => nextFrame(win, () => nextFrame(win, resolve)));
    }
    if (dead() || ver !== this.version) return drop();
    for (const child of [...host.children]) if (child !== next) child.remove();
    next.removeClass('is-pending');
    this.drawn?.unload();
    this.drawn = comp;
    if (failed) forget();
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
      rec = {
        eng,
        ok: false,
        error: peleErrorText(err),
        rl: Number.isInteger(err?.line) ? err.line : 0,
        rc: Number.isInteger(err?.column) ? err.column : 0,
      };
    }
  } else {
    const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
    tmp.style.cssText = 'width:700px;visibility:hidden;position:absolute';
    try {
      const type = plugin.mermaid.detectType(src);
      await plugin.mermaid.render(`mcheck${Math.random().toString(16).slice(2, 12)}`, src, tmp);
      rec = { eng, ok: true, type };
    } catch (err) {
      rec = { eng, ok: false, error: String(err?.message || err).split('\n').slice(0, 3).join(' ') };
    } finally {
      tmp.remove();
    }
  }
  C.lruSet(cache, key, rec, 256);
  return toEntry(rec, line, count, isFile);
}

function runCheck(plugin, pathOrText) {
  const input = String(pathOrText ?? '');
  const runId = (plugin.checkRunId = (plugin.checkRunId || 0) + 1);
  const setReport = (val) => {
    (typeof window !== 'undefined' ? window : globalThis).orbitDiagramsCheck = val;
  };
  setReport({ status: 'running', runId, path: input });
  const finish = (result) => {
    const full = { status: 'done', runId, ...result };
    if (plugin.checkRunId === runId) setReport(full);
    return full;
  };
  const fail = (error) => finish({ path: input, blocks: 0, failed: 1, results: [{ line: 0, ok: false, error }] });

  const run = async () => {
    const vault = plugin.app.vault;
    const file = vault.getAbstractFileByPath(input);
    if (file && !('extension' in file)) return fail('Folder, not a note.');
    if (!file && !input.includes('\n') && /\.(md|canvas)$/i.test(input.trim())) return fail('Note not found.');
    if (!(await plugin.loadRenderer())) return fail('Renderer unavailable.');
    if (!plugin.peleMode && plugin.app.loadLocalStorage?.('mermaid-vault-trust') !== true) return fail('Vault not trusted.');
    const blocks = file
      ? fencedBlocks(await vault.cachedRead(file)).flatMap((b) => {
        const lang = String(b.info || '').trim().split(/\s+/)[0].toLowerCase();
        return lang === 'mermaid' || lang === C.FOLDER_MAP ? [{ line: b.line + 1, lang, src: b.body, n: b.body.split('\n').length }] : [];
      })
      : [{ line: 1, lang: 'mermaid', src: input, n: input.split('\n').length }];

    const lookup = file ? vaultLookup(vault) : null;
    const results = [];
    for (const block of blocks) {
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
    return finish({
      path: file ? file.path : null,
      engine: plugin.peleMode ? 'pele' : 'mermaid',
      blocks: results.length,
      failed: results.filter((r) => !r.ok).length,
      results,
    });
  };

  const settled = () => run().catch((err) => fail(firstLine(err)));
  return (plugin.checkQueue = (plugin.checkQueue || Promise.resolve()).then(settled, settled));
}

module.exports = { parseFolderMap, validateFolderMapSource, folderByName, folderMapText, folderMapTextFor, FolderMap, runCheck };
