"use strict";
const obsidian = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const { el, button, popRow } = require("./ui-kit");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("./live-editor");
const { renderSafeMarkdown } = require("../markdown/safe-markdown");
const { reportUncaught, whenIdle } = require("../runtime/frame");
const { readableError } = require("../runtime/error-text");

const FIRST_PAINT = 24;
const REVEALS_KEPT = 8;
const DRAFT_PREFIX = "orbit-ui-draft:";
const COMPOSER_DRAFT_SAVE_MS = 1000;
const COMPOSER_DRAFT_FAILED_EVENT = "composer.draft-failed";
const COMPOSER_SEND_FAILED_EVENT = "composer.send-failed";
const ENTRY_STATES = new Set(["", "pending", "failed"]);

function prepare(doc) {
  registerCatalogs([() => require("../locales/shared/timeline")]);
  const rt = require("./kit-styles-runtime");
  if (!rt.KIT_LAYER_SOURCES.timeline.length) {
    rt.registerKitLayer("timeline", [() => require("../styles/timeline.css")]);
  }
  rt.ensureKitStyles(doc, "timeline");
}

const hasKey = s => Boolean(s) && s.key !== undefined && s.key !== null && s.key !== "";
const joinedDraft = (restored, cur) => (cur.trim() ? `${restored}\n\n${cur}` : restored);
const timedOut = err => Boolean(err) && err.code === require("./load-state").LOAD_TIMEOUT_CODE;
function failureMessage(err, win) {
  if (timedOut(err)) return t("No answer yet. It may still arrive; check before you retry.");
  return readableError(err, cause => reportUncaught(win, cause, COMPOSER_SEND_FAILED_EVENT)) || t("Could not be sent.");
}

function appendContent(target, val) {
  if (val === undefined || val === null || val === false || val === "") return;
  if (typeof val === "function") { val(target); return; }
  if (Array.isArray(val)) { for (const x of val) appendContent(target, x); return; }
  if (typeof val === "object" && val.nodeType) { target.appendChild(val); return; }
  target.appendChild(target.ownerDocument.createTextNode(String(val)));
}

function appendMeta(target, val) {
  for (const x of Array.isArray(val) ? val : [val]) {
    if (x === undefined || x === null || x === false || x === "") continue;
    if (typeof x === "object" && x.nodeType) target.appendChild(x);
    else if (typeof x === "function") x(el(target, "span"));
    else el(target, "span", "", String(x));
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
  let current = {}, state = "", serial = 0, removed = false, editBtn = null, mdChild = null;

  const dropMd = () => {
    if (!mdChild) return;
    const prev = mdChild; mdChild = null;
    try { prev.parent ? prev.parent.removeChild(prev.child) : prev.child.unload?.(); } catch {}
  };
  function drawBody(next) {
    const id = ++serial;
    dropMd();
    body.replaceChildren();
    if (next.markdown && typeof next.markdown === "object") {
      const { text = "", app = null, sourcePath = "", component = null } = next.markdown;
      const scratch = doc.createElement("div");
      body.hidden = !String(text).trim();
      let mdComp = component;
      if (typeof obsidian.Component === "function") {
        const child = new obsidian.Component();
        if (typeof component?.addChild === "function") { component.addChild(child); mdChild = { parent: component, child }; }
        else { child.load?.(); mdChild = { parent: null, child }; }
        mdComp = child;
      }
      return Promise.resolve()
        .then(() => renderSafeMarkdown(app, String(text), scratch, sourcePath, mdComp, { ensureStyles: require("./kit-styles-runtime").ensureKitStyles }))
        .then(() => { if (id === serial && !removed) body.replaceChildren(...scratch.childNodes); })
        .catch(err => {
          if (id !== serial || removed) return;
          body.replaceChildren();
          appendContent(el(body, "p", "orbit-ui-entry-text"), String(text));
          if (typeof owner?.onError === "function") owner.onError(err);
          else reportUncaught(doc.defaultView, err);
        });
    }
    if (typeof next.body === "string") appendContent(el(body, "p", "orbit-ui-entry-text"), next.body);
    else appendContent(body, next.body);
    body.hidden = !body.childNodes.length && typeof next.body !== "function";
    return Promise.resolve();
  }
  const handle = {
    el: item,
    get key() { return item.dataset.key || ""; },
    get state() { return state; },
    get removed() { return removed; },
    sig: undefined, optimistic: false,
    set(next = {}) {
      current = { ...next, edit: next.edit ?? current.edit, retry: next.retry ?? current.retry, message: next.message ?? current.message };
      if (hasKey(next)) item.dataset.key = String(next.key);
      item.classList.toggle("is-event", Boolean(next.event));
      lead.replaceChildren(); appendContent(lead, next.lead);
      name.replaceChildren(); appendContent(name, next.head);
      meta.replaceChildren(); appendMeta(meta, next.meta); meta.hidden = !meta.childNodes.length;
      bar.el.replaceChildren(); bar.buttons.clear();
      for (const a of Array.isArray(next.actions) ? next.actions : []) {
        if (a?.icon) bar.add({ icon: a.icon, label: a.label || "", action: a.action || "", onClick: e => a.onClick?.(e, handle) });
      }
      bar.el.hidden = !bar.el.childNodes.length;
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
      editBtn?.remove(); editBtn = null;
      if (!state) { loading.clearMark(item); delete item.dataset.state; return handle; }
      item.dataset.state = state;
      if (state === "pending") { loading.markPending(item); return handle; }
      loading.markFailed(item, { retry: current.retry ? () => current.retry(handle) : undefined, message: current.message || t("Could not be sent.") });
      if (current.edit) {
        const place = item.querySelector(":scope > .orbit-ui-mark-failed") || actions;
        editBtn = button(place, { label: t("Edit"), icon: "pencil", variant: "quiet", size: "small", onClick: () => current.edit?.(handle) });
        editBtn.dataset.action = "edit";
      }
      return handle;
    },
    remove() {
      if (removed) return;
      removed = true; serial++; dropMd(); item.remove(); owner?.forget?.(handle);
    },
  };
  handle.set(spec);
  return handle;
}

function timeline(parent, { label = "", firstPaint = FIRST_PAINT, budgetMs } = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  prepare(doc);
  const list = el(parent, "ol", "orbit-ui-timeline");
  if (label) list.setAttribute("aria-label", label);
  const byKey = new Map(), reveals = [];
  let run = new AbortController(), pendingSeq = 0, disposed = false;
  const owner = { forget(h) { if (byKey.get(h.key) === h) byKey.delete(h.key); }, onError: null };
  const survives = h => h.optimistic || h.state === "pending" || h.state === "failed";

  function create(spec) {
    const h = buildEntry(doc, spec, owner);
    h.sig = spec.sig;
    if (h.key) byKey.set(h.key, h);
    return h;
  }
  function revealCreated(nodes) {
    if (!nodes.length || disposed) return;
    reveals.push(require("./loading").reveal(nodes));
    while (reveals.length > REVEALS_KEPT) reveals.shift().cancel();
  }
  function set(items = [], { signal } = {}) {
    if (disposed) return Promise.resolve({ done: false, completed: 0 });
    run.abort(); run = new AbortController();
    const own = run.signal;
    if (signal?.aborted) run.abort();
    else if (signal) {
      const fwd = () => run.abort();
      signal.addEventListener("abort", fwd, { once: true });
      own.addEventListener("abort", () => signal.removeEventListener("abort", fwd), { once: true });
    }
    const wanted = new Set(), specs = [];
    for (const s of Array.isArray(items) ? items : []) {
      if (!hasKey(s) || wanted.has(String(s.key))) continue;
      wanted.add(String(s.key)); specs.push(s);
    }
    const firstFill = !byKey.size;
    for (const h of [...byKey.values()]) if (!wanted.has(h.key) && !survives(h)) h.remove();
    let prev = null;
    const created = [];
    const step = s => {
      const known = byKey.get(String(s.key));
      let h = known, fresh = false;
      if (!h) { h = create(s); fresh = true; }
      else if (h.sig === undefined || s.sig === undefined || h.sig !== s.sig) { void h.set(s); h.sig = s.sig; }
      const expected = prev ? prev.el.nextSibling : list.firstChild;
      if (expected !== h.el) list.insertBefore(h.el, expected);
      prev = h;
      if (fresh && !firstFill) created.push(h.el);
    };
    const sync = Math.max(0, Math.min(specs.length, Number.isFinite(firstPaint) ? firstPaint : FIRST_PAINT));
    for (let i = 0; i < sync; i++) step(specs[i]);
    revealCreated(created.splice(0));
    if (sync >= specs.length || own.aborted) return Promise.resolve({ done: !own.aborted, completed: sync });
    const { frameScheduler, sliceWork } = require("../runtime/frame");
    const opts = { win, signal: own, ...(Number.isFinite(budgetMs) ? { budgetMs } : {}) };
    return frameScheduler(win).task(() => sliceWork(specs.slice(sync), step, opts), { signal: own }).then(res => {
      if (!own.aborted) revealCreated(created.splice(0));
      return { done: Boolean(res?.done) && !own.aborted, completed: sync + (Number(res?.completed) || 0) };
    });
  }
  function add(spec = {}, { before = null } = {}) {
    if (disposed) return null;
    const ex = hasKey(spec) ? byKey.get(String(spec.key)) : null;
    if (ex) { void ex.set(spec); ex.sig = spec.sig; return ex; }
    const h = create(hasKey(spec) ? spec : { ...spec, key: `pending:${++pendingSeq}` });
    h.optimistic = !hasKey(spec);
    const anchor = before?.el || (before?.nodeType === 1 ? before : null);
    list.insertBefore(h.el, anchor?.parentNode === list ? anchor : null);
    revealCreated([h.el]);
    return h;
  }
  const get = key => byKey.get(String(key)) || null;
  function remove(target) {
    const h = target && typeof target === "object" ? target : get(target);
    if (!h || h.removed) return false;
    h.remove(); return true;
  }
  function settle(h, spec) {
    if (disposed || !h || h.removed) return null;
    if (hasKey(spec) && String(spec.key) !== h.key) {
      const real = byKey.get(String(spec.key));
      if (real && real !== h) { h.remove(); return real; }
      byKey.delete(h.key); h.el.dataset.key = String(spec.key); byKey.set(h.key, h);
    }
    h.optimistic = false; h.setState("");
    if (spec && typeof spec === "object") {
      const { state: _s, ...content } = spec;
      void h.set({ ...content, key: h.key }); h.sig = spec.sig;
    }
    return h;
  }
  function dispose() {
    if (disposed) return;
    disposed = true; run.abort();
    for (const r of reveals.splice(0)) r.cancel();
    for (const h of [...byKey.values()]) h.remove();
    byKey.clear(); list.remove();
  }
  const api = { el: list, get size() { return byKey.size; }, set, add, get, remove, settle, dispose };
  Object.defineProperty(api, "onError", { get: () => owner.onError, set: fn => { owner.onError = typeof fn === "function" ? fn : null; } });
  return api;
}

function entry(list, spec = {}) {
  if (list && typeof list.add === "function" && list.el) return list.add(spec);
  const doc = list.ownerDocument;
  prepare(doc);
  const h = buildEntry(doc, spec, null);
  list.appendChild(h.el);
  return h;
}

function editorOwner(comp) {
  const { Component } = obsidian;
  if (comp && typeof comp.addChild === "function" && typeof Component === "function") {
    const child = new Component(); comp.addChild(child);
    return { component: child, release: () => comp.removeChild(child) };
  }
  if (comp && typeof comp.addChild === "function") return { component: comp, release: () => {} };
  if (typeof Component !== "function") throw new Error("Missing component context for the composer.");
  const own = new Component(); own.load();
  return { component: own, release: () => own.unload() };
}

function draftStore(app, draftKey, win) {
  if (typeof draftKey !== "string" || !draftKey || typeof app?.loadLocalStorage !== "function" || typeof app?.saveLocalStorage !== "function") return null;
  const key = `${DRAFT_PREFIX}${draftKey}`;
  return {
    read() { try { const s = app.loadLocalStorage(key); return typeof s?.text === "string" ? s.text : ""; } catch (e) { reportUncaught(win, e, COMPOSER_DRAFT_FAILED_EVENT); return ""; } },
    write(text) {
      try { app.saveLocalStorage(key, text ? { text, at: Date.now() } : null); return this.read() === text; }
      catch (e) { reportUncaught(win, e, COMPOSER_DRAFT_FAILED_EVENT); return false; }
    },
  };
}

const sends = new WeakMap();

function sendFor(app, draftKey) {
  let byKey;
  if (app && typeof app === "object" && typeof draftKey === "string" && draftKey) {
    byKey = sends.get(app);
    if (!byKey) sends.set(app, (byKey = new Map()));
  }
  const outgoing = byKey?.get(draftKey) || { text: null, slow: false, watchers: new Set() };
  byKey?.set(draftKey, outgoing);
  return {
    outgoing,
    tellAll(what, answer) {
      const current = byKey?.get(draftKey) || outgoing;
      for (const each of [...current.watchers]) each[what](answer);
    },
    forget() { if (outgoing.text === null && !outgoing.watchers.size && byKey?.get(draftKey) === outgoing) byKey.delete(draftKey); },
  };
}

function composer(parent, options = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  prepare(doc);
  const {
    app, component, placeholder = "", value = "", field = "body", sourcePath = "", minHeight, maxHeight, autofocus = false,
    submit = {}, more = [], moreLabel = "", lead, note, draftKey = "",
    timeline: thread = null, pendingEntry = null, confirm = null, onSubmit, onCancel, deadlineMs,
  } = options;
  const drafts = draftStore(app || win?.app, draftKey, win), { outgoing, tellAll, forget } = sendFor(app || win?.app, draftKey);
  const stored = drafts ? drafts.read() : "";
  const primary = { label: submit.label || t("Send"), action: submit.action || "submit", needsText: submit.needsText !== false };
  const extras = (Array.isArray(more) ? more : []).filter(x => x?.action && x.action !== primary.action);
  const root = el(parent, "div", "orbit-ui-composer"), owner = editorOwner(component);
  let disposed = false, inFlight = false, menu = null, status = null, savedDraft = stored.trim() ? stored : "", cancelSave = null, attempt = 0;
  const editor = createLiveEditor(app, root, {
    component: owner.component, value: stored.trim() ? stored : value, placeholder, sourcePath, minHeight, maxHeight, autofocus,
    onChange: () => refresh(), onSubmit: () => { void submitAction(primary.action); },
  });
  editor.el.classList.add("orbit-ui-composer-editor"); editor.el.dataset.field = field;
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
  let moreBtn = null;
  if (extras.length) {
    moreBtn = button(group, { label: moreLabel, trailingIcon: "chevron-down", tooltip: moreLabel ? undefined : t("More actions"), onClick: () => toggleMenu() });
    moreBtn.dataset.action = "more"; moreBtn.setAttribute("aria-haspopup", "menu"); moreBtn.setAttribute("aria-expanded", "false");
  }
  const textOf = () => String(editor.getValue() ?? "");
  const sending = () => outgoing.text !== null;
  const say = (text, tone = "info") => { (status ||= require("./loading").statusLine(root)).set(text, { tone }); };
  const needsText = s => s.needsText !== false;
  function shareDraft(text) {
    if (!drafts.write(text)) return;
    savedDraft = text;
    tellAll("saved", text);
  }
  function saveDraftNow() {
    cancelSave?.(); cancelSave = null;
    if (!drafts) return;
    const text = textOf(), kept = text.trim() ? text : "";
    if (kept === savedDraft) return;
    const current = drafts.read();
    if (!current || current === savedDraft || current === kept || (kept && current === outgoing.text)) { shareDraft(kept); return; }
    if (!kept) { savedDraft = ""; return; }
    const combined = joinedDraft(current, kept);
    savedDraft = current;
    editor.setValue(combined);
    shareDraft(combined);
    require("./overlay").toast(doc, { text: t("You edited this draft in two panels, so both versions are here for you to check before sending.") });
  }
  function refresh() {
    if (disposed) return;
    const empty = !textOf().trim();
    cancel.hidden = empty || sending();
    if (!inFlight) send.setAttribute("aria-disabled", String(sending() || (needsText(primary) && empty)));
    if (drafts && !cancelSave) cancelSave = whenIdle(win, () => { cancelSave = null; if (!disposed && !editor.composing) saveDraftNow(); }, COMPOSER_DRAFT_SAVE_MS);
  }
  const focus = () => { if (!disposed) editor.focus(); };
  const setText = text => { if (!disposed) { editor.setValue(String(text ?? "")); refresh(); } };
  function undoDiscard(text) {
    if (!disposed) { setText(joinedDraft(text, textOf())); saveDraftNow(); focus(); return; }
    if (drafts) shareDraft(joinedDraft(text, drafts.read()));
  }
  function cancelDraft() {
    const discarded = textOf();
    setText(""); saveDraftNow(); status?.clear(); onCancel?.(); focus();
    if (discarded.trim()) require("./overlay").toast(doc, { text: t("Draft discarded."), action: { label: t("Undo"), onClick: () => undoDiscard(discarded) } });
  }
  const closeMenu = (reason = "close") => { const m = menu; menu = null; m?.close?.(reason); };
  function toggleMenu() {
    if (disposed) return;
    const empty = !textOf().trim();
    const opened = require("./floating").floating(moreBtn, (panel, close) => {
      for (const x of extras) {
        const row = popRow(panel, { label: x.label || x.action, icon: x.icon, onClick: () => { close("choose"); void submitAction(x.action); } });
        row.classList.add("orbit-ui-composer-action"); row.setAttribute("role", "menuitem"); row.dataset.action = x.action;
        row.disabled = needsText(x) && empty;
      }
    }, { kind: "menu", label: moreLabel || t("More actions"), placement: "bottom-end", app, onClose: () => { if (menu === opened) menu = null; } });
    menu = opened?.el?.isConnected ? opened : null;
  }
  const watcher = {
    saved(text) {
      const local = textOf();
      if (local === text) { savedDraft = text; return; }
      if (sending() || editor.hasFocus() || editor.composing || local !== savedDraft) return;
      savedDraft = text;
      setText(text);
    },
    changed() {
      editor.disabled = sending() && !outgoing.slow;
      if (sending() && outgoing.slow) say(t("Still sending. Your text stays here until the answer arrives."));
      refresh();
    },
    answered({ sent, text, message }) {
      const left = textOf();
      editor.disabled = false;
      status?.clear();
      if (message) say(message, "error");
      else if (sent && left === text) { savedDraft = ""; setText(""); }
      else if (sent && left.trim()) say(t("Sent. What you changed since then stays here."));
      if (sent) saveDraftNow();
      refresh();
    },
  };
  function finishSend(answer) {
    if (answer.sent && drafts?.read() === answer.text) drafts.write("");
    tellAll("answered", answer);
  }
  function saveDraft() {
    if (disposed || sending() || !drafts) return false;
    saveDraftNow();
    return drafts.read() === textOf();
  }
  async function sendText(action, text, ctrl) {
    saveDraftNow();
    if (textOf() !== text) return false;
    Object.assign(outgoing, { text, slow: false });
    status?.clear();
    tellAll("changed");
    const answer = { sent: false, text, message: "" };
    try {
      const limits = { ...(Number.isFinite(deadlineMs) ? { deadlineMs } : {}), onSlow: () => { outgoing.slow = true; tellAll("changed"); } };
      answer.sent = (await require("./loading").runBusy(ctrl, ({ signal }) => Promise.resolve().then(() => onSubmit?.(action, text, { signal })), limits)) !== false;
    } catch (err) { answer.message = failureMessage(err, win); }
    Object.assign(outgoing, { text: null, slow: false });
    finishSend(answer);
    forget();
    return answer.sent;
  }
  async function submitAction(action, { retryOf = null, text: given } = {}) {
    if ((disposed && !retryOf) || inFlight) return false;
    if (!retryOf && sending()) { watcher.changed(); return false; }
    const spec = action === primary.action ? primary : extras.find(x => x.action === action);
    if (!spec) return false;
    const text = given ?? textOf();
    if (needsText(spec) && !text.trim()) { if (!retryOf) focus(); return false; }
    const ctrl = spec === primary || !moreBtn ? send : moreBtn;
    const myAttempt = ++attempt;
    inFlight = true;
    try {
      if (typeof confirm === "function" && !(await Promise.resolve().then(() => confirm(action, text, ctrl)).catch(() => false))) return false;
      if (given === undefined && !disposed && textOf() !== text) { say(t("The text changed while you were confirming, so it was not sent. Check it and send it again."), "warning"); return false; }
      if (!retryOf && !(thread && typeof pendingEntry === "function")) return await sendText(action, text, ctrl);
      let pending = retryOf;
      if (pending) { pending._attempt = myAttempt; pending.setState("pending"); }
      else { pending = thread.add({ ...pendingEntry(action, text), state: "pending" }); pending._attempt = myAttempt; setText(""); focus(); }
      status?.clear();
      let write = null;
      try {
        const res = await require("./loading").runBusy(ctrl, ({ signal }) => (write = Promise.resolve().then(() => onSubmit?.(action, text, { signal }))), Number.isFinite(deadlineMs) ? { deadlineMs } : {});
        if (pending._attempt === myAttempt) thread?.settle(pending, res && typeof res === "object" ? res : undefined);
        return true;
      } catch (err) {
        if (!pending.removed && pending._attempt === myAttempt) {
          pending.setState("failed", {
            message: failureMessage(err, win),
            retry: h => submitAction(action, { retryOf: h, text }),
            edit: h => { if (!disposed) { setText(joinedDraft(text, textOf())); thread?.remove(h); focus(); } },
          });
          if (timedOut(err) && write) {
            write.then(late => { if (pending._attempt === myAttempt && pending.state === "failed" && !pending.removed) thread?.settle(pending, late && typeof late === "object" ? late : undefined); }, () => {});
          }
        }
        return false;
      }
    } finally { inFlight = false; refresh(); }
  }
  function dispose() {
    if (disposed) return;
    saveDraftNow(); disposed = true; closeMenu("quiet"); status?.clear();
    if (drafts) editor.input.removeEventListener("compositionend", refresh);
    outgoing.watchers.delete(watcher); forget();
    try { editor.destroy(); } finally { owner.release(); }
    root.remove();
  }
  if (drafts) editor.input.addEventListener("compositionend", refresh);
  outgoing.watchers.add(watcher);
  if (sending()) { outgoing.slow = true; watcher.changed(); } else refresh();
  return {
    el: root, editor, get value() { return textOf(); }, set: setText, clear: () => setText(""), focus, saveDraft,
    acknowledge(text) { if (!sending()) finishSend({ sent: true, text }); },
    submit: a => submitAction(a ?? primary.action), dispose,
  };
}

module.exports = { timeline, entry, composer, COMPOSER_DRAFT_SAVE_MS, COMPOSER_DRAFT_FAILED_EVENT };
