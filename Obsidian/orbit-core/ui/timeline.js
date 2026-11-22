"use strict";
const { t, registerCatalogs } = require("../runtime/i18n");
const { el, button, popRow } = require("./ui-kit");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("./live-editor");
const { renderSafeMarkdown } = require("../markdown/safe-markdown");
const { reportUncaught, whenIdle } = require("../runtime/frame");
const timelineCatalog = require("../locales/shared/timeline");

const TIMELINE_FIRST_PAINT_ENTRIES = 24;
const TIMELINE_REVEALS_KEPT = 8;
const COMPOSER_DRAFT_STORAGE_PREFIX = "orbit-ui-draft:";
const COMPOSER_DRAFT_SAVE_MS = 1000;
const COMPOSER_DRAFT_FAILED_EVENT = "composer.draft-failed";
const PENDING_KEY_PREFIX = "pending:";
const ENTRY_STATES = new Set(["", "pending", "failed"]);

function prepare(doc) {
  registerCatalogs([timelineCatalog]);
  require("./kit-styles").ensureKitStyles(doc, "timeline");
}

const hasKey = spec => Boolean(spec) && spec.key !== undefined && spec.key !== null && spec.key !== "";

function appendContent(target, value) {
  if (value === undefined || value === null || value === false || value === "") return;
  if (typeof value === "function") { value(target); return; }
  if (Array.isArray(value)) { for (const item of value) appendContent(target, item); return; }
  if (typeof value === "object" && value.nodeType) { target.appendChild(value); return; }
  target.appendChild(target.ownerDocument.createTextNode(String(value)));
}

function appendMeta(target, value) {
  for (const item of Array.isArray(value) ? value : [value]) {
    if (item === undefined || item === null || item === false || item === "") continue;
    if (typeof item === "object" && item.nodeType) target.appendChild(item);
    else if (typeof item === "function") item(el(target, "span"));
    else el(target, "span", "", String(item));
  }
}

function buildEntry(doc, spec, owner) {
  const item = doc.createElement("li");
  item.className = "orbit-ui-entry";
  const lead = el(item, "div", "orbit-ui-entry-lead");
  const main = el(item, "div", "orbit-ui-entry-main");
  const head = el(main, "div", "orbit-ui-entry-head");
  const name = el(head, spec.event ? "span" : "strong", "orbit-ui-entry-name");
  const meta = el(head, "span", "orbit-ui-meta orbit-ui-entry-meta");
  const actions = el(head, "span", "orbit-ui-entry-actions");
  const bar = require("./controls").actionBar(actions, { reveal: "hover", label: t("Actions") });
  const body = el(main, "div", "orbit-ui-entry-body orbit-ui-markdown");
  let current = {}, state = "", renderSerial = 0, removed = false, editButton = null;

  function drawBody(next) {
    const serial = ++renderSerial;
    body.replaceChildren();
    if (next.markdown && typeof next.markdown === "object") {
      const { text = "", app = null, sourcePath = "", component = null } = next.markdown;
      const scratch = doc.createElement("div");
      body.hidden = !String(text).trim();
      return Promise.resolve()
        .then(() => renderSafeMarkdown(app, String(text), scratch, sourcePath, component))
        .then(() => { if (serial === renderSerial && !removed) body.replaceChildren(...scratch.childNodes); })
        .catch(error => {
          if (serial !== renderSerial || removed) return;
          body.replaceChildren();
          appendContent(el(body, "p", "orbit-ui-entry-text"), String(text));
          if (typeof owner?.onError === "function") owner.onError(error);
          else require("../runtime/frame").reportUncaught(doc.defaultView, error);
        });
    }
    if (typeof next.body === "string") appendContent(el(body, "p", "orbit-ui-entry-text"), next.body);
    else appendContent(body, next.body);
    body.hidden = !body.childNodes.length && typeof next.body !== "function";
    return Promise.resolve();
  }
  function drawActions(next) {
    bar.el.replaceChildren();
    bar.buttons.clear();
    for (const action of Array.isArray(next.actions) ? next.actions : []) {
      if (!action || !action.icon) continue;
      bar.add({ icon: action.icon, label: action.label || "", action: action.action || "", onClick: event => action.onClick?.(event, handle) });
    }
    bar.el.hidden = !bar.el.childNodes.length;
  }
  function drawEdit() {
    const place = item.querySelector(":scope > .orbit-ui-mark-failed") || actions;
    editButton = button(place, { label: t("Edit"), icon: "pencil", variant: "quiet", size: "small", onClick: () => current.edit?.(handle) });
    editButton.dataset.action = "edit";
  }
  const handle = {
    el: item,
    get key() { return item.dataset.key || ""; },
    get state() { return state; },
    get removed() { return removed; },
    sig: undefined,
    optimistic: false,
    set(next = {}) {
      current = { ...next, edit: next.edit ?? current.edit, retry: next.retry ?? current.retry, message: next.message ?? current.message };
      if (hasKey(next)) item.dataset.key = String(next.key);
      item.classList.toggle("is-event", Boolean(next.event));
      lead.replaceChildren();
      appendContent(lead, next.lead);
      name.replaceChildren();
      appendContent(name, next.head);
      meta.replaceChildren();
      appendMeta(meta, next.meta);
      meta.hidden = !meta.childNodes.length;
      drawActions(next);
      const rendered = drawBody(next);
      if (next.state !== undefined) handle.setState(next.state, next);
      return rendered;
    },
    setState(nextState = "", { retry, message, edit } = {}) {
      const loading = require("./loading");
      if (retry !== undefined) current.retry = retry;
      if (message !== undefined) current.message = message;
      if (edit !== undefined) current.edit = edit;
      state = ENTRY_STATES.has(nextState) ? nextState : "";
      editButton?.remove();
      editButton = null;
      if (!state) {
        loading.clearMark(item);
        delete item.dataset.state;
        return handle;
      }
      item.dataset.state = state;
      if (state === "pending") {
        loading.markPending(item);
        return handle;
      }
      loading.markFailed(item, { retry: current.retry ? () => current.retry(handle) : undefined, message: current.message || t("Could not be sent.") });
      if (current.edit) drawEdit();
      return handle;
    },
    remove() {
      if (removed) return;
      removed = true;
      renderSerial++;
      item.remove();
      owner?.forget?.(handle);
    },
  };
  handle.set(spec);
  return handle;
}

function timeline(parent, { label = "", firstPaint = TIMELINE_FIRST_PAINT_ENTRIES, budgetMs } = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  prepare(doc);
  const list = el(parent, "ol", "orbit-ui-timeline");
  if (label) list.setAttribute("aria-label", label);
  const byKey = new Map(), reveals = [];
  let run = new AbortController(), pendingSerial = 0, disposed = false;
  const owner = {
    forget(handle) { if (byKey.get(handle.key) === handle) byKey.delete(handle.key); },
    onError: null,
  };
  const survives = handle => handle.optimistic || handle.state === "pending" || handle.state === "failed";

  function create(spec) {
    const handle = buildEntry(doc, spec, owner);
    handle.sig = spec.sig;
    if (handle.key) byKey.set(handle.key, handle);
    return handle;
  }
  function upsert(spec) {
    const known = byKey.get(String(spec.key));
    if (!known) return { handle: create(spec), created: true };
    if (known.sig === undefined || spec.sig === undefined || known.sig !== spec.sig) {
      void known.set(spec);
      known.sig = spec.sig;
    }
    return { handle: known, created: false };
  }
  function place(handle, previous) {
    const expected = previous ? previous.el.nextSibling : list.firstChild;
    if (expected !== handle.el) list.insertBefore(handle.el, expected);
  }
  function revealCreated(nodes) {
    if (!nodes.length || disposed) return;
    reveals.push(require("./loading").reveal(nodes));
    while (reveals.length > TIMELINE_REVEALS_KEPT) reveals.shift().cancel();
  }
  function set(items = [], { signal } = {}) {
    if (disposed) return Promise.resolve({ done: false, completed: 0 });
    run.abort();
    run = new AbortController();
    const ownSignal = run.signal;
    if (signal?.aborted) run.abort();
    else if (signal) {
      const forward = () => run.abort();
      signal.addEventListener("abort", forward, { once: true });
      ownSignal.addEventListener("abort", () => signal.removeEventListener("abort", forward), { once: true });
    }
    const wanted = new Set(), specs = [];
    for (const spec of Array.isArray(items) ? items : []) {
      if (!hasKey(spec) || wanted.has(String(spec.key))) continue;
      wanted.add(String(spec.key));
      specs.push(spec);
    }
    const firstFill = !byKey.size;
    for (const handle of [...byKey.values()]) if (!wanted.has(handle.key) && !survives(handle)) handle.remove();
    let previous = null;
    const created = [];
    const step = spec => {
      const { handle, created: fresh } = upsert(spec);
      place(handle, previous);
      previous = handle;
      if (fresh && !firstFill) created.push(handle.el);
    };
    const synchronous = Math.max(0, Math.min(specs.length, Number.isFinite(firstPaint) ? firstPaint : TIMELINE_FIRST_PAINT_ENTRIES));
    for (let index = 0; index < synchronous; index++) step(specs[index]);
    revealCreated(created.splice(0));
    if (synchronous >= specs.length || ownSignal.aborted) return Promise.resolve({ done: !ownSignal.aborted, completed: synchronous });
    const { frameScheduler, sliceWork } = require("../runtime/frame");
    const sliceOptions = { win, signal: ownSignal, ...(Number.isFinite(budgetMs) ? { budgetMs } : {}) };
    const rest = specs.slice(synchronous);
    return frameScheduler(win).task(() => sliceWork(rest, step, sliceOptions), { signal: ownSignal }).then(result => {
      if (!ownSignal.aborted) revealCreated(created.splice(0));
      return { done: Boolean(result?.done) && !ownSignal.aborted, completed: synchronous + (Number(result?.completed) || 0) };
    });
  }
  function add(spec = {}, { before = null } = {}) {
    if (disposed) return null;
    const existing = hasKey(spec) ? byKey.get(String(spec.key)) : null;
    if (existing) {
      void existing.set(spec);
      existing.sig = spec.sig;
      return existing;
    }
    const handle = create(hasKey(spec) ? spec : { ...spec, key: `${PENDING_KEY_PREFIX}${++pendingSerial}` });
    handle.optimistic = !hasKey(spec);
    const anchor = before?.el || (before?.nodeType === 1 ? before : null);
    list.insertBefore(handle.el, anchor && anchor.parentNode === list ? anchor : null);
    revealCreated([handle.el]);
    return handle;
  }
  function get(key) {
    return byKey.get(String(key)) || null;
  }
  function remove(target) {
    const handle = target && typeof target === "object" ? target : get(target);
    if (!handle || handle.removed) return false;
    handle.remove();
    return true;
  }
  function settle(handle, spec) {
    if (disposed || !handle || handle.removed) return null;
    if (hasKey(spec) && String(spec.key) !== handle.key) {
      const real = byKey.get(String(spec.key));
      if (real && real !== handle) {
        handle.remove();
        return real;
      }
      byKey.delete(handle.key);
      handle.el.dataset.key = String(spec.key);
      byKey.set(handle.key, handle);
    }
    handle.optimistic = false;
    handle.setState("");
    if (spec && typeof spec === "object") {
      const { state: ignored, ...content } = spec;
      void handle.set({ ...content, key: handle.key });
      handle.sig = spec.sig;
    }
    return handle;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    run.abort();
    for (const reveal of reveals.splice(0)) reveal.cancel();
    byKey.clear();
    list.remove();
  }
  const api = {
    el: list,
    get size() { return byKey.size; },
    set,
    add,
    get,
    remove,
    settle,
    dispose,
  };
  Object.defineProperty(api, "onError", { get: () => owner.onError, set: handler => { owner.onError = typeof handler === "function" ? handler : null; } });
  return api;
}

function entry(list, spec = {}) {
  if (list && typeof list.add === "function" && list.el) return list.add(spec);
  const doc = list.ownerDocument;
  prepare(doc);
  const handle = buildEntry(doc, spec, null);
  list.appendChild(handle.el);
  return handle;
}

function editorOwner(component) {
  const { Component } = require("obsidian");
  if (component && typeof component.addChild === "function" && typeof Component === "function") {
    const child = new Component();
    component.addChild(child);
    return { component: child, release: () => component.removeChild(child) };
  }
  if (component && typeof component.addChild === "function") return { component, release: () => {} };
  if (typeof Component !== "function") throw new Error("Missing component context for the composer.");
  const own = new Component();
  own.load();
  return { component: own, release: () => own.unload() };
}

function timedOut(error) {
  return Boolean(error) && error.code === require("./load-state").LOAD_TIMEOUT_CODE;
}

function failureMessage(error) {
  if (timedOut(error)) return t("No answer yet. It may still arrive; check before you retry.");
  const text = typeof error?.message === "string" ? error.message.trim() : "";
  return text || t("Could not be sent.");
}

function draftStore(app, draftKey, win) {
  if (typeof draftKey !== "string" || !draftKey) return null;
  if (typeof app?.loadLocalStorage !== "function" || typeof app?.saveLocalStorage !== "function") return null;
  const key = `${COMPOSER_DRAFT_STORAGE_PREFIX}${draftKey}`;
  return {
    read() {
      try {
        const stored = app.loadLocalStorage(key);
        return typeof stored?.text === "string" ? stored.text : "";
      } catch (error) {
        reportUncaught(win, error, COMPOSER_DRAFT_FAILED_EVENT);
        return "";
      }
    },
    write(text) {
      try {
        app.saveLocalStorage(key, text ? { text, at: Date.now() } : null);
      } catch (error) {
        reportUncaught(win, error, COMPOSER_DRAFT_FAILED_EVENT);
      }
    },
  };
}

const joinedDraft = (restored, current) => (current.trim() ? `${restored}\n\n${current}` : restored);

function composer(parent, options = {}) {
  const doc = parent.ownerDocument;
  const win = doc.defaultView;
  prepare(doc);
  const {
    app, component, placeholder = "", value = "", field = "body", sourcePath = "", minHeight, maxHeight, autofocus = false,
    submit = {}, more = [], moreLabel = "", lead, note, draftKey = "",
    timeline: thread = null, pendingEntry = null, confirm = null, onSubmit, onCancel, deadlineMs,
  } = options;
  const drafts = draftStore(app || win?.app, draftKey, win);
  const storedDraft = drafts ? drafts.read() : "";
  const primary = { label: submit.label || t("Send"), action: submit.action || "submit", needsText: submit.needsText !== false };
  const extras = (Array.isArray(more) ? more : []).filter(item => item && item.action && item.action !== primary.action);
  const root = el(parent, "div", "orbit-ui-composer");
  const owner = editorOwner(component);
  let disposed = false, inFlight = false, menu = null, status = null, savedDraft = storedDraft.trim() ? storedDraft : "", cancelDraftSave = null;
  const editor = createLiveEditor(app, root, {
    component: owner.component, value: storedDraft.trim() ? storedDraft : value, placeholder, sourcePath, minHeight, maxHeight, autofocus,
    onChange: () => refresh(),
    onSubmit: () => { void submitAction(primary.action); },
  });
  editor.el.classList.add("orbit-ui-composer-editor");
  editor.el.dataset.field = field;
  if (editor.input && editor.input !== editor.el) editor.input.dataset.field = field;
  const foot = el(root, "div", "orbit-ui-composer-foot");
  if (lead) appendContent(el(foot, "span", "orbit-ui-composer-lead"), lead);
  if (note) appendContent(el(foot, "span", "orbit-ui-composer-note"), note);
  el(foot, "span", "orbit-ui-composer-spacer");
  const cancel = button(foot, { label: t("Cancel"), variant: "quiet", onClick: () => cancelDraft() });
  cancel.dataset.action = "cancel";
  const group = el(foot, "div", "orbit-ui-btn-group");
  const send = button(group, { label: primary.label, variant: "primary", kbd: SUBMIT_SHORTCUT, onClick: () => { void submitAction(primary.action); } });
  send.dataset.action = primary.action;
  let moreButton = null;
  if (extras.length) {
    moreButton = button(group, { label: moreLabel, trailingIcon: "chevron-down", tooltip: moreLabel ? undefined : t("More actions"), onClick: () => toggleMenu() });
    moreButton.dataset.action = "more";
    moreButton.setAttribute("aria-haspopup", "menu");
    moreButton.setAttribute("aria-expanded", "false");
  }

  const textOf = () => String(editor.getValue() ?? "");
  const needsText = spec => spec.needsText !== false;
  function saveDraftNow() {
    cancelDraftSave?.();
    cancelDraftSave = null;
    if (!drafts) return;
    const text = textOf();
    const kept = text.trim() ? text : "";
    if (kept === savedDraft) return;
    savedDraft = kept;
    drafts.write(kept);
  }
  function scheduleDraftSave() {
    if (!drafts || cancelDraftSave) return;
    cancelDraftSave = whenIdle(win, () => {
      cancelDraftSave = null;
      if (!disposed) saveDraftNow();
    }, COMPOSER_DRAFT_SAVE_MS);
  }
  function refresh() {
    if (disposed) return;
    const empty = !textOf().trim();
    cancel.hidden = empty;
    if (!inFlight) send.setAttribute("aria-disabled", String(needsText(primary) && empty));
    scheduleDraftSave();
  }
  function focus() {
    if (!disposed) editor.focus();
  }
  function setText(text) {
    if (disposed) return;
    editor.setValue(String(text ?? ""));
    refresh();
  }
  function undoDiscard(text) {
    if (!disposed) {
      setText(joinedDraft(text, textOf()));
      saveDraftNow();
      focus();
      return;
    }
    if (!drafts) return;
    const stored = drafts.read();
    drafts.write(joinedDraft(text, stored));
  }
  function cancelDraft() {
    const discarded = textOf();
    setText("");
    saveDraftNow();
    status?.clear();
    onCancel?.();
    focus();
    if (!discarded.trim()) return;
    require("./overlay").toast(doc, { text: t("Draft discarded."), action: { label: t("Undo"), onClick: () => undoDiscard(discarded) } });
  }
  function closeMenu() {
    const open = menu;
    menu = null;
    open?.close?.("close");
  }
  function toggleMenu() {
    if (disposed) return;
    const { floating } = require("./floating");
    const empty = !textOf().trim();
    const opened = floating(moreButton, (panel, close) => {
      for (const item of extras) {
        const row = popRow(panel, { label: item.label || item.action, icon: item.icon, onClick: () => { close("choose"); void submitAction(item.action); } });
        row.classList.add("orbit-ui-composer-action");
        row.setAttribute("role", "menuitem");
        row.dataset.action = item.action;
        row.disabled = needsText(item) && empty;
      }
    }, { kind: "menu", label: moreLabel || t("More actions"), placement: "bottom-end", app, onClose: () => { if (menu === opened) menu = null; } });
    menu = opened?.el?.isConnected ? opened : null;
  }
  function showError(message) {
    status ||= require("./loading").statusLine(root);
    status.set(message, { tone: "error" });
  }
  function restore(handle, text) {
    if (disposed) return;
    const current = textOf();
    setText(current.trim() ? `${text}\n\n${current}` : text);
    thread?.remove(handle);
    focus();
  }
  async function submitAction(action, { retryOf = null, text: given } = {}) {
    if ((disposed && !retryOf) || inFlight) return false;
    const spec = action === primary.action ? primary : extras.find(item => item.action === action);
    if (!spec) return false;
    const text = given ?? textOf();
    if (needsText(spec) && !text.trim()) {
      if (!retryOf) focus();
      return false;
    }
    const control = spec === primary || !moreButton ? send : moreButton;
    inFlight = true;
    try {
      if (typeof confirm === "function" && !(await Promise.resolve().then(() => confirm(action, text, control)).catch(() => false))) return false;
      let pending = retryOf;
      if (pending) pending.setState("pending");
      else if (thread && typeof pendingEntry === "function") {
        pending = thread.add({ ...pendingEntry(action, text), state: "pending" });
        setText("");
        focus();
      } else editor.disabled = true;
      status?.clear();
      let write = null;
      const { runBusy } = require("./loading");
      try {
        const result = await runBusy(control, ({ signal }) => (write = Promise.resolve().then(() => onSubmit?.(action, text, { signal }))), Number.isFinite(deadlineMs) ? { deadlineMs } : {});
        if (pending) thread?.settle(pending, result && typeof result === "object" ? result : undefined);
        else if (!disposed) {
          editor.disabled = false;
          setText("");
        }
        return true;
      } catch (error) {
        if (pending && !pending.removed) {
          pending.setState("failed", {
            message: failureMessage(error),
            retry: handle => submitAction(action, { retryOf: handle, text }),
            edit: handle => restore(handle, text),
          });
          if (timedOut(error) && write) {
            write.then(late => { if (pending.state === "failed" && !pending.removed) thread?.settle(pending, late && typeof late === "object" ? late : undefined); }, () => {});
          }
        } else if (!pending && !disposed) {
          editor.disabled = false;
          showError(failureMessage(error));
        }
        return false;
      }
    } finally {
      inFlight = false;
      refresh();
    }
  }
  function dispose() {
    if (disposed) return;
    saveDraftNow();
    disposed = true;
    closeMenu();
    status?.clear();
    try { editor.destroy(); } finally { owner.release(); }
    root.remove();
  }
  refresh();
  return {
    el: root,
    editor,
    get value() { return textOf(); },
    set: setText,
    clear: () => setText(""),
    focus,
    submit: action => submitAction(action ?? primary.action),
    dispose,
  };
}

module.exports = {
  timeline,
  entry,
  composer,
  TIMELINE_FIRST_PAINT_ENTRIES,
  TIMELINE_REVEALS_KEPT,
  COMPOSER_DRAFT_STORAGE_PREFIX,
  COMPOSER_DRAFT_SAVE_MS,
  COMPOSER_DRAFT_FAILED_EVENT,
};
