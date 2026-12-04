'use strict';

const { Component, MarkdownRenderChild, MarkdownRenderer } = require('obsidian');
const C = require('./constants');
const { agentFolderOf, isNeverMappedPath } = require('../../orbit-core/collab/vault-paths');

let order = null;
const collator = () => (order ||= new Intl.Collator('zh-CN', { numeric: true }));

const mapLabel = (name) => String(name)
  .replace(/"/g, "'")
  .replace(/</g, '‹')
  .replace(/>/g, '›')
  .replace(/[\r\n]+/g, ' ');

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
    if (!match) {
      fail(lineNo, 'bad key');
      return;
    }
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
      if (!all && (!/^\d+$/.test(val) || Number(val) < 1 || Number(val) > 20)) fail(lineNo, 'depth');
      opts.depth = all ? Infinity : Math.max(1, Math.min(20, Number(val) || 1));
    } else if (key === 'agent') {
      if (!/^(top|none|all)$/i.test(val)) {
        fail(lineNo, 'agent');
        return;
      }
      opts.agent = val.toLowerCase();
      if (opts.agent === 'none') noneLine = lineNo;
    } else {
      fail(lineNo, 'unknown');
    }
  });
  if (rootFolder && noneLine && agentFolderOf(rootFolder.path) !== null) {
    fail(noneLine, 'agent: none');
  }
  return opts;
}

const parseFolderMap = (src) => scanMapSource(src, false, null);
const validateFolderMapSource = (src, vault) => {
  scanMapSource(src, true, vault);
};

function folderByName(root, path) {
  let folder = root;
  for (const part of String(path || '').split('/').filter(Boolean)) {
    const next = (folder?.children || []).find(
      (child) => Array.isArray(child.children) && child.name.toLowerCase() === part.toLowerCase(),
    );
    if (!next) return null;
    folder = next;
  }
  return folder === root ? null : folder;
}

function folderMapText(vault, opts, split, labels) {
  const lines = ['flowchart LR'];
  const edges = [];
  const kinds = [];
  const ids = new Map();
  let seq = 0;

  const idOf = (folder) => {
    let id = ids.get(folder.path);
    if (!id) {
      id = `f${seq++}`;
      ids.set(folder.path, id);
    }
    return id;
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
    if (section === 'agent') return true;
    if (section === 'human') return false;
    return agentFolderOf(folder.path) !== null;
  };

  const cmp = collator();
  const subs = (folder) => (folder.children || [])
    .filter((child) => Array.isArray(child.children) && mappable(child))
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
  const groups = [];
  if (panes) {
    const pick = (paths) => (paths || []).map((p) => vault.get(p)).filter((f) => f && mappable(f));
    groups.push({ label: labels.upper, folders: pick(panes.upper) });
    groups.push({ label: labels.middle, folders: pick(panes.middle) });
    if (opts.agent !== 'none') groups.push({ label: labels.agent, folders: pick(panes.agent), agent: true });
  } else if (start !== top && isAgent(start)) {
    groups.push({
      label: '',
      folders: opts.agent === 'none' ? [] : subs(start),
      agent: true,
      limit: opts.agent === 'top' ? 1 : opts.depth,
    });
  } else {
    const list = subs(start);
    groups.push({
      label: '',
      folders: start === top && opts.agent === 'none' ? list.filter((f) => !isAgent(f)) : list,
    });
  }

  groups.forEach((group, idx) => {
    if (!group.folders.length) return;
    if (group.label) lines.push(`  subgraph g${idx}["${mapLabel(group.label)}"]`);
    for (const folder of group.folders) {
      const ag = Boolean(group.agent || (start === top && isAgent(folder)));
      const lim = group.limit ?? (ag && opts.agent === 'top' ? 1 : opts.depth);
      draw(folder, 1, group.label ? '    ' : '  ', ag, lim);
      edges.push(`  ${rootNode} --> ${idOf(folder)}`);
    }
    if (group.label) lines.push('  end');
  });

  lines.push(...edges);
  if (kinds.length) {
    lines.push('  classDef orbitKind stroke-dasharray: 4 3', `  class ${kinds.join(',')} orbitKind`);
  }
  return lines.join('\n');
}

function twoFrames(win) {
  const { nextFrame } = require('../../orbit-core/runtime/frame');
  return new Promise((resolve) => nextFrame(win, () => nextFrame(win, resolve)));
}

class FolderMap extends MarkdownRenderChild {
  constructor(plugin, containerEl, source, sourcePath) {
    super(containerEl);
    this.plugin = plugin;
    this.source = source;
    this.sourcePath = sourcePath;
    this.text = null;
    this.version = 0;
    this.stale = false;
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

  forget() {
    this.text = null;
    this.stale = true;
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
      C.perf(plugin, 'folder-map', t0, { folders: (text.match(/\["/g) || []).length });
      return;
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
    if (dead() || ver !== this.version) return drop();
    if (!host.isConnected) {
      drop();
      return this.forget();
    }
    if (old) await twoFrames(host.ownerDocument?.defaultView);
    if (dead() || ver !== this.version) return drop();
    for (const child of [...host.children]) {
      if (child !== next) child.remove();
    }
    next.removeClass('is-pending');
    this.drawn?.unload();
    this.drawn = comp;
    if (failed) this.forget();
    C.perf(plugin, 'folder-map', t0, { folders: (text.match(/\["/g) || []).length });
  }
}

module.exports = { parseFolderMap, validateFolderMapSource, folderByName, folderMapText, FolderMap };
