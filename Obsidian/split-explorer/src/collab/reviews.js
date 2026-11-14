'use strict';

const { Menu, TFile, setIcon, setTooltip } = require('obsidian');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { waitsFor } = require('../../../orbit-core/collab/review-state');
const { getT } = require('../strings-core');
const { isNote } = require('../classifier');
const { parentOf } = require('../hidden');
const { REVIEW_ICON, REVIEW_MENU, REVIEW_MS, REVIEW_PAGE, IDENTITY_PLUGIN } = require('./constants');
const { createDetachedDiv } = require('../constants');

// Pure review predicate: prefers `row.waiting` when Identity already evaluated it,
// otherwise falls back to `orbit-core/collab/review-state`'s `waitsFor`.
function waitingFor(row, login) {
  if (!row || !login) return false;
  if (typeof row.waiting === 'boolean') return row.waiting;
  if (row.state === 'pending' || row.state === 'revised' || row.state === 'changes-requested') {
    return waitsFor({
      state: row.state,
      reviewers: Array.isArray(row.reviewers) ? row.reviewers : [],
      authors: Array.isArray(row.authors) ? row.authors : [],
    }, login);
  }
  return false;
}

function reviewWait(reviews, path, login) {
  let row;
  try {
    row = reviews.get(path);
  } catch {
    return null;
  }
  if (!waitingFor(row, login)) return null;
  return { state: row.state, round: Number.isSafeInteger(row.round) && row.round > 1 ? row.round : 1 };
}

function namesReviewers(frontmatter) {
  return Boolean(frontmatter) && typeof frontmatter === 'object' && Object.hasOwn(frontmatter, 'orbit_reviewers');
}

function reviewKey(frontmatter) {
  const { origin, status, orbit_reviewers, orbit_review, orbit_review_round, Author, orbit_author } = frontmatter ?? {};
  return JSON.stringify([origin, status, orbit_reviewers, orbit_review, orbit_review_round, Author, orbit_author]);
}

class ReviewController {
  constructor(plugin, policy) {
    this.plugin = plugin;
    this.policy = policy;
    this.waitingReviews = new Map();
    this.reviewMetaKeys = new WeakMap();
    this.reviewPane = null;
    this.reviewTimer = null;
    this.reviewDirty = new Set();
    this.reviewLists = new Map();
  }

  get app() {
    return this.plugin.app;
  }

  reviewsApi() {
    return orbitOf(this.app).capability('identity')?.reviews
      ?? this.app?.plugins?.getPlugin?.(IDENTITY_PLUGIN)?.api?.reviews
      ?? null;
  }

  clearTimer() {
    if (this.reviewTimer !== null) {
      const clearT = typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout : clearTimeout;
      clearT(this.reviewTimer);
      this.reviewTimer = null;
    }
  }

  isOpen(view) {
    return this.reviewPane === view && Boolean(view) && !this.plugin.unloading;
  }

  openList(view) {
    if (!view) return;
    if (this.reviewPane && this.reviewPane !== view) this.closeList(this.reviewPane);
    this.reviewPane = view;
    this.syncList(view);
  }

  closeList(view = this.reviewPane) {
    if (!view || this.reviewPane !== view) return;
    this.reviewPane = null;
    const container = this.plugin.containerOf(view);
    container?.removeClass?.('split-explorer-reviewing');
    const state = this.reviewLists.get(view);
    if (state) {
      state.observer?.disconnect?.();
      state.el?.remove?.();
      this.reviewLists.delete(view);
    }
    this.plugin.paintRow?.(view);
  }

  toggleReviews(view) {
    if (!view || !this.reviewsApi()) return;
    if (this.isOpen(view)) {
      this.closeList(view);
      return;
    }
    if (this.plugin.filterBars?.get(view)?.open) this.plugin.toggleFilter(view);
    this.openList(view);
  }

  loadReviews() {
    const reviews = this.reviewsApi();
    const login = this.policy.actorLogin();
    const next = new Map();
    if (reviews && login) {
      let rows = [];
      try {
        rows = typeof reviews.list === 'function' ? reviews.list() : [];
      } catch {
        rows = [];
      }
      for (const row of rows ?? []) {
        if (!row?.path || !waitingFor(row, login)) continue;
        next.set(row.path, {
          state: row.state,
          round: Number.isSafeInteger(row.round) && row.round > 1 ? row.round : 1,
        });
      }
    }
    this.waitingReviews = next;
    for (const view of this.plugin.explorerViews()) {
      this.plugin.paintRow?.(view);
      if (this.isOpen(view)) this.drawReviews(view);
    }
  }

  onNoteMetadata(file) {
    if (!isNote(file)) return;
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!namesReviewers(fm) && !this.waitingReviews.has(file.path)) return;
    const key = reviewKey(fm);
    if (this.reviewMetaKeys.get(file) === key) return;
    this.reviewMetaKeys.set(file, key);
    this.queueReviewCheck(file.path);
  }

  queueReviewCheck(path) {
    if (!this.reviewsApi()) return;
    this.reviewDirty.add(path);
    if (this.reviewTimer !== null) return;
    const schedule = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout : setTimeout;
    this.reviewTimer = schedule(() => {
      this.reviewTimer = null;
      this.flushReviewChecks();
    }, REVIEW_MS);
  }

  flushReviewChecks() {
    const paths = [...this.reviewDirty];
    this.reviewDirty.clear();
    const reviews = this.reviewsApi();
    const login = this.policy.actorLogin();
    if (!reviews || !login) {
      if (this.waitingReviews.size) {
        this.waitingReviews.clear();
        this.redrawReviewUI();
      }
      return;
    }
    let changed = false;
    for (const path of paths) {
      const prev = this.waitingReviews.get(path) ?? null;
      const next = reviewWait(reviews, path, login);
      if (Boolean(prev) === Boolean(next) && prev?.state === next?.state && prev?.round === next?.round) continue;
      changed = true;
      if (next) this.waitingReviews.set(path, next);
      else this.waitingReviews.delete(path);
    }
    if (changed) this.redrawReviewUI();
  }

  onFileRenamed(file) {
    if (isNote(file)) this.queueReviewCheck(file.path);
  }

  onFileDeleted(file) {
    if (this.waitingReviews.delete(file.path)) this.redrawReviewUI();
  }

  redrawReviewUI() {
    for (const view of this.plugin.explorerViews()) {
      this.plugin.paintRow?.(view);
      if (this.isOpen(view)) this.drawReviews(view);
    }
  }

  syncList(view) {
    const container = this.plugin.containerOf(view);
    if (!container) return;
    const open = this.isOpen(view);
    container.toggleClass?.('split-explorer-reviewing', open);
    if (open) this.drawReviews(view);
  }

  paintRowActions(view, right, action) {
    if (!this.reviewsApi()) return;
    const t = getT();
    const btn = action(REVIEW_ICON, t.reviewButton(this.waitingReviews.size), () => this.toggleReviews(view), 'split-explorer-review-button');
    btn.dataset.action = 'review';
  }

  updateRowActions(view, row) {
    const btn = row?.querySelector?.('.split-explorer-review-button');
    if (!btn) return;
    const t = getT();
    const count = this.waitingReviews.size;
    const active = this.isOpen(view);
    const tip = t.reviewButton(count);
    btn.toggleClass?.('is-active', active);
    btn.toggleClass?.('is-empty', count === 0);
    btn.setAttribute?.('aria-pressed', String(active));
    btn.dataset.count = count > 0 ? String(count) : '';
    if (btn.dataset.tip !== tip) {
      btn.dataset.tip = tip;
      btn.setAttribute?.('aria-label', tip);
      setTooltip?.(btn, tip, { placement: 'bottom' });
    }
  }

  pages() {
    const entries = [...this.waitingReviews.entries()]
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    return entries.map(([path, info]) => ({ path, ...info }));
  }

  drawReviews(view) {
    const container = this.plugin.containerOf(view);
    if (!container) return;
    let state = this.reviewLists.get(view);
    if (!state) {
      const el = createDetachedDiv({ cls: 'split-explorer-review-list', attr: { tabindex: '0' } }, container);
      if (!el) return;
      state = { el, pages: [], shown: 0, observer: null, rows: [] };
      el.addEventListener('keydown', (event) => this.reviewListKey(view, event, state));
      this.reviewLists.set(view, state);
      const anchor = this.plugin.rows.get(view)?.nextSibling ?? null;
      container.insertBefore(el, anchor);
    }
    state.pages = this.pages();
    state.shown = 0;
    state.rows = [];
    state.el.empty();
    if (!state.pages.length) {
      state.el.createDiv({ cls: 'split-explorer-empty', text: getT().reviewEmpty });
      return;
    }
    this.moreReviewRows(view, state);
  }

  moreReviewRows(view, state, count = REVIEW_PAGE) {
    const t = getT();
    const activePath = this.app.workspace.getActiveFile()?.path ?? '';
    const end = Math.min(state.pages.length, state.shown + count);
    for (let idx = state.shown; idx < end; idx++) {
      const page = state.pages[idx];
      const file = this.plugin.vaultItem(page.path);
      const name = file instanceof TFile ? file.basename : page.path.split('/').pop().replace(/\.md$/i, '');
      const folder = parentOf(page.path);
      const row = state.el.createDiv({
        cls: `tree-item-self is-clickable split-explorer-review-row${activePath === page.path ? ' is-active' : ''}`,
        attr: { 'data-path': page.path, tabindex: '-1' },
      });
      const text = row.createDiv({ cls: 'split-explorer-review-text' });
      text.createDiv({ text: name });
      if (folder) text.createDiv({ cls: 'split-explorer-review-folder', text: folder });
      if (page.state === 'changes-requested' || page.round > 1) {
        row.createSpan({
          cls: 'split-explorer-review-chip',
          text: page.state === 'changes-requested' ? t.reviewChanges : t.reviewRound(page.round),
        });
      }
      row.addEventListener('click', () => {
        const target = this.plugin.vaultItem(page.path);
        if (target instanceof TFile) this.app.workspace.getLeaf?.(false)?.openFile?.(target);
      });
      row.addEventListener('contextmenu', (event) => this.openReviewMenu(view, page.path, event));
      state.rows.push(row);
    }
    state.shown = end;
    state.more?.remove?.();
    state.more = null;
    if (state.shown < state.pages.length) {
      const more = state.el.createDiv({ cls: 'split-explorer-review-more' });
      state.more = more;
      if (typeof IntersectionObserver !== 'undefined') {
        state.observer?.disconnect?.();
        state.observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            this.moreReviewRows(view, state);
          }
        }, { root: state.el });
        state.observer.observe(more);
      }
    }
  }

  openReviewMenu(view, path, event) {
    const file = this.plugin.vaultItem(path);
    if (!(file instanceof TFile)) return;
    event.preventDefault();
    const menu = new Menu();
    this.app.workspace.trigger('file-menu', menu, file, REVIEW_MENU, view);
    menu.showAtMouseEvent(event);
  }

  onFileOpen(file) {
    const active = file?.path ?? '';
    for (const state of this.reviewLists.values()) {
      for (const row of state.rows) {
        row.toggleClass?.('is-active', row.dataset?.path === active);
      }
    }
  }

  // Ensures End and boundary ArrowDown paginate remaining `state.pages` (`SLICE7-05`).
  reviewListKey(view, event, state) {
    if (!state?.pages?.length) return;
    const rows = () => state.rows;
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const activeIndex = activeEl ? rows().indexOf(activeEl) : -1;
    const focusAt = (index) => {
      const target = rows()[index];
      target?.focus?.();
    };
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeList(view);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusAt(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      if (state.shown < state.pages.length) {
        this.moreReviewRows(view, state, state.pages.length - state.shown);
      }
      focusAt(rows().length - 1);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = activeIndex < 0 ? 0 : activeIndex + 1;
      if (next >= state.shown && state.shown < state.pages.length) {
        this.moreReviewRows(view, state, REVIEW_PAGE);
      }
      if (next < rows().length) focusAt(next);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (activeIndex > 0) focusAt(activeIndex - 1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      if (activeIndex >= 0 && rows()[activeIndex]?.dataset?.path) {
        event.preventDefault();
        const file = this.plugin.vaultItem(rows()[activeIndex].dataset.path);
        if (file instanceof TFile) this.app.workspace.getLeaf?.(false)?.openFile?.(file);
      }
    }
  }
}

module.exports = {
  waitingFor,
  reviewWait,
  namesReviewers,
  reviewKey,
  ReviewController,
};
