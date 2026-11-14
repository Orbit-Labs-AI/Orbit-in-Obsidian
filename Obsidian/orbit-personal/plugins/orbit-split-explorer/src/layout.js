'use strict';

let Menu, setIcon, setTooltip, debounce;
try { ({ Menu, setIcon, setTooltip, debounce } = require('obsidian')); } catch {}

const {
  AGENT,
  HUMAN,
  KINDS,
  KIND_ICONS,
  REVIEW_ICON,
  ICONS,
  AGENT_VIEW,
  MIDDLE_VIEW,
  CORE_VIEW,
  PANE_SIZES,
  SORT_ORDERS,
  FOLDED_ROW_HEIGHT,
  AGENT_FOLD_KEY,
  AGENT_HEIGHT_KEY,
  AGENT_DIMENSION,
  SPLIT_OFF_KEY,
  UNIFIED_KEY,
} = require('./constants');
const { T } = require('./strings');
const { UnavailableView, wrapMethod } = require('./modals');
const { addClass, removeClass, toggleClass, emptyEl, makeDiv } = require('./dom');

function makeDebounce(fn, wait, immediate) {
  if (typeof debounce === 'function') return debounce(fn, wait, immediate);
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; fn(...args); }, wait);
  };
  wrapped.cancel = () => { clearTimeout(timer); timer = null; };
  return wrapped;
}

const layoutMethods = {
  createPaneView(leaf, pane) {
    const type = pane === 'agent' ? AGENT_VIEW : MIDDLE_VIEW;
    const create = this.app.viewRegistry.getViewCreatorByType(CORE_VIEW);
    if (!create) return new UnavailableView(leaf, type);
    const view = create(leaf);
    view.getViewType = () => type;
    view.getDisplayText = () => (pane === 'agent' ? T.section[AGENT] : T.paneMiddle);
    view.icon = pane === 'agent' ? ICONS[AGENT] : 'folders';
    const getState = view.getState;
    view.getState = function (...args) {
      return { ...(getState?.apply(this, args) ?? {}), splitPane: pane };
    };
    if (view.tree) view.tree.id = type;
    (pane === 'agent' ? this.agentViews : this.middleViews).add(view);
    this.patchExplorer(Object.getPrototypeOf(view));
    return view;
  },

  agentLeaves() {
    return this.app.workspace.getLeavesOfType(AGENT_VIEW);
  },

  middleLeaves() {
    return this.app.workspace.getLeavesOfType(MIDDLE_VIEW);
  },

  paneLeaves() {
    return [...this.middleLeaves(), ...this.agentLeaves()];
  },

  explorerViews() {
    const { workspace } = this.app;
    return [...workspace.getLeavesOfType(CORE_VIEW), ...this.middleLeaves(), ...this.agentLeaves()]
      .map((leaf) => leaf.view)
      .filter((view) => typeof view?.getSortedFolderItems === 'function' && typeof view.requestSort === 'function');
  },

  paneOf(view) {
    if (this.agentViews.has(view)) return 'agent';
    return this.middleViews.has(view) ? 'middle' : 'upper';
  },

  paneView(pane) {
    return this.explorerViews().find((view) => this.paneOf(view) === pane) ?? null;
  },

  viewSection(view) {
    if (this.agentViews.has(view)) return AGENT;
    if (!this.splitActive) return null;
    if (this.middleViews.has(view)) return this.isPanes() ? HUMAN : null;
    return this.isUnified() ? null : HUMAN;
  },

  isPanes() {
    return this.settings.layout === 'panes';
  },

  /* ----- The unified view ----- */

  canUnify() {
    return this.isPanes() && !this.splitOff;
  },

  isUnified() {
    return Boolean(this.unified) && this.canUnify();
  },

  setUnified(on) {
    const next = Boolean(on);
    if (next === Boolean(this.unified)) return;
    this.unified = next;
    this.app.saveLocalStorage?.(UNIFIED_KEY, next ? '1' : null);
    this.timed('view.switch', () => {
      this.wasUnified = this.isUnified();
      this.applyUnified();
      this.refresh();
    }, { unified: next });
  },

  applyUnified() {
    const on = this.isUnified();
    if (typeof document !== 'undefined') toggleClass(document.body, 'split-explorer-unified', on);
    const leaves = this.paneLeaves();
    const groups = new Set(leaves.map((leaf) => leaf.parent).filter(Boolean));
    this.unifiedHidden = this.unifiedHidden ?? new Set();
    const keep = new Set([...groups].map((group) => group.containerEl));
    for (const el of this.unifiedHidden) {
      if (keep.has(el)) continue;
      removeClass(el, 'split-explorer-unified-hidden');
      this.unifiedHidden.delete(el);
    }
    for (const group of groups) {
      const hide = on && (group.children ?? []).every((child) => leaves.includes(child));
      toggleClass(group.containerEl, 'split-explorer-unified-hidden', hide);
      if (hide && group.containerEl) this.unifiedHidden.add(group.containerEl);
    }
    this.paintTopSwitch();
  },

  topTabGroup() {
    const { workspace } = this.app;
    const left = workspace.leftSplit;
    if (!left) return null;
    const files = workspace.getLeavesOfType(CORE_VIEW).find((leaf) => leaf.getRoot?.() === left);
    if (files?.parent?.tabHeaderContainerEl) return files.parent;
    const first = (node) => (node?.tabHeaderContainerEl ? node : (node?.children ?? []).map(first).find(Boolean) ?? null);
    return first(left);
  },

  paintTopSwitch() {
    const group = this.unloading || !this.canUnify() ? null : this.topTabGroup();
    const container = group?.tabHeaderContainerEl ?? null;
    let el = this.topSwitch;
    if (el && (!container || el.parentElement !== container)) el.remove();
    if (!container) return;
    if (!el) {
      el = this.topSwitch = makeDiv('workspace-tab-header tappable split-explorer-view-switch', { role: 'button', tabindex: '0' });
      const innerWrap = typeof el.createDiv === 'function'
        ? el.createDiv({ cls: 'workspace-tab-header-inner' })
        : el.appendChild(makeDiv('workspace-tab-header-inner'));
      if (typeof innerWrap.createDiv === 'function') innerWrap.createDiv({ cls: 'workspace-tab-header-inner-icon' });
      else innerWrap.appendChild(makeDiv('workspace-tab-header-inner-icon'));
      const toggle = (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.setUnified(!this.unified);
      };
      el.addEventListener('click', toggle);
      el.addEventListener('mousedown', (event) => event.stopPropagation());
      el.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') toggle(event);
      });
    }
    const inner = group.tabsInnerEl ?? container.querySelector(':scope > .workspace-tab-header-container-inner');
    const after = inner?.parentElement === container ? inner : null;
    if (el.parentElement !== container || (after && el.previousElementSibling !== after)) {
      container.insertBefore(el, after ? after.nextSibling : container.firstChild);
    }
    const unified = this.isUnified();
    const tip = unified ? T.viewSwitch.split : T.viewSwitch.unified;
    if (el.dataset.tip !== tip) {
      el.dataset.tip = tip;
      el.setAttribute('aria-label', tip);
      setTooltip?.(el, tip, { placement: 'bottom' });
      const icon = el.querySelector('.workspace-tab-header-inner-icon');
      if (icon) {
        setIcon?.(icon, unified ? 'rows-3' : 'list-tree');
        if (!icon.querySelector?.('svg')) setIcon?.(icon, unified ? 'layout-list' : 'folder-tree');
      }
    }
    toggleClass(el, 'is-on', unified);
    el.setAttribute('aria-pressed', String(unified));
  },

  async showAgent() {
    if (!this.isPanes()) return this.showAgentSection(true);
    this.setSplitOff(false);
    await this.ensurePanes();
    const leaf = this.agentLeaves()[0];
    if (leaf) await this.app.workspace.revealLeaf(leaf);
  },

  async setSplitOff(off) {
    this.splitOff = off;
    this.app.saveLocalStorage?.(SPLIT_OFF_KEY, off ? '1' : null);
    if (off) for (const leaf of this.paneLeaves()) leaf.detach();
    else await this.ensurePanes();
    this.updateSplit();
  },

  async applyLayout() {
    if (this.isPanes()) {
      if (!this.splitOff) await this.ensurePanes();
    } else {
      for (const leaf of this.middleLeaves()) leaf.detach();
      for (const el of this.markedPaneGroups ?? []) removeClass(el, 'split-explorer-pane-group');
      this.markedPaneGroups?.clear?.();
      for (const leaf of this.paneLeaves()) removeClass(leaf.parent?.containerEl, 'split-explorer-pane-group', 'split-explorer-pane-folded');
      if (!this.splitOff && this.agentLeaves().length === 0) await this.showAgentSection(false);
    }
    this.updateSplit(true);
  },

  async waitForPanes() {
    const wantMiddle = this.paneFolders('middle').length > 0;
    for (let waited = 0; waited < 1500 && !this.unloading; waited += 50) {
      if (this.agentLeaves().length && (!wantMiddle || this.middleLeaves().length)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  },

  async ensurePanes() {
    if (!this.isPanes() || this.splitOff || this.ensuring) return;
    const workspace = this.app?.workspace;
    const files = workspace?.getLeavesOfType?.(CORE_VIEW)[0];
    if (!files) return;
    this.ensuring = true;
    try {
      const previous = workspace.getMostRecentLeaf();
      for (const leaves of [this.middleLeaves(), this.agentLeaves()]) for (const extra of leaves.slice(1)) extra.detach();
      const wantMiddle = this.paneFolders('middle').length > 0;
      let middle = this.middleLeaves()[0] ?? null;
      let agent = this.agentLeaves()[0] ?? null;
      let created = false;
      if (!wantMiddle && middle) {
        middle.detach();
        middle = null;
      }
      if (wantMiddle && !middle) {
        middle = workspace.createLeafBySplit(files, 'horizontal', false);
        await middle.setViewState({ type: MIDDLE_VIEW, active: false, state: { splitPane: 'middle' } });
        created = true;
      }
      if (!agent) {
        agent = workspace.createLeafBySplit(middle ?? files, 'horizontal', false);
        await agent.setViewState({ type: AGENT_VIEW, active: false, state: { splitPane: 'agent' } });
        created = true;
      }
      for (const leaf of [middle, agent]) {
        if (!leaf) continue;
        if (created && typeof leaf.view?.sort === 'function') {
          leaf.view.sort();
          leaf.view.tree?.loadFolds?.();
        }
      }
      this.markPaneGroups();
      if (created) this.sizePanes(files, middle, agent);
      if (created && previous && workspace.getMostRecentLeaf() !== previous) workspace.setActiveLeaf(previous, { focus: false });
    } finally {
      this.ensuring = false;
    }
    this.updateSplit();
  },

  // SLICE7-05: track marked containers so detached/re-grouped tabs never keep orphaned pane-group styling.
  markPaneGroups() {
    const panes = this.isPanes() && !this.splitOff;
    this.markedPaneGroups = this.markedPaneGroups ?? new Set();
    const active = new Set();
    for (const leaf of this.paneLeaves()) {
      const group = leaf.parent;
      const el = group?.containerEl;
      if (panes && (group?.children?.length ?? 1) === 1 && el) active.add(el);
    }
    for (const el of this.markedPaneGroups) {
      if (active.has(el)) continue;
      removeClass(el, 'split-explorer-pane-group');
      this.markedPaneGroups.delete(el);
    }
    for (const el of active) {
      addClass(el, 'split-explorer-pane-group');
      this.markedPaneGroups.add(el);
    }
  },

  sizePanes(files, middle, agent) {
    const groups = [[files, PANE_SIZES.upper], [middle, PANE_SIZES.middle], [agent, PANE_SIZES.agent]]
      .filter(([leaf]) => leaf).map(([leaf, size]) => [leaf.parent, size]);
    const split = groups[0][0]?.parent;
    if (!split || groups.some(([group]) => group?.parent !== split) || split.children?.length !== groups.length) return;
    if (groups.some(([group]) => typeof group.setDimension !== 'function')) return;
    const total = groups.reduce((sum, [, size]) => sum + size, 0);
    for (const [group, size] of groups) group.setDimension(Math.round((size / total) * 100));
    this.app.workspace.requestSaveLayout();
  },

  async showAgentSection(reveal) {
    const { workspace } = this.app;
    let leaf = this.agentLeaves()[0];
    if (!leaf) {
      const files = workspace.getLeavesOfType(CORE_VIEW)[0];
      const previous = workspace.getMostRecentLeaf();
      const above = this.settings.position === 'above';
      leaf = files ? workspace.createLeafBySplit(files, 'horizontal', above) : workspace.getLeftLeaf(true);
      await leaf.setViewState({ type: AGENT_VIEW, active: false });
      if (this.agentViews.has(leaf.view)) {
        leaf.view.sort();
        leaf.view.tree?.loadFolds?.();
      }
      if (files) this.sizeSections(leaf, files);
      if (previous && previous !== leaf) workspace.setActiveLeaf(previous, { focus: false });
    }
    if (reveal) await workspace.revealLeaf(leaf);
    this.updateSplit();
    return leaf;
  },

  hideAgentSection() {
    for (const leaf of this.agentLeaves()) leaf.detach();
    this.updateSplit();
  },

  sizeSections(agentLeaf, filesLeaf) {
    const agentGroup = agentLeaf.parent;
    const filesGroup = filesLeaf.parent;
    const split = agentGroup?.parent;
    if (!split || split !== filesGroup?.parent || split.children?.length !== 2) return;
    if (typeof agentGroup.setDimension !== 'function') return;
    agentGroup.setDimension(35);
    filesGroup.setDimension(65);
    this.app.workspace.requestSaveLayout();
  },

  async placeAgentSection() {
    const leaves = this.agentLeaves();
    if (leaves.length === 0 || this.isPanes()) return;
    for (const leaf of leaves) leaf.detach();
    await this.showAgentSection(false);
  },

  updateSplit(force = false) {
    const views = this.explorerViews();
    for (const [view, { observer }] of this.iconicWatches) {
      if (!views.includes(view)) {
        observer.disconnect();
        this.iconicWatches.delete(view);
      }
    }
    for (const view of [...this.reviewLists.keys()]) if (!views.includes(view)) this.closeReviewList(view);
    if (this.isPanes() && !this.splitOff && !this.ensuring
      && (this.agentLeaves().length !== 1 || this.middleLeaves().length !== (this.paneFolders('middle').length ? 1 : 0))) this.repairPanes();
    if (!this.isPanes() && this.middleLeaves().length) this.repairLists();
    this.markPaneGroups();
    this.applyAgentFold();
    const active = this.isPanes() ? !this.splitOff : this.agentLeaves().length > 0;
    const unified = this.isUnified();
    this.applyUnified();
    if (active === this.splitActive && !force && unified === this.wasUnified) {
      for (const view of views) this.decorate(view);
      return;
    }
    this.splitActive = active;
    this.wasUnified = this.isUnified();
    this.applyUnified();
    this.refresh();
  },

  repairLists() {
    if (this.listsRepair) return;
    this.listsRepair = window.setTimeout(() => {
      this.listsRepair = null;
      if (!this.isPanes()) for (const leaf of this.middleLeaves()) leaf.detach();
    }, 1000);
  },

  refresh() {
    this.classifier.invalidate();
    this.paneCache = null;
    const active = this.app.workspace.getActiveFile();
    for (const view of this.explorerViews()) {
      this.decorate(view);
      view.requestSort();
      view.onFileOpen(active);
    }
  },

  /* ----- Decorating views & pane rows ----- */

  decorate(view) {
    const section = this.viewSection(view);
    const list = view.navFileContainerEl;
    const container = list?.parentElement;
    if (!container) return;
    let label = container.querySelector(':scope > .split-explorer-label');
    if (section && this.settings.labels && !this.isPanes()) {
      if (!label) {
        label = this.createLabel();
        container.insertBefore(label, list);
      }
      if (label.dataset.section !== section || label.dataset.text !== T.section[section]) {
        label.dataset.section = section;
        label.dataset.text = T.section[section];
        emptyEl(label);
        if (typeof label.createSpan === 'function') {
          setIcon?.(label.createSpan({ cls: 'split-explorer-label-icon' }), ICONS[section]);
          label.createSpan({ cls: 'split-explorer-label-text', text: T.section[section] });
        }
      }
    } else label?.remove?.();

    let hint = container.querySelector(':scope > .split-explorer-empty');
    if (section === AGENT) {
      if (!hint) {
        hint = makeDiv('split-explorer-empty');
        container.insertBefore(hint, list);
      }
      if (typeof hint.setText === 'function') hint.setText(this.isPanes() ? T.emptySwitch(this.settings.property) : T.empty(this.settings.property));
      else hint.textContent = this.isPanes() ? T.emptySwitch(this.settings.property) : T.empty(this.settings.property);
    } else {
      hint?.remove?.();
      removeClass(container, 'split-explorer-is-empty');
    }
    if (section && this.isPanes()) this.paintRow(view);
    else this.removeRow(view);
    if (section && !this.isPanes()) this.paintModeButtons(view);
    else this.removeModeButtons(view);
    this.syncReviewList(view);
    if (section && (this.agentViews.has(view) || this.middleViews.has(view))) this.watchIconic(view);
    this.watchDrops(view);
    this.watchEvents(view);
    if (section) {
      this.watchHeader(view);
      this.watchSearch(view);
    }
  },

  undecorate(view) {
    this.closeReviewList(view);
    this.removeRow(view);
    this.removeModeButtons(view);
    const container = view.navFileContainerEl?.parentElement;
    if (!container) return;
    container.querySelector(':scope > .split-explorer-label')?.remove?.();
    container.querySelector(':scope > .split-explorer-empty')?.remove?.();
    removeClass(container, 'split-explorer-is-empty', 'split-explorer-drop-target');
  },

  // SLICE7-05: Panes header row includes a Search/Filter action button & active state sync.
  paintRow(view) {
    const container = this.containerOf(view);
    if (!container) return;
    const pane = this.paneOf(view);
    addClass(container, 'split-explorer-pane');
    let row = this.rows.get(view);
    if (!row || row.parentElement !== container) {
      row?.remove?.();
      row = makeDiv('split-explorer-row');
      const header = view.headerDom?.navHeaderEl;
      container.insertBefore(row, header?.parentElement === container ? header : container.firstChild);
      this.rows.set(view, row);
    }
    const folders = this.paneFolders(pane);
    const key = JSON.stringify([pane, folders.map(({ folder, icon }) => [folder.path, icon]), T.section[AGENT], T.actionNew, T.actionFilter]);
    if (row.dataset.key !== key) {
      row.dataset.key = key;
      emptyEl(row);
      const left = typeof row.createDiv === 'function'
        ? row.createDiv({ cls: 'split-explorer-switcher', attr: { role: 'toolbar' } })
        : row.appendChild(makeDiv('split-explorer-switcher', { role: 'toolbar' }));
      if (pane === 'agent') {
        const mark = typeof left.createDiv === 'function'
          ? left.createDiv({ cls: 'clickable-icon split-explorer-pane-mark', attr: { role: 'button', tabindex: '0' } })
          : left.appendChild(makeDiv('clickable-icon split-explorer-pane-mark', { role: 'button', tabindex: '0' }));
        setIcon?.(mark, ICONS[AGENT]);
        mark.addEventListener('click', () => this.setAgentFolded(!this.agentFolded));
        mark.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.setAgentFolded(!this.agentFolded);
        });
      }
      for (const { folder, icon } of folders) {
        const path = folder.path;
        const el = typeof left.createDiv === 'function'
          ? left.createDiv({ cls: 'clickable-icon split-explorer-switch', attr: { role: 'button', tabindex: '0', 'aria-label': folder.name } })
          : left.appendChild(makeDiv('clickable-icon split-explorer-switch', { role: 'button', tabindex: '0', 'aria-label': folder.name }));
        el.dataset.scope = path;
        setIcon?.(el, icon);
        if (!el.querySelector?.('svg')) setIcon?.(el, 'folder');
        setTooltip?.(el, folder.name, { placement: 'bottom' });
        el.addEventListener('click', () => this.setScope(view, path, { toggle: true }));
        el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.setScope(view, path, { toggle: true });
        });
        this.dropTarget(el, (items, over) => this.dropOnFolderIcon(items, path, over));
      }
      const right = typeof row.createDiv === 'function'
        ? row.createDiv({ cls: 'split-explorer-actions' })
        : row.appendChild(makeDiv('split-explorer-actions'));
      const action = (icon, label, onClick, cls = '') => {
        const fullCls = `clickable-icon split-explorer-action ${cls}`.trim();
        const el = typeof right.createDiv === 'function'
          ? right.createDiv({ cls: fullCls, attr: { role: 'button', tabindex: '0', 'aria-label': label } })
          : right.appendChild(makeDiv(fullCls, { role: 'button', tabindex: '0', 'aria-label': label }));
        setIcon?.(el, icon);
        setTooltip?.(el, label, { placement: 'bottom' });
        el.addEventListener('click', (event) => onClick(event, el));
        el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onClick(event, el);
        });
        return el;
      };
      const create = action('square-pen', T.actionNew, (event) => this.createItem(view, 'file', event));
      create.dataset.action = 'new';
      create.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        this.newMenu(view, event);
      });
      const filter = action('search', T.actionFilter, () => this.toggleFilter(view), 'split-explorer-filter-button');
      filter.dataset.action = 'filter';
      if (pane !== 'agent') {
        const review = action(REVIEW_ICON, T.reviewButton(0), () => this.setReview(view, !this.modeOf(view).review), 'split-explorer-mode-button split-explorer-review-button');
        review.dataset.kind = 'review';
        if (!review.querySelector?.('svg')) setIcon?.(review, 'mail');
        for (const kind of KINDS) {
          const el = action(KIND_ICONS[kind], T.modeButton[kind], () => this.setMode(view, kind, !this.modeOf(view)[kind]), 'split-explorer-mode-button');
          el.dataset.kind = kind;
          if (!el.querySelector?.('svg')) setIcon?.(el, kind === 'audit' ? 'file-search' : 'history');
        }
      }
      action('more-horizontal', T.actionMore, (event) => this.moreMenu(view, event));
    }
    const mark = row.querySelector('.split-explorer-pane-mark');
    if (mark) {
      const tip = T.agentFold[this.agentFolded ? 'unfold' : 'fold'];
      toggleClass(mark, 'is-active', this.agentFolded);
      mark.setAttribute('aria-pressed', String(this.agentFolded));
      if (mark.dataset.tip !== tip) {
        mark.dataset.tip = tip;
        mark.setAttribute('aria-label', tip);
        setTooltip?.(mark, tip, { placement: 'bottom' });
      }
    }
    const current = this.scopeFolder(view)?.path ?? '';
    for (const el of row.querySelectorAll('.split-explorer-switch')) {
      const active = Boolean(current) && el.dataset.scope === current;
      toggleClass(el, 'is-active', active);
      el.setAttribute('aria-pressed', String(active));
    }
    const reviewing = Boolean(this.modeOf(view).review);
    for (const el of row.querySelectorAll('.split-explorer-mode-button')) {
      const active = Boolean(this.modeOf(view)[el.dataset.kind]);
      const off = reviewing && el.dataset.kind !== 'review';
      toggleClass(el, 'is-active', active);
      el.setAttribute('aria-pressed', String(active));
      toggleClass(el, 'is-disabled', off);
      el.setAttribute('aria-disabled', String(off));
    }
    const review = row.querySelector('.split-explorer-review-button');
    if (review) {
      toggleClass(review, 'split-explorer-hidden', !this.reviewable(view));
      const count = this.reviewCount(view);
      const text = count ? String(count > 99 ? '99+' : count) : '';
      if (review.dataset.count !== text) review.dataset.count = text;
      toggleClass(review, 'is-empty', !count);
      const tip = T.reviewButton(count);
      if (review.dataset.tip !== tip) {
        review.dataset.tip = tip;
        review.setAttribute('aria-label', tip);
        setTooltip?.(review, tip, { placement: 'bottom' });
      }
    }
    this.syncSearchButton(view);
  },

  syncSearchButton(view) {
    const row = this.rows?.get(view);
    const btn = row?.querySelector?.('.split-explorer-filter-button');
    if (!btn) return;
    const active = Boolean(view?.tree?.filter || view?.searchEl?.isShown?.());
    toggleClass(btn, 'is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  },

  toggleFilter(view) {
    if (!view) return false;
    if (typeof view.toggleSearch === 'function') {
      view.toggleSearch();
    } else if (typeof view.onToggleSearch === 'function') {
      view.onToggleSearch();
    } else {
      const nativeBtn = view.searchButtonEl ?? [...(view.headerDom?.navButtonsContainerEl?.querySelectorAll?.('.clickable-icon, button, .nav-action-button') ?? [])]
        .find((el) => el.dataset?.action === 'search'
          || Boolean(el.querySelector?.('.lucide-search'))
          || /search|filter|筛选|搜索/i.test(el.getAttribute?.('aria-label') || ''));
      if (typeof nativeBtn?.click === 'function') {
        nativeBtn.click();
      } else {
        const input = view.containerEl?.querySelector?.('.nav-header input[type="search"], .nav-header .search-input-container input');
        if (input) {
          const activeDoc = input.ownerDocument;
          if ((activeDoc && activeDoc.activeElement === input) || view.tree?.filter) {
            input.value = '';
            view.tree?.setSearchFilter?.('');
            input.blur?.();
          } else {
            input.focus?.();
          }
        } else if (typeof view.tree?.setSearchFilter === 'function') {
          view.tree.setSearchFilter(view.tree.filter ? '' : '');
        }
      }
    }
    this.syncSearchButton(view);
    return true;
  },

  setAgentFolded(folded) {
    this.agentFolded = Boolean(folded);
    this.app.saveLocalStorage?.(AGENT_FOLD_KEY, this.agentFolded ? '1' : '0');
    if (this.agentFolded) {
      const dimension = this.agentLeaves()[0]?.parent?.dimension;
      this.app.saveLocalStorage?.(AGENT_HEIGHT_KEY, Number.isFinite(dimension) && dimension >= 5 && dimension < 100 ? String(dimension) : null);
    }
    for (const leaf of this.agentLeaves()) if (leaf.view && this.rows.has(leaf.view)) this.paintRow(leaf.view);
    this.applyAgentFold();
  },

  // SLICE7-05: clean stale folded class, inline height var, and dataset flag whenever a group leaves Agent fold.
  applyAgentFold() {
    const fold = this.agentFolded && this.isPanes() && this.splitActive;
    this.foldedGroups = this.foldedGroups ?? new Set();
    const active = new Set();
    for (const leaf of this.agentLeaves()) {
      const group = leaf.parent;
      const el = group?.containerEl;
      if (!el) continue;
      const folded = fold && (group.children?.length ?? 1) === 1;
      if (folded) {
        active.add(el);
        this.foldedGroups.add(el);
        if (el.dataset?.foldMeasured !== '1') {
          const row = leaf.view ? this.rows.get(leaf.view) : null;
          const measured = Math.ceil(row?.getBoundingClientRect?.().height || 0);
          const height = measured >= 20 ? measured + 2 : FOLDED_ROW_HEIGHT;
          el.style?.setProperty?.('--split-explorer-folded-height', `${height}px`);
          if (el.dataset) el.dataset.foldMeasured = measured >= 20 ? '1' : '';
        }
        addClass(el, 'split-explorer-pane-folded');
        if (this.app.loadLocalStorage?.(AGENT_HEIGHT_KEY) == null && Number.isFinite(group.dimension) && group.dimension >= 5 && group.dimension < 100) {
          this.app.saveLocalStorage?.(AGENT_HEIGHT_KEY, String(group.dimension));
          if (this.app.loadLocalStorage?.(AGENT_FOLD_KEY) == null) this.app.saveLocalStorage?.(AGENT_FOLD_KEY, '1');
        }
        this.guardFold(group);
      } else {
        if (this.foldGuards.has(group)) this.unguardFold(group, this.foldGuards.get(group));
      }
    }
    for (const el of this.foldedGroups) {
      if (active.has(el)) continue;
      removeClass(el, 'split-explorer-pane-folded');
      el.style?.removeProperty?.('--split-explorer-folded-height');
      if (el.dataset) delete el.dataset.foldMeasured;
      this.foldedGroups.delete(el);
    }
    const groups = new Set(this.agentLeaves().map((leaf) => leaf.parent));
    for (const [group, uninstall] of this.foldGuards) {
      if (!groups.has(group)) {
        uninstall();
        this.foldGuards.delete(group);
      }
    }
  },

  agentDimension() {
    const saved = Number(this.app.loadLocalStorage?.(AGENT_HEIGHT_KEY));
    return Number.isFinite(saved) && saved >= 5 && saved < 100 ? saved : AGENT_DIMENSION;
  },

  guardFold(group) {
    if (typeof group?.setDimension !== 'function') return;
    if (!this.foldGuards.has(group)) {
      const plugin = this;
      let scaling = false;
      const uninstall = wrapMethod(group, 'setDimension', (original) => function (value, ...rest) {
        const result = original.call(this, value === null ? null : plugin.agentDimension(), ...rest);
        if (!scaling) {
          scaling = true;
          Promise.resolve().then(() => { try { plugin.balanceFold(group); } finally { scaling = false; } });
        }
        return result;
      });
      this.foldGuards.set(group, uninstall);
    }
    const siblings = (group.parent?.children ?? []).filter((child) => child !== group);
    if (siblings.length && siblings.every((child) => Number.isFinite(child.dimension))) {
      group.setDimension(this.agentDimension());
      this.balanceFold(group);
    }
  },

  balanceFold(group) {
    const split = group?.parent;
    const siblings = (split?.children ?? []).filter((child) => child !== group);
    if (!siblings.length || siblings.some((child) => !Number.isFinite(child.dimension) || typeof child.setDimension !== 'function')) return;
    const keep = this.agentDimension();
    const total = siblings.reduce((sum, child) => sum + child.dimension, 0);
    if (!(total > 0) || Math.abs(total + keep - 100) < 0.01) return;
    const scale = (100 - keep) / total;
    for (const child of siblings) child.setDimension(child.dimension * scale);
    this.app.workspace.requestSaveLayout?.();
  },

  unguardFold(group, uninstall) {
    uninstall?.();
    this.foldGuards.delete(group);
    const keep = this.agentDimension();
    if (typeof group?.setDimension === 'function' && (!Number.isFinite(group.dimension) || group.dimension < keep)) {
      const siblings = (group.parent?.children ?? []).filter((child) => child !== group);
      if (siblings.every((child) => Number.isFinite(child.dimension))) {
        group.setDimension(keep);
        this.balanceFold(group);
      }
    }
  },

  removeRow(view) {
    this.rows.get(view)?.remove?.();
    this.rows.delete(view);
    removeClass(this.containerOf(view), 'split-explorer-pane');
  },

  createItem(view, kind, event) {
    this.headerClick = view;
    window.setTimeout(() => { if (this.headerClick === view) this.headerClick = null; }, 0);
    const handler = kind === 'folder' ? view.onCreateNewFolderClick : view.onCreateNewNoteClick;
    if (typeof handler === 'function') handler.call(view, event ?? new MouseEvent('click'));
    else view.createAbstractFile?.(kind, null, 'tab');
  },

  newMenu(view, event) {
    if (typeof Menu !== 'function') return;
    const menu = new Menu();
    menu.addItem((item) => item.setTitle(T.actionNewNote).setIcon('square-pen').onClick(() => this.createItem(view, 'file')));
    menu.addItem((item) => item.setTitle(T.actionNewFolder).setIcon('folder-plus').onClick(() => this.createItem(view, 'folder')));
    menu.showAtMouseEvent(event);
  },

  moreMenu(view, event) {
    if (typeof Menu !== 'function') return;
    const menu = new Menu();
    menu.addItem((item) => item.setTitle(T.actionNewFolder).setIcon('folder-plus').onClick(() => this.createItem(view, 'folder')));
    menu.addItem((item) => item.setTitle(T.actionFilter).setIcon('search').setChecked(Boolean(view?.tree?.filter)).onClick(() => this.toggleFilter(view)));
    menu.addSeparator();
    if (typeof view.setSortOrder === 'function') {
      for (const order of SORT_ORDERS) {
        menu.addItem((item) => item.setTitle(T.sortOrder[order]).setChecked(view.sortOrder === order).onClick(() => view.setSortOrder(order)));
      }
      menu.addSeparator();
    }
    const tree = view.tree;
    if (typeof tree?.setCollapseAll === 'function') {
      menu.addItem((item) => item.setTitle(T.collapseAll).setIcon('chevrons-down-up').onClick(() => tree.setCollapseAll(true)));
      menu.addItem((item) => item.setTitle(T.expandAll).setIcon('chevrons-up-down').onClick(() => tree.setCollapseAll(false)));
    }
    if (typeof view.onToggleAutoReveal === 'function') {
      menu.addItem((item) => item.setTitle(T.autoReveal).setIcon('gallery-vertical').setChecked(Boolean(view.autoRevealFile))
        .onClick(() => view.onToggleAutoReveal()));
    }
    menu.showAtMouseEvent(event);
  },

  paintModeButtons(view) {
    let buttons = this.modeButtons.get(view);
    if (!buttons || !buttons.record.isConnected || !buttons.audit.isConnected) {
      if (typeof view.headerDom?.addNavButton !== 'function') return;
      buttons?.record?.remove?.();
      buttons?.audit?.remove?.();
      buttons = {};
      for (const kind of KINDS) {
        const el = view.headerDom.addNavButton(KIND_ICONS[kind], '', () => this.setMode(view, kind, !this.modeOf(view)[kind]), 'split-explorer-mode-button');
        if (!el.querySelector?.('svg')) setIcon?.(el, kind === 'audit' ? 'file-search' : 'history');
        buttons[kind] = el;
      }
      this.modeButtons.set(view, buttons);
    }
    for (const kind of KINDS) {
      const el = buttons[kind];
      const active = Boolean(this.modeOf(view)[kind]);
      toggleClass(el, 'is-active', active);
      el.setAttribute('aria-pressed', String(active));
      const tip = T.modeButton[kind];
      if (el.dataset.tip !== tip) {
        el.dataset.tip = tip;
        el.setAttribute('aria-label', tip);
        setTooltip?.(el, tip);
      }
    }
  },

  removeModeButtons(view) {
    const buttons = this.modeButtons.get(view);
    buttons?.record?.remove?.();
    buttons?.audit?.remove?.();
    this.modeButtons.delete(view);
  },

  /* ----- Iconic integration ----- */

  iconic() {
    const plugin = this.app.plugins?.getPlugin?.('iconic');
    const manager = plugin?.fileIconManager;
    if (typeof manager?.refreshChildIcons !== 'function' || typeof plugin.getFileItems !== 'function') return null;
    if (this.iconicManager !== manager) {
      this.unwrapIconic?.();
      const self = this;
      this.unwrapIconic = wrapMethod(manager, 'refreshIcons', (original) => function (...args) {
        const result = original.apply(this, args);
        for (const [view, { repaint }] of self.iconicWatches) {
          if (args[0] === true) self.paintIconic(view, { plugin, manager }, true);
          else repaint();
        }
        return result;
      });
      this.iconicManager = manager;
    }
    return { plugin, manager };
  },

  paintIconic(view, iconic = this.iconic(), unloading = false) {
    const root = view.navFileContainerEl?.querySelector(':scope > div');
    if (!iconic || !root) return;
    try {
      const rows = Array.from(root.children).filter((el) => el.classList.contains('tree-item'));
      iconic.manager.refreshChildIcons(iconic.plugin.getFileItems(unloading), rows, unloading);
    } catch (error) {
      console.error('Orbit Split View: could not draw Iconic icons', error);
    }
  },

  watchIconic(view) {
    if (this.iconicWatches.has(view) || !this.iconic()) return;
    const root = view.navFileContainerEl?.querySelector(':scope > div');
    if (!root || typeof MutationObserver !== 'function') return;
    const repaint = makeDebounce(() => this.paintIconic(view), 50, true);
    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((mutation) => mutation.type === 'attributes'
        || Array.from(mutation.addedNodes).some((node) => typeof HTMLElement !== 'undefined' && node instanceof HTMLElement && node.classList.contains('tree-item')));
      if (relevant) repaint();
    });
    observer.observe(root, { subtree: true, childList: true, attributeFilter: ['data-path'] });
    this.iconicWatches.set(view, { observer, repaint });
    this.paintIconic(view);
  },

  watchIconicAll() {
    for (const view of this.explorerViews()) {
      if (this.agentViews.has(view) || this.middleViews.has(view)) this.watchIconic(view);
    }
  },
};

module.exports = {
  layoutMethods,
};
