'use strict';

const { Component, MarkdownRenderChild, MarkdownRenderer } = require('obsidian');
const { LAZY_MARGIN, SLOW_MS, diagnose } = require('./constants');
const { agentFolderOf } = require('../../orbit-core/collab/vault-paths');

// A ```orbit-folders block draws the vault's folders as a left-to-right flowchart, through the same renderer as a
// ```mermaid block (Pele on Obsidian 1.15, Mermaid on 1.14), so it gets the Orbit look, fit, zoom and dark mode. It is
// drawn again when folders are created, deleted or renamed, and when Orbit Split View's panes change.
const FOLDER_MAP = 'orbit-folders';
const MAP_DELAY = 400;                      // ms; folder events are gathered this long before maps draw again
const NEVER_MAPPED = new Set(['archive', '私有']); // top-level folders a map never draws, whatever the settings say
const SPLIT_PLUGIN = 'orbit-split-explorer';
// One collator for every sort: localeCompare with options builds a new one for each comparison.
const FOLDER_ORDER = new Intl.Collator('zh-CN', { numeric: true });

// The block's options: root (a folder path, '' for the vault), depth (a number, or Infinity for all) and agent (top,
// none or all). Unknown lines are ignored.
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

// Strict syntax validation for orbitDiagramsCheck (unlike live rendering which ignores typos gracefully).
function validateFolderMapSource(source, vault) {
  const lines = String(source ?? '').split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('%%') || trimmed.startsWith('#')) return;
    const match = /^([a-z]+)\s*:\s*(.*?)\s*$/i.exec(trimmed);
    if (!match) throw new Error(`Folder map line ${lineNum}: expected "key: value", got "${trimmed}".`);
    const key = match[1].toLowerCase(), value = match[2];
    if (key === 'root') {
      const targetPath = value.replace(/^\/+|\/+$/g, '');
      if (targetPath && vault) {
        const target = vault.get(targetPath);
        if (!target || !Array.isArray(target.children)) throw new Error(`Folder map line ${lineNum}: folder "${targetPath}" was not found.`);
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
    } else {
      throw new Error(`Folder map line ${lineNum}: unknown option "${match[1]}".`);
    }
  });
}

// A label Mermaid and Pele both read inside ["…"]: no quotes, angle brackets or line breaks.
const mapLabel = (name) => String(name).replace(/"/g, '\'').replace(/</g, '‹').replace(/>/g, '›').replace(/[\r\n]+/g, ' ');

// Whether a folder is drawn: never a dot folder (at any depth; Orbit Split View hides no other folder), Archive or 私有
// (at the vault root).
function mappable(folder) {
  if (!folder || folder.name.startsWith('.')) return false;
  if (folder.parent && folder.parent.isRoot?.() && NEVER_MAPPED.has(folder.name.toLowerCase())) return false;
  return !folder.path.split('/').some((part) => part.startsWith('.'));
}

// A folder by its path, comparing names without regard to case: a vault may still spell an agent folder the old way
// (memory/ for Memory/) while Orbit Split View names the other spelling.
function folderByName(root, path) {
  let folder = root;
  for (const part of String(path || '').split('/').filter(Boolean)) {
    const name = part.toLowerCase();
    folder = (folder?.children || []).find((child) => Array.isArray(child.children) && child.name.toLowerCase() === name);
    if (!folder) return null;
  }
  return folder === root ? null : folder;
}

// The Mermaid flowchart text of a folder map. `vault` is { root, name, get(path) }; `split` is Orbit Split View's API or
// null; `labels` names the pane groups.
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
  // Fall back to canonical Agent folder classification when Orbit Split View is off or doesn't know the path.
  const isAgentFolder = (folder) => {
    const s = split ? sectionOf(folder) : null;
    if (s === 'agent') return true;
    if (s === 'human') return false;
    return agentFolderOf(folder.path) !== null;
  };
  const subfolders = (folder) => (folder.children || []).filter((child) => Array.isArray(child.children) && mappable(child))
    .sort((a, b) => FOLDER_ORDER.compare(a.name, b.name));
  // A folder and, down to the depth, its subfolders; Human folders below a Human area leave out their Agent-only parts.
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
  if (!start || !Array.isArray(start.children)) {
    lines.push(`  f0["${mapLabel(options.root || vault.name)} ?"]`);
    return lines.join('\n');
  }
  const rootNode = id(start);
  lines.push(`  ${rootNode}["${mapLabel(start === top ? vault.name : start.name)}"]`);
  let panes = null;
  try { panes = start === top ? split?.paneFolders?.() ?? null : null; } catch { panes = null; }
  const groups = [];
  if (panes) {
    const pick = (paths) => paths.map((path) => vault.get(path)).filter((folder) => folder && mappable(folder));
    groups.push({ label: labels.upper, folders: pick(panes.upper || []) });
    groups.push({ label: labels.middle, folders: pick(panes.middle || []) });
    if (options.agent !== 'none') groups.push({ label: labels.agent, folders: pick(panes.agent || []), agent: true });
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
      draw(folder, 1, indent, { agent: Boolean(agentTop), limit: agentTop && options.agent === 'top' ? 1 : options.depth });
      edges.push(`  ${rootNode} --> ${id(folder)}`);
    }
    if (group.label) lines.push('  end');
  });
  lines.push(...edges);
  if (kinds.length) lines.push('  classDef orbitKind stroke-dasharray: 4 3', `  class ${kinds.join(',')} orbitKind`);
  return lines.join('\n');
}

// One ```orbit-folders block on screen. It draws through Obsidian's own Markdown renderer as a ```mermaid block. When
// folders change it is drawn again only if its text changed, and only while it is on screen (an IntersectionObserver
// tells; a map in a background tab or scrolled far away is drawn when it comes back). With Pele the drawing is updated
// in place; with Mermaid the new drawing is laid out next to the old one and replaces it once rendered, so nothing
// flashes.
class FolderMap extends MarkdownRenderChild {
  constructor(plugin, containerEl, source, sourcePath) {
    super(containerEl);
    this.plugin = plugin;
    this.source = source;
    this.sourcePath = sourcePath;
    this.text = null;
    this.version = 0;
    this.visible = undefined; // unknown until the observer reports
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

  // The folders changed: draw now when on screen, else when the map comes back.
  changed() {
    if (this.unloaded || this.plugin.unloaded) return;
    this.stale = true;
    if (this.containerEl.isConnected && this.visible !== false) this.draw();
  }

  // Draws the map again when its text changed.
  async draw() {
    if (this.unloaded || this.plugin.unloaded) return;
    this.stale = false;
    const started = performance.now();
    const text = this.plugin.folderMapText(this.source);
    if (text === this.text) return;
    this.text = text;
    const version = ++this.version;
    const host = this.containerEl, old = host.firstElementChild;
    // Pele: the shown drawing takes the new text; no second drawing, no new render of the block.
    const shown = this.drawn && this.plugin.pele && old?.querySelector('.mermaid');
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
    // A map that left the page while it was drawn (a section Reading view set aside, a tab switched away) keeps
    // nothing of this drawing: it counts as not drawn, so it is drawn when it comes back into view.
    if (!host.isConnected) { component.unload(); next.remove(); this.forget(); return; }
    // One more frame lets Pele or Mermaid finish laying out the drawing before it takes the old one's place.
    if (old) await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (this.unloaded || this.plugin.unloaded || version !== this.version) { component.unload(); next.remove(); return; }
    for (const child of [...host.children]) if (child !== next) child.remove();
    next.removeClass('is-pending');
    this.drawn?.unload();
    this.drawn = component;
    // A failed drawing is tried again with the next folder change or when the map comes back into view.
    if (failed) this.forget();
    this.report(started, text);
  }

  // The shown drawing no longer matches any text: the next draw() renders again instead of returning early.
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
  MAP_DELAY,
  NEVER_MAPPED,
  SPLIT_PLUGIN,
  FOLDER_ORDER,
  parseFolderMap,
  validateFolderMapSource,
  mapLabel,
  mappable,
  folderByName,
  folderMapText,
  FolderMap,
};
