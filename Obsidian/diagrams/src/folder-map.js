'use strict';

const { Component, MarkdownRenderChild, MarkdownRenderer } = require('obsidian');
const { FOLDER_MAP, SPLIT_PLUGIN, LAZY_MARGIN, SLOW_MS, diagnose } = require('./constants');
const { agentFolderOf, isNeverMappedPath } = require('../../orbit-core/collab/vault-paths');

let folderOrder = null;

function folderOrderCollator() {
  folderOrder ||= new Intl.Collator('zh-CN', { numeric: true });
  return folderOrder;
}

function parseFolderMap(source) {
  const options = { root: '', depth: Infinity, agent: 'top' };
  for (const raw of String(source ?? '').split(/\r?\n/)) {
    const match = /^\s*([a-z]+)\s*:\s*(.*?)\s*$/i.exec(raw);
    if (!match) continue;
    const key = match[1].toLowerCase(), value = match[2];
    if (key === 'root') options.root = value.replace(/^\/+|\/+$/g, '');
    else if (key === 'depth') options.depth = /^all$/i.test(value) ? Infinity : Math.max(1, Math.min(20, parseInt(value, 10) || 1));
    else if (key === 'agent' && ['top', 'none', 'all'].includes(value.toLowerCase())) options.agent = value.toLowerCase();
  }
  return options;
}

function validateFolderMapSource(source, vault) {
  const lines = String(source ?? '').split(/\r?\n/);
  let rootFolder = null;
  let agentNoneLine = 0;
  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('%%') || trimmed.startsWith('#')) return;
    const match = /^([a-z]+)\s*:\s*(.*?)\s*$/i.exec(trimmed);
    if (!match) throw new Error(`Folder map line ${lineNum}: expected "key: value", got "${trimmed}".`);
    const key = match[1].toLowerCase(), value = match[2];
    if (key === 'root') {
      const targetPath = value.replace(/^\/+|\/+$/g, '');
      if (isNeverMappedPath(targetPath)) throw new Error(`Folder map line ${lineNum}: folder "${targetPath}" is never mapped (dot folders, Archive and 私有).`);
      if (targetPath && vault) {
        const target = vault.get(targetPath);
        if (!target || !Array.isArray(target.children)) throw new Error(`Folder map line ${lineNum}: folder "${targetPath}" was not found.`);
        if (isNeverMappedPath(target.path)) throw new Error(`Folder map line ${lineNum}: folder "${targetPath}" is never mapped (dot folders, Archive and 私有).`);
        rootFolder = target;
      }
    } else if (key === 'depth') {
      if (!/^all$/i.test(value)) {
        if (!/^\d+$/.test(value)) throw new Error(`Folder map line ${lineNum}: "depth" must be 1–20 or "all".`);
        const n = parseInt(value, 10);
        if (n < 1 || n > 20) throw new Error(`Folder map line ${lineNum}: "depth" must be 1–20 or "all".`);
      }
    } else if (key === 'agent') {
      if (!['top', 'none', 'all'].includes(value.toLowerCase())) {
        throw new Error(`Folder map line ${lineNum}: "agent" must be "top", "none", or "all".`);
      }
      if (value.toLowerCase() === 'none') agentNoneLine = lineNum;
    } else {
      throw new Error(`Folder map line ${lineNum}: unknown option "${match[1]}".`);
    }
  });
  if (rootFolder && agentNoneLine && agentFolderOf(rootFolder.path) !== null) {
    throw new Error(`Folder map line ${agentNoneLine}: "agent: none" leaves out every folder below an Agent root; use "top" or "all".`);
  }
}

const mapLabel = (name) => String(name).replace(/"/g, '\'').replace(/</g, '‹').replace(/>/g, '›').replace(/[\r\n]+/g, ' ');

function mappable(folder) {
  if (!folder || folder.name.startsWith('.')) return false;
  if (folder.parent && folder.parent.isRoot?.() && isNeverMappedPath(folder.name)) return false;
  return !folder.path.split('/').some((part) => part.startsWith('.'));
}

function folderByName(root, path) {
  let folder = root;
  for (const part of String(path || '').split('/').filter(Boolean)) {
    const name = part.toLowerCase();
    folder = (folder?.children || []).find((child) => Array.isArray(child.children) && child.name.toLowerCase() === name);
    if (!folder) return null;
  }
  return folder === root ? null : folder;
}

function folderMapText(vault, options, split, labels) {
  const lines = ['flowchart LR'], edges = [], kinds = [];
  let count = 0;
  const ids = new Map();
  const id = (folder) => {
    if (!ids.has(folder.path)) ids.set(folder.path, `f${count++}`);
    return ids.get(folder.path);
  };
  const kindOf = (folder) => { try { return split?.kindOf?.(folder.path) ?? null; } catch { return null; } };
  const sectionOf = (folder) => { try { return split?.sectionOf?.(folder.path) ?? null; } catch { return null; } };
  const isAgentFolder = (folder) => {
    const s = split ? sectionOf(folder) : null;
    if (s === 'agent') return true;
    if (s === 'human') return false;
    return agentFolderOf(folder.path) !== null;
  };
  const order = folderOrderCollator();
  const subfolders = (folder) => (folder.children || []).filter((child) => Array.isArray(child.children) && mappable(child))
    .sort((a, b) => order.compare(a.name, b.name));
  const draw = (folder, level, indent, { agent = false, limit = options.depth } = {}) => {
    const node = id(folder);
    lines.push(`${indent}${node}["${mapLabel(folder.name)}"]`);
    if (kindOf(folder)) kinds.push(node);
    if (level >= limit) return;
    for (const child of subfolders(folder)) {
      if (!agent && isAgentFolder(child)) continue;
      draw(child, level + 1, indent, { agent, limit });
      edges.push(`  ${node} --> ${id(child)}`);
    }
  };
  const top = vault.root;
  const start = options.root ? vault.get(options.root) : top;
  if (!start || !Array.isArray(start.children) || (start !== top && isNeverMappedPath(start.path))) {
    lines.push(`  f0["${mapLabel(options.root || vault.name)} ?"]`);
    return lines.join('\n');
  }
  const rootNode = id(start);
  lines.push(`  ${rootNode}["${mapLabel(start === top ? vault.name : start.name)}"]`);
  const agentRoot = start !== top && isAgentFolder(start);
  const agentRootLimit = options.agent === 'top' ? 1 : options.depth;
  let panes = null;
  try { panes = start === top ? split?.paneFolders?.() ?? null : null; } catch { panes = null; }
  const groups = [];
  if (panes) {
    const pick = (paths) => paths.map((path) => vault.get(path)).filter((folder) => folder && mappable(folder));
    groups.push({ label: labels.upper, folders: pick(panes.upper || []) });
    groups.push({ label: labels.middle, folders: pick(panes.middle || []) });
    if (options.agent !== 'none') groups.push({ label: labels.agent, folders: pick(panes.agent || []), agent: true });
  } else if (agentRoot) {
    groups.push({ label: '', folders: options.agent === 'none' ? [] : subfolders(start), agent: true, limit: agentRootLimit });
  } else {
    let folders = subfolders(start);
    if (start === top && options.agent === 'none') folders = folders.filter((folder) => !isAgentFolder(folder));
    groups.push({ label: '', folders });
  }
  groups.forEach((group, index) => {
    if (!group.folders.length) return;
    const indent = group.label ? '    ' : '  ';
    if (group.label) lines.push(`  subgraph g${index}["${mapLabel(group.label)}"]`);
    for (const folder of group.folders) {
      const agentTop = group.agent || (start === top && isAgentFolder(folder));
      const limit = group.limit ?? (agentTop && options.agent === 'top' ? 1 : options.depth);
      draw(folder, 1, indent, { agent: Boolean(agentTop), limit });
      edges.push(`  ${rootNode} --> ${id(folder)}`);
    }
    if (group.label) lines.push('  end');
  });
  lines.push(...edges);
  if (kinds.length) lines.push('  classDef orbitKind stroke-dasharray: 4 3', `  class ${kinds.join(',')} orbitKind`);
  return lines.join('\n');
}

function secondFrameOf(win) {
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
    this.visible = undefined;
    this.stale = false;
  }

  onload() {
    this.containerEl.addClass('orbit-folder-map');
    this.plugin.folderMaps.add(this);
    const win = this.containerEl.ownerDocument?.defaultView || window;
    if (win.IntersectionObserver) {
      this.observer = new win.IntersectionObserver((entries) => {
        this.visible = entries[entries.length - 1].isIntersecting;
        if (this.visible && this.stale) this.draw();
      }, { rootMargin: LAZY_MARGIN });
      this.observer.observe(this.containerEl);
    }
    this.draw();
  }

  onunload() {
    this.unloaded = true;
    this.version++;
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
    if (this.unloaded || this.plugin.unloaded) return;
    this.stale = false;
    const started = performance.now();
    const text = this.plugin.folderMapText(this.source);
    if (text === this.text) return;
    this.text = text;
    const version = ++this.version;
    const host = this.containerEl, old = host.firstElementChild;
    const shown = this.drawn && this.plugin.peleMode && old?.querySelector('.mermaid');
    const handle = shown && this.plugin.handles.get(shown);
    if (handle) {
      try {
        handle.update(text);
      } catch (error) {
        diagnose(this.plugin, 'warn', 'diagrams.folder-map-error', undefined, { name: error?.name });
        console.error('[Diagrams] could not draw the folder map', error);
      }
      this.report(started, text);
      return;
    }
    const next = host.createDiv({ cls: 'orbit-folder-map-body' });
    if (old) next.addClass('is-pending');
    const component = new Component();
    component.load();
    let failed = false;
    try {
      await MarkdownRenderer.render(this.plugin.app, `\`\`\`mermaid\n${text}\n\`\`\``, next, this.sourcePath, component);
    } catch (error) {
      failed = true;
      diagnose(this.plugin, 'warn', 'diagrams.folder-map-error', undefined, { name: error?.name });
      console.error('[Diagrams] could not draw the folder map', error);
    }
    if (this.unloaded || this.plugin.unloaded || version !== this.version) { component.unload(); next.remove(); return; }
    if (!host.isConnected) { component.unload(); next.remove(); this.forget(); return; }
    if (old) await secondFrameOf(host.ownerDocument?.defaultView);
    if (this.unloaded || this.plugin.unloaded || version !== this.version) { component.unload(); next.remove(); return; }
    for (const child of [...host.children]) if (child !== next) child.remove();
    next.removeClass('is-pending');
    this.drawn?.unload();
    this.drawn = component;
    if (failed) this.forget();
    this.report(started, text);
  }

  forget() {
    this.text = null;
    this.stale = true;
  }

  report(started, text) {
    const ms = performance.now() - started;
    if (ms >= SLOW_MS) diagnose(this.plugin, 'perf', 'diagrams.folder-map', ms, { folders: (text.match(/\["/g) || []).length });
  }
}

module.exports = {
  FOLDER_MAP,
  SPLIT_PLUGIN,
  parseFolderMap,
  validateFolderMapSource,
  mapLabel,
  mappable,
  folderByName,
  folderMapText,
  FolderMap,
};
