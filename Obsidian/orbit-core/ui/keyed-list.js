"use strict";

const { t, registerCatalogs } = require("../runtime/i18n");
const { frameScheduler, sliceWork, reportUncaught, windowTiming } = require("../runtime/frame");
const { PAGE, MARGIN, nextCount, sentinel } = require("./windowed-list");

registerCatalogs?.([() => require("../locales/shared/keyed-list")]);

const KEYED_LIST_FIRST_PAINT_ROWS = 24;
const KEYED_LIST_SLICE_MS = 6;
const KEYED_LIST_KEEP_ROWS = 200;
const KEYED_LIST_EXIT_MS = 100;
const KEYED_LIST_EXIT_EASING = "cubic-bezier(.4, 0, 1, 1)";
const KEYED_LIST_EXIT_KEYFRAMES = Object.freeze([
  Object.freeze({ opacity: 1, transform: "translateY(0)" }),
  Object.freeze({ opacity: 0, transform: "translateY(4px)" }),
]);
const KEYED_LIST_GLIDE_EASING = "cubic-bezier(.2, .8, .2, 1)";
const KEYED_LIST_TALL_EASING = "cubic-bezier(.33, .5, .55, 1)";
const KEYED_LIST_GLIDE_LONGEST_MS = 280;
const KEYED_LIST_MOTION = Object.freeze({ leaveMs: 100, glideMs: 100, enterMs: 100, slide: 24, ease: KEYED_LIST_GLIDE_EASING, exitEase: KEYED_LIST_EXIT_EASING });
const LEAVING = "is-leaving";
const END = Symbol("orbit.keyedList.end");
const glideScopes = new WeakMap();

const isEl = v => Boolean(v) && typeof v === "object" && v.nodeType === 1;
const countOpt = (v, fb) => (v === Infinity ? Infinity : Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : fb);
const reduced = win => { try { return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches); } catch { return false; } };

function lis(values) {
  const tails = [], prev = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (values[tails[mid]] < values[i]) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const run = new Array(tails.length);
  for (let p = tails.length - 1, i = tails[tails.length - 1]; p >= 0; p--) { run[p] = i; i = prev[i]; }
  return run;
}

function placeRow(parent, node, ref) {
  const target = ref?.parentNode === parent ? ref : null;
  if (node.parentNode === parent && node.nextSibling === target) return false;
  if (node.parentNode === parent && node.isConnected && typeof parent.moveBefore === "function") {
    try { parent.moveBefore(node, target); return true; } catch {}
  }
  parent.insertBefore(node, target);
  return true;
}

function focusedWithin(container) {
  const doc = container.ownerDocument, active = doc?.activeElement;
  return active && active !== doc.body && active !== container && container.contains(active) ? active : null;
}

function refocus(container, held) {
  if (!held) return;
  const doc = container.ownerDocument;
  if (doc.activeElement === held || !held.isConnected || !container.contains(held)) return;
  try { held.focus({ preventScroll: true }); } catch {}
}

function fadeOutRow(node, done) {
  if (reduced(node.ownerDocument?.defaultView) || typeof node.animate !== "function") { done(); return; }
  let anim;
  try { anim = node.animate(KEYED_LIST_EXIT_KEYFRAMES.map(f => ({ ...f })), { duration: KEYED_LIST_EXIT_MS, easing: KEYED_LIST_EXIT_EASING, fill: "forwards" }); }
  catch { done(); return; }
  anim.onfinish = anim.oncancel = () => done();
}

function glideTiming(distance) {
  const needed = Math.ceil((Math.abs(Number(distance)) || 0) * 4.07 * (1000 / 60) / 40);
  if (needed <= 100) return { duration: 100, easing: KEYED_LIST_GLIDE_EASING };
  return needed <= KEYED_LIST_GLIDE_LONGEST_MS ? { duration: needed, easing: KEYED_LIST_GLIDE_EASING } : { duration: KEYED_LIST_GLIDE_LONGEST_MS, easing: KEYED_LIST_TALL_EASING };
}

const sameKeys = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);

function keyedList(container, options = {}) {
  if (!isEl(container)) throw new TypeError("keyedList needs a container element");
  const {
    key: keyOf, sig: sigOf = null, create, update = null, discard = null, anchor = null,
    firstPaint = KEYED_LIST_FIRST_PAINT_ROWS, budgetMs = KEYED_LIST_SLICE_MS, keep = KEYED_LIST_KEEP_ROWS,
    more = null, exit = null, motion = null,
  } = options;
  if (typeof keyOf !== "function" || typeof create !== "function") throw new TypeError("keyedList needs key and create functions");
  const win = container.ownerDocument?.defaultView || null;
  const firstPaintRows = countOpt(firstPaint, KEYED_LIST_FIRST_PAINT_ROWS);
  const keepRows = countOpt(keep, KEYED_LIST_KEEP_ROWS);
  const moreObj = more && typeof more === "object" ? more : {};
  const windowed = more ? {
    root: moreObj.root ?? null,
    margin: moreObj.margin ?? MARGIN,
    page: Math.max(1, countOpt(moreObj.page, PAGE)),
    label: typeof moreObj.label === "function" ? moreObj.label : left => t("Show {count} more", { count: left }),
  } : null;

  const entries = new Map(), detached = new Map(), leaving = new Map(), glides = new Map();
  const timing = windowTiming(win);
  const followersOf = typeof motion?.followers === "function" ? motion.followers : () => [];
  let removals = null, cancelRemovals = null, order = [], target = windowed ? windowed.page : Infinity;
  let generation = 0, pass = null, lastContext, disposed = false;
  const end = windowed ? sentinel(container, { root: windowed.root, margin: windowed.margin, label: windowed.label, anchor, more: () => grow() }) : null;

  const report = err => reportUncaught(win, err);
  const drawLimit = () => Math.min(order.length, target);
  const endNode = () => (isEl(anchor) && anchor.parentNode === container ? anchor : end?.el.parentNode === container ? end.el : null);
  const refOf = ref => (ref === END || !ref?.node ? endNode() : ref.node);
  const ctxOf = (e, c) => ({ key: e.key, index: e.index, context: c });
  const keyItem = item => { try { return String(keyOf(item)); } catch (err) { report(err); return null; } };
  const sigItem = item => { if (typeof sigOf !== "function") return item; try { return String(sigOf(item)); } catch (err) { report(err); return {}; } };
  const release = (node, key) => { if (typeof discard === "function") try { discard(node, key); } catch (err) { report(err); } };
  const stamp = (node, key) => { if (node.dataset && node.dataset.key !== key) node.dataset.key = key; };
  const moving = () => Boolean(motion) && !reduced(win);

  function detach(entry) {
    const node = entry.node;
    entry.node = null;
    if (!node) return;
    if (entry.attached) node.remove();
    entry.attached = false;
    if (keepRows <= 0) { release(node, entry.key); return; }
    detached.delete(entry.key);
    detached.set(entry.key, { node, drawn: entry.drawn });
    while (detached.size > keepRows) {
      const [k, old] = detached.entries().next().value;
      detached.delete(k);
      release(old.node, k);
    }
  }

  const holdsFocus = node => { const a = node.ownerDocument?.activeElement; return Boolean(a && (a === node || node.contains(a))); };

  function measureWatched() {
    const tops = new Map();
    for (const c of container.children) if (!c.classList.contains(LEAVING)) tops.set(c, c.getBoundingClientRect().top);
    let followers = [];
    try { followers = followersOf() || []; } catch (err) { report(err); }
    for (const n of followers) if (isEl(n) && n.isConnected) tops.set(n, n.getBoundingClientRect().top);
    return tops;
  }

  function glideFrom(before) {
    for (const n of before.keys()) glides.get(n)?.cancel();
    const moves = [];
    for (const [n, top] of before) {
      if (!n.isConnected || n.classList.contains(LEAVING) || typeof n.animate !== "function") continue;
      const d = top - n.getBoundingClientRect().top;
      if (Math.abs(d) >= 0.5) moves.push([n, d]);
    }
    const { duration, easing } = glideTiming(Math.max(0, ...moves.map(([, d]) => Math.abs(d))));
    let moved = 0;
    for (const [n, d] of moves) {
      let anim;
      try { anim = n.animate([{ transform: `translateY(${d}px)` }, { transform: "translateY(0)" }], { duration, easing }); } catch { continue; }
      glides.set(n, anim);
      moved++;
      anim.onfinish = anim.oncancel = () => { if (glides.get(n) === anim) glides.delete(n); };
    }
    return { moved, duration };
  }

  function glideAfterChange(before, arrivals) {
    queueMicrotask(() => {
      if (disposed) return;
      const { moved, duration } = glideFrom(before);
      const delay = moved > 0 ? duration : 0;
      for (const e of arrivals) {
        if (e.node && e.attached && typeof e.node.animate === "function") {
          try { e.node.animate([{ opacity: 0, transform: "translateX(-24px)" }, { opacity: 1, transform: "translateX(0)" }], { duration: 100, delay, easing: KEYED_LIST_GLIDE_EASING, fill: "backwards" }); }
          catch (err) { report(err); }
        }
      }
    });
  }

  function around(change, opening = []) {
    if (typeof change !== "function") throw new TypeError("keyedList().around needs a function");
    if (disposed || glideScopes.has(set) || !moving()) return change();
    const scope = { before: measureWatched(), arrivals: [] };
    const members = [set, ...opening.map(list => list.set)].filter(member => !glideScopes.has(member));
    try {
      for (const member of members) glideScopes.set(member, scope);
      return change();
    } finally {
      for (const member of members) glideScopes.delete(member);
      glideAfterChange(scope.before, scope.arrivals);
    }
  }

  function finishLeaving(rec) {
    if (rec.finished) return;
    rec.finished = true;
    rec.cancelTimer?.(); rec.cancelTimer = null;
    if (leaving.get(rec.key) === rec) leaving.delete(rec.key);
    rec.node.remove();
    release(rec.node, rec.key);
  }

  function flushRemovals() {
    cancelRemovals = null;
    const batch = removals ? [...removals].filter(r => !r.finished) : [];
    removals = null;
    if (disposed || !batch.length) return;
    const before = moving() ? measureWatched() : null;
    for (const rec of batch) finishLeaving(rec);
    if (before) glideFrom(before);
  }

  function queueRemoval(rec) {
    if (rec.finished) return;
    if (!removals) { removals = new Set(); cancelRemovals = timing.nextFrame(flushRemovals); }
    removals.add(rec);
  }

  function leave(entry) {
    const node = entry.node;
    entry.node = null; entry.attached = false;
    const rec = { key: entry.key, node, finished: false, cancelTimer: null };
    leaving.set(entry.key, rec);
    if (motion && holdsFocus(node)) {
      const ok = n => isEl(n) && n.parentNode === container && !n.classList.contains(LEAVING);
      const scan = dir => { let n = node[dir]; while (n && !ok(n)) n = n[dir]; return n; };
      let next = scan("nextElementSibling") || scan("previousElementSibling");
      if (next && next.tabIndex < 0 && !next.hasAttribute("tabindex")) next = null;
      try { (next || container).focus({ preventScroll: true }); } catch {}
    }
    node.classList.add(LEAVING);
    node.inert = true;
    node.setAttribute("aria-hidden", "true");
    if (motion) {
      let anim = null;
      if (typeof node.animate === "function") {
        try { anim = node.animate([{ opacity: 1, transform: "translateX(0)" }, { opacity: 0, transform: "translateX(24px)" }], { duration: 100, easing: KEYED_LIST_EXIT_EASING, fill: "forwards" }); }
        catch (err) { report(err); }
      }
      if (!anim) { queueRemoval(rec); return; }
      anim.onfinish = anim.oncancel = () => queueRemoval(rec);
      rec.cancelTimer = timing.later(() => queueRemoval(rec), 220);
      return;
    }
    rec.cancelTimer = timing.later(() => finishLeaving(rec), KEYED_LIST_EXIT_MS);
    try { exit(node, () => finishLeaving(rec)); } catch (err) { report(err); finishLeaving(rec); }
  }

  function adopt(entry) {
    const c = detached.get(entry.key);
    if (!c) return;
    detached.delete(entry.key);
    entry.node = c.node; entry.drawn = c.drawn; entry.attached = false;
  }

  function build(entry, callCtx) {
    let node = null;
    try { node = create(entry.item, ctxOf(entry, callCtx)); } catch (err) { report(err); return false; }
    if (!isEl(node)) { report(new TypeError(`keyedList create() returned no element for "${entry.key}"`)); return false; }
    stamp(node, entry.key);
    entry.node = node; entry.attached = false; entry.drawn = entry.sig;
    return true;
  }

  function refresh(entry, callCtx) {
    let fresh = null;
    entry.drawn = undefined;
    try { fresh = typeof update === "function" ? update(entry.node, entry.item, ctxOf(entry, callCtx)) : create(entry.item, ctxOf(entry, callCtx)); }
    catch (err) { report(err); return false; }
    if (typeof update !== "function" && !isEl(fresh)) { report(new TypeError(`keyedList create() returned no element for "${entry.key}"`)); return false; }
    if (isEl(fresh) && fresh !== entry.node) {
      const old = entry.node;
      stamp(fresh, entry.key);
      if (entry.attached && old.parentNode === container) { container.insertBefore(fresh, old); old.remove(); }
      entry.node = fresh;
      release(old, entry.key);
    }
    entry.drawn = entry.sig;
    return true;
  }

  function closePass(cur, aborting) {
    if (cur.ended) return;
    cur.ended = true;
    if (pass === cur) pass = null;
    for (const fn of cur.unlinks.splice(0)) fn();
    if (aborting) cur.controller.abort();
    cur.queue = [];
    cur.resolve();
  }

  function linkAbort(cur, signal) {
    if (!signal || cur.ended) return;
    if (signal.aborted) { closePass(cur, true); return; }
    const onAbort = () => closePass(cur, true);
    signal.addEventListener("abort", onAbort, { once: true });
    cur.unlinks.push(() => signal.removeEventListener("abort", onAbort));
  }

  function openPass() {
    const controller = new AbortController();
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return (pass = { controller, queue: [], promise, resolve, unlinks: [], ended: false, running: false });
  }

  function materialize(entry, callCtx) {
    if (!entry.node) adopt(entry);
    if (entry.node) { if (entry.drawn !== entry.sig) refresh(entry, callCtx); return true; }
    if (build(entry, callCtx)) return true;
    entry.failed = true;
    return false;
  }

  function drawQueued(w) {
    if (disposed || entries.get(w.entry.key) !== w.entry) return;
    if (w.create) {
      if (!w.entry.attached && !w.entry.failed && materialize(w.entry, w.context)) {
        placeRow(container, w.entry.node, refOf(w.ref));
        w.entry.attached = true;
      }
    } else if (w.entry.node && w.entry.drawn !== w.entry.sig) refresh(w.entry, w.context);
  }

  function runPass(cur) {
    if (cur.running || cur.ended || !cur.queue.length) return;
    cur.running = true;
    frameScheduler(win).task(async () => {
      try {
        while (!cur.ended && cur.queue.length) await sliceWork(cur.queue.splice(0), drawQueued, { win, signal: cur.controller.signal, budgetMs });
        closePass(cur, false);
      } catch (err) { report(err); closePass(cur, true); }
    }, { signal: cur.controller.signal });
  }

  function startWork(queue, signal) {
    const cur = pass || openPass();
    linkAbort(cur, signal);
    if (cur.ended) return Promise.resolve();
    cur.queue.push(...queue);
    runPass(cur);
    return cur.promise;
  }

  function makeEntry(key) {
    const rec = leaving.get(key);
    if (rec) finishLeaving(rec);
    const e = { key, node: null, attached: false, drawn: undefined, slot: -1 };
    entries.set(key, e);
    return e;
  }

  function set(items, { signal = null, firstPaint: paintRows = firstPaintRows, context: callCtx } = {}) {
    if (disposed || signal?.aborted) return Promise.resolve();
    if (pass) closePass(pass, true);
    lastContext = callCtx;
    generation++;
    const held = focusedWithin(container);
    const shownBefore = motion ? order.filter(e => e.attached).map(e => e.key) : [];
    let slot = 0;
    for (const e of order) e.slot = e.attached ? slot++ : -1;
    const next = [];
    let overlap = false;
    for (const item of items ?? []) {
      const key = keyItem(item);
      if (key === null) continue;
      let e = entries.get(key);
      if (e?.generation === generation) continue;
      if (e) overlap = true;
      else e = makeEntry(key);
      e.generation = generation; e.item = item; e.sig = sigItem(item);
      e.index = next.length; e.failed = e.deferred = e.stable = false; e.ref = END;
      next.push(e);
    }
    const nextTarget = windowed ? (overlap ? Math.max(windowed.page, Math.min(target, Math.max(windowed.page, next.length))) : windowed.page) : Infinity;
    const surrounding = glideScopes.get(set);
    let before = null, arrivals = [];
    if ((shownBefore.length || surrounding) && moving()) {
      const known = new Set(order.map(e => e.key)), drawn = new Set(shownBefore), staying = new Set(next.map(e => e.key));
      arrivals = next.slice(0, Math.min(next.length, nextTarget)).filter(e => !known.has(e.key));
      const kept = shownBefore.filter(k => staying.has(k)), now = next.filter(e => drawn.has(e.key)).map(e => e.key);
      if (!surrounding && (arrivals.length || !sameKeys(kept, now))) before = measureWatched();
    }
    for (const e of order) {
      if (e.generation === generation) continue;
      const anim = e.attached && isEl(e.node) && e.node.parentNode === container && (motion ? moving() : typeof exit === "function" && !holdsFocus(e.node));
      anim ? leave(e) : detach(e);
      entries.delete(e.key);
    }
    order = next;
    target = nextTarget;
    const limit = drawLimit();
    for (let i = limit; i < order.length; i++) detach(order[i]);
    let budget = countOpt(paintRows, firstPaintRows);
    for (let i = 0; i < limit; i++) {
      const e = order[i];
      if (!e.node) adopt(e);
      if (e.node && e.drawn === e.sig) continue;
      if (budget <= 0) { e.deferred = true; continue; }
      budget--;
      if (e.node) refresh(e, callCtx);
      else if (!build(e, callCtx)) e.failed = true;
    }
    const placed = [];
    for (let i = 0; i < limit; i++) if (order[i].attached && order[i].node) placed.push(order[i]);
    for (const pos of lis(placed.map(e => e.slot))) placed[pos].stable = true;
    let ref = END;
    for (let i = limit - 1; i >= 0; i--) {
      const e = order[i];
      if (!e.node) { e.ref = ref; continue; }
      if (!(e.attached && e.stable)) { placeRow(container, e.node, refOf(ref)); e.attached = true; }
      ref = e;
    }
    const queue = [];
    for (let i = 0; i < limit; i++) {
      const e = order[i];
      if (e.deferred) queue.push(e.node ? { entry: e, create: false, context: callCtx } : { entry: e, create: true, ref: e.ref, context: callCtx });
    }
    refocus(container, held);
    if (surrounding) surrounding.arrivals.push(...arrivals.filter(e => e.attached));
    else if (before) glideAfterChange(before, arrivals.filter(e => e.attached));
    if (!queue.length) { end?.update(order.length - limit); return Promise.resolve(); }
    const drawing = startWork(queue, signal);
    end?.update(order.length - limit, { after: drawing });
    return drawing;
  }

  function redraw(item, { context: callCtx = lastContext } = {}) {
    const entry = entries.get(keyItem(item));
    if (!entry?.node) return false;
    Object.assign(entry, { item, sig: sigItem(item) });
    return refresh(entry, callCtx);
  }

  function append(chunk, { signal = null, context: callCtx } = {}) {
    if (disposed || signal?.aborted) return Promise.resolve();
    lastContext = callCtx;
    const added = [];
    for (const item of chunk ?? []) {
      const key = keyItem(item);
      if (key === null || entries.has(key)) continue;
      const e = Object.assign(makeEntry(key), { generation, item, sig: sigItem(item), index: order.length, failed: false, deferred: false, stable: false, ref: END });
      order.push(e); added.push(e);
    }
    const limit = drawLimit();
    const drawable = added.filter(e => e.index < limit);
    let pending = pass ? pass.promise : null;
    if (drawable.length) {
      let drawnRows = 0;
      for (const e of order) if (e.attached) drawnRows++;
      let budget = Math.max(0, firstPaintRows - drawnRows);
      const queue = [];
      for (const e of drawable) {
        const w = { entry: e, create: true, ref: END, context: callCtx };
        if (pass || queue.length) { queue.push(w); continue; }
        adopt(e);
        if (!e.node || e.drawn !== e.sig) {
          if (budget <= 0) { queue.push(w); continue; }
          budget--;
          if (!materialize(e, callCtx)) continue;
        }
        placeRow(container, e.node, endNode());
        e.attached = true;
      }
      if (queue.length) pending = startWork(queue, signal);
    }
    end?.update(order.length - limit, pending ? { after: pending } : undefined);
    return pending ?? Promise.resolve();
  }

  function widen(nextTarget) {
    const before = drawLimit();
    target = Math.max(target, nextTarget);
    const limit = drawLimit(), queue = [];
    for (let i = before; i < limit; i++) if (!order[i].attached && !order[i].failed) queue.push({ entry: order[i], create: true, ref: END, context: lastContext });
    const done = () => { if (!disposed) end?.update(order.length - drawLimit()); };
    if (!queue.length) { done(); return pass ? pass.promise : Promise.resolve(); }
    return startWork(queue, null).then(done);
  }

  const grow = () => (disposed || !windowed ? Promise.resolve() : widen(nextCount(drawLimit(), order.length, windowed.page)));
  const nodeOf = key => { const e = entries.get(String(key)); return e?.attached ? e.node : null; };

  function reveal(key) {
    const e = disposed ? null : entries.get(String(key));
    if (!e) return Promise.resolve(null);
    if (e.attached) return Promise.resolve(e.node);
    return (e.index < drawLimit() ? (pass ? pass.promise : Promise.resolve()) : widen(e.index + 1)).then(() => nodeOf(e.key));
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (pass) closePass(pass, true);
    cancelRemovals?.(); cancelRemovals = null; removals = null;
    end?.disconnect();
    for (const anim of [...glides.values()]) anim.cancel();
    glides.clear();
    for (const rec of [...leaving.values()]) finishLeaving(rec);
    for (const e of order) {
      const n = e.node; e.node = null;
      if (!n) continue;
      if (e.attached) n.remove();
      e.attached = false;
      release(n, e.key);
    }
    for (const [k, c] of detached) release(c.node, k);
    detached.clear(); entries.clear(); order = [];
  }

  return { set, append, redraw, around, nodeOf, reveal, dispose, get size() { return order.length; } };
}

module.exports = {
  KEYED_LIST_FIRST_PAINT_ROWS, KEYED_LIST_SLICE_MS, KEYED_LIST_KEEP_ROWS, KEYED_LIST_EXIT_MS,
  KEYED_LIST_EXIT_EASING, KEYED_LIST_EXIT_KEYFRAMES, KEYED_LIST_GLIDE_EASING, KEYED_LIST_MOTION,
  KEYED_LIST_TALL_EASING, KEYED_LIST_GLIDE_LONGEST_MS, glideTiming, keyedList, fadeOutRow,
  placeRow, focusedWithin, refocus,
};
