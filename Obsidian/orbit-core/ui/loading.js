"use strict";
const { t, registerCatalogs } = require("../runtime/i18n");
const { reportUncaught } = require("../runtime/frame");
const { LOAD_DEADLINE_MS, LOAD_TIMEOUT_CODE, LOAD_PHASES, loadTimeoutError, isBusyPhase } = require("./load-state");

registerCatalogs([require("../locales/shared/loading")]);

const LOADING_STYLE_LAYER = "loading";
const BUSY_DELAY_MS = 400;
const PROGRESS_DELAY_MS = 120;
const SLOW_NOTICE_MS = 1000;
const REVEAL_STAGGER_MS = 16;
const REVEAL_MAX_NODES = 8;
const REVEAL_DURATION_MS = 100;
const REVEAL_SETTLE_MARGIN_MS = 34;
const SKELETON_SHAPES = Object.freeze(["rows", "cards", "tiles", "text", "detail"]);
const SKELETON_DEFAULT_ITEMS = 3;
const SKELETON_MAX_ITEMS = 24;
const SKELETON_MAX_COLUMNS = 12;
const SKELETON_META_COLUMN_PX = 72;
const SKELETON_BAR_WIDTHS_PERCENT = Object.freeze([62, 48, 71, 55, 66, 40, 58, 74]);
const SKELETON_LINE_WIDTHS_PERCENT = Object.freeze([96, 88, 92, 84]);
const SKELETON_LAST_LINE_PERCENT = 52;
const SKELETON_HEADING_PERCENT = 46;
const SKELETON_META_WIDTHS_PERCENT = Object.freeze([18, 12, 22]);
const STATUS_TONES = Object.freeze(["info", "success", "warning", "error"]);
const OPTIMISTIC_CLASS = "orbit-ui-optimistic";
const PENDING_MARK_CLASS = "orbit-ui-mark-pending";
const FAILED_MARK_CLASS = "orbit-ui-mark-failed";
const BUSY_CENTRED_CLASS = "is-busy-centred";
const TRAILING_ICON_CLASS = "orbit-ui-btn-trail";
const CONTROLS_WITHOUT_CONTENT = new Set(["select", "input", "textarea"]);
const LOAD_QUIET_FAILED_EVENT = "load.quiet-failed";

const busyControls = new WeakMap();

const isElement = node => Boolean(node) && node.nodeType === 1;
const hasValue = value => value !== null && value !== undefined;

function positiveMs(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function ensureLoadingStyles(doc) {
  require("./kit-styles").ensureKitStyles(doc, LOADING_STYLE_LAYER);
}

function timersOf(node) {
  const view = node?.ownerDocument?.defaultView;
  if (view && typeof view.setTimeout === "function" && typeof view.clearTimeout === "function") {
    return { start: (callback, ms) => view.setTimeout(callback, ms), stop: handle => view.clearTimeout(handle) };
  }
  return { start: (callback, ms) => setTimeout(callback, ms), stop: handle => clearTimeout(handle) };
}

function create(doc, tag, className, text) {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

function make(parent, tag, className, text) {
  const element = create(parent.ownerDocument, tag, className, text);
  parent.appendChild(element);
  return element;
}

function restoreAttribute(element, name, value) {
  if (value === null || value === undefined) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

function messageOf(error) {
  return typeof error?.message === "string" ? error.message.trim() : "";
}

function loadErrorText(error) {
  if (error?.code === LOAD_TIMEOUT_CODE) return t("Loading took too long.");
  const message = messageOf(error);
  return message ? t(message) : t("Could not load.");
}

function saveErrorText(error) {
  const message = error?.code === LOAD_TIMEOUT_CODE ? "" : messageOf(error);
  return message ? t(message) : t("Not saved.");
}

function itemCount(count) {
  const number = Math.floor(Number(count));
  if (!Number.isFinite(number)) return SKELETON_DEFAULT_ITEMS;
  return Math.min(SKELETON_MAX_ITEMS, Math.max(1, number));
}

function columnCount(count) {
  const number = Math.floor(Number(count));
  if (!Number.isFinite(number)) return 1;
  return Math.min(SKELETON_MAX_COLUMNS, Math.max(1, number));
}

function templateTracks(template) {
  const tracks = [];
  let depth = 0;
  let token = "";
  for (const char of String(template)) {
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
    if (depth === 0 && /\s/.test(char)) {
      if (token) tracks.push(token);
      token = "";
      continue;
    }
    token += char;
  }
  if (token) tracks.push(token);
  return tracks.filter(track => !track.startsWith("["));
}

function trackCount(template) {
  let total = 0;
  for (const track of templateTracks(template)) {
    const repeated = /^repeat\(\s*(\d+)\s*,([\s\S]*)\)$/.exec(track);
    total += repeated ? Number(repeated[1]) * Math.max(1, trackCount(repeated[2])) : 1;
  }
  return Math.min(SKELETON_MAX_COLUMNS, total);
}

const widthAt = index => SKELETON_BAR_WIDTHS_PERCENT[index % SKELETON_BAR_WIDTHS_PERCENT.length];
const lineWidthAt = index => SKELETON_LINE_WIDTHS_PERCENT[index % SKELETON_LINE_WIDTHS_PERCENT.length];

function bar(parent, widthPercent, modifier) {
  const element = make(parent, "span", modifier ? `orbit-ui-skeleton-bar ${modifier}` : "orbit-ui-skeleton-bar");
  if (widthPercent) element.style.setProperty("--orbit-ui-skeleton-width", `${widthPercent}%`);
  return element;
}

function rowTemplate(columns, avatar) {
  const tracks = [];
  if (avatar) tracks.push("var(--orbit-ui-avatar-m)");
  tracks.push("minmax(0, 1fr)");
  for (let column = 1; column < columns; column++) tracks.push(`minmax(0, ${SKELETON_META_COLUMN_PX}px)`);
  return tracks.join(" ");
}

function drawSkeletonRows(root, items, { cols, avatar }) {
  const written = typeof cols === "string" ? cols.trim() : "";
  const template = written && !/^\d+$/.test(written) ? written : "";
  const columns = template ? Math.max(1, trackCount(template) - (avatar ? 1 : 0)) : columnCount(written || (cols ?? 1));
  if (template) root.style.setProperty("--orbit-ui-cols", template);
  else if (avatar || columns > 1) root.style.setProperty("--orbit-ui-cols", rowTemplate(columns, avatar));
  for (let index = 0; index < items; index++) {
    const row = make(root, "div", "orbit-ui-skeleton-row");
    if (avatar) make(row, "span", "orbit-ui-skeleton-avatar");
    for (let column = 0; column < columns; column++) bar(row, column ? widthAt(index + column + 3) : widthAt(index), column ? "mod-meta" : "");
  }
}

function drawSkeletonCards(root, items, { avatar }) {
  for (let index = 0; index < items; index++) {
    const card = make(root, "div", "orbit-ui-skeleton-card");
    const head = make(card, "div", "orbit-ui-skeleton-head");
    if (avatar) make(head, "span", "orbit-ui-skeleton-avatar");
    bar(head, widthAt(index), "mod-title");
    bar(card, lineWidthAt(index));
    bar(card, widthAt(index + 2));
  }
}

function drawSkeletonTiles(root, items) {
  for (let index = 0; index < items; index++) {
    const tile = make(root, "div", "orbit-ui-skeleton-tile");
    bar(tile, widthAt(index + 5), "mod-meta");
    make(tile, "span", "orbit-ui-skeleton-block");
  }
}

function drawSkeletonLines(parent, items) {
  for (let index = 0; index < items; index++) {
    const last = items > 1 && index === items - 1;
    bar(parent, last ? SKELETON_LAST_LINE_PERCENT : lineWidthAt(index));
  }
}

function drawSkeletonDetail(root, items, { avatar }) {
  const head = make(root, "div", "orbit-ui-skeleton-head");
  if (avatar) make(head, "span", "orbit-ui-skeleton-avatar");
  bar(head, SKELETON_HEADING_PERCENT, "mod-heading");
  const meta = make(root, "div", "orbit-ui-skeleton-meta");
  for (const width of SKELETON_META_WIDTHS_PERCENT) bar(meta, width, "mod-meta");
  drawSkeletonLines(make(root, "div", "orbit-ui-skeleton-lines"), items);
}

const SKELETON_DRAWERS = Object.freeze({
  rows: drawSkeletonRows,
  cards: drawSkeletonCards,
  tiles: drawSkeletonTiles,
  text: (root, items) => drawSkeletonLines(root, items),
  detail: drawSkeletonDetail,
});

function skeleton(parent, { shape = "rows", count = SKELETON_DEFAULT_ITEMS, cols, avatar = false } = {}) {
  const doc = parent.ownerDocument;
  ensureLoadingStyles(doc);
  const kind = SKELETON_SHAPES.includes(shape) ? shape : "rows";
  const root = create(doc, "div", `orbit-ui-skeleton mod-${kind}`);
  root.setAttribute("aria-hidden", "true");
  SKELETON_DRAWERS[kind](root, itemCount(count), { cols, avatar: Boolean(avatar) });
  parent.appendChild(root);
  return { el: root, remove: () => root.remove() };
}

function shareOf(ratio) {
  if (ratio === null || ratio === undefined || ratio === "") return null;
  const number = Number(ratio);
  if (!Number.isFinite(number)) return null;
  return Math.min(1, Math.max(0, number));
}

function progressLine(host, { edge = "top", label } = {}) {
  const doc = host.ownerDocument;
  ensureLoadingStyles(doc);
  const side = edge === "bottom" ? "bottom" : "top";
  const line = create(doc, "div", "orbit-ui-progress-line is-indeterminate");
  line.dataset.edge = side;
  line.setAttribute("role", "progressbar");
  line.setAttribute("aria-label", label ? String(label) : t("Loading…"));
  line.setAttribute("aria-valuemin", "0");
  line.setAttribute("aria-valuemax", "100");
  line.hidden = true;
  make(make(line, "span", "orbit-ui-progress-line-track"), "span", "orbit-ui-progress-line-bar");
  if (side === "bottom") host.appendChild(line);
  else host.insertBefore(line, host.firstChild);
  const timers = timersOf(host);
  let finished = false;
  let determinate = false;
  let showTimer = timers.start(() => {
    showTimer = null;
    line.hidden = false;
  }, PROGRESS_DELAY_MS);
  return {
    el: line,
    set(ratio) {
      if (finished) return;
      const share = shareOf(ratio);
      if (share === null) {
        if (!determinate) return;
        determinate = false;
        line.classList.add("is-indeterminate");
        line.style.removeProperty("--orbit-ui-progress");
        line.removeAttribute("aria-valuenow");
        return;
      }
      if (!determinate) {
        determinate = true;
        line.classList.remove("is-indeterminate");
      }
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
  const list = isElement(nodes) ? [nodes] : [...(nodes ?? [])].filter(isElement);
  const limit = Math.max(0, Math.floor(Number(max)) || 0);
  const animated = list.slice(0, limit);
  if (!animated.length) return { cancel() {} };
  ensureLoadingStyles(animated[0].ownerDocument);
  const step = Math.max(0, Number(stagger) || 0);
  animated.forEach((node, index) => {
    node.style.setProperty("--orbit-ui-reveal-delay", `${index * step}ms`);
    node.classList.add("orbit-ui-reveal");
  });
  const timers = timersOf(animated[0]);
  const finish = () => {
    timer = null;
    for (const node of animated) {
      node.classList.remove("orbit-ui-reveal");
      node.style.removeProperty("--orbit-ui-reveal-delay");
    }
  };
  let timer = timers.start(finish, (animated.length - 1) * step + REVEAL_DURATION_MS + REVEAL_SETTLE_MARGIN_MS);
  return {
    cancel() {
      if (timer === null) return;
      timers.stop(timer);
      finish();
    },
  };
}

function refuseActivation(event) {
  event.preventDefault?.();
  event.stopImmediatePropagation?.();
}

function pressControl(control) {
  ensureLoadingStyles(control.ownerDocument);
  const press = { ariaDisabled: control.getAttribute("aria-disabled"), ariaBusy: control.getAttribute("aria-busy"), spinner: null };
  control.classList.add("is-pressed");
  control.setAttribute("aria-disabled", "true");
  control.addEventListener("click", refuseActivation, true);
  return press;
}

function leadingIcon(control) {
  for (let node = control.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3 && !String(node.textContent || "").trim()) continue;
    if (node.nodeType !== 1 || String(node.tagName).toLowerCase() !== "svg") return null;
    return node.classList?.contains(TRAILING_ICON_CLASS) ? null : node;
  }
  return null;
}

function showBusy(control, press) {
  if (press.spinner) return;
  control.classList.add("is-busy");
  control.setAttribute("aria-busy", "true");
  if (CONTROLS_WITHOUT_CONTENT.has(String(control.tagName).toLowerCase())) return;
  const { spinner } = require("./ui-kit");
  const icon = leadingIcon(control);
  press.spinner = spinner(control);
  if (icon) control.insertBefore(press.spinner, icon);
  else control.classList.add(BUSY_CENTRED_CLASS);
}

function releaseControl(control, press) {
  control.removeEventListener("click", refuseActivation, true);
  control.classList.remove("is-pressed", "is-busy", BUSY_CENTRED_CLASS);
  restoreAttribute(control, "aria-disabled", press.ariaDisabled);
  restoreAttribute(control, "aria-busy", press.ariaBusy);
  press.spinner?.remove();
  press.spinner = null;
}

function runBusy(control, task, { deadlineMs = LOAD_DEADLINE_MS } = {}) {
  if (typeof task !== "function") throw new TypeError("runBusy needs a task function.");
  const target = isElement(control) ? control : null;
  const running = target ? busyControls.get(target) : undefined;
  if (running) return running;
  const limitMs = positiveMs(deadlineMs, LOAD_DEADLINE_MS);
  const timers = timersOf(target);
  const controller = new AbortController();
  const press = target ? pressControl(target) : null;
  const busyTimer = target ? timers.start(() => showBusy(target, press), BUSY_DELAY_MS) : null;
  let deadlineTimer = null;
  const outcome = new Promise((resolve, reject) => {
    deadlineTimer = timers.start(() => {
      deadlineTimer = null;
      const error = loadTimeoutError(limitMs);
      controller.abort(error);
      reject(error);
    }, limitMs);
    let result;
    try {
      result = task({ signal: controller.signal });
    } catch (error) {
      reject(error);
      return;
    }
    Promise.resolve(result).then(resolve, reject);
  });
  const finished = outcome.finally(() => {
    if (busyTimer !== null) timers.stop(busyTimer);
    if (deadlineTimer !== null) timers.stop(deadlineTimer);
    deadlineTimer = null;
    if (!target) return;
    releaseControl(target, press);
    busyControls.delete(target);
  });
  if (target) busyControls.set(target, finished);
  return finished;
}

function retryButton(parent, retry, onFailure) {
  const { button } = require("./ui-kit");
  const control = button(parent, { label: t("Retry"), icon: "rotate-cw", variant: "quiet", size: "small" });
  control.dataset.action = "retry";
  control.addEventListener("click", () => {
    runBusy(control, () => retry()).catch(error => onFailure?.(error));
  });
  return control;
}

function statusLine(parent) {
  const doc = parent.ownerDocument;
  ensureLoadingStyles(doc);
  const line = make(parent, "div", "orbit-ui-status-line");
  line.setAttribute("role", "status");
  line.setAttribute("aria-live", "polite");
  line.dataset.tone = "info";
  const timers = timersOf(parent);
  let clearTimer = null;
  const stopTimer = () => {
    if (clearTimer === null) return;
    timers.stop(clearTimer);
    clearTimer = null;
  };
  const clear = () => {
    stopTimer();
    line.textContent = "";
    line.dataset.tone = "info";
  };
  return {
    el: line,
    set(text, { tone = "info", clearAfterMs } = {}) {
      stopTimer();
      const value = text === null || text === undefined ? "" : String(text);
      line.dataset.tone = STATUS_TONES.includes(tone) ? tone : "info";
      line.textContent = value;
      const delay = Number(clearAfterMs);
      if (!value || !Number.isFinite(delay) || delay <= 0) return;
      clearTimer = timers.start(() => {
        clearTimer = null;
        clear();
      }, delay);
    },
    clear,
  };
}

function removeMarks(node) {
  for (const child of [...node.children]) {
    if (child.classList.contains(PENDING_MARK_CLASS) || child.classList.contains(FAILED_MARK_CLASS)) child.remove();
  }
}

function markPending(node) {
  ensureLoadingStyles(node.ownerDocument);
  removeMarks(node);
  node.classList.remove("is-failed");
  node.classList.add(OPTIMISTIC_CLASS, "is-pending");
  make(node, "span", `orbit-ui-sr ${PENDING_MARK_CLASS}`, t("Saving…"));
}

function markFailed(node, { retry, message } = {}) {
  ensureLoadingStyles(node.ownerDocument);
  removeMarks(node);
  node.classList.remove("is-pending");
  node.classList.add(OPTIMISTIC_CLASS, "is-failed");
  const mark = make(node, "div", FAILED_MARK_CLASS);
  mark.setAttribute("role", "alert");
  make(mark, "span", "orbit-ui-mark-failed-text", message ? String(message) : t("Not saved."));
  if (typeof retry === "function") {
    retryButton(mark, retry, error => {
      if (node.classList.contains("is-failed") || node.classList.contains("is-pending")) markFailed(node, { retry, message: saveErrorText(error) });
    });
  }
}

function clearMark(node) {
  removeMarks(node);
  node.classList.remove(OPTIMISTIC_CLASS, "is-pending", "is-failed");
}

function ratioOf(progress) {
  const done = Number(progress?.done);
  const total = Number(progress?.total);
  if (progress?.done === null || progress?.total === null) return null;
  return Number.isFinite(done) && Number.isFinite(total) && total > 0 ? done / total : null;
}

function drawDefaultEmpty(host) {
  require("./ui-kit").empty(host, { text: t("Nothing to show.") });
}

function drawDefaultError(host, error, { retry, kept, onRetryFailure }) {
  host.setAttribute("role", "alert");
  const text = loadErrorText(error);
  if (kept) {
    make(host, "span", "orbit-ui-load-error-text", text);
    if (retry) retryButton(host, retry, onRetryFailure);
    return;
  }
  const state = require("./ui-kit").empty(host, { icon: "circle-alert", text });
  if (retry) retryButton(state, retry, onRetryFailure);
}

function loadSurface(surface, { skeleton: skeletonSpec, render, renderEmpty, renderError, label, retry } = {}) {
  const doc = surface.ownerDocument;
  ensureLoadingStyles(doc);
  const timers = timersOf(surface);
  surface.classList.add("orbit-ui-load-surface");
  const content = make(surface, "div", "orbit-ui-load-content");
  content.hidden = true;
  const status = statusLine(surface);
  const view = {
    shown: "none",
    value: undefined,
    emptyBox: null,
    skeleton: null,
    progress: null,
    errorBox: null,
    errorShown: null,
    errorKept: false,
    settledRequest: null,
    noticeTimer: null,
    noticeText: "",
    reportedFailure: null,
  };
  const retryAction = typeof retry === "function" ? () => retry() : null;
  let latest = null;
  let destroyed = false;

  const keptOnScreen = () => view.shown === "content" || view.shown === "empty";

  function removeEmptyBox() {
    view.emptyBox?.remove();
    view.emptyBox = null;
  }

  function removeErrorBox() {
    view.errorBox?.remove();
    view.errorBox = null;
    view.errorShown = null;
  }

  function markBroken() {
    removeEmptyBox();
    content.hidden = true;
    view.shown = "broken";
  }

  function showError(error, kept) {
    if (view.errorBox && view.errorShown === error && view.errorKept === kept) return;
    removeErrorBox();
    const box = create(doc, "div", kept ? "orbit-ui-load-error mod-inline" : "orbit-ui-load-error");
    surface.insertBefore(box, content);
    view.errorBox = box;
    view.errorShown = error;
    view.errorKept = kept;
    if (typeof renderError === "function") {
      renderError(box, error, { retry: retryAction, kept, snapshot: latest });
      return;
    }
    drawDefaultError(box, error, {
      retry: retryAction,
      kept,
      onRetryFailure: failure => { if (!destroyed && view.errorBox === box) showError(failure, kept); },
    });
  }

  function freshlySettled(snapshot) {
    return !isBusyPhase(snapshot.phase) && snapshot.phase !== "error" && view.settledRequest !== snapshot.requestId;
  }

  function showEmpty(value, snapshot) {
    const settled = freshlySettled(snapshot);
    view.settledRequest = snapshot.requestId;
    if (view.shown === "empty" && view.value === value && view.emptyBox && !settled) return;
    removeEmptyBox();
    content.hidden = true;
    const box = create(doc, "div", "orbit-ui-load-empty");
    surface.insertBefore(box, content.nextSibling);
    view.emptyBox = box;
    view.shown = "empty";
    view.value = value;
    (typeof renderEmpty === "function" ? renderEmpty : drawDefaultEmpty)(box, snapshot);
  }

  function showContent(value, snapshot) {
    removeEmptyBox();
    content.hidden = false;
    view.shown = "content";
    view.value = value;
    if (typeof render !== "function") return;
    const drawn = render(content, value, snapshot);
    if (!drawn || typeof drawn.then !== "function") return;
    drawn.then(undefined, error => {
      if (destroyed || view.shown !== "content" || view.value !== value) return;
      markBroken();
      showError(error, false);
    });
  }

  function hideValue() {
    removeEmptyBox();
    content.hidden = true;
    view.shown = "none";
    view.value = undefined;
  }

  function drawValue(snapshot, phase) {
    const value = snapshot.value;
    if (phase === "empty" || (phase === "ready" && !hasValue(value))) {
      showEmpty(value, snapshot);
      return;
    }
    if (!hasValue(value)) {
      if (isBusyPhase(phase) && view.shown === "empty" && !hasValue(view.value)) return;
      hideValue();
      return;
    }
    const settled = freshlySettled(snapshot);
    if (phase === "ready") view.settledRequest = snapshot.requestId;
    if (view.value === value && view.shown !== "none" && !settled) return;
    showContent(value, snapshot);
  }

  function drawSkeleton() {
    if (typeof skeletonSpec === "function") {
      const holder = create(doc, "div", "orbit-ui-load-skeleton");
      surface.insertBefore(holder, status.el);
      skeletonSpec(holder);
      return { remove: () => holder.remove() };
    }
    const shape = skeleton(surface, skeletonSpec && typeof skeletonSpec === "object" ? skeletonSpec : {});
    surface.insertBefore(shape.el, status.el);
    return shape;
  }

  function syncSkeleton(phase, busy) {
    const wanted = phase === "loading" ? view.shown !== "empty" : busy && view.shown === "broken";
    if (wanted && !view.skeleton) view.skeleton = drawSkeleton();
    if (!wanted && view.skeleton) {
      view.skeleton.remove();
      view.skeleton = null;
    }
  }

  function syncProgress(snapshot, busy) {
    const share = ratioOf(snapshot.progress);
    const wanted = busy && !snapshot.quiet && (keptOnScreen() || share !== null);
    if (!wanted) {
      view.progress?.done();
      view.progress = null;
      return;
    }
    view.progress ||= progressLine(surface, { edge: "top", label });
    view.progress.set(share);
  }

  function noticeFor() {
    return keptOnScreen() ? t("Updating…") : t("Loading…");
  }

  function showNotice() {
    const text = noticeFor();
    if (view.noticeText === text) return;
    view.noticeText = text;
    status.set(text);
  }

  function syncNotice(snapshot, busy) {
    const wanted = busy && !snapshot.quiet;
    if (!wanted) {
      if (view.noticeTimer !== null) timers.stop(view.noticeTimer);
      view.noticeTimer = null;
      if (view.noticeText) status.clear();
      view.noticeText = "";
      return;
    }
    if (view.noticeText) {
      showNotice();
      return;
    }
    if (view.noticeTimer !== null) return;
    view.noticeTimer = timers.start(() => {
      view.noticeTimer = null;
      if (!destroyed) showNotice();
    }, SLOW_NOTICE_MS);
  }

  function syncError(snapshot, phase, busy, failure) {
    if (failure) {
      showError(failure, false);
      return;
    }
    const error = phase === "error" ? snapshot.error : null;
    if (!error) {
      if (busy || view.shown !== "broken") removeErrorBox();
      return;
    }
    if (snapshot.quiet) {
      if (view.shown !== "broken") removeErrorBox();
      reportQuietFailure(error);
      return;
    }
    showError(error, keptOnScreen());
  }

  function reportQuietFailure(error) {
    if (view.reportedFailure === error) return;
    view.reportedFailure = error;
    reportUncaught(doc.defaultView, error, LOAD_QUIET_FAILED_EVENT, label ? { label: String(label) } : {});
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== "object") return;
    latest = snapshot;
    const phase = LOAD_PHASES.includes(snapshot.phase) ? snapshot.phase : "idle";
    const busy = isBusyPhase(phase);
    let failure = null;
    try {
      drawValue(snapshot, phase);
    } catch (error) {
      failure = error ?? new Error("The surface could not be drawn.");
      markBroken();
    }
    surface.dataset.loadPhase = phase;
    if (phase === "loading") surface.setAttribute("aria-busy", "true");
    else surface.removeAttribute("aria-busy");
    syncSkeleton(phase, busy);
    syncProgress(snapshot, busy);
    syncError(snapshot, phase, busy, failure);
    syncNotice(snapshot, busy);
    if (failure) throw failure;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    view.progress?.done();
    view.progress = null;
    view.skeleton?.remove();
    view.skeleton = null;
    if (view.noticeTimer !== null) timers.stop(view.noticeTimer);
    view.noticeTimer = null;
    removeErrorBox();
    status.clear();
    status.el.remove();
    surface.removeAttribute("aria-busy");
  }

  return { el: surface, content, update, destroy };
}

module.exports = {
  LOADING_STYLE_LAYER,
  LOAD_QUIET_FAILED_EVENT,
  BUSY_DELAY_MS,
  PROGRESS_DELAY_MS,
  SLOW_NOTICE_MS,
  REVEAL_STAGGER_MS,
  REVEAL_MAX_NODES,
  REVEAL_DURATION_MS,
  SKELETON_SHAPES,
  SKELETON_MAX_ITEMS,
  STATUS_TONES,
  skeleton,
  progressLine,
  reveal,
  runBusy,
  statusLine,
  markPending,
  markFailed,
  clearMark,
  loadSurface,
};
