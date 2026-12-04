"use strict";

const { t } = require("../runtime/i18n");
const { frameScheduler, sliceWork, reportUncaught, windowTiming } = require("../runtime/frame");
const { PAGE, MARGIN, nextCount, sentinel } = require("./windowed-list");

const KEYED_LIST_FIRST_PAINT_ROWS = 24;
const KEYED_LIST_SLICE_MS = 6;
const KEYED_LIST_KEEP_ROWS = 200;
const KEYED_LIST_EXIT_MS = 100;
const KEYED_LIST_EXIT_EASING = "cubic-bezier(.4, 0, 1, 1)";
const KEYED_LIST_EXIT_KEYFRAMES = Object.freeze([
  Object.freeze({ opacity: 1, transform: "translateY(0)" }),
  Object.freeze({ opacity: 0, transform: "translateY(4px)" }),
]);
const KEYED_LIST_LEAVING_CLASS = "is-leaving";
const KEYED_LIST_SLIDE_PX = 24;
const KEYED_LIST_GLIDE_EASING = "cubic-bezier(.2, .8, .2, 1)";
const KEYED_LIST_TALL_EASING = "cubic-bezier(.25, .5, .25, 1)";
const KEYED_LIST_GLIDE_FRAME_MS = 1000 / 60, KEYED_LIST_GLIDE_STEP_PX = 40, KEYED_LIST_GLIDE_LONGEST_MS = 280, KEYED_LIST_GLIDE_SLOPE = 4.07;
const KEYED_LIST_LEAVE_GRACE_MS = 120;
const END_OF_LIST = Symbol("orbit.keyedList.end");

function isElement(value) {
  return Boolean(value) && typeof value === "object" && value.nodeType === 1;
}

function countOption(value, fallback) {
  if (value === Infinity) return Infinity;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
}

function longestIncreasingRun(values) {
  const tails = [];
  const previous = new Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (values[tails[middle]] < values[index]) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? tails[low - 1] : -1;
    tails[low] = index;
  }
  const run = new Array(tails.length);
  for (let position = tails.length - 1, index = tails[tails.length - 1]; position >= 0; position -= 1) {
    run[position] = index;
    index = previous[index];
  }
  return run;
}

function placeRow(parent, node, reference) {
  const target = reference && reference.parentNode === parent ? reference : null;
  if (node.parentNode === parent && node.nextSibling === target) return false;
  if (node.parentNode === parent && node.isConnected && typeof parent.moveBefore === "function") {
    try {
      parent.moveBefore(node, target);
      return true;
    } catch {}
  }
  parent.insertBefore(node, target);
  return true;
}

function focusedWithin(container) {
  const doc = container.ownerDocument;
  const active = doc?.activeElement;
  if (!active || active === doc.body || active === container) return null;
  return container.contains(active) ? active : null;
}

function refocus(container, held) {
  if (!held) return;
  const doc = container.ownerDocument;
  if (doc.activeElement === held || !held.isConnected || !container.contains(held)) return;
  try {
    held.focus({ preventScroll: true });
  } catch {}
}

function stampKey(node, key) {
  if (node.dataset && node.dataset.key !== key) node.dataset.key = key;
}

function prefersReducedMotion(win) {
  try {
    return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function fadeOutRow(node, done) {
  if (prefersReducedMotion(node.ownerDocument?.defaultView) || typeof node.animate !== "function") {
    done();
    return;
  }
  let animation = null;
  try {
    animation = node.animate(KEYED_LIST_EXIT_KEYFRAMES.map(frame => ({ ...frame })), { duration: KEYED_LIST_EXIT_MS, easing: KEYED_LIST_EXIT_EASING, fill: "forwards" });
  } catch {
    done();
    return;
  }
  animation.onfinish = () => done();
  animation.oncancel = () => done();
}

const KEYED_LIST_MOTION = Object.freeze({ leaveMs: KEYED_LIST_EXIT_MS, glideMs: KEYED_LIST_EXIT_MS, enterMs: KEYED_LIST_EXIT_MS, slide: KEYED_LIST_SLIDE_PX,
  ease: KEYED_LIST_GLIDE_EASING, exitEase: KEYED_LIST_EXIT_EASING });

function glideTiming(distance) {
  const span = Math.abs(Number(distance)) || 0, needed = Math.ceil(span * KEYED_LIST_GLIDE_SLOPE * KEYED_LIST_GLIDE_FRAME_MS / KEYED_LIST_GLIDE_STEP_PX);
  if (needed <= KEYED_LIST_MOTION.glideMs) return { duration: KEYED_LIST_MOTION.glideMs, easing: KEYED_LIST_GLIDE_EASING };
  if (needed <= KEYED_LIST_GLIDE_LONGEST_MS) return { duration: needed, easing: KEYED_LIST_GLIDE_EASING };
  return { duration: KEYED_LIST_GLIDE_LONGEST_MS, easing: KEYED_LIST_TALL_EASING };
}

function windowOptions(more) {
  const options = more && typeof more === "object" ? more : {};
  return {
    root: options.root ?? null,
    margin: options.margin ?? MARGIN,
    page: Math.max(1, countOption(options.page, PAGE)),
    label: typeof options.label === "function" ? options.label : left => t("Show {count} more", { count: left }),
  };
}

function keyedList(container, options = {}) {
  if (!isElement(container)) throw new TypeError("keyedList needs a container element");
  const {
    key: keyOf,
    sig: sigOf = null,
    create,
    update = null,
    discard = null,
    anchor = null,
    firstPaint = KEYED_LIST_FIRST_PAINT_ROWS,
    budgetMs = KEYED_LIST_SLICE_MS,
    keep = KEYED_LIST_KEEP_ROWS,
    more = null,
    exit = null,
    motion = null,
  } = options;
  if (typeof keyOf !== "function" || typeof create !== "function") throw new TypeError("keyedList needs key and create functions");
  const win = container.ownerDocument?.defaultView || null;
  const firstPaintRows = countOption(firstPaint, KEYED_LIST_FIRST_PAINT_ROWS);
  const keepRows = countOption(keep, KEYED_LIST_KEEP_ROWS);
  const windowed = more ? windowOptions(more) : null;
  const entries = new Map();
  const detached = new Map();
  const leaving = new Map();
  const timing = windowTiming(win);
  const followersOf = motion && typeof motion.followers === "function" ? motion.followers : () => [];
  const glides = new Map();
  let removals = null;
  let order = [];
  let target = windowed ? windowed.page : Infinity;
  let generation = 0;
  let pass = null;
  let lastContext;
  let disposed = false;
  const end = windowed
    ? sentinel(container, { root: windowed.root, margin: windowed.margin, label: windowed.label, more: () => grow() })
    : null;

  const report = error => reportUncaught(win, error);
  const drawLimit = () => Math.min(order.length, target);
  const endNode = () => {
    if (isElement(anchor) && anchor.parentNode === container) return anchor;
    if (end && end.el.parentNode === container) return end.el;
    return null;
  };
  const referenceOf = ref => (ref === END_OF_LIST || !ref?.node ? endNode() : ref.node);
  const contextOf = (entry, callContext) => ({ key: entry.key, index: entry.index, context: callContext });

  function keyOfItem(item) {
    try {
      return String(keyOf(item));
    } catch (error) {
      report(error);
      return null;
    }
  }

  function sigOfItem(item) {
    if (typeof sigOf !== "function") return item;
    try {
      return String(sigOf(item));
    } catch (error) {
      report(error);
      return {};
    }
  }

  function release(node, key) {
    if (typeof discard !== "function") return;
    try {
      discard(node, key);
    } catch (error) {
      report(error);
    }
  }

  function remember(key, node, drawn) {
    if (keepRows <= 0) {
      release(node, key);
      return;
    }
    detached.delete(key);
    detached.set(key, { node, drawn });
    while (detached.size > keepRows) {
      const [oldestKey, oldest] = detached.entries().next().value;
      detached.delete(oldestKey);
      release(oldest.node, oldestKey);
    }
  }

  function detach(entry) {
    const node = entry.node;
    entry.node = null;
    if (!node) return;
    if (entry.attached) node.remove();
    entry.attached = false;
    remember(entry.key, node, entry.drawn);
  }

  function holdsFocus(node) {
    const active = node.ownerDocument?.activeElement;
    return Boolean(active) && (active === node || node.contains(active));
  }

  const timings = () => KEYED_LIST_MOTION;
  const moving = () => Boolean(motion) && !prefersReducedMotion(win);

  function watched() {
    const nodes = [];
    for (const child of container.children) if (!child.classList.contains(KEYED_LIST_LEAVING_CLASS)) nodes.push(child);
    let followers = [];
    try { followers = followersOf() || []; } catch (error) { report(error); }
    for (const node of followers) if (isElement(node) && node.isConnected) nodes.push(node);
    return nodes;
  }

  function measure(nodes) {
    const tops = new Map();
    for (const node of nodes) tops.set(node, node.getBoundingClientRect().top);
    return tops;
  }

  function glideFrom(before) {
    for (const node of before.keys()) glides.get(node)?.cancel();
    const moves = [];
    for (const [node, top] of before) {
      if (!node.isConnected || node.classList.contains(KEYED_LIST_LEAVING_CLASS) || typeof node.animate !== "function") continue;
      const delta = top - node.getBoundingClientRect().top;
      if (Math.abs(delta) >= 0.5) moves.push([node, delta]);
    }
    const { duration, easing } = glideTiming(Math.max(0, ...moves.map(([, delta]) => Math.abs(delta))));
    let moved = 0;
    for (const [node, delta] of moves) {
      let animation = null;
      try { animation = node.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], { duration, easing }); } catch { continue; }
      glides.set(node, animation);
      moved += 1;
      const clear = () => { if (glides.get(node) === animation) glides.delete(node); };
      animation.onfinish = clear;
      animation.oncancel = clear;
    }
    return { moved, duration };
  }

  function enter(entries, delay) {
    const { enterMs, slide, ease } = timings();
    for (const entry of entries) {
      const node = entry.node;
      if (!node || !entry.attached || typeof node.animate !== "function") continue;
      try {
        node.animate([{ opacity: 0, transform: `translateX(${-slide}px)` }, { opacity: 1, transform: "translateX(0)" }],
          { duration: enterMs, delay, easing: ease, fill: "backwards" });
      } catch (error) { report(error); }
    }
  }

  function settle(before, arrivals) {
    if (disposed) return;
    const { moved, duration } = glideFrom(before);
    enter(arrivals, moved > 0 ? duration : 0);
  }

  function flushRemovals() {
    const batch = removals ? [...removals].filter(record => !record.finished) : [];
    removals = null;
    if (disposed || !batch.length) return;
    const before = moving() ? measure(watched()) : null;
    for (const record of batch) finishLeaving(record);
    if (before) glideFrom(before);
  }

  function removeAfterLeave(record) {
    if (record.finished) return;
    if (!removals) {
      removals = new Set();
      timing.nextFrame(flushRemovals);
    }
    removals.add(record);
  }

  function focusAway(node) {
    if (!holdsFocus(node)) return;
    const shown = item => isElement(item) && item.parentNode === container && !item.classList.contains(KEYED_LIST_LEAVING_CLASS);
    let target = node.nextElementSibling;
    while (target && !shown(target)) target = target.nextElementSibling;
    if (!target) { target = node.previousElementSibling; while (target && !shown(target)) target = target.previousElementSibling; }
    if (target && target.tabIndex < 0 && !target.hasAttribute("tabindex")) target = null;
    try { (target || container).focus({ preventScroll: true }); } catch {}
  }

  function finishLeaving(record) {
    if (record.finished) return;
    record.finished = true;
    record.cancelTimer?.();
    record.cancelTimer = null;
    if (leaving.get(record.key) === record) leaving.delete(record.key);
    record.node.remove();
    release(record.node, record.key);
  }

  function leave(entry) {
    const node = entry.node;
    entry.node = null;
    entry.attached = false;
    const record = { key: entry.key, node, finished: false, cancelTimer: null };
    leaving.set(entry.key, record);
    if (motion) focusAway(node);
    node.classList.add(KEYED_LIST_LEAVING_CLASS);
    node.inert = true;
    node.setAttribute("aria-hidden", "true");
    if (motion) {
      const { leaveMs, slide, exitEase } = timings();
      let animation = null;
      if (typeof node.animate === "function") {
        try {
          animation = node.animate([{ opacity: 1, transform: "translateX(0)" }, { opacity: 0, transform: `translateX(${slide}px)` }], { duration: leaveMs, easing: exitEase, fill: "forwards" });
        } catch (error) { report(error); }
      }
      if (!animation) { removeAfterLeave(record); return; }
      animation.onfinish = () => removeAfterLeave(record);
      animation.oncancel = () => removeAfterLeave(record);
      record.cancelTimer = timing.later(() => removeAfterLeave(record), leaveMs + KEYED_LIST_LEAVE_GRACE_MS);
      return;
    }
    record.cancelTimer = timing.later(() => finishLeaving(record), KEYED_LIST_EXIT_MS);
    try {
      exit(node, () => finishLeaving(record));
    } catch (error) {
      report(error);
      finishLeaving(record);
    }
  }

  function leavesAnimated(entry) {
    if (!entry.attached || !isElement(entry.node) || entry.node.parentNode !== container) return false;
    if (motion) return moving();
    return typeof exit === "function" && !holdsFocus(entry.node);
  }

  function returning(key) {
    const record = leaving.get(key);
    if (record) finishLeaving(record);
  }

  function adopt(entry) {
    const cached = detached.get(entry.key);
    if (!cached) return;
    detached.delete(entry.key);
    entry.node = cached.node;
    entry.drawn = cached.drawn;
    entry.attached = false;
  }

  function build(entry, callContext) {
    let node = null;
    try {
      node = create(entry.item, contextOf(entry, callContext));
    } catch (error) {
      report(error);
      return false;
    }
    if (!isElement(node)) {
      report(new TypeError(`keyedList create() returned no element for "${entry.key}"`));
      return false;
    }
    stampKey(node, entry.key);
    entry.node = node;
    entry.attached = false;
    entry.drawn = entry.sig;
    return true;
  }

  function swap(entry, fresh) {
    const old = entry.node;
    stampKey(fresh, entry.key);
    if (entry.attached && old.parentNode === container) {
      container.insertBefore(fresh, old);
      old.remove();
    }
    entry.node = fresh;
    release(old, entry.key);
  }

  function refresh(entry, callContext) {
    let fresh = null;
    try {
      fresh = typeof update === "function"
        ? update(entry.node, entry.item, contextOf(entry, callContext))
        : create(entry.item, contextOf(entry, callContext));
    } catch (error) {
      report(error);
      return false;
    }
    if (typeof update !== "function" && !isElement(fresh)) {
      report(new TypeError(`keyedList create() returned no element for "${entry.key}"`));
      return false;
    }
    if (isElement(fresh) && fresh !== entry.node) swap(entry, fresh);
    entry.drawn = entry.sig;
    return true;
  }

  function openPass() {
    const controller = new AbortController();
    let resolve = null;
    const promise = new Promise(done => { resolve = done; });
    const current = { controller, queue: [], promise, resolve, unlinks: [], ended: false, scheduled: false };
    const onAbort = () => closePass(current, true);
    controller.signal.addEventListener("abort", onAbort, { once: true });
    current.unlinks.push(() => controller.signal.removeEventListener("abort", onAbort));
    pass = current;
    return current;
  }

  function link(current, signal) {
    if (!signal || current.ended) return;
    if (signal.aborted) {
      closePass(current, true);
      return;
    }
    const onAbort = () => closePass(current, true);
    signal.addEventListener("abort", onAbort, { once: true });
    current.unlinks.push(() => signal.removeEventListener("abort", onAbort));
  }

  function closePass(current, aborting) {
    if (current.ended) return;
    current.ended = true;
    if (pass === current) pass = null;
    for (const unlink of current.unlinks.splice(0)) unlink();
    if (aborting && !current.controller.signal.aborted) current.controller.abort();
    current.queue = [];
    current.resolve();
  }

  function schedulePass(current) {
    if (current.scheduled || current.ended || !current.queue.length) return;
    current.scheduled = true;
    frameScheduler(win).task(() => runPass(current), { signal: current.controller.signal });
  }

  function materialize(entry, callContext) {
    if (!entry.node) adopt(entry);
    if (entry.node) {
      if (entry.drawn !== entry.sig) refresh(entry, callContext);
      return true;
    }
    if (build(entry, callContext)) return true;
    entry.failed = true;
    return false;
  }

  function perform(current, work) {
    if (current.ended || disposed) return;
    const entry = work.entry;
    if (entries.get(entry.key) !== entry) return;
    if (work.create) {
      if (entry.attached || entry.failed) return;
      if (!materialize(entry, work.context)) return;
      placeRow(container, entry.node, referenceOf(work.ref));
      entry.attached = true;
      return;
    }
    if (entry.node && entry.drawn !== entry.sig) refresh(entry, work.context);
  }

  async function runPass(current) {
    current.scheduled = false;
    if (current.ended) return;
    const batch = current.queue;
    current.queue = [];
    let result = null;
    try {
      result = await sliceWork(batch, work => perform(current, work), { win, signal: current.controller.signal, budgetMs });
    } catch (error) {
      report(error);
      closePass(current, true);
      return;
    }
    if (current.ended || !result.done) return;
    if (current.queue.length) schedulePass(current);
    else closePass(current, false);
  }

  function startWork(queue, signal) {
    const current = pass || openPass();
    link(current, signal);
    if (current.ended) return Promise.resolve();
    current.queue.push(...queue);
    schedulePass(current);
    return current.promise;
  }

  function set(items, { signal = null, firstPaint: paintRows = firstPaintRows, context: callContext } = {}) {
    if (disposed || signal?.aborted) return Promise.resolve();
    if (pass) closePass(pass, true);
    lastContext = callContext;
    generation += 1;
    const held = focusedWithin(container);
    const shownBefore = motion ? order.filter(entry => entry.attached).map(entry => entry.key) : [];
    let slot = 0;
    for (const entry of order) entry.slot = entry.attached ? slot++ : -1;
    const next = [];
    for (const item of items ?? []) {
      const key = keyOfItem(item);
      if (key === null) continue;
      let entry = entries.get(key);
      if (entry && entry.generation === generation) continue;
      if (!entry) {
        returning(key);
        entry = { key, node: null, attached: false, drawn: undefined, slot: -1 };
        entries.set(key, entry);
      }
      entry.generation = generation;
      entry.item = item;
      entry.sig = sigOfItem(item);
      entry.index = next.length;
      entry.failed = false;
      entry.deferred = false;
      entry.stable = false;
      entry.ref = END_OF_LIST;
      next.push(entry);
    }
    let before = null, arrivals = [];
    if (shownBefore.length && moving()) {
      const known = new Set(order.map(entry => entry.key)), drawn = new Set(shownBefore), staying = new Set(next.map(entry => entry.key));
      const shownLimit = Math.min(next.length, windowed ? Math.max(windowed.page, target) : Infinity);
      arrivals = next.slice(0, shownLimit).filter(entry => !known.has(entry.key));
      const kept = shownBefore.filter(key => staying.has(key)), now = next.filter(entry => drawn.has(entry.key)).map(entry => entry.key);
      if (arrivals.length || JSON.stringify(kept) !== JSON.stringify(now)) before = measure(watched());
    }
    for (const entry of order) {
      if (entry.generation === generation) continue;
      if (leavesAnimated(entry)) leave(entry);
      else detach(entry);
      entries.delete(entry.key);
    }
    order = next;
    if (windowed) target = Math.max(windowed.page, target);
    const limit = drawLimit();
    for (let index = limit; index < order.length; index += 1) detach(order[index]);
    let budget = countOption(paintRows, firstPaintRows);
    for (let index = 0; index < limit; index += 1) {
      const entry = order[index];
      if (!entry.node) adopt(entry);
      if (entry.node && entry.drawn === entry.sig) continue;
      if (budget <= 0) {
        entry.deferred = true;
        continue;
      }
      budget -= 1;
      if (entry.node) refresh(entry, callContext);
      else if (!build(entry, callContext)) entry.failed = true;
    }
    const placed = [];
    for (let index = 0; index < limit; index += 1) {
      const entry = order[index];
      if (entry.attached && entry.node) placed.push(entry);
    }
    for (const position of longestIncreasingRun(placed.map(entry => entry.slot))) placed[position].stable = true;
    let ref = END_OF_LIST;
    for (let index = limit - 1; index >= 0; index -= 1) {
      const entry = order[index];
      if (!entry.node) {
        entry.ref = ref;
        continue;
      }
      if (!(entry.attached && entry.stable)) {
        placeRow(container, entry.node, referenceOf(ref));
        entry.attached = true;
      }
      ref = entry;
    }
    const queue = [];
    for (let index = 0; index < limit; index += 1) {
      const entry = order[index];
      if (!entry.deferred) continue;
      queue.push(entry.node
        ? { entry, create: false, context: callContext }
        : { entry, create: true, ref: entry.ref, context: callContext });
    }
    refocus(container, held);
    if (before) {
      const shown = arrivals.filter(entry => entry.attached);
      queueMicrotask(() => settle(before, shown));
    }
    if (!queue.length) {
      end?.update(order.length - limit);
      return Promise.resolve();
    }
    const drawing = startWork(queue, signal);
    end?.update(order.length - limit, { after: drawing });
    return drawing;
  }

  function append(chunk, { signal = null, context: callContext } = {}) {
    if (disposed || signal?.aborted) return Promise.resolve();
    lastContext = callContext;
    const added = [];
    for (const item of chunk ?? []) {
      const key = keyOfItem(item);
      if (key === null || entries.has(key)) continue;
      returning(key);
      const entry = {
        key, node: null, attached: false, drawn: undefined, slot: -1, generation, item, sig: sigOfItem(item),
        index: order.length, failed: false, deferred: false, stable: false, ref: END_OF_LIST,
      };
      entries.set(key, entry);
      order.push(entry);
      added.push(entry);
    }
    const limit = drawLimit();
    const pending = drawAppended(added.filter(entry => entry.index < limit), signal, callContext);
    end?.update(order.length - limit, pending ? { after: pending } : undefined);
    return pending ?? Promise.resolve();
  }

  function drawAppended(drawable, signal, callContext) {
    if (!drawable.length) return pass ? pass.promise : null;
    let drawnRows = 0;
    for (const entry of order) if (entry.attached) drawnRows += 1;
    let budget = Math.max(0, firstPaintRows - drawnRows);
    const queue = [];
    for (const entry of drawable) {
      const work = { entry, create: true, ref: END_OF_LIST, context: callContext };
      if (pass || queue.length) {
        queue.push(work);
        continue;
      }
      adopt(entry);
      if (!entry.node || entry.drawn !== entry.sig) {
        if (budget <= 0) {
          queue.push(work);
          continue;
        }
        budget -= 1;
        if (!materialize(entry, callContext)) continue;
      }
      placeRow(container, entry.node, endNode());
      entry.attached = true;
    }
    if (!queue.length) return pass ? pass.promise : null;
    return startWork(queue, signal);
  }

  function widen(nextTarget) {
    const before = drawLimit();
    target = Math.max(target, nextTarget);
    const limit = drawLimit();
    const queue = [];
    for (let index = before; index < limit; index += 1) {
      const entry = order[index];
      if (!entry.attached && !entry.failed) queue.push({ entry, create: true, ref: END_OF_LIST, context: lastContext });
    }
    const settle = () => {
      if (!disposed) end?.update(order.length - drawLimit());
    };
    if (!queue.length) {
      settle();
      return pass ? pass.promise : Promise.resolve();
    }
    return startWork(queue, null).then(settle);
  }

  function grow() {
    if (disposed || !windowed) return Promise.resolve();
    return widen(nextCount(drawLimit(), order.length, windowed.page));
  }

  function reveal(key) {
    const entry = disposed ? null : entries.get(String(key));
    if (!entry) return Promise.resolve(null);
    if (entry.attached) return Promise.resolve(entry.node);
    const shown = entry.index < drawLimit() ? (pass ? pass.promise : Promise.resolve()) : widen(entry.index + 1);
    return shown.then(() => nodeOf(entry.key));
  }

  function nodeOf(key) {
    const entry = entries.get(String(key));
    return entry && entry.attached ? entry.node : null;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (pass) closePass(pass, true);
    end?.disconnect();
    for (const animation of [...glides.values()]) animation.cancel();
    glides.clear();
    for (const record of [...leaving.values()]) finishLeaving(record);
    for (const entry of order) {
      const node = entry.node;
      entry.node = null;
      if (!node) continue;
      if (entry.attached) node.remove();
      entry.attached = false;
      release(node, entry.key);
    }
    for (const [key, cached] of detached) release(cached.node, key);
    detached.clear();
    entries.clear();
    order = [];
  }

  return {
    set,
    append,
    nodeOf,
    reveal,
    dispose,
    get size() {
      return order.length;
    },
  };
}

module.exports = {
  KEYED_LIST_FIRST_PAINT_ROWS,
  KEYED_LIST_SLICE_MS,
  KEYED_LIST_KEEP_ROWS,
  KEYED_LIST_EXIT_MS,
  KEYED_LIST_EXIT_EASING,
  KEYED_LIST_EXIT_KEYFRAMES,
  KEYED_LIST_LEAVING_CLASS,
  KEYED_LIST_SLIDE_PX,
  KEYED_LIST_GLIDE_EASING,
  KEYED_LIST_MOTION,
  KEYED_LIST_TALL_EASING,
  KEYED_LIST_GLIDE_LONGEST_MS,
  glideTiming,
  keyedList,
  fadeOutRow,
  placeRow,
  focusedWithin,
  refocus,
};
