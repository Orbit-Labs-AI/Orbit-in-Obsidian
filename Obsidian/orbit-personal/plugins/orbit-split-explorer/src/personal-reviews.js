'use strict';
const { ensureKitStyles } = require('../../../../orbit-core/ui/kit-styles');
const { wrapMethod } = require('../../../../orbit-core/split-explorer/obsidian-hooks');

const P = 'split-explorer-review', c = s => `${P}-${s}`, R = c('row'), STEPS = [['approved', 'check'], ['changes-requested', 'pencil-line']];
const pathOf = r => r?.dataset?.path ?? r?.getAttribute?.('data-path') ?? '';
const q = (e, s) => e?.querySelector?.(s), qa = (e, s) => [...(e?.querySelectorAll?.(s) ?? [])];
const reviewStateOf = fm => (fm?.status === 'review' ? (fm.orbit_review === 'revised' ? 'revised' : !fm.orbit_review || fm.orbit_review === 'pending' ? 'pending' : null) : null);

function createReviews(p, rec, { obs: { Keymap, Menu, Notice, setIcon, setTooltip }, cap, archived, inside, errorInfo, C, treeOrder, getT }) {
  const lists = new Map(), scopes = new WeakSet(), stepping = new Set();
  let tm = null, ver = 0, cache = null;
  const app = () => p.app, tip = (e, s) => setTooltip?.(e, s, { placement: 'bottom' });
  const mk = (x, cls, text, attr) => x.createDiv?.({ cls, ...(text ? { text } : {}), ...(attr ? { attr } : {}) }) ?? x.appendChild(C.createDetachedDiv(cls, attr));
  const open = (fp, ev) => void app().workspace.openLinkText(fp, '', Boolean(Keymap?.isModEvent?.(ev)));
  const api = () => {
    try {
      const a = cap(app(), 'reviews') ?? rec()?.reviews;
      return a?.version === 1 && typeof a.transition === 'function' ? a : null;
    } catch {
      return null;
    } };
  const rdy = () => cap(app(), 'store')?.ready ?? rec()?.ready;
  const ok = v => Boolean(v) && p.isPanes() && p.paneOf(v) !== 'agent' && p.viewSection(v) === C.HUMAN;
  const soon = () => { if (!tm && !p.unloading) tm = C.scheduleTimeout(() => { tm = null; changed(); }, 150); };

  const changed = () => {
    C.cancelTimeout(tm); tm = null; ver++;
    for (const v of p.explorerViews()) { if (lists.has(v)) sync(v); if (p.rows.has(v)) p.paintRow(v); }
  };

  const pages = pane => {
    const a = app(), {
      vault, metadataCache } = a, rv = api(), r = rdy(), use = Boolean(rv?.list && (typeof r !== 'function' || r() !== false));
    const { newestFirst: nf, switcher } = p.settings, key = `${ver}:${use ? rv.revision?.() ?? '' : ''}:${p.classifier?.generation ?? 0}:${switcher}:${nf}:${+use}`;
    if (cache?.key !== key) cache = { key };
    if (!cache[pane]) {
      const ar = p.archivePath?.() || '', out = [];
      const add = (file, state) => {
        if (file && !archived(file.path, a) && !(ar && inside(file.path, ar)) && p.paneOfPath(file.path) === pane) out.push({ file, state });
      };
      if (use) { for (const x of rv.list() || []) if (x?.waiting || /^(pending|revised)$/.test(x?.state)) add(x.file
        || vault?.getAbstractFileByPath?.(x.path), x.state || 'pending');
      }
      else { for (const f of vault?.getMarkdownFiles?.() ?? []) {
        const s = reviewStateOf(metadataCache?.getFileCache(f)?.frontmatter);
        if (s) add(f, s);
      } }
      cache[pane] = out.sort((x, y) => treeOrder(x.file.path, y.file.path, nf));
    }
    return cache[pane];
  };

  const step = async (f, to) => {
    const a = api(); if (!a || !STEPS.some(x => x[0] === to)) return changed();
    if (stepping.has(f)) return;
    stepping.add(f);
    try {
      const r = rdy(), v = typeof r === 'function' ? r() : null;
      if (v?.then) await v; else if (v === false) await rec()?.settle?.();
      await a.transition(f.path, to);
    } catch (e) {
      const m = typeof e?.message === 'string' ? e.message.trim().slice(0, 300) : '', tx = getT().reviewStepFailed(f.path);
      p.report('warn', 'review.step', undefined, { path: f.path, to, error: errorInfo(e) });
      if (typeof Notice === 'function') new Notice(m ? `${tx}\n${m}` : tx, 8e3);
    } finally { stepping.delete(f); }
  };

  const close = v => {
    const st = lists.get(v); if (!st) return;
    lists.delete(v); st.observer?.disconnect?.(); st.el.remove?.();
    p.paneBoxOf(v)?.removeClass?.('split-explorer-reviewing');
    if (v?.navFileContainerEl) { v.navFileContainerEl.scrollTop = st.s; v.tree?.infinityScroll?.compute?.(); }
  };

  const set = (v, on) => { (p.modes[p.modePane(v)] ??= {}).review = Boolean(on) && ok(v); sync(v); if (p.rows.has(v)) p.paintRow(v); };

  const more = (v, st) => {
    q(st.el, `.${c('more')}`)?.remove?.();
    const a = app(), end = Math.min(st.pages.length, st.shown + 30), act = a.workspace.getActiveFile?.(), t = getT();
    for (let i = st.shown; i < end; i++) {
      const { file: f, state } = st.pages[i], row = mk(st.el, `tree-item-self is-clickable ${R}`, '', { role: 'listitem', 'data-path': f.path });
      row.toggleClass?.('is-active', f === act);
      if (row.createDiv) {
        const tx = mk(row, c('text')), ps = f.path.split('/').slice(0, -1);
        mk(tx, `tree-item-inner ${c('name')}`, f.basename);
        const w = mk(tx, c('folder'), ps.length ? ps.slice(-2).join(' › ') : t.moveRootName);
        if (ps.length > 2) tip(w, ps.join('/'));
        if (state === 'revised') row.createSpan({ cls: `orbit-ui-chip ${c('chip')}`, text: t.reviewRevised, attr: { 'data-tone': 'gray' } });
        if (st.steps) {
          const bx = mk(row, c('steps'));
          for (const [to, ic] of STEPS) {
            const l = t.reviewStep[to], b = mk(bx, `clickable-icon ${c('step')}`, '', { role: 'button', 'aria-label': l, 'data-step': to });
            setIcon?.(b, ic);
            tip(b, l);
            } }
      }
      a.dragManager?.handleDrag?.(row, ev => a.dragManager.dragFile(ev, f));
    }
    st.shown = end; st.observer?.disconnect?.();
    if (end < st.pages.length && typeof IntersectionObserver === 'function')
      (st.observer ??= new IntersectionObserver(es => es.some(e => e.isIntersecting) && lists.get(v) === st && more(v, st), { root: st.el })).observe(mk(st.el, c('more')));
  };

  const key = (v, ev, st = lists.get(v)) => {
    const el = st?.el, k = ev.key; if (!el) return false;
    if (k === 'End') while (st.shown < (st.pages?.length ?? 0)) more(v, st);
    const rows = qa(el, `.${R}`), at = rows.findIndex(r => r.hasClass?.('has-focus'));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[k];
    if (to !== undefined) {
      ev.preventDefault?.();
      const r = rows[at < 0 ? (k === 'End' ? rows.length - 1 : 0) : Math.max(0, Math.min(rows.length - 1, to))];
      if (r) { rows[at]?.removeClass?.('has-focus'); r.addClass?.('has-focus'); r.scrollIntoView?.({ block: 'nearest' }); }
      return true;
    }
    if ((k === 'Enter' || k === ' ') && rows[at]) { ev.preventDefault?.(); const fp = pathOf(rows[at]); if (fp) open(fp, ev); return true; }
    return false;
  };

  const watch = (v, el) => {
    const ws = app().workspace, cl = (ev, s) => ev.target?.closest?.(s), stp = ev => cl(ev, `.${c('step')}`)?.dataset?.step;
    const on = (k, fn) => el.addEventListener(k, ev => { const r = cl(ev,
      `.${R}`), f = r && app().vault.getAbstractFileByPath(pathOf(r)); if (typeof f?.extension === 'string') fn(ev, r, f); });
    on('click', (ev, _, f) => { const s = stp(ev); if (s) { ev.preventDefault(); if (!(ev.detail > 1)) void step(f, s); } else { q(el,
      `.${R}.has-focus`)?.removeClass?.('has-focus'); open(f.path, ev); } });
    on('mousedown', ev => ev.button === 1 && ev.preventDefault());
    on('auxclick', (ev, _, f) => ev.button === 1 && !stp(ev) && void ws.openLinkText(f.path, '', 'tab'));
    on('contextmenu', (ev, _, f) => { if (typeof Menu !== 'function') return; ev.preventDefault(); const m = new Menu(); ws.trigger('file-menu', m, f,
      P, null); m.showAtMouseEvent(ev); });
    on('mouseover', (ev, r, f) => ws.trigger('hover-link', { event: ev, source: C.CORE_VIEW, hoverParent: v, targetEl: r, linktext: f.path }));
    const sc = v?.scope;
    if (typeof sc?.handleKey === 'function' && !scopes.has(sc)) {
      scopes.add(sc);
      p.register(wrapMethod(sc, 'handleKey', o => (ev, i) => (lists.has(v) ? (key(v, ev) ? false : sc.parent?.handleKey(ev, i)) : o.call(sc, ev, i))));
    }
  };

  const sync = v => {
    const m = p.modes[p.modePane(v)];
    if (!m?.review || !ok(v)) { if (m) m.review = false; return close(v); }
    const box = p.containerOf(v), tree = v?.navFileContainerEl; if (!box || !tree) return;
    if (box.ownerDocument) ensureKitStyles(box.ownerDocument);
    let st = lists.get(v);
    if (st?.el.parentElement !== box) {
      st?.observer?.disconnect?.(); st?.el.remove?.();
      const el = C.createDetachedDiv(c('list'), { role: 'list' });
      box.insertBefore(el, tree.nextSibling);
      st = { el, s: st?.s ?? tree.scrollTop ?? 0, pages: [], shown: 0 };
      lists.set(v, st); watch(v, el); p.paneBoxOf(v).addClass?.('split-explorer-reviewing');
    }
    const t = getT(), ps = pages(p.paneOf(v)), steps = Boolean(api()), g = `${t.reviewEmpty}|${steps}|${ps.map(x => `${x.file.path}:${x.state}`).join('\n')}`;
    if (g === st.g) return;
    const { el } = st, top = el.scrollTop, drawn = st.shown, foc = pathOf(q(el, `.${R}.has-focus`));
    Object.assign(st, { g, pages: ps, steps, shown: 0 });
    el.setAttribute?.('aria-label', t.reviewList); st.observer?.disconnect?.(); el.empty?.();
    if (!ps.length) {
      const e = mk(el, `orbit-ui-empty ${c('empty')}`);
      setIcon?.(mk(e, ''), 'inbox'); mk(e, '', t.reviewEmpty);
      e.createEl('button', { cls: 'orbit-ui-btn mod-quiet mod-small', text: t.reviewBack }).addEventListener('click', () => set(v, false));
      return;
    }
    do more(v, st); while (st.shown < Math.min(drawn, ps.length));
    el.scrollTop = top;
    if (foc) qa(el, `.${R}`).find(r => pathOf(r) === foc)?.addClass?.('has-focus');
  };

  return {
    reviewLists: lists, reviewable: ok, reviewPages: pages, reviewStep: step, reviewsChanged: changed, setReview: set,
    syncSpecialList: sync, moreReviewRows: more, reviewListKey: key, closeReviewList: close, teardownSpecialList: close,
    closeSpecialList: v => set(v, false), isSpecialListOpen: v => Boolean(v) && lists.has(v) && !p.unloading,
    onNoteMetadata: soon, onFileRenamed: soon, onFileDeleted: soon,
    onFileOpen: f => {
      for (const { el } of lists.values()) for (const r of qa(el, `.${R}`)) r.toggleClass?.('is-active', pathOf(r) === f?.path); },
    pruneViews: vs => { for (const v of [...lists.keys()]) if (!vs.includes(v)) close(v); },
    unloadReviews: () => { C.cancelTimeout(tm); tm = null; for (const v of [...lists.keys()]) close(v); },
    paintRowActions(v, _r, action) {
      if (p.paneOf(v) === 'agent') return;
      const b = action('inbox', getT().reviewButton(0), () => set(v, !p.modeOf(v).review), `split-explorer-mode-button ${c('button')}`);
      if (b) { b.dataset.kind = 'review'; if (!q(b, 'svg')) setIcon?.(b, 'mail'); }
    },
    updateRowActions(v, row) {
      const b = row?._rb ?? (row && (row._rb = q(row, `.${c('button')}`))); if (!b) return;
      const hid = !ok(v), n = hid ? 0 : pages(p.paneOf(v)).length, lbl = getT().reviewButton(n);
      b.toggleClass?.('split-explorer-hidden', hid); b.toggleClass?.('is-empty', !n);
      b.dataset.count = n ? (n > 99 ? '99+' : `${n}`) : '';
      if (b.dataset.tip !== lbl) { b.dataset.tip = lbl; b.setAttribute?.('aria-label', lbl); tip(b, lbl); }
    },
  };
}

module.exports = { REVIEW_MENU: P, reviewStateOf, createReviews };
