'use strict';

const { Keymap, Menu, Notice, TFile, TFolder, setIcon, setTooltip } = require('obsidian');
const { getCapability } = require('../../../../orbit-core/runtime/capabilities');
const { ensureKitStyles } = require('../../../../orbit-core/ui/kit-styles');
const { CORE_VIEW, HUMAN, createDetachedDiv } = require('../../../../orbit-core/split-explorer/constants');
const { treeOrder } = require('../../../../orbit-core/split-explorer/classifier');
const { errorInfo, inside } = require('../../../../orbit-core/split-explorer/disk-move');
const { parentOf } = require('../../../../orbit-core/split-explorer/hidden');
const { wrapMethod } = require('../../../../orbit-core/split-explorer/obsidian-hooks');
const { getT } = require('./personal-strings');

const REVIEW_ICON = 'inbox';
const REVIEW_MENU = 'split-explorer-review';
const REVIEW_MS = 150;
const REVIEW_PAGE = 30;
const REVIEW_STEPS = Object.freeze([
  ['approved', 'check'],
  ['changes-requested', 'pencil-line'],
]);

function escapeCss(value) {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : String(value).replace(/["\\]/g, '\\$&');
}

function isFileItem(item) {
  return (TFile ? item instanceof TFile : false) || Boolean(item && typeof item.extension === 'string');
}

function isFolderItem(item) {
  return (TFolder ? item instanceof TFolder : false) || Boolean(item && Array.isArray(item.children));
}

function rowDataPath(row) {
  return row?.dataset?.path ?? row?.getAttribute?.('data-path') ?? '';
}

function reviewStateOf(frontmatter) {
  if (!frontmatter || typeof frontmatter !== 'object' || frontmatter.status !== 'review') return null;
  const step = frontmatter.orbit_review;
  if (step === undefined || step === null || step === '' || step === 'pending') return 'pending';
  return step === 'revised' ? 'revised' : null;
}

class PersonalReviewController {
  constructor(plugin, suite) {
    this.plugin = plugin;
    this.suite = suite;
    this.reviewNotes = new Map();
    this.reviewsCollected = false;
    this.reviewTimer = null;
    this.reviewVersion = 0;
    this.reviewLists = new Map();
    this.reviewPagesCache = null;
    this.reviewScopes = new WeakSet();
  }

  get app() {
    return this.plugin.app;
  }

  reviewsApi() {
    try {
      const cap = getCapability(this.app, 'reviews');
      if (cap?.version === 1 && typeof cap.transition === 'function') return cap;
      const reviews = this.suite.recordService()?.reviews;
      return reviews?.version === 1 && typeof reviews.transition === 'function' ? reviews : null;
    } catch {
      return null;
    }
  }

  reviewable(view) {
    return Boolean(view)
      && this.plugin.isPanes()
      && this.plugin.paneOf(view) !== 'agent'
      && this.plugin.viewSection(view) === HUMAN;
  }

  isOpen(view) {
    return Boolean(view) && this.reviewLists.has(view) && !this.plugin.unloading;
  }

  dispose() {
    const clearTimer = typeof window !== 'undefined' && typeof window.clearTimeout === 'function'
      ? window.clearTimeout.bind(window)
      : clearTimeout;
    clearTimer(this.reviewTimer);
    this.reviewTimer = null;
    for (const view of [...this.reviewLists.keys()]) this.closeReviewList(view);
  }

  loadReviews() {
    if (this.reviewsCollected) return;
    this.reviewsCollected = true;
    this.plugin.timed('review.collect', () => {
      for (const file of this.app.vault.getMarkdownFiles?.() ?? []) {
        const state = reviewStateOf(this.app.metadataCache.getFileCache(file)?.frontmatter);
        if (state) this.reviewNotes.set(file, state);
      }
    }, () => ({ pages: this.reviewNotes.size }));
    this.reviewsChanged();
  }

  noteReview(file) {
    if (!this.reviewsCollected || !file) return;
    const state = reviewStateOf(this.app.metadataCache.getFileCache(file)?.frontmatter);
    if ((this.reviewNotes.get(file) ?? null) === state) return;
    if (state) this.reviewNotes.set(file, state);
    else this.reviewNotes.delete(file);
    this.reviewsChangedSoon();
  }

  moveReview(item) {
    if (!item || !this.reviewNotes.size) return;
    const moved = isFolderItem(item)
      ? [...this.reviewNotes.keys()].some((file) => inside(file.path, item.path))
      : this.reviewNotes.has(item);
    if (moved) this.reviewsChangedSoon();
  }

  forgetReview(item) {
    if (!item || !this.reviewNotes.size) return;
    const files = isFolderItem(item)
      ? [...this.reviewNotes.keys()].filter((file) => inside(file.path, item.path))
      : [item];
    let changed = false;
    for (const file of files) changed = this.reviewNotes.delete(file) || changed;
    if (changed) this.reviewsChangedSoon();
  }

  reviewsChangedSoon() {
    if (this.reviewTimer || this.plugin.unloading) return;
    const setTimer = typeof window !== 'undefined' && typeof window.setTimeout === 'function'
      ? window.setTimeout.bind(window)
      : setTimeout;
    this.reviewTimer = setTimer(() => {
      this.reviewTimer = null;
      this.reviewsChanged();
    }, REVIEW_MS);
  }

  reviewsChanged() {
    const clearTimer = typeof window !== 'undefined' && typeof window.clearTimeout === 'function'
      ? window.clearTimeout.bind(window)
      : clearTimeout;
    clearTimer(this.reviewTimer);
    this.reviewTimer = null;
    this.reviewVersion += 1;
    for (const view of this.plugin.explorerViews()) {
      if (this.reviewLists.has(view)) this.syncReviewList(view);
      if (this.plugin.rows.has(view)) this.plugin.paintRow(view);
    }
  }

  excludedInObsidian(path) {
    try { return this.app.metadataCache.isUserIgnored?.(path) === true; } catch { return false; }
  }

  reviewPages(pane) {
    const { newestFirst, switcher } = this.plugin.settings;
    const key = `${this.reviewVersion}:${this.plugin.classifier?.generation ?? 0}:${switcher}:${newestFirst}`;
    if (this.reviewPagesCache?.key !== key) this.reviewPagesCache = { key };
    if (!this.reviewPagesCache[pane]) {
      const tops = this.plugin.paneTops(pane);
      const pages = [];
      for (const [file, state] of this.reviewNotes) {
        if (this.excludedInObsidian(file.path)) continue;
        const slash = file.path.indexOf('/');
        if (slash < 0 ? pane === 'upper' : tops.has(file.path.slice(0, slash))) pages.push({ file, state });
      }
      this.reviewPagesCache[pane] = pages.sort((a, b) => treeOrder(a.file.path, b.file.path, newestFirst));
    }
    return this.reviewPagesCache[pane];
  }

  reviewCount(view) {
    return this.reviewable(view) ? this.reviewPages(this.plugin.paneOf(view)).length : 0;
  }

  async reviewStep(file, to) {
    const reviews = this.reviewsApi();
    if (!reviews || !REVIEW_STEPS.some(([step]) => step === to)) {
      this.reviewsChanged();
      return;
    }
    try {
      const storeReady = getCapability(this.app, 'store')?.ready ?? this.suite.recordService()?.ready;
      if (typeof storeReady === 'function') await storeReady();
      await reviews.transition(file.path, to);
    } catch (error) {
      const t = getT();
      console.error('Orbit Split View: could not change the review of', file.path, error);
      this.plugin.report('warn', 'review.step', undefined, { path: file.path, to, error: errorInfo(error) });
      const reason = typeof error?.message === 'string' ? error.message.trim().slice(0, 300) : '';
      if (typeof Notice === 'function') {
        new Notice(reason ? `${t.reviewStepFailed(file.path)}\n${reason}` : t.reviewStepFailed(file.path), 8e3);
      }
    }
  }

  setReview(view, on) {
    const pane = this.plugin.modePane(view);
    this.plugin.modes[pane] = { ...this.plugin.modes[pane], review: Boolean(on) && this.reviewable(view) };
    this.syncReviewList(view);
    if (this.plugin.rows.has(view)) this.plugin.paintRow(view);
  }

  syncReviewList(view) {
    const pane = this.plugin.modePane(view);
    if (this.plugin.modes[pane]?.review && !this.reviewable(view)) {
      this.plugin.modes[pane] = { ...this.plugin.modes[pane], review: false };
    }
    if (this.plugin.modes[pane]?.review) this.openReviewList(view);
    else this.closeReviewList(view);
  }

  openReviewList(view) {
    const container = this.plugin.containerOf(view);
    const tree = view?.navFileContainerEl;
    if (!container || !tree) return;
    if (container.ownerDocument) ensureKitStyles(container.ownerDocument);
    let state = this.reviewLists.get(view);
    if (state?.el.parentElement !== container) {
      state?.observer?.disconnect?.();
      state?.el.remove?.();
      const t = getT();
      const el = createDetachedDiv('split-explorer-review-list', { role: 'list', 'aria-label': t.reviewList });
      container.insertBefore(el, tree.nextSibling);
      state = { el, scroll: state?.scroll ?? tree.scrollTop ?? 0, signature: null, pages: [], steps: false, shown: 0, observer: null };
      this.reviewLists.set(view, state);
      this.watchReviewList(view, el);
      this.watchReviewKeys(view);
      this.plugin.paneBoxOf(view).addClass?.('split-explorer-reviewing');
    }
    this.renderReviewList(view);
  }

  closeReviewList(view) {
    const state = this.reviewLists.get(view);
    if (!state) return;
    this.reviewLists.delete(view);
    state.observer?.disconnect?.();
    state.el.remove?.();
    this.plugin.paneBoxOf(view)?.removeClass?.('split-explorer-reviewing');
    const tree = view?.navFileContainerEl;
    if (!tree) return;
    tree.scrollTop = state.scroll;
    view.tree?.infinityScroll?.compute?.();
  }

  renderReviewList(view) {
    const state = this.reviewLists.get(view);
    if (!state) return;
    const t = getT();
    const pages = this.reviewPages(this.plugin.paneOf(view));
    const steps = Boolean(this.reviewsApi());
    const signature = JSON.stringify([t.reviewEmpty, steps, pages.map(({ file, state: step }) => [file.path, step])]);
    if (signature === state.signature) return;
    state.signature = signature;
    const { el } = state;
    const top = el.scrollTop;
    const drawn = state.shown;
    el.setAttribute?.('aria-label', t.reviewList);
    const focus = rowDataPath(el.querySelector?.('.split-explorer-review-row.has-focus'));
    state.observer?.disconnect?.();
    el.empty?.();
    state.pages = pages;
    state.steps = steps;
    state.shown = 0;
    if (pages.length === 0) {
      const empty = el.createDiv({ cls: 'orbit-ui-empty split-explorer-review-empty' });
      setIcon?.(empty.createDiv(), REVIEW_ICON);
      empty.createDiv({ text: t.reviewEmpty });
      const back = empty.createEl('button', { cls: 'orbit-ui-btn mod-quiet mod-small', text: t.reviewBack });
      back.addEventListener('click', () => this.setReview(view, false));
      return;
    }
    do this.moreReviewRows(view, state); while (state.shown < Math.min(drawn, pages.length));
    el.scrollTop = top;
    if (focus) el.querySelector?.(`.split-explorer-review-row[data-path="${escapeCss(focus)}"]`)?.addClass?.('has-focus');
  }

  moreReviewRows(view, state) {
    state.el.querySelector?.(':scope > .split-explorer-review-more')?.remove?.();
    const end = Math.min(state.pages.length, state.shown + REVIEW_PAGE);
    const active = this.app.workspace.getActiveFile?.();
    for (let at = state.shown; at < end; at++) this.reviewRow(state.el, state.pages[at], active, state.steps);
    state.shown = end;
    state.observer?.disconnect?.();
    if (end >= state.pages.length) return;
    const marker = typeof state.el.createDiv === 'function'
      ? state.el.createDiv({ cls: 'split-explorer-review-more' })
      : state.el.appendChild(createDetachedDiv('split-explorer-review-more'));
    if (typeof IntersectionObserver === 'function') {
      state.observer = state.observer ?? new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting) && this.reviewLists.get(view) === state) this.moreReviewRows(view, state);
      }, { root: state.el });
      state.observer.observe(marker);
    }
  }

  reviewRow(list, { file, state }, active, steps) {
    const t = getT();
    const row = typeof list.createDiv === 'function'
      ? list.createDiv({ cls: 'tree-item-self is-clickable split-explorer-review-row', attr: { role: 'listitem', 'data-path': file.path } })
      : list.appendChild(createDetachedDiv('tree-item-self is-clickable split-explorer-review-row', { role: 'listitem', 'data-path': file.path }));
    row.toggleClass?.('is-active', file === active);
    if (typeof row.createDiv === 'function') {
      const text = row.createDiv({ cls: 'split-explorer-review-text' });
      text.createDiv({ cls: 'tree-item-inner split-explorer-review-name', text: file.basename });
      const folder = parentOf(file.path);
      const parts = folder ? folder.split('/') : [];
      const where = text.createDiv({ cls: 'split-explorer-review-folder', text: parts.length ? parts.slice(-2).join(' › ') : t.moveRootName });
      if (parts.length > 2) setTooltip?.(where, folder, { placement: 'bottom' });
      if (state === 'revised') row.createSpan({ cls: 'orbit-ui-chip split-explorer-review-chip', text: t.reviewRevised, attr: { 'data-tone': 'gray' } });
      if (steps) {
        const box = row.createDiv({ cls: 'split-explorer-review-steps' });
        for (const [to, icon] of REVIEW_STEPS) {
          const button = box.createDiv({ cls: 'clickable-icon split-explorer-review-step', attr: { role: 'button', 'aria-label': t.reviewStep[to], 'data-step': to } });
          setIcon?.(button, icon);
          if (!button.querySelector?.('svg')) setIcon?.(button, to === 'approved' ? 'check-circle' : 'pencil');
          setTooltip?.(button, t.reviewStep[to], { placement: 'bottom' });
        }
      }
    }
    this.app.dragManager?.handleDrag?.(row, (event) => this.app.dragManager.dragFile(event, file));
    return row;
  }

  watchReviewList(view, el) {
    const hit = (event) => {
      const row = typeof event.target?.closest === 'function' ? event.target.closest('.split-explorer-review-row') : null;
      const file = row ? this.app.vault.getAbstractFileByPath(rowDataPath(row)) : null;
      return isFileItem(file) ? { row, file } : null;
    };
    const stepOf = (event) => (typeof event.target?.closest === 'function' ? event.target.closest('.split-explorer-review-step')?.dataset?.step : null) ?? null;
    el.addEventListener('click', (event) => {
      const target = hit(event);
      if (!target) return;
      const step = stepOf(event);
      if (step) {
        event.preventDefault();
        void this.reviewStep(target.file, step);
        return;
      }
      el.querySelector?.('.split-explorer-review-row.has-focus')?.removeClass?.('has-focus');
      void this.app.workspace.openLinkText(target.file.path, '', Boolean(Keymap?.isModEvent?.(event)));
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
  }

  watchReviewKeys(view) {
    const scope = view?.scope;
    if (typeof scope?.handleKey !== 'function' || this.reviewScopes.has(scope)) return;
    this.reviewScopes.add(scope);
    const controller = this;
    this.plugin.register(wrapMethod(scope, 'handleKey', (original) => function (event, info) {
      if (!controller.reviewLists.has(view)) return original.call(this, event, info);
      return controller.reviewListKey(view, event) ? false : this.parent?.handleKey(event, info);
    }));
  }

  reviewListKey(view, event, explicitState = null) {
    const state = explicitState ?? this.reviewLists.get(view);
    const el = state?.el;
    if (!state || !el) return false;
    if (event.key === 'End' && state.shown < (state.pages?.length ?? 0)) {
      while (state.shown < state.pages.length) this.moreReviewRows(view, state);
    }
    const rows = [...(el.querySelectorAll?.('.split-explorer-review-row') ?? [])];
    const at = rows.findIndex((row) => row.hasClass?.('has-focus'));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) {
      event.preventDefault?.();
      const targetIndex = at < 0 ? (event.key === 'End' ? rows.length - 1 : 0) : Math.max(0, Math.min(rows.length - 1, to));
      const row = rows[targetIndex];
      if (row) {
        if (at >= 0) rows[at]?.removeClass?.('has-focus');
        row.addClass?.('has-focus');
        row.scrollIntoView?.({ block: 'nearest' });
      }
      return true;
    }
    if ((event.key === 'Enter' || event.key === ' ') && rows[at]) {
      event.preventDefault?.();
      const targetPath = rowDataPath(rows[at]);
      if (targetPath) void this.app.workspace.openLinkText(targetPath, '', Boolean(Keymap?.isModEvent?.(event)));
      return true;
    }
    return false;
  }

  markReviewActive(file) {
    for (const { el } of this.reviewLists.values()) {
      for (const row of el.querySelectorAll?.('.split-explorer-review-row') ?? []) {
        row.toggleClass?.('is-active', rowDataPath(row) === file?.path);
      }
    }
  }

  onFileOpen(file) { this.markReviewActive(file); }
  onNoteMetadata(file) { this.noteReview(file); }
  onFileRenamed(file) { this.moveReview(file); }
  onFileDeleted(file) { this.forgetReview(file); }

  paintRowActions(view, _right, action) {
    if (this.plugin.paneOf(view) === 'agent') return;
    const review = action(
      REVIEW_ICON,
      getT().reviewButton(0),
      () => this.setReview(view, !this.plugin.modeOf(view).review),
      'split-explorer-mode-button split-explorer-review-button',
    );
    if (review) {
      review.dataset.kind = 'review';
      if (!review.querySelector?.('svg')) setIcon?.(review, 'mail');
    }
  }

  updateRowActions(view, row) {
    const review = row?._reviewBtn ?? row?.querySelector?.('.split-explorer-review-button');
    if (!review) return;
    if (row) row._reviewBtn = review;
    const hidden = !this.reviewable(view);
    if (review._orbitHidden !== hidden) {
      review._orbitHidden = hidden;
      review.toggleClass?.('split-explorer-hidden', hidden);
    }
    const count = hidden ? 0 : this.reviewCount(view);
    const text = count ? String(count > 99 ? '99+' : count) : '';
    if (review.dataset.count !== text) review.dataset.count = text;
    const empty = !count;
    if (review._orbitEmpty !== empty) {
      review._orbitEmpty = empty;
      review.toggleClass?.('is-empty', empty);
    }
    const tip = getT().reviewButton(count);
    if (review.dataset.tip !== tip) {
      review.dataset.tip = tip;
      review.setAttribute?.('aria-label', tip);
      setTooltip?.(review, tip, { placement: 'bottom' });
    }
  }
}

module.exports = {
  REVIEW_ICON,
  REVIEW_MENU,
  REVIEW_MS,
  REVIEW_PAGE,
  REVIEW_STEPS,
  reviewStateOf,
  PersonalReviewController,
};
