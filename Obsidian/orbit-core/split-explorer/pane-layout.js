'use strict';

const { AGENT, AGENT_VIEW, CORE_VIEW, MIDDLE_VIEW, SPLIT_OFF_KEY, UNIFIED_KEY, scheduleTimeout } = require('./constants');

const syncClass = (set, next, cls) => { for (const el of next) { set.add(el); el.addClass?.(cls); } for (const el of set) if (!next.has(el)) { el.removeClass?.(cls); set.delete(el); } };
const initLeaf = (l) => { if (typeof l?.view?.sort === 'function') { l.view.sort(); l.view.tree?.loadFolds?.(); } };

function markGroups(p) {
  const panes = p.isPanes() && !p.splitOff, keep = new Set();
  for (const l of p.paneLeaves()) { const g = l.parent, el = g?.containerEl; if (el && panes && (g.children?.length ?? 1) === 1) keep.add(el); }
  syncClass((p.markedPaneGroups ??= new Set()), keep, 'split-explorer-pane-group');
}

async function openPanes(p, ws, files) {
  const prev = ws.getMostRecentLeaf();
  for (const ls of [ws.getLeavesOfType(MIDDLE_VIEW), ws.getLeavesOfType(AGENT_VIEW)]) for (const x of ls.slice(1)) x.detach();
  const wantMid = p.computePaneFolders(true).middle.length > 0;
  let mid = ws.getLeavesOfType(MIDDLE_VIEW)[0] ?? null, ag = ws.getLeavesOfType(AGENT_VIEW)[0] ?? null, made = false;
  if (!wantMid && mid) { mid.detach(); mid = null; }
  if (wantMid && !mid) { mid = ws.createLeafBySplit(files, 'horizontal', false); await mid.setViewState({ type: MIDDLE_VIEW, active: false, state: { splitPane: 'middle' } }); made = true; }
  if (!ag) { ag = ws.createLeafBySplit(mid ?? files, 'horizontal', false); await ag.setViewState({ type: AGENT_VIEW, active: false, state: { splitPane: AGENT } }); made = true; }
  if (made) { initLeaf(mid); initLeaf(ag); }
  markGroups(p);
  if (made && prev && ws.getMostRecentLeaf() !== prev) ws.setActiveLeaf(prev, { focus: false });
}

function layoutSig(p, views, active, unified) {
  const ids = (p.layoutIds ??= new WeakMap()), id = (o) => (!o || typeof o !== 'object' ? 0 : ids.get(o) ?? (ids.set(o, (p.nextLayoutId = (p.nextLayoutId ?? 0) + 1)), p.nextLayoutId));
  const pl = (l) => `${id(l)}.${id(l?.view)}.${id(l?.parent)}.${l?.parent?.children?.length ?? 0}`, top = p.topTabGroup();
  return [p.isPanes() ? 'panes' : 'lists', p.splitOff ? 1 : 0, p.sections.foldedKeys().join(','), active ? 1 : 0, unified ? 1 : 0, `${id(top)}.${top?.children?.length ?? 0}`, ...views.map((v) => `${id(v)}:${pl(v.leaf)}`), ...p.paneLeaves().map(pl)].join('|');
}

module.exports = {
  setUnified(on) {
    const next = Boolean(on);
    if (next === Boolean(this.unified)) return;
    this.unified = next; this.app.saveLocalStorage(UNIFIED_KEY, next ? '1' : null);
    this.timed('view.switch', () => { this.wasUnified = this.isUnified(); this.applyUnified(); this.refresh(); }, { unified: next });
  },

  applyUnified() {
    const on = this.isUnified(), leaves = this.paneLeaves(), kh = new Set(), ka = new Set();
    document?.body?.toggleClass?.('split-explorer-unified', on);
    for (const g of new Set(leaves.map((l) => l.parent).filter(Boolean))) {
      const el = g.containerEl;
      if (!on || !el || !(g.children ?? []).every((c) => leaves.includes(c))) continue;
      kh.add(el);
      const sibs = g.parent?.children, idx = Array.isArray(sibs) ? sibs.indexOf(g) : -1, prev = idx > 0 ? sibs[idx - 1]?.containerEl : el.previousElementSibling;
      if (prev) ka.add(prev);
    }
    syncClass((this.unifiedHidden ??= new Set()), kh, 'split-explorer-unified-hidden');
    syncClass((this.unifiedAbove ??= new Set()), ka, 'split-explorer-unified-above');
    this.paintTopSwitch();
  },

  topTabGroup() {
    const ws = this.app.workspace, left = ws.leftSplit;
    if (!left) return null;
    const f = ws.getLeavesOfType(CORE_VIEW).find((l) => l.getRoot?.() === left);
    if (f?.parent?.tabHeaderContainerEl) return f.parent;
    const first = (n) => (n?.tabHeaderContainerEl ? n : (n?.children ?? []).map(first).find(Boolean) ?? null);
    return first(left);
  },

  async showAgent() { if (!this.isPanes()) return this.showAgentSection(true); await this.setSplitOff(false); const l = this.app.workspace.getLeavesOfType(AGENT_VIEW)[0]; if (l) await this.app.workspace.revealLeaf(l); },
  async setSplitOff(off) { this.splitOff = off; this.app.saveLocalStorage(SPLIT_OFF_KEY, off ? '1' : null); if (off) for (const l of this.paneLeaves()) l.detach(); else await this.ensurePanes(); this.updateSplit(); },

  async applyLayout() {
    const ws = this.app.workspace;
    if (this.isPanes()) { if (!this.splitOff) await this.ensurePanes(); }
    else {
      for (const l of ws.getLeavesOfType(MIDDLE_VIEW)) l.detach();
      for (const l of this.paneLeaves()) l.parent?.containerEl?.removeClass?.('split-explorer-pane-group', 'split-explorer-pane-folded');
      if (!this.splitOff && !ws.getLeavesOfType(AGENT_VIEW).length) await this.showAgentSection(false);
    }
    this.updateSplit(true);
  },

  ensurePanes() {
    if (!this.isPanes() || this.splitOff) return Promise.resolve();
    if (this.ensuring) return this.ensuring;
    const ws = this.app?.workspace, files = ws?.getLeavesOfType?.(CORE_VIEW)[0];
    return files ? (this.ensuring = openPanes(this, ws, files).catch((e) => this.fail('panes.open', 'could not open the panes', e)).finally(() => { this.ensuring = null; }).then(() => this.updateSplit())) : Promise.resolve();
  },

  async showAgentSection(reveal) {
    const ws = this.app.workspace;
    let l = ws.getLeavesOfType(AGENT_VIEW)[0];
    if (!l) {
      const files = ws.getLeavesOfType(CORE_VIEW)[0], prev = ws.getMostRecentLeaf();
      l = files ? ws.createLeafBySplit(files, 'horizontal', this.settings.position === 'above') : ws.getLeftLeaf(true);
      await l.setViewState({ type: AGENT_VIEW, active: false });
      if (this.agentViews.has(l.view)) initLeaf(l);
      if (prev && prev !== l) ws.setActiveLeaf(prev, { focus: false });
    }
    if (reveal) await ws.revealLeaf(l);
    this.updateSplit();
    return l;
  },

  hideAgentSection() { for (const l of this.app.workspace.getLeavesOfType(AGENT_VIEW)) l.detach(); this.updateSplit(); },
  async placeAgentSection() { const ls = this.app.workspace.getLeavesOfType(AGENT_VIEW); if (!ls.length || this.isPanes()) return; for (const l of ls) l.detach(); await this.showAgentSection(false); },

  updateSplit(force = false) {
    const ws = this.app.workspace, views = this.explorerViews(), mids = ws.getLeavesOfType(MIDDLE_VIEW);
    this.pruneViews(views);
    if (!this.isPanes() && mids.length && !this.listsRepair) this.listsRepair = scheduleTimeout(() => { this.listsRepair = null; if (!this.isPanes()) for (const l of ws.getLeavesOfType(MIDDLE_VIEW)) l.detach(); }, 1000);
    const middleOpen = mids.length > 0, active = ws.getLeavesOfType(AGENT_VIEW).length > 0 && (!this.isPanes() || !this.splitOff), unified = this.isUnified();
    const panesChanged = middleOpen !== this.middleOpen, changed = force || panesChanged || active !== this.splitActive || unified !== this.wasUnified, sig = layoutSig(this, views, active, unified);
    if (!changed && sig === this.splitSignature) return;
    Object.assign(this, { splitSignature: sig, splitActive: active, wasUnified: unified, middleOpen });
    markGroups(this); this.applyUnified();
    if (changed) this.refresh(); else for (const v of views) this.decorate(v);
    this.applySections();
    if (panesChanged && this.isPanes()) this.publishChange();
  },

  pruneViews(views) {
    const live = new Set(views);
    for (const [v, { observer, repaint }] of this.iconicWatches) if (!live.has(v)) { observer.disconnect(); repaint.cancel?.(); this.iconicWatches.delete(v); }
    for (const v of [...this.rowObservers.keys()]) if (!live.has(v)) this.unwatchRowResize(v);
    for (const [v, row] of [...this.rows.entries()]) if (!live.has(v)) { this.unwatchRowResize(v); row?.remove?.(); this.rows.delete(v); }
    for (const v of [...this.modeButtons.keys()]) if (!live.has(v)) this.removeModeButtons(v);
    for (const v of [...this.viewHooks.keys()]) if (!live.has(v)) this.releaseView(v);
    this.suite?.pruneViews?.(views);
  },

  setAgentFolded(f) { return this.setSectionFolded(AGENT, f); },
  setSectionFolded(key, f) { const ch = this.sections.setFolded(key, f); for (const v of this.explorerViews()) if (this.rows.has(v)) this.paintRow(v); return ch; },
  canFoldSection(key) { return ['upper', 'middle', AGENT].includes(key) && this.isPanes() && this.splitActive && !this.isUnified() && Boolean(this.paneView(key)); },
  applySections() { this.sections.apply(); },
  removeRow(v) { this.unwatchRowResize(v); this.cancelSwitcherMeasure(v); this.rows.get(v)?.remove(); this.rows.delete(v); const el = this.containerOf(v); if (el) { el._orbitPane = false; el.removeClass('split-explorer-pane'); } },
};
