"use strict";
const { t, registerCatalogs } = require("../runtime/i18n");
const { reportUncaught } = require("../runtime/frame");
const { LOAD_DEADLINE_MS, LOAD_TIMEOUT_CODE, LOAD_PHASES, loadTimeoutError, isBusyPhase } = require("./load-state");

const LOADING_CATALOG = () => require("../locales/shared/loading");
registerCatalogs?.([LOADING_CATALOG]);

const BUSY_DELAY_MS = 400;
const PROGRESS_DELAY_MS = 120;
const SLOW_NOTICE_MS = 1000;
const REVEAL_STAGGER_MS = 16;
const REVEAL_MAX_NODES = 8;
const REVEAL_DURATION_MS = 100;
const SKELETON_SHAPES = Object.freeze(["rows", "cards", "tiles", "text", "detail"]);
const SKELETON_MAX_ITEMS = 24;
const STATUS_TONES = Object.freeze(["info", "success", "warning", "error"]);
const LOAD_QUIET_FAILED_EVENT = "load.quiet-failed";
const BAR_WIDTHS = [62, 48, 71, 55, 66, 40, 58, 74];
const LINE_WIDTHS = [96, 88, 92, 84];
const VOID_CONTROLS = new Set(["select", "input", "textarea"]);
const BLOCKED_EVENTS = ["click", "keydown", "input", "change"];
const busyControls = new WeakMap();

const isEl = n => n?.nodeType === 1;
const hasValue = v => v !== null && v !== undefined;
const positiveMs = (v, fb) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : fb; };
const ensureStyles = doc => require("./kit-styles").ensureKitStyles(doc, "loading");
const restoreAttr = (el, k, v) => (v === null || v === undefined ? el.removeAttribute(k) : el.setAttribute(k, v));
const msgOf = err => (typeof err?.message === "string" ? err.message.trim() : "");
const loadErrText = err => (err?.code === LOAD_TIMEOUT_CODE ? t("Loading took too long.") : msgOf(err) ? t(msgOf(err)) : t("Could not load."));
const saveErrText = err => { const m = err?.code === LOAD_TIMEOUT_CODE ? "" : msgOf(err); return m ? t(m) : t("Not saved."); };

function timersOf(node) {
  const view = node?.ownerDocument?.defaultView;
  if (typeof view?.setTimeout === "function" && typeof view?.clearTimeout === "function") {
    return { start: (fn, ms) => view.setTimeout(fn, ms), stop: id => view.clearTimeout(id) };
  }
  return { start: (fn, ms) => setTimeout(fn, ms), stop: id => clearTimeout(id) };
}

function mk(parent, tag, cls, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = String(text);
  parent.appendChild(el);
  return el;
}

function trackCount(tpl) {
  const tracks = [];
  let depth = 0, tok = "";
  for (const ch of String(tpl)) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (!depth && /\s/.test(ch)) { if (tok) tracks.push(tok); tok = ""; } else tok += ch;
  }
  if (tok) tracks.push(tok);
  let total = 0;
  for (const tr of tracks) {
    if (tr.startsWith("[")) continue;
    const m = /^repeat\(\s*(\d+)\s*,([\s\S]*)\)$/.exec(tr);
    total += m ? Number(m[1]) * Math.max(1, trackCount(m[2])) : 1;
  }
  return Math.min(12, total);
}

const bar = (parent, w, mod) => {
  const el = mk(parent, "span", mod ? `orbit-ui-skeleton-bar ${mod}` : "orbit-ui-skeleton-bar");
  if (w) el.style.setProperty("--orbit-ui-skeleton-width", `${w}%`);
  return el;
};

function drawLines(parent, items) {
  for (let i = 0; i < items; i++) bar(parent, items > 1 && i === items - 1 ? 52 : LINE_WIDTHS[i % 4]);
}

function skeleton(parent, { shape = "rows", count = 3, cols, avatar = false } = {}) {
  ensureStyles(parent.ownerDocument);
  const kind = SKELETON_SHAPES.includes(shape) ? shape : "rows";
  const items = Number.isFinite(Math.floor(Number(count))) ? Math.min(SKELETON_MAX_ITEMS, Math.max(1, Math.floor(Number(count)))) : 3;
  const root = mk(parent, "div", `orbit-ui-skeleton mod-${kind}`);
  root.setAttribute("aria-hidden", "true");
  if (kind === "rows") {
    const written = typeof cols === "string" ? cols.trim() : "";
    const tpl = written && !/^\d+$/.test(written) ? written : "";
    const cNum = Math.floor(Number(written || (cols ?? 1)));
    const columns = tpl ? Math.max(1, trackCount(tpl) - (avatar ? 1 : 0)) : (Number.isFinite(cNum) ? Math.min(12, Math.max(1, cNum)) : 1);
    if (tpl) root.style.setProperty("--orbit-ui-cols", tpl);
    else if (avatar || columns > 1) root.style.setProperty("--orbit-ui-cols", `${avatar ? "var(--orbit-ui-avatar-m) " : ""}minmax(0, 1fr)${" minmax(0, 72px)".repeat(columns - 1)}`);
    for (let i = 0; i < items; i++) {
      const row = mk(root, "div", "orbit-ui-skeleton-row");
      if (avatar) mk(row, "span", "orbit-ui-skeleton-avatar");
      for (let c = 0; c < columns; c++) bar(row, BAR_WIDTHS[(c ? i + c + 3 : i) % 8], c ? "mod-meta" : "");
    }
  } else if (kind === "cards") {
    for (let i = 0; i < items; i++) {
      const card = mk(root, "div", "orbit-ui-skeleton-card");
      const head = mk(card, "div", "orbit-ui-skeleton-head");
      if (avatar) mk(head, "span", "orbit-ui-skeleton-avatar");
      bar(head, BAR_WIDTHS[i % 8], "mod-title");
      bar(card, LINE_WIDTHS[i % 4]);
      bar(card, BAR_WIDTHS[(i + 2) % 8]);
    }
  } else if (kind === "tiles") {
    for (let i = 0; i < items; i++) {
      const tile = mk(root, "div", "orbit-ui-skeleton-tile");
      bar(tile, BAR_WIDTHS[(i + 5) % 8], "mod-meta");
      mk(tile, "span", "orbit-ui-skeleton-block");
    }
  } else if (kind === "text") {
    drawLines(root, items);
  } else {
    const head = mk(root, "div", "orbit-ui-skeleton-head");
    if (avatar) mk(head, "span", "orbit-ui-skeleton-avatar");
    bar(head, 46, "mod-heading");
    const meta = mk(root, "div", "orbit-ui-skeleton-meta");
    for (const w of [18, 12, 22]) bar(meta, w, "mod-meta");
    drawLines(mk(root, "div", "orbit-ui-skeleton-lines"), items);
  }
  return { el: root, remove: () => root.remove() };
}

function progressLine(host, { edge = "top", label } = {}) {
  const doc = host.ownerDocument;
  ensureStyles(doc);
  const side = edge === "bottom" ? "bottom" : "top";
  const line = doc.createElement("div");
  line.className = "orbit-ui-progress-line is-indeterminate";
  line.dataset.edge = side;
  line.setAttribute("role", "progressbar");
  line.setAttribute("aria-label", label ? String(label) : t("Loading…"));
  line.setAttribute("aria-valuemin", "0");
  line.setAttribute("aria-valuemax", "100");
  line.hidden = true;
  mk(mk(line, "span", "orbit-ui-progress-line-track"), "span", "orbit-ui-progress-line-bar");
  side === "bottom" ? host.appendChild(line) : host.insertBefore(line, host.firstChild);
  const timers = timersOf(host);
  let finished = false, determinate = false;
  let showTimer = timers.start(() => { showTimer = null; line.hidden = false; }, PROGRESS_DELAY_MS);
  return {
    el: line,
    set(ratio) {
      if (finished) return;
      const num = ratio === null || ratio === undefined || ratio === "" ? NaN : Number(ratio);
      if (!Number.isFinite(num)) {
        if (!determinate) return;
        determinate = false;
        line.classList.add("is-indeterminate");
        line.style.removeProperty("--orbit-ui-progress");
        line.removeAttribute("aria-valuenow");
        return;
      }
      const share = Math.min(1, Math.max(0, num));
      if (!determinate) { determinate = true; line.classList.remove("is-indeterminate"); }
      line.style.setProperty("--orbit-ui-progress", String(share));
      line.setAttribute("aria-valuenow", String(Math.round(share * 100)));
    },
    done() {
      if (finished) return;
      finished = true;
      if (showTimer !== null) timers.stop(showTimer);
      showTimer = null;
      line.remove();
    },
  };
}

function reveal(nodes, { stagger = REVEAL_STAGGER_MS, max = REVEAL_MAX_NODES } = {}) {
  const list = (isEl(nodes) ? [nodes] : [...(nodes ?? [])].filter(isEl)).slice(0, Math.max(0, Math.floor(Number(max)) || 0));
  if (!list.length) return { cancel() {} };
  ensureStyles(list[0].ownerDocument);
  const step = Math.max(0, Number(stagger) || 0);
  list.forEach((n, i) => { n.style.setProperty("--orbit-ui-reveal-delay", `${i * step}ms`); n.classList.add("orbit-ui-reveal"); });
  const timers = timersOf(list[0]);
  const finish = () => { timer = null; for (const n of list) { n.classList.remove("orbit-ui-reveal"); n.style.removeProperty("--orbit-ui-reveal-delay"); } };
  let timer = timers.start(finish, (list.length - 1) * step + REVEAL_DURATION_MS + 34);
  return { cancel() { if (timer !== null) { timers.stop(timer); finish(); } } };
}

function refuseActivation(event) {
  if (event.type === "keydown" && event.key === "Tab") return;
  event.preventDefault?.();
  event.stopImmediatePropagation?.();
}

function leadingIcon(control) {
  for (let n = control.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 3 && !String(n.textContent || "").trim()) continue;
    if (n.nodeType !== 1 || String(n.tagName).toLowerCase() !== "svg") return null;
    return n.classList?.contains("orbit-ui-btn-trail") ? null : n;
  }
  return null;
}

function runBusy(control, task, { deadlineMs = LOAD_DEADLINE_MS } = {}) {
  if (typeof task !== "function") throw new TypeError("runBusy needs a task function.");
  const target = isEl(control) ? control : null;
  if (target && busyControls.has(target)) return busyControls.get(target);
  const limitMs = positiveMs(deadlineMs, LOAD_DEADLINE_MS), timers = timersOf(target), controller = new AbortController();
  let press = null, busyTimer = null, deadlineTimer = null;
  if (target) {
    ensureStyles(target.ownerDocument);
    press = { ariaDisabled: target.getAttribute("aria-disabled"), ariaBusy: target.getAttribute("aria-busy"), spinner: null };
    target.classList.add("is-pressed");
    target.setAttribute("aria-disabled", "true");
    for (const ev of BLOCKED_EVENTS) target.addEventListener(ev, refuseActivation, true);
    busyTimer = timers.start(() => {
      busyTimer = null;
      if (!target.isConnected || press.spinner) return;
      target.classList.add("is-busy");
      target.setAttribute("aria-busy", "true");
      if (VOID_CONTROLS.has(String(target.tagName).toLowerCase())) return;
      const icon = leadingIcon(target);
      press.spinner = require("./ui-kit").spinner(target);
      if (icon) target.insertBefore(press.spinner, icon);
      else target.classList.add("is-busy-centred");
    }, BUSY_DELAY_MS);
  }
  const outcome = new Promise((resolve, reject) => {
    deadlineTimer = timers.start(() => {
      deadlineTimer = null;
      const err = loadTimeoutError(limitMs);
      controller.abort(err);
      reject(err);
    }, limitMs);
    let res;
    try { res = task({ signal: controller.signal }); }
    catch (err) { reject(err); return; }
    Promise.resolve(res).then(resolve, reject);
  });
  const finished = outcome.finally(() => {
    if (busyTimer !== null) timers.stop(busyTimer);
    if (deadlineTimer !== null) timers.stop(deadlineTimer);
    if (!target) return;
    for (const ev of BLOCKED_EVENTS) target.removeEventListener(ev, refuseActivation, true);
    target.classList.remove("is-pressed", "is-busy", "is-busy-centred");
    restoreAttr(target, "aria-disabled", press.ariaDisabled);
    restoreAttr(target, "aria-busy", press.ariaBusy);
    press.spinner?.remove();
    busyControls.delete(target);
  });
  if (target) busyControls.set(target, finished);
  return finished;
}

function retryButton(parent, retry, onFailure) {
  const btn = require("./ui-kit").button(parent, { label: t("Retry"), icon: "rotate-cw", variant: "quiet", size: "small" });
  btn.dataset.action = "retry";
  btn.addEventListener("click", () => { runBusy(btn, () => retry()).catch(err => onFailure?.(err)); });
  return btn;
}

function statusLine(parent) {
  ensureStyles(parent.ownerDocument);
  const line = mk(parent, "div", "orbit-ui-status-line");
  line.setAttribute("role", "status");
  line.setAttribute("aria-live", "polite");
  line.dataset.tone = "info";
  const timers = timersOf(parent);
  let timer = null;
  const stop = () => { if (timer !== null) { timers.stop(timer); timer = null; } };
  const clear = () => { stop(); line.textContent = ""; line.dataset.tone = "info"; };
  return {
    el: line,
    set(text, { tone = "info", clearAfterMs } = {}) {
      stop();
      const val = hasValue(text) ? String(text) : "";
      line.dataset.tone = STATUS_TONES.includes(tone) ? tone : "info";
      line.textContent = val;
      const delay = Number(clearAfterMs);
      if (val && Number.isFinite(delay) && delay > 0) timer = timers.start(() => { timer = null; clear(); }, delay);
    },
    clear,
  };
}

const dropMarks = node => {
  for (const child of [...node.children]) {
    if (child.classList.contains("orbit-ui-mark-pending") || child.classList.contains("orbit-ui-mark-failed")) child.remove();
  }
};

function markPending(node) {
  ensureStyles(node.ownerDocument);
  dropMarks(node);
  node.classList.remove("is-failed");
  node.classList.add("orbit-ui-optimistic", "is-pending");
  mk(node, "span", "orbit-ui-sr orbit-ui-mark-pending", t("Saving…"));
}

function markFailed(node, { retry, message } = {}) {
  ensureStyles(node.ownerDocument);
  dropMarks(node);
  node.classList.remove("is-pending");
  node.classList.add("orbit-ui-optimistic", "is-failed");
  const mark = mk(node, "div", "orbit-ui-mark-failed");
  mark.setAttribute("role", "alert");
  mk(mark, "span", "orbit-ui-mark-failed-text", message ? String(message) : t("Not saved."));
  if (typeof retry === "function") {
    retryButton(mark, retry, err => {
      if (node.classList.contains("is-failed") || node.classList.contains("is-pending")) markFailed(node, { retry, message: saveErrText(err) });
    });
  }
}

function clearMark(node) {
  dropMarks(node);
  node.classList.remove("orbit-ui-optimistic", "is-pending", "is-failed");
}

function loadSurface(surface, { skeleton: skeletonSpec, render, renderEmpty, renderError, label, retry } = {}) {
  const doc = surface.ownerDocument;
  ensureStyles(doc);
  const timers = timersOf(surface);
  surface.classList.add("orbit-ui-load-surface");
  const content = mk(surface, "div", "orbit-ui-load-content");
  content.hidden = true;
  const status = statusLine(surface);
  const view = { shown: "none", value: undefined, emptyBox: null, skeleton: null, progress: null, errorBox: null, errorShown: null, errorKept: false, settledReq: null, noticeTimer: null, noticeText: "", reported: null };
  const retryAction = typeof retry === "function" ? () => retry() : null;
  let latest = null, destroyed = false;

  const keptOnScreen = () => view.shown === "content" || view.shown === "empty";
  const dropEmpty = () => { view.emptyBox?.remove(); view.emptyBox = null; };
  const dropError = () => { view.errorBox?.remove(); view.errorBox = view.errorShown = null; };
  const markBroken = () => { dropEmpty(); content.hidden = true; view.shown = "broken"; };

  function showError(error, kept) {
    if (view.errorBox && view.errorShown === error && view.errorKept === kept) return;
    dropError();
    const box = doc.createElement("div");
    box.className = kept ? "orbit-ui-load-error mod-inline" : "orbit-ui-load-error";
    surface.insertBefore(box, content);
    view.errorBox = box; view.errorShown = error; view.errorKept = kept;
    if (typeof renderError === "function") { renderError(box, error, { retry: retryAction, kept, snapshot: latest }); return; }
    box.setAttribute("role", "alert");
    const text = loadErrText(error);
    const onFail = err => { if (!destroyed && view.errorBox === box) showError(err, kept); };
    if (kept) { mk(box, "span", "orbit-ui-load-error-text", text); if (retryAction) retryButton(box, retryAction, onFail); }
    else { const st = require("./ui-kit").empty(box, { icon: "circle-alert", text }); if (retryAction) retryButton(st, retryAction, onFail); }
  }

  function showValue(snap, phase) {
    const val = snap.value;
    const settled = !isBusyPhase(snap.phase) && snap.phase !== "error" && view.settledReq !== snap.requestId;
    if (phase === "empty" || (phase === "ready" && !hasValue(val))) {
      view.settledReq = snap.requestId;
      if (view.shown === "empty" && view.value === val && view.emptyBox && !settled) return;
      dropEmpty(); content.hidden = true;
      const box = doc.createElement("div"); box.className = "orbit-ui-load-empty";
      surface.insertBefore(box, content.nextSibling);
      view.emptyBox = box; view.shown = "empty"; view.value = val;
      if (typeof renderEmpty === "function") renderEmpty(box, snap);
      else require("./ui-kit").empty(box, { text: t("Nothing to show.") });
      return;
    }
    if (!hasValue(val)) {
      if (!(isBusyPhase(phase) && view.shown === "empty" && !hasValue(view.value))) { dropEmpty(); content.hidden = true; view.shown = "none"; view.value = undefined; }
      return;
    }
    if (phase === "ready") view.settledReq = snap.requestId;
    if (view.value === val && view.shown !== "none" && !settled) return;
    dropEmpty(); content.hidden = false; view.shown = "content"; view.value = val;
    if (typeof render !== "function") return;
    const drawn = render(content, val, snap);
    if (typeof drawn?.then === "function") drawn.then(undefined, err => { if (!destroyed && view.shown === "content" && view.value === val) { markBroken(); showError(err, false); } });
  }

  function update(snap) {
    if (destroyed || !snap || typeof snap !== "object") return;
    latest = snap;
    const phase = LOAD_PHASES.includes(snap.phase) ? snap.phase : "idle";
    const busy = isBusyPhase(phase);
    let failure = null;
    try { showValue(snap, phase); }
    catch (err) { failure = err ?? new Error("The surface could not be drawn."); markBroken(); }
    surface.dataset.loadPhase = phase;
    phase === "loading" ? surface.setAttribute("aria-busy", "true") : surface.removeAttribute("aria-busy");

    const needSkel = phase === "loading" ? view.shown !== "empty" : busy && view.shown === "broken";
    if (needSkel && !view.skeleton) {
      if (typeof skeletonSpec === "function") {
        const holder = doc.createElement("div"); holder.className = "orbit-ui-load-skeleton";
        surface.insertBefore(holder, status.el); skeletonSpec(holder);
        view.skeleton = { remove: () => holder.remove() };
      } else {
        const s = skeleton(surface, skeletonSpec && typeof skeletonSpec === "object" ? skeletonSpec : {});
        surface.insertBefore(s.el, status.el);
        view.skeleton = s;
      }
    } else if (!needSkel && view.skeleton) { view.skeleton.remove(); view.skeleton = null; }

    const p = snap.progress;
    const share = p && p.done !== null && p.total !== null && Number.isFinite(Number(p.done)) && Number.isFinite(Number(p.total)) && Number(p.total) > 0 ? Number(p.done) / Number(p.total) : null;
    if (busy && !snap.quiet && (keptOnScreen() || share !== null)) {
      view.progress ||= progressLine(surface, { edge: "top", label });
      view.progress.set(share);
    } else if (view.progress) { view.progress.done(); view.progress = null; }

    if (failure) showError(failure, false);
    else {
      const err = phase === "error" ? snap.error : null;
      if (!err) { if (busy || view.shown !== "broken") dropError(); }
      else if (snap.quiet) {
        if (view.shown !== "broken") dropError();
        if (view.reported !== err) { view.reported = err; reportUncaught(doc.defaultView, err, LOAD_QUIET_FAILED_EVENT, label ? { label: String(label) } : {}); }
      } else showError(err, keptOnScreen());
    }

    const showNotice = () => { const text = keptOnScreen() ? t("Updating…") : t("Loading…"); if (view.noticeText !== text) { view.noticeText = text; status.set(text); } };
    if (!busy || snap.quiet) {
      if (view.noticeTimer !== null) { timers.stop(view.noticeTimer); view.noticeTimer = null; }
      if (view.noticeText) { status.clear(); view.noticeText = ""; }
    } else if (view.noticeText) showNotice();
    else if (view.noticeTimer === null) view.noticeTimer = timers.start(() => { view.noticeTimer = null; if (!destroyed) showNotice(); }, SLOW_NOTICE_MS);

    if (failure) throw failure;
  }

  return {
    el: surface, content, update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      view.progress?.done(); view.skeleton?.remove();
      if (view.noticeTimer !== null) timers.stop(view.noticeTimer);
      view.progress = view.skeleton = view.noticeTimer = null;
      dropError(); status.clear(); status.el.remove(); surface.removeAttribute("aria-busy");
    },
  };
}

module.exports = {
  LOAD_QUIET_FAILED_EVENT, BUSY_DELAY_MS, PROGRESS_DELAY_MS, SLOW_NOTICE_MS,
  REVEAL_STAGGER_MS, REVEAL_MAX_NODES, REVEAL_DURATION_MS, SKELETON_SHAPES, SKELETON_MAX_ITEMS, STATUS_TONES,
  skeleton, progressLine, reveal, runBusy, statusLine, markPending, markFailed, clearMark, loadSurface,
};
