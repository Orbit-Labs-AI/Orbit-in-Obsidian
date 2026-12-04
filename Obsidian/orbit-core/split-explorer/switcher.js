'use strict';

const { AGENT, BIT, HUMAN, ICONS, KINDS, KIND_ICONS, REVEALS_KEY, SCOPE_KEY, SECTIONS, SORT_ORDERS, cancelTimeout, scheduleTimeout } = require('./constants');
const { addMenuItem, setDomFlag, setDomTip } = require('./settings-core');
const { getT } = require('./strings-core');
const { parseSwitcher, ruleKind } = require('./rules');
const { inside, outermostItems } = require('./disk-move');
const { renamedPath } = require('./history');
const { describe, describeFast, isNote, isRoot } = require('./classifier');
const { expandAllNonBlocking, folderPicker } = require('./obsidian-hooks');

module.exports = ({ Menu, TFile, TFolder, setIcon, setTooltip }) => {
  const isItem = (i) => (i instanceof TFile || i instanceof TFolder) && !isRoot(i);
  const saveReveals = (p) => p.app.saveLocalStorage(REVEALS_KEY, p.reveals.size ? [...p.reveals].sort() : null);

  function homeOf(p, item, s) {
    const ch = [];
    for (let c = item; c && !isRoot(c); c = c.parent) ch.unshift(c);
    const o = ch.find((c) => !p.classifier.visible(c, s)) ?? item;
    return o.parent && !isRoot(o.parent) ? o.parent.path : '';
  }

  function foldersWith(p, v, s, k, under = null) {
    const out = [], root = p.scopeFolder(v) ?? p.app.vault.getRoot();
    const walk = (f) => { if (p.classifier.masksOf(f)[k] & BIT[s]) { out.push(f); for (const c of f.children) if (c instanceof TFolder) walk(c); } };
    walk(under ?? root);
    if (!out.includes(root) && !under) out.unshift(root);
    return out;
  }

  function inPaneScope(p, pane, item, d, scope, allowSelf) {
    if (scope) {
      if (!allowSelf && item === scope) return false;
      const sd = describeFast(scope);
      return d.lowerPath === sd.lowerPath || d.lowerPath.startsWith(sd.lowerPrefix);
    }
    if (d.isRoot) return true;
    return d.slash < 0 && !d.folder ? pane === 'upper' : p.paneTops(pane).has(d.top);
  }

  function usableTarget(p, pane, f) {
    if (!(f instanceof TFolder)) return false;
    if (isRoot(f)) return p.allowRootTarget();
    const v = p.paneView(pane), s = v ? p.viewSection(v) : null, a = p.archivePath();
    return Boolean(s && (!a || !inside(f.path, a))) && (f === p.targetFolder(pane) || p.listed(v, f, s));
  }

  function openPicker(p, folders, placeholder, choose) {
    const Picker = folderPicker();
    if (!Picker) return;
    const dp = (f) => f.path.split('/').length;
    const sorted = [...folders].sort((a, b) => (dp(a) === 1) !== (dp(b) === 1) ? (dp(a) === 1 ? -1 : 1) : a.path.localeCompare(b.path));
    if (p.allowRootTarget()) sorted.unshift(p.app.vault.getRoot());
    new Picker(p.app, { folders: sorted, text: (f) => (isRoot(f) ? `/ (${getT().moveRootName})` : f.path), placeholder, choose }).open();
  }

  function paneEntries(p, v, incCreate = true) {
    const t = getT(), es = [], sep = () => { if (es.length && es[es.length - 1]) es.push(null); }, add = (...a) => es.push(a);
    if (incCreate) { add(t.actionNewNote, 'square-pen', () => p.createItem(v, 'file')); add(t.actionNewFolder, 'folder-plus', () => p.createItem(v, 'folder')); sep(); }
    if (p.isPanes() && p.paneOf(v) !== AGENT) {
      const cur = p.scopeFolder(v)?.path ?? '';
      add(t.showAllPane, 'folders', () => p.setScope(v, ''), !cur);
      for (const { folder: f, icon } of p.paneFolders(p.paneOf(v))) add(f.name, icon || 'folder', () => p.setScope(v, f.path, { toggle: true }), cur === f.path);
      sep();
    }
    if (typeof v.setSortOrder === 'function') { for (const o of SORT_ORDERS) add(t.sortOrder[o], null, () => v.setSortOrder(o), v.sortOrder === o); sep(); }
    if (typeof v.tree?.setCollapseAll === 'function' || v.fileItems) {
      add(t.collapseAll, 'chevrons-down-up', () => void expandAllNonBlocking(v, true, () => Boolean(p.unloading)));
      add(t.expandAll, 'chevrons-up-down', () => void expandAllNonBlocking(v, false, () => Boolean(p.unloading)));
    }
    if (typeof v.onToggleAutoReveal === 'function') add(t.autoReveal, 'gallery-vertical', () => v.onToggleAutoReveal(), Boolean(v.autoRevealFile));
    while (es.length && !es[es.length - 1]) es.pop();
    return es;
  }

  const fillMenu = (menu, es) => { for (const e of es) if (!e) menu.addSeparator?.(); else addMenuItem(menu, e[0], e[1], e[2], { checked: e[3] }); };
  const addNewHere = (menu, v, f) => {
    const t = getT();
    addMenuItem(menu, t.newNoteHere, 'square-pen', () => v.createAbstractFile?.('file', f, false), { sec: 'action-primary', own: true });
    addMenuItem(menu, t.newFolderHere, 'folder-plus', () => v.createAbstractFile?.('folder', f, false), { sec: 'action-primary', own: true });
  };

  return {
    saveScopes() { this.app.saveLocalStorage(SCOPE_KEY, Object.keys(this.scopes).length ? { ...this.scopes } : null); },

    paneFolders(pane) {
      if (pane === AGENT) return [];
      const { generation } = this.classifier, { switcher } = this.settings, middleOpen = this.middleOpen !== false;
      if (this.paneCache?.generation !== generation || this.paneCache.switcher !== switcher || this.paneCache.middleOpen !== middleOpen) {
        const { upper, middle } = this.computePaneFolders(middleOpen);
        this.paneCache = { generation, switcher, middleOpen, upper, middle, tops: { upper: new Set(upper.map((e) => e.folder.path)), middle: new Set(middle.map((e) => e.folder.path)) } };
      }
      return this.paneCache[pane] ?? [];
    },

    paneTops(pane) { this.paneFolders(pane); return this.paneCache?.tops?.[pane] ?? new Set(); },

    computePaneFolders(middleOpen = true) {
      const top = this.app.vault.getRoot().children.filter((i) => i instanceof TFolder);
      const find = (n) => top.find((f) => f.name === n) ?? top.find((f) => f.name.toLowerCase() === n.toLowerCase());
      const used = new Set(), gs = [];
      for (const grp of parseSwitcher(this.settings.switcher)) {
        const ls = [];
        for (const { folder: n, icon } of grp) { const f = find(n); if (f && !used.has(f.path)) { used.add(f.path); ls.push({ folder: f, icon }); } }
        if (ls.length) gs.push(ls);
      }
      const rest = top.filter((f) => !used.has(f.path) && this.classifier.shows(f, HUMAN)).sort((a, b) => a.name.localeCompare(b.name)).map((folder) => ({ folder, icon: 'folder' }));
      return !gs.length ? { upper: rest, middle: [] } : middleOpen ? { upper: gs[0], middle: [...gs.slice(1).flat(), ...rest] } : { upper: [...gs.flat(), ...rest], middle: [] };
    },

    paneOfPath(p) { return this.paneTops('middle').has(String(p).split('/')[0]) ? 'middle' : 'upper'; },
    scopeFolder(v = null) { return v ? this.targetFolder(this.paneOf(v)) : null; },

    targetFolder(pane, { picked = false } = {}) {
      if (picked && Object.hasOwn(this.targets, pane)) {
        const p = this.targets[pane], f = p === '' ? this.app.vault.getRoot() : this.vaultItem(p);
        if (usableTarget(this, pane, f)) return f;
        delete this.targets[pane];
      }
      if (!this.isPanes() || !this.splitActive || pane === AGENT || (pane === 'upper' && this.isUnified())) return null;
      const p = this.scopes[pane] ?? this.paneFolders(pane)[0]?.folder.path ?? '', f = p ? this.vaultItem(p) : null;
      return f instanceof TFolder && f.parent && isRoot(f.parent) ? f : null;
    },

    setTarget(v, item) { if (!item || !this.viewSection(v)) return; const f = item instanceof TFolder ? item : item.parent; if (f instanceof TFolder) this.targets[this.paneOf(v)] = isRoot(f) ? '' : f.path; },
    mayList(v, f, s, scope = this.scopeFolder(v)) { const pane = this.paneOf(v); return (!this.isPanes() || pane === AGENT || inPaneScope(this, pane, f, describeFast(f), scope, true)) && (this.classifier.maskOf(f) & BIT[s]) !== 0; },
    activePane() { const v = this.app.workspace.activeLeaf?.view; return this.splitActive && v && this.explorerViews().includes(v) && this.viewSection(v) ? this.paneOf(v) : null; },

    choosePaneFolder(v, kind, create) {
      const pane = this.paneOf(v), s = this.viewSection(v);
      const fs = this.app.vault.getAllLoadedFiles().filter((i) => i instanceof TFolder && !isRoot(i) && usableTarget(this, pane, i) && !this.createRefusal(kind, i, s, { quiet: true }));
      openPicker(this, fs, getT().createPlaceholder, (f) => { this.targets[pane] = isRoot(f) ? '' : f.path; void create(f); });
    },

    createRefusal(kind, f, s = null, opts = {}) {
      const par = f ?? this.app.vault.getRoot(), r = this.mayChange('create', null, isRoot(par) ? '' : par.path, opts);
      if (r) return typeof r === 'string' ? r : r.kind === 'top' || r.kind === 'protected' ? r.kind : r.kind === 'access' ? `access:${String(r.who || '').split(',').map((x) => x.trim()).filter(Boolean).join(',')}` : String(r.kind || r);
      return s && kind !== 'file' && kind !== 'md' && !this.mayWriteRules() && this.classifier.sectionOf(par) !== s ? 'protected' : null;
    },

    allowedParent(f) { const par = f ?? this.app.vault.getRoot(), ok = (x) => x && !this.mayChange('create', null, isRoot(x) ? '' : x.path, { quiet: true }); return ok(par) ? par : [this.targetFolder('upper', { picked: true }), this.suite?.fallbackFolder?.()].find(ok) ?? par; },

    claimCreated(item, v, s) {
      if (v && s) { this.assignCreated(item, s); this.uncover(v, item, s); }
      const sec = s ?? this.classifier.sectionOf(item), panes = this.isPanes() && this.splitActive && !this.isUnified();
      const owner = sec === AGENT ? v ?? this.paneView(AGENT) : panes ? this.paneView(this.paneOfPath(item.path)) : v;
      if (owner) this.created.set(item, owner);
    },

    modeOf(v) { return this.modes[this.modePane(v)] ?? {}; },
    modePane(v) { return this.isPanes() ? this.paneOf(v) : this.agentViews.has(v) ? AGENT : 'upper'; },

    listed(v, item, s = this.viewSection(v), scope = undefined) {
      if (!s || !item) return false;
      const d = describeFast(item), folder = d.folder;
      if (!folder && this.classifier.sectionOf(item) !== s) return false;
      const panes = this.settings.layout === 'panes', pane = this.agentViews.has(v) ? AGENT : this.middleViews.has(v) ? 'middle' : 'upper';
      if (panes) {
        if (pane === AGENT) return folder ? (this.classifier.maskOf(item) & BIT[s]) !== 0 : true;
        if (!inPaneScope(this, pane, item, d, scope === undefined ? this.scopeFolder(v) : scope, false)) return false;
      }
      const shown = this.modes[panes ? pane : this.agentViews.has(v) ? AGENT : 'upper'];
      if (!folder) { const k = this.classifier.kindOf(item); return !k || Boolean(shown?.[k]) || (this.reveals.size > 0 && this.reveals.has(`${k}:${homeOf(this, item, s)}`)); }
      const m = this.classifier.masksOf(item), b = BIT[s];
      if (m.none & b) return true;
      const rec = (m.record & b) !== 0, aud = (m.audit & b) !== 0;
      if (!rec && !aud) return false;
      if (shown && ((rec && shown.record) || (aud && shown.audit))) return true;
      if (!this.reveals.size) return false;
      const h = homeOf(this, item, s);
      return (rec && this.reveals.has(`record:${h}`)) || (aud && this.reveals.has(`audit:${h}`));
    },

    setScope(v, p, { toggle = false } = {}) {
      const pane = this.paneOf(v);
      if (pane === AGENT) return;
      if (this.isSpecialListOpen(v)) this.closeSpecialList(v);
      this.scopes[pane] = toggle && (this.scopeFolder(v)?.path ?? '') === p ? '' : p;
      this.saveScopes(); delete this.targets[pane];
      this.suite?.onScopeChanged?.(v); this.decorate(v);
      v.sort?.(); v.onFileOpen?.(this.app.workspace.getActiveFile());
      this.suite?.expandOwnFolders?.();
    },

    scopeTo(v, item) {
      const cur = this.scopeFolder(v);
      if (!item.path.includes('/')) { if (cur) this.setScope(v, ''); return; }
      const top = item.path.split('/')[0];
      if (cur && cur.path !== top) this.setScope(v, top);
    },

    measureSwitcherSoon(v) {
      if (!this.switcherMeasures.has(v)) this.switcherMeasures.set(v, require('../runtime/frame').frameScheduler(this.frameOf(v)).read(() => { this.switcherMeasures.delete(v); this.syncSwitcherOverflow(v); }));
    },
    cancelSwitcherMeasure(v) { const c = this.switcherMeasures.get(v); if (c) { this.switcherMeasures.delete(v); c(); } },
    unwatchRowResize(v) { this.markScopes?.get(v)?.(); this.markScopes?.delete(v); this.rowObservers?.get(v)?.disconnect(); this.rowObservers?.delete(v); },

    syncSwitcherOverflow(v) {
      const row = this.rows?.get(v);
      if (!row) return;
      const refs = row._refs, wrap = refs?.wrap ?? row.querySelector?.('.split-explorer-switcher-wrap'), left = refs?.left ?? row.querySelector?.('.split-explorer-switcher');
      if (!left) return;
      let { prevBtn, nextBtn } = refs ?? {};
      if (prevBtn === undefined || nextBtn === undefined) {
        const navs = [...(wrap?.querySelectorAll?.('.split-explorer-switcher-nav') ?? row.querySelectorAll?.('.split-explorer-switcher-nav') ?? [])];
        const has = (el, c) => Boolean(el?.hasClass?.(c) || el?.classList?.contains?.(c));
        prevBtn = navs.find((el) => has(el, 'is-prev')) ?? null; nextBtn = navs.find((el) => has(el, 'is-next')) ?? null;
      }
      const sw = Number(left.scrollWidth) || 0, cw = Number(left.clientWidth) || 0, sl = Number(left.scrollLeft) || 0, ov = sw > cw + 1, ovL = ov && sl > 1, ovR = ov && sl + cw < sw - 1;
      for (const [k, cls, val] of [['_orbitOvLeft', 'has-overflow-left', ovL], ['_orbitOvRight', 'has-overflow-right', ovR]]) { if (left[k] !== val) { left[k] = val; left.toggleClass?.(cls, val); wrap?.toggleClass?.(cls, val); } }
      const t = getT(), hL = [], hR = [];
      if (ov) {
        for (const el of refs?.switches ?? left.querySelectorAll?.('.split-explorer-switch') ?? []) {
          const n = el.dataset?.name || el.getAttribute?.('aria-label') || el.dataset?.scope || '';
          if (!n || !Number.isFinite(el.offsetLeft) || !Number.isFinite(el.offsetWidth)) continue;
          const pos = el.offsetLeft - (left.offsetParent && el.offsetParent && el.offsetParent !== left && Number.isFinite(left.offsetLeft) ? left.offsetLeft : 0);
          if (pos < sl - 2) hL.push(n); if (pos + el.offsetWidth > sl + cw + 2) hR.push(n);
        }
      }
      const sync = (b, hide, tip, cnt) => {
        if (!b) return;
        setDomFlag(b, '_orbitHidden', 'is-hidden', hide, 'aria-hidden');
        if (cnt !== undefined && b.dataset && b.dataset.count !== cnt) { b.dataset.count = cnt; b.setAttribute?.('data-count', cnt); }
        setDomTip(b, tip, setTooltip, 'bottom');
      };
      sync(prevBtn, !ovL, hL.length ? t.switcherPrevFolders(hL) : t.switcherPrev);
      sync(nextBtn, !ovR, hR.length ? t.switcherHiddenFolders(hR) : t.switcherNext, ovR && hR.length ? `+${hR.length}` : '');
    },

    paintModeButtons(v) {
      const t = getT();
      let bs = this.modeButtons.get(v);
      if (!bs || !bs.record.isConnected || !bs.audit.isConnected) {
        if (typeof v.headerDom?.addNavButton !== 'function') return;
        bs?.record?.remove(); bs?.audit?.remove(); bs = {};
        for (const k of KINDS) { const el = v.headerDom.addNavButton(KIND_ICONS[k], '', () => this.setMode(v, k, !this.modeOf(v)[k]), 'split-explorer-mode-button'); if (!el.querySelector('svg')) setIcon(el, k === 'audit' ? 'file-search' : 'history'); bs[k] = el; }
        this.modeButtons.set(v, bs);
      }
      for (const k of KINDS) { const el = bs[k], on = Boolean(this.modeOf(v)[k]); el.toggleClass('is-active', on); el.setAttribute('aria-pressed', String(on)); setDomTip(el, t.modeButton[k], setTooltip); }
    },

    removeModeButtons(v) { const b = this.modeButtons.get(v); b?.record?.remove(); b?.audit?.remove(); this.modeButtons.delete(v); },

    setMode(v, k, on) {
      const pane = this.modePane(v);
      if (!KINDS.includes(k) || (this.isPanes() && pane === AGENT) || this.isSpecialListOpen(v)) return;
      this.modes[pane] = { ...this.modes[pane], [k]: Boolean(on) };
      this.decorate(v);
      const s = this.viewSection(v);
      if (s) this.refreshFolders(v, foldersWith(this, v, s, k));
    },

    revealIn(f, k, on) {
      const key = `${k}:${f && !isRoot(f) ? f.path : ''}`;
      if (on) this.reveals.add(key); else this.reveals.delete(key);
      saveReveals(this);
      for (const v of this.explorerViews()) { const s = this.viewSection(v); if (s) { const ls = foldersWith(this, v, s, k, f); if (ls.length) this.refreshFolders(v, ls); } }
    },

    uncover(v, item, s) {
      if (!s || this.listed(v, item, s)) return;
      const k = KINDS.find((e) => this.classifier.visible(item, s, e));
      if (!k) return;
      const h = homeOf(this, item, s), f = h ? this.vaultItem(h) : this.app.vault.getRoot();
      if (f instanceof TFolder) this.revealIn(f, k, true);
    },

    renameReveals(oldPath, newPath) {
      let ch = false;
      for (const key of [...this.reveals]) {
        const at = key.indexOf(':'), p = key.slice(at + 1);
        if (p && inside(p, oldPath)) { this.reveals.delete(key); this.reveals.add(`${key.slice(0, at)}:${renamedPath(p, oldPath, newPath)}`); ch = true; }
      }
      if (ch) saveReveals(this);
    },

    kindCounts() {
      const c = this.classifier;
      if (this.kindTotals?.generation !== c.generation) {
        const tot = { generation: c.generation, record: 0, audit: 0 };
        for (const f of this.app.vault.getFiles()) { const k = c.isDisplayable(f) ? c.kindOf(f) : null; if (k) tot[k]++; }
        this.kindTotals = tot;
      }
      return this.kindTotals;
    },

    createItem(v, kind, ev) {
      this.headerClick = v; scheduleTimeout(() => { if (this.headerClick === v) this.headerClick = null; }, 0);
      const fn = kind === 'folder' ? v.onCreateNewFolderClick : v.onCreateNewNoteClick;
      if (typeof fn === 'function') fn.call(v, ev ?? (typeof MouseEvent === 'function' ? new MouseEvent('click') : null)); else v.createAbstractFile?.(kind, null, 'tab');
    },

    newMenu(v, ev) { if (typeof Menu !== 'function') return; const t = getT(), m = new Menu(); addMenuItem(m, t.actionNewNote, 'square-pen', () => this.createItem(v, 'file')); addMenuItem(m, t.actionNewFolder, 'folder-plus', () => this.createItem(v, 'folder')); m.showAtMouseEvent(ev); },
    moreMenu(v, ev) { if (typeof Menu !== 'function' || !v) return; const m = new Menu(); fillMenu(m, paneEntries(this, v, true)); m.showAtMouseEvent(ev); },

    folderMenu(v, f, ev) {
      if (typeof Menu !== 'function' || !v || !(f instanceof TFolder)) return;
      ev?.preventDefault?.(); ev?.stopPropagation?.(); this.setTarget(v, f);
      if (this.splitActive) { cancelTimeout(this.contextTimer); this.contextView = v; this.contextTimer = scheduleTimeout(() => { if (this.contextView === v) this.contextView = null; }, 0); }
      const m = new Menu();
      addNewHere(m, v, f);
      this.app.workspace?.trigger?.('file-menu', m, f, 'file-explorer-context-menu', v.leaf ?? null);
      if (!m._splitExplorerHandled) this.addMenuItems(m, [f], 'file-explorer-context-menu', v.leaf ?? null);
      m.showAtMouseEvent?.(ev);
    },

    addMenuItems(menu, files, source = null, leaf = null) {
      if (menu && typeof menu === 'object') menu._splitExplorerHandled = true;
      const t = getT(), items = files.filter(isItem), own = (mi) => ((mi.splitExplorerOwn = true), mi);
      if (this.splitActive) this.suite?.guardMenu?.(menu, items);
      const vs = source === 'file-explorer-context-menu' ? this.explorerViews() : [];
      const v = source === 'file-explorer-context-menu' ? ([this.contextView, leaf?.view, this.app.workspace.activeLeaf?.view].find((x) => x && vs.includes(x)) ?? null) : null;
      if (items.length === 1 && items[0] instanceof TFile && items[0].parent && v) addNewHere(menu, v, items[0].parent);
      if (items.length === 1) this.suite?.addSingleItemMenus?.(menu, items[0], own);
      const tops = Boolean(this.refusalOf('move', items, undefined, { quiet: true }));
      if (items.length && !tops) addMenuItem(menu, items.length === 1 ? t.moveToMenu : t.moveManyToMenu(items.length), 'folder-input', () => this.pickFolder(items), { sec: 'action', own: true });
      const arch = this.archivePath(), archivable = arch && !tops ? items.filter((i) => !inside(i.path, arch) && !inside(arch, i.path)) : [];
      if (archivable.length) addMenuItem(menu, t.archiveMenu, 'archive', () => this.archiveItems(archivable), { sec: 'action', own: true });
      if (!this.splitActive) return;
      const c = this.classifier;
      for (const s of SECTIONS) { const mv = items.filter((i) => c.sectionOf(i) !== s); if (mv.length) addMenuItem(menu, items.length === 1 ? t.moveTo[s] : t.moveManyTo[s](mv.length), ICONS[s], () => this.moveItems(mv, s), { sec: 'action' }); }
      const dir = items.length === 1 && items[0] instanceof TFolder ? items[0] : null, fSec = dir ? c.revealSection(dir) : null;
      if (dir && c.visible(dir, fSec)) for (const k of KINDS) if (c.masksOf(dir)[k] & BIT[fSec]) { const on = this.reveals.has(`${k}:${dir.path}`); addMenuItem(menu, on ? t.hideHere[k] : t.showHere[k], KIND_ICONS[k], () => this.revealIn(dir, k, !on), { sec: 'action' }); }
      const untagged = (i) => { const l = ruleKind(c.kinds, describe(i)); return l === undefined ? c.kindOf(i.parent) : l; };
      for (const k of KINDS) {
        const set = items.filter((i) => c.kindOf(i) !== k), clr = items.filter((i) => c.kindOf(i) === k && (!isNote(i) || (c.tagKinds.get(i) === k && untagged(i) !== k)));
        if (set.length) addMenuItem(menu, items.length === 1 ? t.markMenu[k] : t.markManyMenu[k](set.length), KIND_ICONS[k], () => this.markItems(set, k, true), { sec: 'action' });
        if (clr.length) addMenuItem(menu, items.length === 1 ? t.unmarkMenu[k] : t.unmarkManyMenu[k](clr.length), 'list-restart', () => this.markItems(clr, k, false), { sec: 'action' });
      }
      if (source === 'file-explorer-context-menu' && this.isPanes() && v) {
        const es = paneEntries(this, v, false), list = es.filter(Boolean);
        if (!list.length) return;
        let sub = false;
        menu.addItem((mi) => {
          own(mi).setSection?.('pane-view');
          if (typeof mi.setSubmenu === 'function') { mi.setTitle(t.paneOptions).setIcon?.('sliders-horizontal'); const sm = mi.setSubmenu(); if (sm) { sub = true; fillMenu(sm, es); return; } }
          const [ti, ic, fn, ch] = list[0]; mi.setTitle(ti); if (ic) mi.setIcon?.(ic); if (ch !== undefined) mi.setChecked?.(ch); mi.onClick(fn);
        });
        if (!sub) for (const [ti, ic, fn, ch] of list.slice(1)) addMenuItem(menu, ti, ic, fn, { sec: 'pane-view', own: true, checked: ch });
      }
    },

    pickFolder(files) {
      const items = outermostItems(files.filter(isItem));
      if (!items.length) return;
      const r = this.refusalOf('move', items);
      if (r) { this.noticeRefusal(r); return; }
      const fs = this.app.vault.getAllLoadedFiles().filter((i) => i instanceof TFolder && !isRoot(i) && !items.some((m) => m instanceof TFolder && inside(i.path, m.path)) && !this.protects(i.path));
      openPicker(this, fs, getT().movePlaceholder, (f) => void this.moveToFolder(items, f));
    },
  };
};
