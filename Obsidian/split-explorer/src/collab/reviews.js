'use strict';

const { Keymap, Menu, TFile, TFolder, setIcon, setTooltip } = require('obsidian');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { getT } = require('../../../orbit-core/split-explorer/strings-core');
const { isNote, treeOrder } = require('../../../orbit-core/split-explorer/classifier');
const { inside } = require('../../../orbit-core/split-explorer/disk-move');
const { parentOf } = require('../../../orbit-core/split-explorer/hidden');
const { wrapMethod } = require('../../../orbit-core/split-explorer/obsidian-hooks');
const { CORE_VIEW, HUMAN, createDetachedDiv } = require('../../../orbit-core/split-explorer/constants');
const { REVIEW_ICON, REVIEW_MENU, REVIEW_MS, REVIEW_PAGE, IDENTITY_PLUGIN } = require('./constants');

function basenameFrom(path) {
  const fileName = String(path ?? '').split('/').pop() ?? '';
  return fileName.replace(/\.md$/i, '');
}

function rowDataPath(row) {
  return row?.dataset?.path ?? row?.getAttribute?.('data-path') ?? '';
}

function setTimer(fn, delay) {
  const schedule = typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout : setTimeout;
  return schedule(fn, delay);
}

function clearTimerId(timer) {
  if (timer === null || timer === undefined) return;
  const cancel = typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout : clearTimeout;
  cancel(timer);
}

function waitingFor(row, login) {
  if (!row || !login) return false;
  if (typeof row.waiting === 'boolean') return row.waiting;
  const { waitsFor } = require('../../../orbit-core/collab/review-waits');
  return waitsFor({
    state: row.state,
    reviewers: Array.isArray(row.reviewers) ? row.reviewers : [],
    authors: Array.isArray(row.authors) ? row.authors : [],
  }, login, typeof row.requester === 'string' ? row.requester : '');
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
  return Boolean(frontmatter) && typeof frontmatter === 'object' && (Object.hasOwn(frontmatter, 'orbit_reviewers') || Object.hasOwn(frontmatter, 'Reviewer'));
}

function reviewKey(frontmatter) {
  const { origin, status, orbit_reviewers, orbit_review, orbit_review_round, Reviewer, Author, orbit_author } = frontmatter ?? {};
  return JSON.stringify([origin, status, orbit_reviewers, orbit_review, orbit_review_round, Reviewer, Author, orbit_author]);
}

class ReviewController {
  constructor(plugin, policy) {
    this.plugin = plugin;
    this.policy = policy;
    this.reviewNotes = new Map();
    this.reviewDirty = new Set();
    this.reviewTimer = null;
    this.reviewVersion = 0;
    this.reviewLists = new Map();
    this.reviewPagesCache = null;
    this.reviewScopes = new WeakSet();
    this.reviewsCollected = false;
    this.reviewLogin = null;
    this.reviewSource = null;
    this.checkedRevision = null;
  }

  get app() {
    return this.plugin.app;
  }

  reviewsApi() {
    return orbitOf(this.app).capability('identity')?.reviews
      ?? (this.app?.plugins?.getPlugin?.(IDENTITY_PLUGIN) ?? this.app?.plugins?.plugins?.[IDENTITY_PLUGIN])?.api?.reviews
      ?? null;
  }

  reviewer() {
    if (!this.reviewsApi()) return null;
    const login = this.policy.actorLogin();
    return login ? login.toLowerCase() : null;
  }

  reviewable(view) {
    return Boolean(view)
      && this.plugin.isPanes()
      && this.plugin.paneOf(view) !== 'agent'
      && this.plugin.viewSection(view) === HUMAN
      && Boolean(this.reviewer());
  }

  clearTimer() {
    clearTimerId(this.reviewTimer);
    this.reviewTimer = null;
  }

  dispose() {
    this.clearTimer();
    for (const view of [...this.reviewLists.keys()]) this.closeReviewList(view);
  }

  isOpen(view) {
    return Boolean(view) && this.reviewLists.has(view) && !this.plugin.unloading;
  }

  loadReviews({ all = false } = {}) {
    const login = this.reviewer();
    const reviews = this.reviewsApi();
    if (login && !this.reviewsCollected) {
      this.reviewsCollected = true;
      for (const file of this.app.vault.getMarkdownFiles()) {
        const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
        if (namesReviewers(frontmatter)) {
          this.reviewNotes.set(file, { key: reviewKey(frontmatter), path: file.path, wait: null });
        }
      }
    }
    if (!all && login === this.reviewLogin && reviews === this.reviewSource) return;
    this.reviewLogin = login;
    this.reviewSource = reviews;
    this.checkedRevision = this.journalRevision();
    for (const file of this.reviewNotes.keys()) this.reviewDirty.add(file);
    this.flushReviews({ always: true });
  }

  noteReview(file) {
    if (!isNote(file)) return;
    if (!this.reviewsCollected) {
      if (!this.reviewer()) return;
      this.loadReviews();
    }
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const entry = this.reviewNotes.get(file);
    if (!namesReviewers(frontmatter)) {
      if (entry) this.forgetReview(file);
      return;
    }
    const key = reviewKey(frontmatter);
    if (entry?.key === key) return;
    this.reviewNotes.set(file, { key, path: entry?.path ?? file.path, wait: entry?.wait ?? null });
    this.scheduleReviewMark([file]);
  }

  onReviewEvent(target) {
    const path = typeof target === 'string' ? target : typeof target?.path === 'string' ? target.path : '';
    if (!path || !this.reviewsCollected || this.reviewer() !== this.reviewLogin || this.reviewsApi() !== this.reviewSource) {
      this.loadReviews({ all: true });
      return;
    }
    const file = this.app.vault?.getAbstractFileByPath?.(path) ?? null;
    if (!isNote(file)) {
      const stale = [...this.reviewNotes.keys()].find((each) => each.path === path);
      if (stale) this.forgetReview(stale);
      return;
    }
    const frontmatter = this.app.metadataCache?.getFileCache?.(file)?.frontmatter;
    const entry = this.reviewNotes.get(file);
    const reviews = this.reviewsApi();
    const login = this.reviewLogin;
    const wait = login && reviews ? reviewWait(reviews, file.path, login) : null;
    if (!namesReviewers(frontmatter) && !wait) {
      if (entry) this.forgetReview(file);
      return;
    }
    this.reviewDirty.delete(file);
    const changed = !entry || entry.path !== file.path || entry.wait?.state !== wait?.state || entry.wait?.round !== wait?.round;
    this.reviewNotes.set(file, { key: reviewKey(frontmatter), path: file.path, wait });
    if (changed) this.reviewsChanged();
  }

  journalRevision() {
    try {
      const revision = this.policy.identityApi()?.journalRevision?.();
      return typeof revision === 'string' || typeof revision === 'number' ? revision : null;
    } catch {
      return null;
    }
  }

  onCollabChanged() {
    if (!this.reviewsCollected || !this.reviewNotes.size) return;
    const revision = this.journalRevision();
    if (revision !== null && revision === this.checkedRevision) return;
    this.checkedRevision = revision;
    this.scheduleReviewMark([...this.reviewNotes.keys()]);
  }

  scheduleReviewMark(files) {
    if (typeof this.plugin.markReview === 'function') this.plugin.markReview(files);
    else this.markReview(files);
  }

  moveReview(item) {
    if (!this.reviewNotes.size) return;
    if (item instanceof TFolder) {
      const files = [...this.reviewNotes.keys()].filter((file) => inside(file.path, item.path));
      if (files.length) this.scheduleReviewMark(files);
    } else if (this.reviewNotes.has(item)) {
      this.scheduleReviewMark([item]);
    }
  }

  forgetReview(item) {
    if (!this.reviewNotes.size) return;
    const files = item instanceof TFolder
      ? [...this.reviewNotes.keys()].filter((file) => inside(file.path, item.path))
      : [item];
    let changed = false;
    for (const file of files) {
      const entry = this.reviewNotes.get(file);
      if (!entry) continue;
      this.reviewNotes.delete(file);
      this.reviewDirty.delete(file);
      changed = changed || Boolean(entry.wait);
    }
    if (changed) this.reviewsChanged();
  }

  markReview(files) {
    for (const file of files) this.reviewDirty.add(file);
    if (this.reviewTimer !== null || this.plugin.unloading) return;
    this.reviewTimer = setTimer(() => this.flushReviews(), REVIEW_MS);
  }

  flushReviews({ always = false } = {}) {
    this.clearTimer();
    const files = [...this.reviewDirty];
    this.reviewDirty.clear();
    const reviews = this.reviewsApi();
    const login = this.reviewLogin;
    let changed = false;
    if (files.length) {
      this.plugin.timed('review.check', () => {
        for (const file of files) {
          const entry = this.reviewNotes.get(file);
          if (!entry) continue;
          const wait = login && reviews ? reviewWait(reviews, file.path, login) : null;
          if (entry.path === file.path && entry.wait?.state === wait?.state && entry.wait?.round === wait?.round) continue;
          entry.path = file.path;
          entry.wait = wait;
          changed = true;
        }
      }, () => ({ notes: files.length }));
    }
    if (changed || always) this.reviewsChanged();
  }

  reviewsChanged() {
    this.reviewVersion += 1;
    for (const view of this.plugin.explorerViews()) {
      const wasOpen = this.reviewLists.has(view);
      if (wasOpen || this.plugin.modes?.[this.plugin.modePane(view)]?.review) this.syncReviewList(view);
      const row = this.plugin.rows.get(view);
      if (!row) continue;
      if (!row._refs || wasOpen !== this.reviewLists.has(view)) this.plugin.paintRow(view);
      else this.updateRowActions(view, row);
    }
  }

  reviewPages(pane) {
    const { newestFirst, switcher } = this.plugin.settings;
    const extSig = this.plugin.settings?.hiddenExtensions?.length ? this.plugin.settings.hiddenExtensions.join(',') : '';
    const key = `${this.reviewVersion}:${this.plugin.classifier?.generation ?? 0}:${switcher}:${newestFirst}:${extSig}`;
    if (this.reviewPagesCache?.key !== key) this.reviewPagesCache = { key };
    if (!this.reviewPagesCache[pane]) {
      const tops = this.plugin.paneTops(pane);
      const checkSection = typeof this.plugin.classifier?.sectionOf === 'function';
      const checkHiddenExt = typeof this.plugin.hidesExtension === 'function';
      const pages = [];
      for (const [file, { wait }] of this.reviewNotes) {
        if (!wait) continue;
        if (checkHiddenExt && this.plugin.hidesExtension(file)) continue;
        if (checkSection && this.plugin.classifier.sectionOf(file) !== HUMAN) continue;
        const slash = file.path.indexOf('/');
        if (slash < 0 ? pane === 'upper' : tops.has(file.path.slice(0, slash))) pages.push({ file, ...wait });
      }
      this.reviewPagesCache[pane] = pages.sort((a, b) => treeOrder(a.file.path, b.file.path, newestFirst));
    }
    return this.reviewPagesCache[pane];
  }

  reviewCount(view) {
    return this.reviewable(view) ? this.reviewPages(this.plugin.paneOf(view)).length : 0;
  }

  setReview(view, on) {
    if (!view) return;
    const pane = this.plugin.modePane(view);
    this.plugin.modes[pane] = { ...this.plugin.modes[pane], review: Boolean(on) && this.reviewable(view) };
    this.syncReviewList(view);
    if (this.plugin.rows.has(view)) this.plugin.paintRow(view);
  }

  syncReviewList(view) {
    if (!view) return;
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
    let state = this.reviewLists.get(view);
    if (state?.el.parentElement !== container) {
      state?.observer?.disconnect?.();
      state?.el.remove?.();
      const el = createDetachedDiv({
        cls: 'split-explorer-review-list',
        attr: { role: 'list', 'aria-label': getT().reviewList },
      }, container);
      if (!el) return;
      container.insertBefore(el, tree.nextSibling);
      state = {
        el,
        scroll: state?.scroll ?? tree.scrollTop ?? 0,
        signature: null,
        pages: [],
        shown: 0,
        observer: null,
      };
      this.reviewLists.set(view, state);
      this.watchReviewList(view, el);
      this.watchReviewKeys(view);
      container.addClass?.('split-explorer-reviewing');
    }
    this.renderReviewList(view);
  }

  closeReviewList(view) {
    const state = view ? this.reviewLists.get(view) : null;
    if (!state) return;
    this.reviewLists.delete(view);
    state.observer?.disconnect?.();
    state.el.remove?.();
    this.plugin.containerOf(view)?.removeClass?.('split-explorer-reviewing');
    const tree = view.navFileContainerEl;
    if (!tree) return;
    tree.scrollTop = state.scroll;
    view.tree?.infinityScroll?.compute?.();
  }

  renderReviewList(view) {
    const state = this.reviewLists.get(view);
    if (!state) return;
    const t = getT();
    const pages = this.reviewPages(this.plugin.paneOf(view));
    const signature = JSON.stringify([t.reviewEmpty, pages.map(({ file, state: step, round }) => [file.path, step, round])]);
    if (signature === state.signature) return;
    state.signature = signature;
    const { el } = state;
    const top = el.scrollTop ?? 0;
    const drawn = state.shown;
    el.setAttribute?.('aria-label', t.reviewList);
    const focusEl = el.querySelector?.('.split-explorer-review-row.has-focus');
    const focus = focusEl ? rowDataPath(focusEl) : '';
    state.observer?.disconnect?.();
    el.empty?.();
    state.pages = pages;
    state.shown = 0;
    if (pages.length === 0) {
      const empty = el.createDiv({ cls: 'orbit-ui-empty split-explorer-review-empty' });
      setIcon?.(empty.createDiv(), REVIEW_ICON);
      empty.createDiv({ text: t.reviewEmpty });
      const back = empty.createEl('button', { cls: 'orbit-ui-btn mod-quiet mod-small', text: t.reviewBack });
      back.addEventListener('click', () => this.setReview(view, false));
      return;
    }
    do {
      this.moreReviewRows(view, state);
    } while (state.shown < Math.min(drawn, pages.length));
    el.scrollTop = top;
    if (focus) {
      const targetRow = [...(el.querySelectorAll?.('.split-explorer-review-row') ?? [])]
        .find((row) => rowDataPath(row) === focus);
      targetRow?.addClass?.('has-focus');
    }
  }

  moreReviewRows(view, state, count = REVIEW_PAGE) {
    state.el.querySelector?.(':scope > .split-explorer-review-more')?.remove?.();
    const step = Number.isSafeInteger(count) && count > 0 ? count : REVIEW_PAGE;
    const end = Math.min(state.pages.length, state.shown + step);
    const active = this.app.workspace.getActiveFile();
    for (let at = state.shown; at < end; at++) this.reviewRow(state.el, state.pages[at], active);
    state.shown = end;
    state.observer?.disconnect?.();
    if (end >= state.pages.length) return;
    if (typeof IntersectionObserver !== 'function') {
      this.moreReviewRows(view, state, state.pages.length - end);
      return;
    }
    const marker = state.el.createDiv({ cls: 'split-explorer-review-more' });
    state.observer = state.observer ?? new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && this.reviewLists.get(view) === state) {
        this.moreReviewRows(view, state);
      }
    }, { root: state.el });
    state.observer.observe(marker);
  }

  reviewRow(list, item, active) {
    const t = getT();
    const file = item.file ?? null;
    const pagePath = file?.path ?? item.path ?? '';
    const pageName = file?.basename ?? basenameFrom(pagePath);
    const row = list.createDiv({
      cls: 'tree-item-self is-clickable split-explorer-review-row',
      attr: { role: 'listitem', 'data-path': pagePath },
    });
    row.toggleClass('is-active', Boolean(active && (file ? file === active : pagePath === active.path)));
    const text = row.createDiv({ cls: 'split-explorer-review-text' });
    text.createDiv({ cls: 'tree-item-inner split-explorer-review-name', text: pageName });
    const folder = parentOf(pagePath);
    const parts = folder ? folder.split('/') : [];
    const where = text.createDiv({ cls: 'split-explorer-review-folder', text: parts.length ? parts.slice(-2).join(' › ') : t.moveRootName });
    if (parts.length > 2) setTooltip?.(where, folder, { placement: 'bottom' });
    const chip = item.state === 'changes-requested'
      ? [t.reviewChanges, 'orange']
      : item.round > 1
        ? [t.reviewRound(item.round), 'gray']
        : null;
    if (chip) row.createSpan({ cls: 'orbit-ui-chip split-explorer-review-chip', text: chip[0], attr: { 'data-tone': chip[1] } });
    if (file) this.app.dragManager?.handleDrag?.(row, (event) => this.app.dragManager.dragFile(event, file));
    return row;
  }

  watchReviewList(view, el) {
    const hit = (event) => {
      const row = event.target instanceof Element ? event.target.closest('.split-explorer-review-row') : null;
      const file = row ? this.app.vault.getAbstractFileByPath(rowDataPath(row)) : null;
      return file instanceof TFile ? { row, file } : null;
    };
    el.addEventListener('click', (event) => {
      const target = hit(event);
      if (!target) return;
      el.querySelector('.split-explorer-review-row.has-focus')?.removeClass('has-focus');
      void this.app.workspace.openLinkText(target.file.path, '', Boolean(Keymap?.isModEvent?.(event)));
    });
    el.addEventListener('mousedown', (event) => {
      if (event.button === 1 && hit(event)) event.preventDefault();
    });
    el.addEventListener('auxclick', (event) => {
      const target = event.button === 1 ? hit(event) : null;
      if (target) void this.app.workspace.openLinkText(target.file.path, '', 'tab');
    });
    el.addEventListener('contextmenu', (event) => {
      const target = hit(event);
      if (!target) return;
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
    if (event.key === 'End') {
      while (state.shown < state.pages.length) this.moreReviewRows(view, state);
    }
    const rows = [...(el.querySelectorAll?.('.split-explorer-review-row') ?? [])];
    const at = rows.findIndex((row) => row.hasClass?.('has-focus'));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) {
      event.preventDefault?.();
      const targetIndex = at < 0
        ? (event.key === 'End' ? rows.length - 1 : 0)
        : Math.max(0, Math.min(rows.length - 1, to));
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
        row.toggleClass('is-active', rowDataPath(row) === file?.path);
      }
    }
  }

  onFileOpen(file) {
    this.markReviewActive(file);
  }

  onNoteMetadata(file) {
    this.noteReview(file);
  }

  onFileRenamed(file) {
    this.moveReview(file);
  }

  onFileDeleted(file) {
    this.forgetReview(file);
  }

  paintRowActions(view, action) {
    const review = action(
      REVIEW_ICON,
      getT().reviewButton(0),
      () => this.setReview(view, !this.plugin.modeOf(view).review),
      'split-explorer-mode-button split-explorer-review-button',
    );
    if (review) review.dataset.kind = 'review';
  }

  updateRowActions(view, row) {
    const refs = row?._refs;
    const review = refs?.review ?? row?.querySelector?.('.split-explorer-review-button');
    if (!review) return;
    if (refs) refs.review = review;
    const hidden = !this.reviewable(view);
    if (review._orbitHidden !== hidden) {
      review._orbitHidden = hidden;
      review.toggleClass?.('split-explorer-hidden', hidden);
    }
    const active = !hidden && Boolean(this.plugin.modeOf(view)?.review);
    if (review._orbitActive !== active) {
      review._orbitActive = active;
      review.toggleClass?.('is-active', active);
      review.setAttribute?.('aria-pressed', String(active));
    }
    if (review._orbitOff !== false) {
      review._orbitOff = false;
      review.toggleClass?.('is-disabled', false);
      review.setAttribute?.('aria-disabled', 'false');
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
  waitingFor,
  reviewWait,
  namesReviewers,
  reviewKey,
  ReviewController,
};
