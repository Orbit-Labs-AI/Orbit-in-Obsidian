'use strict';

let Notice, Menu, Keymap, setIcon, setTooltip;
try { ({ Notice, Menu, Keymap, setIcon, setTooltip } = require('obsidian')); } catch {}

const { getCapability } = require('../../../../orbit-core/runtime/capabilities');
const { ensureStyles } = require('../../../../orbit-core/ui/ui-kit');
const { HUMAN, REVIEW_ICON, REVIEW_MS, REVIEW_PAGE, REVIEW_STEPS, CORE_VIEW, REVIEW_MENU } = require('./constants');
const { T } = require('./strings');
const { parentOf } = require('./rules');
const { inside, errorInfo } = require('./paths');
const { isFileItem, isFolderItem, reviewStateOf, treeOrder } = require('./frontmatter');
const { addClass, removeClass, toggleClass, hasClass, emptyEl, makeDiv } = require('./dom');

function escapeCss(value) {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : String(value).replace(/["\\]/g, '\\$&');
}

const reviewMethods = {
  // Orbit Personal's review steps (api.reviews / capability `reviews`, version 1), or null while unavailable.
  reviewsApi() {
    try {
      const cap = getCapability(this.app, 'reviews');
      if (cap?.version === 1 && typeof cap.transition === 'function') return cap;
      const reviews = this.recordService()?.reviews;
      return reviews?.version === 1 && typeof reviews.transition === 'function' ? reviews : null;
    } catch {
      return null;
    }
  },

  // Whether a view's pane has the pending-review switch: the upper and middle panes of the Panes layout
  // while they list the Human section (the split on, outside the unified view).
  reviewable(view) {
    return this.isPanes() && this.paneOf(view) !== 'agent' && this.viewSection(view) === HUMAN;
  },

  // Collects the pages that wait for review by one pass over the metadata cache, once; after that they
  // follow the metadata cache's and the vault's events (noteReview, moveReview, forgetReview).
  loadReviews() {
    if (this.reviewsCollected) return;
    this.reviewsCollected = true;
    this.timed('review.collect', () => {
      for (const file of this.app.vault.getMarkdownFiles()) {
        const state = reviewStateOf(this.app.metadataCache.getFileCache(file)?.frontmatter);
        if (state) this.reviewNotes.set(file, state);
      }
    }, () => ({ pages: this.reviewNotes.size }));
    this.reviewsChanged();
  },

  // A note's front matter changed (metadataCache `changed`): it starts or stops waiting for review, or changes step.
  noteReview(file) {
    if (!this.reviewsCollected) return;
    const state = reviewStateOf(this.app.metadataCache.getFileCache(file)?.frontmatter);
    if ((this.reviewNotes.get(file) ?? null) === state) return;
    if (state) this.reviewNotes.set(file, state);
    else this.reviewNotes.delete(file);
    this.reviewsChangedSoon();
  },

  // A rename or move: the waiting pages it carries may now be in another pane, or in another place of the list.
  moveReview(item) {
    if (!this.reviewNotes?.size) return;
    const moved = isFolderItem(item)
      ? [...this.reviewNotes.keys()].some((file) => inside(file.path, item.path))
      : this.reviewNotes.has(item);
    if (moved) this.reviewsChangedSoon();
  },

  // A deleted note, or the notes of a deleted folder, wait no more.
  forgetReview(item) {
    if (!this.reviewNotes?.size) return;
    const files = isFolderItem(item)
      ? [...this.reviewNotes.keys()].filter((file) => inside(file.path, item.path))
      : [item];
    let changed = false;
    for (const file of files) changed = this.reviewNotes.delete(file) || changed;
    if (changed) this.reviewsChangedSoon();
  },

  // What changes in one burst (a sync, a review step, a moved folder) is drawn once, REVIEW_MS later.
  reviewsChangedSoon() {
    if (this.reviewTimer || this.unloading) return;
    const setTimer = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout.bind(window) : setTimeout;
    this.reviewTimer = setTimer(() => {
      this.reviewTimer = null;
      this.reviewsChanged();
    }, REVIEW_MS);
  },

  // The waiting pages changed: the panes' counts follow, and so do the lists that show them.
  reviewsChanged() {
    const clearTimer = typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout;
    clearTimer(this.reviewTimer);
    this.reviewTimer = null;
    this.reviewVersion += 1;
    for (const view of this.explorerViews()) {
      if (this.reviewLists.has(view)) this.syncReviewList(view);
      if (this.rows.has(view)) this.paintRow(view);
    }
  },

  // The pages that wait for review in an upper or middle pane, as { file, state }, in tree order.
  reviewPages(pane) {
    const { newestFirst, switcher } = this.settings;
    const key = `${this.reviewVersion}:${this.classifier.generation}:${switcher}:${newestFirst}`;
    if (this.reviewPagesCache?.key !== key) this.reviewPagesCache = { key };
    if (!this.reviewPagesCache[pane]) {
      const tops = this.paneTops(pane);
      const pages = [];
      for (const [file, state] of this.reviewNotes) {
        if (this.excludedInObsidian(file.path)) continue;
        const slash = file.path.indexOf('/');
        if (slash < 0 ? pane === 'upper' : tops.has(file.path.slice(0, slash))) pages.push({ file, state });
      }
      this.reviewPagesCache[pane] = pages.sort((a, b) => treeOrder(a.file.path, b.file.path, newestFirst));
    }
    return this.reviewPagesCache[pane];
  },

  // Whether a path is among the files excluded in Obsidian (Settings -> Files and links -> Excluded files).
  excludedInObsidian(path) {
    try { return this.app.metadataCache.isUserIgnored?.(path) === true; } catch { return false; }
  },

  // How many pages wait for review in a view's pane: the number on its switch.
  reviewCount(view) {
    return this.reviewable(view) ? this.reviewPages(this.paneOf(view)).length : 0;
  },

  // One review step from a row of a review list: Approve or Request changes, through Orbit Personal.
  async reviewStep(file, to) {
    const reviews = this.reviewsApi();
    if (!reviews || !REVIEW_STEPS.some(([step]) => step === to)) {
      this.reviewsChanged();
      return;
    }
    try {
      const storeReady = getCapability(this.app, 'store')?.ready ?? this.recordService()?.ready;
      if (typeof storeReady === 'function') await storeReady();
      await reviews.transition(file.path, to);
    } catch (error) {
      console.error('Orbit Split View: could not change the review of', file.path, error);
      this.report('warn', 'review.step', undefined, { path: file.path, to, error: errorInfo(error) });
      const reason = typeof error?.message === 'string' ? error.message.trim().slice(0, 300) : '';
      if (typeof Notice === 'function') {
        new Notice(reason ? `${T.reviewStepFailed(file.path)}\n${reason}` : T.reviewStepFailed(file.path), 8e3);
      }
    }
  },

  setReview(view, on) {
    const pane = this.modePane(view);
    this.modes[pane] = { ...this.modes[pane], review: Boolean(on) && this.reviewable(view) };
    this.syncReviewList(view);
    if (this.rows.has(view)) this.paintRow(view);
  },

  syncReviewList(view) {
    const pane = this.modePane(view);
    if (this.modes[pane]?.review && !this.reviewable(view)) this.modes[pane] = { ...this.modes[pane], review: false };
    if (this.modes[pane]?.review) this.openReviewList(view);
    else this.closeReviewList(view);
  },

  openReviewList(view) {
    const container = this.containerOf(view);
    const tree = view.navFileContainerEl;
    if (!container || !tree) return;
    if (container.ownerDocument) ensureStyles?.(container.ownerDocument);
    let state = this.reviewLists.get(view);
    if (state?.el.parentElement !== container) {
      state?.observer?.disconnect?.();
      state?.el.remove?.();
      const el = makeDiv('split-explorer-review-list', { role: 'list', 'aria-label': T.reviewList });
      container.insertBefore(el, tree.nextSibling);
      state = { el, scroll: state?.scroll ?? tree.scrollTop ?? 0, signature: null, pages: [], steps: false, shown: 0, observer: null };
      this.reviewLists.set(view, state);
      this.watchReviewList(view, el);
      this.watchReviewKeys(view);
      addClass(container, 'split-explorer-reviewing');
    }
    this.renderReviewList(view);
  },

  closeReviewList(view) {
    const state = this.reviewLists.get(view);
    if (!state) return;
    this.reviewLists.delete(view);
    state.observer?.disconnect?.();
    state.el.remove?.();
    removeClass(this.containerOf(view), 'split-explorer-reviewing');
    const tree = view.navFileContainerEl;
    if (!tree) return;
    tree.scrollTop = state.scroll;
    view.tree?.infinityScroll?.compute?.();
  },

  renderReviewList(view) {
    const state = this.reviewLists.get(view);
    if (!state) return;
    const pages = this.reviewPages(this.paneOf(view));
    const steps = Boolean(this.reviewsApi());
    const signature = JSON.stringify([T.reviewEmpty, steps, pages.map(({ file, state: step }) => [file.path, step])]);
    if (signature === state.signature) return;
    state.signature = signature;
    const { el } = state;
    const top = el.scrollTop;
    const drawn = state.shown;
    el.setAttribute('aria-label', T.reviewList);
    const focus = el.querySelector('.split-explorer-review-row.has-focus')?.dataset?.path;
    state.observer?.disconnect?.();
    emptyEl(el);
    state.pages = pages;
    state.steps = steps;
    state.shown = 0;
    if (pages.length === 0) {
      const empty = el.createDiv({ cls: 'orbit-ui-empty split-explorer-review-empty' });
      setIcon?.(empty.createDiv(), REVIEW_ICON);
      empty.createDiv({ text: T.reviewEmpty });
      const back = empty.createEl('button', { cls: 'orbit-ui-btn mod-quiet mod-small', text: T.reviewBack });
      back.addEventListener('click', () => this.setReview(view, false));
      return;
    }
    do this.moreReviewRows(view, state); while (state.shown < Math.min(drawn, pages.length));
    el.scrollTop = top;
    if (focus) addClass(el.querySelector(`.split-explorer-review-row[data-path="${escapeCss(focus)}"]`), 'has-focus');
  },

  moreReviewRows(view, state) {
    state.el.querySelector(':scope > .split-explorer-review-more')?.remove?.();
    const end = Math.min(state.pages.length, state.shown + REVIEW_PAGE);
    const active = this.app.workspace.getActiveFile?.();
    for (let at = state.shown; at < end; at++) this.reviewRow(state.el, state.pages[at], active, state.steps);
    state.shown = end;
    state.observer?.disconnect?.();
    if (end >= state.pages.length) return;
    const marker = typeof state.el.createDiv === 'function'
      ? state.el.createDiv({ cls: 'split-explorer-review-more' })
      : state.el.appendChild(makeDiv('split-explorer-review-more'));
    if (typeof IntersectionObserver === 'function') {
      state.observer = state.observer ?? new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting) && this.reviewLists.get(view) === state) this.moreReviewRows(view, state);
      }, { root: state.el });
      state.observer.observe(marker);
    }
  },

  reviewRow(list, { file, state }, active, steps) {
    const row = typeof list.createDiv === 'function'
      ? list.createDiv({ cls: 'tree-item-self is-clickable split-explorer-review-row', attr: { role: 'listitem', 'data-path': file.path } })
      : list.appendChild(makeDiv('tree-item-self is-clickable split-explorer-review-row', { role: 'listitem', 'data-path': file.path }));
    toggleClass(row, 'is-active', file === active);
    if (typeof row.createDiv === 'function') {
      const text = row.createDiv({ cls: 'split-explorer-review-text' });
      text.createDiv({ cls: 'tree-item-inner split-explorer-review-name', text: file.basename });
      const folder = parentOf(file.path);
      const parts = folder ? folder.split('/') : [];
      const where = text.createDiv({ cls: 'split-explorer-review-folder', text: parts.length ? parts.slice(-2).join(' › ') : T.moveRootName });
      if (parts.length > 2) setTooltip?.(where, folder, { placement: 'bottom' });
      if (state === 'revised') row.createSpan({ cls: 'orbit-ui-chip split-explorer-review-chip', text: T.reviewRevised, attr: { 'data-tone': 'gray' } });
      if (steps) {
        const box = row.createDiv({ cls: 'split-explorer-review-steps' });
        for (const [to, icon] of REVIEW_STEPS) {
          const button = box.createDiv({ cls: 'clickable-icon split-explorer-review-step', attr: { role: 'button', 'aria-label': T.reviewStep[to], 'data-step': to } });
          setIcon?.(button, icon);
          if (!button.querySelector?.('svg')) setIcon?.(button, to === 'approved' ? 'check-circle' : 'pencil');
          setTooltip?.(button, T.reviewStep[to], { placement: 'bottom' });
        }
      }
    }
    this.app.dragManager?.handleDrag?.(row, (event) => this.app.dragManager.dragFile(event, file));
    return row;
  },

  watchReviewList(view, el) {
    const hit = (event) => {
      const row = event.target instanceof Element ? event.target.closest('.split-explorer-review-row') : null;
      const file = row ? this.app.vault.getAbstractFileByPath(row.dataset.path) : null;
      return isFileItem(file) ? { row, file } : null;
    };
    const stepOf = (event) => (event.target instanceof Element ? event.target.closest('.split-explorer-review-step')?.dataset.step : null) ?? null;
    el.addEventListener('click', (event) => {
      const target = hit(event);
      if (!target) return;
      const step = stepOf(event);
      if (step) {
        event.preventDefault();
        void this.reviewStep(target.file, step);
        return;
      }
      removeClass(el.querySelector('.split-explorer-review-row.has-focus'), 'has-focus');
      void this.app.workspace.openLinkText(target.file.path, '', Keymap?.isModEvent?.(event));
    });
    el.addEventListener('mousedown', (event) => { if (event.button === 1 && hit(event)) event.preventDefault(); });
    el.addEventListener('auxclick', (event) => {
      const target = event.button === 1 && !stepOf(event) ? hit(event) : null;
      if (target) void this.app.workspace.openLinkText(target.file.path, '', 'tab');
    });
    el.addEventListener('contextmenu', (event) => {
      const target = hit(event);
      if (!target || typeof Menu !== 'function') return;
      event.preventDefault();
      const menu = new Menu();
      this.app.workspace.trigger('file-menu', menu, target.file, REVIEW_MENU, null);
      menu.showAtMouseEvent(event);
    });
    el.addEventListener('mouseover', (event) => {
      const target = hit(event);
      if (target) this.app.workspace.trigger('hover-link', { event, source: CORE_VIEW, hoverParent: view, targetEl: target.row, linktext: target.file.path });
    });
  },

  watchReviewKeys(view) {
    const scope = view.scope;
    this.reviewScopes = this.reviewScopes ?? new WeakSet();
    if (typeof scope?.handleKey !== 'function' || this.reviewScopes.has(scope)) return;
    this.reviewScopes.add(scope);
    const plugin = this;
    const { wrapMethod } = require('./modals');
    this.register(wrapMethod(scope, 'handleKey', (original) => function (event, info) {
      if (!plugin.reviewLists.has(view)) return original.call(this, event, info);
      return plugin.reviewListKey(view, event) ? false : this.parent?.handleKey(event, info);
    }));
  },

  // Keys for the review list: ArrowDown/ArrowUp/Home/End (loading remaining pages on End) and Enter/Space.
  reviewListKey(view, event) {
    const state = this.reviewLists.get(view);
    const el = state?.el;
    if (event.key === 'End' && state && state.shown < (state.pages?.length ?? 0)) {
      while (state.shown < state.pages.length) this.moreReviewRows(view, state);
    }
    const rows = el ? [...el.querySelectorAll('.split-explorer-review-row')] : [];
    const at = rows.findIndex((row) => hasClass(row, 'has-focus'));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) {
      const targetIndex = at < 0 ? (event.key === 'End' ? rows.length - 1 : 0) : Math.max(0, Math.min(rows.length - 1, to));
      const row = rows[targetIndex];
      if (row) {
        if (at >= 0) removeClass(rows[at], 'has-focus');
        addClass(row, 'has-focus');
        row.scrollIntoView?.({ block: 'nearest' });
      }
      return true;
    }
    if ((event.key === 'Enter' || event.key === ' ') && rows[at]) {
      void this.app.workspace.openLinkText(rows[at].dataset.path, '', Keymap?.isModEvent?.(event));
      return true;
    }
    return false;
  },

  markReviewActive(file) {
    for (const { el } of this.reviewLists.values()) {
      for (const row of el.querySelectorAll('.split-explorer-review-row')) toggleClass(row, 'is-active', row.dataset.path === file?.path);
    }
  },
};

module.exports = {
  reviewMethods,
};
