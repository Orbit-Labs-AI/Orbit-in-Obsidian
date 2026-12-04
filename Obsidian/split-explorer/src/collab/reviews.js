'use strict';

const { Keymap, Menu, TFile, TFolder, setIcon, setTooltip } = require('obsidian');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { setDomFlag, setDomTip } = require('../../../orbit-core/split-explorer/settings-core');
const { getT } = require('../../../orbit-core/split-explorer/strings-core');
const { isNote, treeOrder } = require('../../../orbit-core/split-explorer/classifier');
const { inside } = require('../../../orbit-core/split-explorer/disk-move');
const { parentOf } = require('../../../orbit-core/split-explorer/hidden');
const { wrapMethod } = require('../../../orbit-core/split-explorer/obsidian-hooks');
const { CORE_VIEW, HUMAN, cancelTimeout, createDetachedDiv, scheduleTimeout } = require('../../../orbit-core/split-explorer/constants');
const { REVIEW_ICON, REVIEW_MENU, REVIEW_MS, REVIEW_PAGE, IDENTITY_PLUGIN } = require('./constants');

const basenameFrom = (p) => (String(p ?? '').split('/').pop() ?? '').replace(/\.md$/i, '');
const rowPath = (r) => r?.dataset?.path ?? r?.getAttribute?.('data-path') ?? '';
const itemPath = (i) => i.file?.path ?? i.path ?? '';

function waitingFor(row, login) {
  if (!row || !login) return false;
  if (typeof row.waiting === 'boolean') return row.waiting;
  return require('../../../orbit-core/collab/review-waits').waitsFor(
    { state: row.state, reviewers: Array.isArray(row.reviewers) ? row.reviewers : [], authors: Array.isArray(row.authors) ? row.authors : [] },
    login, typeof row.requester === 'string' ? row.requester : '',
  );
}

function reviewWait(reviews, p, login) {
  let r; try { r = reviews.get(p); } catch { return null; }
  return waitingFor(r, login) ? { state: r.state, round: Number.isSafeInteger(r.round) && r.round > 1 ? r.round : 1 } : null;
}

const namesReviewers = (fm) => Boolean(fm) && typeof fm === 'object' && (Object.hasOwn(fm, 'orbit_reviewers') || Object.hasOwn(fm, 'Reviewer'));
const reviewKey = (fm) => { const { origin, status, orbit_reviewers, orbit_review, orbit_review_round, Reviewer, Author, orbit_author } = fm ?? {}; return JSON.stringify([origin, status, orbit_reviewers, orbit_review, orbit_review_round, Reviewer, Author, orbit_author]); };

class ReviewController {
  constructor(plugin, policy) {
    this.plugin = plugin; this.policy = policy;
    this.reviewNotes = new Map(); this.waitingNotes = new Map(); this.notesByPath = new Map();
    this.reviewDirty = new Set(); this.reviewLists = new Map(); this.reviewScopes = new WeakSet();
    this.reviewTimer = this.reviewPagesCache = this.reviewLogin = this.reviewSource = this.checkedRevision = null;
    this.reviewVersion = 0; this.reviewsCollected = false;
  }

  get app() { return this.plugin.app; }
  reviewsApi() { return orbitOf(this.app).capability('identity')?.reviews ?? (this.app?.plugins?.getPlugin?.(IDENTITY_PLUGIN) ?? this.app?.plugins?.plugins?.[IDENTITY_PLUGIN])?.api?.reviews ?? null; }
  reviewer() { if (!this.reviewsApi()) return null; const l = this.policy.actorLogin(); return l ? l.toLowerCase() : null; }
  reviewable(v) { return Boolean(v) && this.plugin.isPanes() && this.plugin.paneOf(v) !== 'agent' && this.plugin.viewSection(v) === HUMAN && Boolean(this.reviewer()); }
  isOpen(v) { return Boolean(v) && this.reviewLists.has(v) && !this.plugin.unloading; }
  dispose() { cancelTimeout(this.reviewTimer); this.reviewTimer = null; for (const v of [...this.reviewLists.keys()]) this.closeReviewList(v); }
  journalRevision() { try { const r = this.policy.identityApi()?.journalRevision?.(); return typeof r === 'string' || typeof r === 'number' ? r : null; } catch { return null; } }

  _set(f, e) {
    const prev = this.reviewNotes.get(f);
    if (prev && prev.path !== e.path && this.notesByPath.get(prev.path) === f) this.notesByPath.delete(prev.path);
    this.reviewNotes.set(f, e); this.notesByPath.set(e.path, f);
    if (e.wait) this.waitingNotes.set(f, e.wait); else this.waitingNotes.delete(f);
  }

  _del(f) {
    const prev = this.reviewNotes.get(f);
    if (!prev) return null;
    this.reviewNotes.delete(f); this.waitingNotes.delete(f); this.reviewDirty.delete(f);
    if (this.notesByPath.get(prev.path) === f) this.notesByPath.delete(prev.path);
    return prev;
  }

  _mark(fs) { if (typeof this.plugin.markReview === 'function') this.plugin.markReview(fs); else this.markReview(fs); }

  loadReviews({ all = false } = {}) {
    const login = this.reviewer(), reviews = this.reviewsApi();
    if (login && !this.reviewsCollected) {
      this.reviewsCollected = true;
      for (const f of this.app.vault.getMarkdownFiles()) { const fm = this.app.metadataCache.getFileCache(f)?.frontmatter; if (namesReviewers(fm)) this._set(f, { key: reviewKey(fm), path: f.path, wait: null }); }
    }
    if (!all && login === this.reviewLogin && reviews === this.reviewSource) return;
    this.reviewLogin = login; this.reviewSource = reviews; this.checkedRevision = this.journalRevision();
    for (const f of this.reviewNotes.keys()) this.reviewDirty.add(f);
    this.flushReviews({ always: true });
  }

  noteReview(f) {
    if (!isNote(f)) return;
    if (!this.reviewsCollected) { if (!this.reviewer()) return; this.loadReviews(); }
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter, e = this.reviewNotes.get(f);
    if (!namesReviewers(fm)) { if (e) this.forgetReview(f); return; }
    const key = reviewKey(fm);
    if (e?.key !== key) { this._set(f, { key, path: e?.path ?? f.path, wait: e?.wait ?? null }); this._mark([f]); }
  }

  onReviewEvent(target) {
    const p = typeof target === 'string' ? target : typeof target?.path === 'string' ? target.path : '';
    if (!p || !this.reviewsCollected || this.reviewer() !== this.reviewLogin || this.reviewsApi() !== this.reviewSource) { this.loadReviews({ all: true }); return; }
    const f = this.app.vault?.getAbstractFileByPath?.(p) ?? null;
    if (!isNote(f)) { const st = this.notesByPath.get(p); if (st) this.forgetReview(st); return; }
    const fm = this.app.metadataCache?.getFileCache?.(f)?.frontmatter, e = this.reviewNotes.get(f);
    const rv = this.reviewsApi(), l = this.reviewLogin, wait = l && rv ? reviewWait(rv, f.path, l) : null;
    this.checkedRevision = this.journalRevision();
    if (!namesReviewers(fm) && !wait) { if (e) this.forgetReview(f); return; }
    this.reviewDirty.delete(f);
    if (!this.reviewDirty.size) { cancelTimeout(this.reviewTimer); this.reviewTimer = null; }
    const ch = !e || e.path !== f.path || e.wait?.state !== wait?.state || e.wait?.round !== wait?.round;
    this._set(f, { key: reviewKey(fm), path: f.path, wait });
    if (ch) this.reviewsChanged();
  }

  onCollabChanged() {
    if (!this.reviewsCollected || !this.reviewNotes.size) return;
    const rev = this.journalRevision();
    if (rev !== null && rev === this.checkedRevision) return;
    this.checkedRevision = rev;
    this._mark([...this.reviewNotes.keys()]);
  }

  moveReview(item) {
    if (!this.reviewNotes.size) return;
    if (item instanceof TFolder) { const fs = [...this.reviewNotes.keys()].filter((f) => inside(f.path, item.path)); if (fs.length) this._mark(fs); }
    else if (this.reviewNotes.has(item)) this._mark([item]);
  }

  forgetReview(item) {
    if (!this.reviewNotes.size) return;
    let ch = false;
    for (const f of item instanceof TFolder ? [...this.reviewNotes.keys()].filter((x) => inside(x.path, item.path)) : [item]) if (this._del(f)?.wait) ch = true;
    if (ch) this.reviewsChanged();
  }

  markReview(fs) { for (const f of fs) this.reviewDirty.add(f); if (this.reviewTimer === null && !this.plugin.unloading) this.reviewTimer = scheduleTimeout(() => this.flushReviews(), REVIEW_MS); }

  flushReviews({ always = false } = {}) {
    cancelTimeout(this.reviewTimer); this.reviewTimer = null;
    const fs = [...this.reviewDirty]; this.reviewDirty.clear();
    const rv = this.reviewsApi(), l = this.reviewLogin;
    let ch = false;
    if (fs.length) {
      this.plugin.timed('review.check', () => {
        for (const f of fs) {
          const e = this.reviewNotes.get(f), wait = e && l && rv ? reviewWait(rv, f.path, l) : null;
          if (!e || (e.path === f.path && e.wait?.state === wait?.state && e.wait?.round === wait?.round)) continue;
          this._set(f, { ...e, path: f.path, wait }); ch = true;
        }
      }, () => ({ notes: fs.length }));
    }
    this.checkedRevision = this.journalRevision();
    if (ch || always) this.reviewsChanged();
  }

  reviewsChanged() {
    this.reviewVersion++;
    for (const v of this.plugin.explorerViews()) {
      const was = this.reviewLists.has(v);
      if (was || this.plugin.modes?.[this.plugin.modePane(v)]?.review) this.syncReviewList(v);
      const row = this.plugin.rows.get(v);
      if (row) { if (!row._refs || was !== this.reviewLists.has(v)) this.plugin.paintRow(v); else this.updateRowActions(v, row); }
    }
  }

  reviewPages(pane) {
    const { newestFirst, switcher, hiddenExtensions } = this.plugin.settings;
    const key = `${this.reviewVersion}:${this.plugin.classifier?.generation ?? 0}:${switcher}:${newestFirst}:${hiddenExtensions?.join(',') ?? ''}`;
    if (this.reviewPagesCache?.key !== key) this.reviewPagesCache = { key };
    if (!this.reviewPagesCache[pane]) {
      const tops = this.plugin.paneTops(pane), chkS = typeof this.plugin.classifier?.sectionOf === 'function', chkE = typeof this.plugin.hidesExtension === 'function', pages = [];
      for (const [file, wait] of this.waitingNotes) {
        if ((chkE && this.plugin.hidesExtension(file)) || (chkS && this.plugin.classifier.sectionOf(file) !== HUMAN)) continue;
        const sl = file.path.indexOf('/');
        if (sl < 0 ? pane === 'upper' : tops.has(file.path.slice(0, sl))) pages.push({ file, ...wait });
      }
      this.reviewPagesCache[pane] = pages.sort((a, b) => treeOrder(a.file.path, b.file.path, newestFirst));
    }
    return this.reviewPagesCache[pane];
  }

  reviewCount(v) { return this.reviewable(v) ? this.reviewPages(this.plugin.paneOf(v)).length : 0; }
  setReview(v, on) { if (!v) return; const p = this.plugin.modePane(v); this.plugin.modes[p] = { ...this.plugin.modes[p], review: Boolean(on) && this.reviewable(v) }; this.syncReviewList(v); if (this.plugin.rows.has(v)) this.plugin.paintRow(v); }
  syncReviewList(v) { if (!v) return; const p = this.plugin.modePane(v); if (this.plugin.modes[p]?.review && !this.reviewable(v)) this.plugin.modes[p] = { ...this.plugin.modes[p], review: false }; if (this.plugin.modes[p]?.review) this.openReviewList(v); else this.closeReviewList(v); }

  openReviewList(v) {
    const box = this.plugin.containerOf(v), tree = v?.navFileContainerEl;
    if (!box || !tree) return;
    let st = this.reviewLists.get(v);
    if (st?.el.parentElement !== box) {
      st?.observer?.disconnect?.(); st?.el.remove?.();
      const el = createDetachedDiv({ cls: 'split-explorer-review-list', attr: { role: 'list', 'aria-label': getT().reviewList } }, box);
      if (!el) return;
      box.insertBefore(el, tree.nextSibling);
      st = { el, scroll: st?.scroll ?? tree.scrollTop ?? 0, signature: null, pages: [], shown: 0, observer: null, keyed: null, rowMap: new Map(), emptyEl: null };
      this.reviewLists.set(v, st); this.watchReviewList(v, el); this.watchReviewKeys(v);
      box.addClass?.('split-explorer-reviewing');
    }
    this.renderReviewList(v);
  }

  closeReviewList(v) {
    const st = v ? this.reviewLists.get(v) : null;
    if (!st) return;
    this.reviewLists.delete(v);
    st.observer?.disconnect?.(); st.keyed?.clear?.(); st.rowMap?.clear?.(); st.el.remove?.();
    this.plugin.containerOf(v)?.removeClass?.('split-explorer-reviewing');
    if (v.navFileContainerEl) { v.navFileContainerEl.scrollTop = st.scroll; v.tree?.infinityScroll?.compute?.(); }
  }

  renderReviewList(v) {
    const st = this.reviewLists.get(v);
    if (!st) return;
    const t = getT(), pages = this.reviewPages(this.plugin.paneOf(v));
    let sig = t.reviewEmpty;
    for (const p of pages) sig += `\0${p.file.path}|${p.state}|${p.round}`;
    if (sig === st.signature) return;
    st.signature = sig;
    const { el } = st, top = el.scrollTop ?? 0, drawn = st.shown, focus = rowPath(el.querySelector?.('.split-explorer-review-row.has-focus'));
    el.setAttribute?.('aria-label', t.reviewList);
    st.observer?.disconnect?.(); st.pages = pages;
    if (!pages.length) {
      st.shown = 0; st.keyed?.clear?.();
      for (const r of st.rowMap.values()) r.remove?.();
      st.rowMap.clear();
      el.querySelector?.(':scope > .split-explorer-review-more')?.remove?.();
      if (!st.emptyEl || st.emptyEl.parentElement !== el) {
        const empty = el.createDiv({ cls: 'orbit-ui-empty split-explorer-review-empty' });
        setIcon?.(empty.createDiv(), REVIEW_ICON);
        st.emptyMsg = empty.createDiv({ text: t.reviewEmpty });
        st.emptyBack = empty.createEl('button', { cls: 'orbit-ui-btn mod-quiet mod-small', text: t.reviewBack });
        st.emptyBack.addEventListener('click', () => this.setReview(v, false));
        st.emptyEl = empty;
      } else { st.emptyMsg?.setText?.(t.reviewEmpty); st.emptyBack?.setText?.(t.reviewBack); }
      return;
    }
    if (st.emptyEl) { st.emptyEl.remove?.(); st.emptyEl = null; }
    st.shown = 0;
    this.moreReviewRows(v, st, Math.min(pages.length, Math.max(REVIEW_PAGE, Math.min(drawn, pages.length))));
    el.scrollTop = top;
    if (focus) [...(el.querySelectorAll?.('.split-explorer-review-row') ?? [])].find((r) => rowPath(r) === focus)?.addClass?.('has-focus');
  }

  moreReviewRows(v, st, count = REVIEW_PAGE) {
    const { el } = st, step = Number.isSafeInteger(count) && count > 0 ? count : REVIEW_PAGE;
    const slice = st.pages.slice(0, Math.min(st.pages.length, st.shown + step)), active = this.app.workspace.getActiveFile();
    el.querySelector?.(':scope > .split-explorer-review-more')?.remove?.();
    if (el.nodeType === 1) {
      st.keyed ??= require('../../../orbit-core/ui/keyed-list').keyedList(el, {
        key: itemPath,
        create: (item) => this.reviewRow(el, item, this.app.workspace.getActiveFile()),
        update: (row, item) => this._updateRow(row, item, this.app.workspace.getActiveFile()),
      });
      st.keyed.update(slice);
    } else {
      const map = (st.rowMap ??= new Map()), keep = new Set();
      for (const item of slice) {
        const p = itemPath(item), cur = map.get(p); keep.add(p);
        if (cur && cur.parentElement === el) this._updateRow(cur, item, active); else map.set(p, this.reviewRow(el, item, active));
      }
      for (const [p, r] of [...map]) if (!keep.has(p)) { r.remove?.(); map.delete(p); }
    }
    st.shown = slice.length; st.observer?.disconnect?.();
    if (st.shown >= st.pages.length) return;
    if (typeof IntersectionObserver !== 'function') { this.moreReviewRows(v, st, st.pages.length - st.shown); return; }
    const marker = el.createDiv({ cls: 'split-explorer-review-more' });
    st.observer ??= new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting) && this.reviewLists.get(v) === st) this.moreReviewRows(v, st); }, { root: el });
    st.observer.observe(marker);
  }

  _updateRow(row, item, active) {
    const t = getT(), f = item.file ?? null, p = itemPath(item);
    row.toggleClass('is-active', Boolean(active && (f ? f === active : p === active.path)));
    const cd = item.state === 'changes-requested' ? [t.reviewChanges, 'orange'] : item.round > 1 ? [t.reviewRound(item.round), 'gray'] : null;
    let chip = row._chip ?? row.querySelector?.('.split-explorer-review-chip');
    if (cd) { if (!chip) chip = row._chip = row.createSpan({ cls: 'orbit-ui-chip split-explorer-review-chip', text: cd[0], attr: { 'data-tone': cd[1] } }); else { chip.setText?.(cd[0]); chip.setAttribute?.('data-tone', cd[1]); } }
    else if (chip) { chip.remove?.(); row._chip = null; }
  }

  reviewRow(list, item, active) {
    const t = getT(), f = item.file ?? null, p = itemPath(item);
    const row = list.createDiv({ cls: 'tree-item-self is-clickable split-explorer-review-row', attr: { role: 'listitem', 'data-path': p } });
    const text = row.createDiv({ cls: 'split-explorer-review-text' });
    text.createDiv({ cls: 'tree-item-inner split-explorer-review-name', text: f?.basename ?? basenameFrom(p) });
    const dir = parentOf(p), ps = dir ? dir.split('/') : [], where = text.createDiv({ cls: 'split-explorer-review-folder', text: ps.length ? ps.slice(-2).join(' › ') : t.moveRootName });
    if (ps.length > 2) setTooltip?.(where, dir, { placement: 'bottom' });
    this._updateRow(row, item, active);
    if (f) this.app.dragManager?.handleDrag?.(row, (e) => this.app.dragManager.dragFile(e, f));
    return row;
  }

  watchReviewList(v, el) {
    const hit = (e) => { const row = e.target instanceof Element ? e.target.closest('.split-explorer-review-row') : null, file = row ? this.app.vault.getAbstractFileByPath(rowPath(row)) : null; return file instanceof TFile ? { row, file } : null; };
    el.addEventListener('click', (e) => { const tg = hit(e); if (!tg) return; el.querySelector('.split-explorer-review-row.has-focus')?.removeClass('has-focus'); void this.app.workspace.openLinkText(tg.file.path, '', Boolean(Keymap?.isModEvent?.(e))); });
    el.addEventListener('mousedown', (e) => { if (e.button === 1 && hit(e)) e.preventDefault(); });
    el.addEventListener('auxclick', (e) => { const tg = e.button === 1 ? hit(e) : null; if (tg) void this.app.workspace.openLinkText(tg.file.path, '', 'tab'); });
    el.addEventListener('contextmenu', (e) => { const tg = hit(e); if (!tg) return; e.preventDefault(); const m = new Menu(); this.app.workspace.trigger('file-menu', m, tg.file, REVIEW_MENU, null); m.showAtMouseEvent(e); });
    el.addEventListener('mouseover', (e) => { const tg = hit(e); if (tg) this.app.workspace.trigger('hover-link', { event: e, source: CORE_VIEW, hoverParent: v, targetEl: tg.row, linktext: tg.file.path }); });
  }

  watchReviewKeys(v) {
    const sc = v?.scope;
    if (typeof sc?.handleKey !== 'function' || this.reviewScopes.has(sc)) return;
    this.reviewScopes.add(sc);
    const ctrl = this;
    this.plugin.register(wrapMethod(sc, 'handleKey', (orig) => function (e, info) { return ctrl.reviewLists.has(v) && ctrl.reviewListKey(v, e) ? false : orig.call(this, e, info); }));
  }

  reviewListKey(v, e, explicit = null) {
    const st = explicit ?? this.reviewLists.get(v), el = st?.el;
    if (!st || !el) return false;
    if (e.key === 'End') while (st.shown < st.pages.length) this.moreReviewRows(v, st);
    const rows = [...(el.querySelectorAll?.('.split-explorer-review-row') ?? [])], at = rows.findIndex((r) => r.hasClass?.('has-focus'));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault?.();
      const row = rows[at < 0 ? (e.key === 'End' ? rows.length - 1 : 0) : Math.max(0, Math.min(rows.length - 1, to))];
      if (row) { if (at >= 0) rows[at]?.removeClass?.('has-focus'); row.addClass?.('has-focus'); row.scrollIntoView?.({ block: 'nearest' }); }
      return true;
    }
    if ((e.key === 'Enter' || e.key === ' ') && rows[at]) { e.preventDefault?.(); const p = rowPath(rows[at]); if (p) void this.app.workspace.openLinkText(p, '', Boolean(Keymap?.isModEvent?.(e))); return true; }
    return false;
  }

  markReviewActive(f) { for (const { el } of this.reviewLists.values()) for (const r of el.querySelectorAll?.('.split-explorer-review-row') ?? []) r.toggleClass('is-active', rowPath(r) === f?.path); }
  paintRowActions(v, action) { const el = action(REVIEW_ICON, getT().reviewButton(0), () => this.setReview(v, !this.plugin.modeOf(v).review), 'split-explorer-mode-button split-explorer-review-button'); if (el) el.dataset.kind = 'review'; }

  updateRowActions(v, row) {
    const refs = row?._refs, el = refs?.review ?? row?.querySelector?.('.split-explorer-review-button');
    if (!el) return;
    if (refs) refs.review = el;
    const hide = !this.reviewable(v), act = !hide && Boolean(this.plugin.modeOf(v)?.review), cnt = hide ? 0 : this.reviewCount(v), txt = cnt ? String(cnt > 99 ? '99+' : cnt) : '';
    setDomFlag(el, '_orbitHidden', 'split-explorer-hidden', hide);
    setDomFlag(el, '_orbitActive', 'is-active', act, 'aria-pressed');
    setDomFlag(el, '_orbitOff', 'is-disabled', false, 'aria-disabled');
    if (el.dataset.count !== txt) el.dataset.count = txt;
    setDomFlag(el, '_orbitEmpty', 'is-empty', !cnt);
    setDomTip(el, getT().reviewButton(cnt), setTooltip, 'bottom');
  }
}

module.exports = { waitingFor, reviewWait, namesReviewers, reviewKey, ReviewController };
