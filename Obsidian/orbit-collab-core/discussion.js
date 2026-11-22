"use strict";

const { Component, setIcon, Menu, Scope } = require("obsidian");
const { liveMarkdown } = require("./comment-render");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("./live-editor");
const { moveNode, reveal } = require("./comment-panel");
const { flashElement } = require("./reveal");
const { recentDeletion, topicState, adminAccess, adminsOf } = require("./comment-topics");
const { newId } = require("../orbit-core/runtime/ids");
const { canEdit } = require("./permissions");
const { commentTopic } = require("./comment-anchor");
const { personColor } = require("./person-style");
const { t, language, configureI18n, registerCatalogs } = require("../orbit-core/runtime/i18n");
const { boundDecision } = require("../orbit-core/collab/notification-links");
const { deleteButton } = require("./delete-button");
const kit = require("./ui-kit");
const catalogs = [require("./locales/board"), require("./locales/discussion"), require("./locales/comments"), require("./locales/store"), require("./locales/common")];
registerCatalogs(catalogs);

const TOPIC_KINDS = { task: "task", mention: "task", request: "task", decision: "decision", document: "document" };
const MAX_DEPTH = 2, REPLY_PEEK = 2;
const FOLD_STYLES = ["summary", "link", "none"];
const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
const revision = record => JSON.stringify(record?.heads || []);
const known = message => catalogs.some(catalog => Object.hasOwn(catalog, message));
const createdAt = record => String(record?.history?.[0]?.at || "");
const listings = new WeakMap();
function sharedListing(api) {
  let revision = null;
  try { revision = typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch { revision = null; }
  if (revision === null || revision === undefined) return null;
  const cached = listings.get(api);
  if (cached?.revision === revision) return cached;
  const byTopic = new Map(), reactionsOf = new Map();
  for (const record of api.list("comment") || []) {
    const topic = commentTopic(record.values), key = `${topic.kind}\0${topic.id}`;
    if (byTopic.has(key)) byTopic.get(key).push(record); else byTopic.set(key, [record]);
  }
  for (const record of api.list("reaction") || []) {
    const id = record.values?.commentId;
    if (reactionsOf.has(id)) reactionsOf.get(id).push(record); else reactionsOf.set(id, [record]);
  }
  const entry = { revision, byTopic, reactionsOf };
  listings.set(api, entry);
  return entry;
}
function threadSignature(api, list) {
  const shared = sharedListing(api), ids = new Set(list.map(record => record.id));
  const reactions = shared ? list.flatMap(record => shared.reactionsOf.get(record.id) || []) : (api?.list("reaction") || []).filter(record => ids.has(record.values?.commentId));
  return [list.map(record => [record.id, record.heads, Object.keys(record.conflicts || {})]), reactions.map(record => [record.id, record.heads])];
}
function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el);
  return el;
}
function named(el, label) { el.setAttribute("aria-label", label); return el; }
function relabel(button, text) { const label = button.querySelector(".orbit-ui-btn-label"); if (label) label.textContent = text; else button.textContent = text; }
function action(parent, icon, label, callback, className = "") {
  const el = node(parent, "button", `orbit-ui-icon-btn mod-small orbit-discussion-action ${className}`.trim());
  el.type = "button"; named(el, t(label)); setIcon(el, icon);
  if (callback) el.addEventListener("click", callback);
  return el;
}
function openMenu(button, entries) {
  if (typeof Menu !== "function") return null;
  const menu = new Menu();
  for (const entry of entries) {
    menu.addItem(item => {
      item.setTitle(t(entry.title));
      if (entry.icon) item.setIcon(entry.icon);
      if (entry.warning) item.setWarning?.(true);
      if (entry.disabled) item.setDisabled?.(true);
      item.onClick(() => { if (!entry.disabled) entry.action(); });
    });
  }
  const box = button.getBoundingClientRect?.();
  if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, button.ownerDocument);
  return menu;
}
function escapeScope(app, el) {
  const keymap = app?.keymap;
  if (typeof Scope !== "function" || typeof keymap?.pushScope !== "function") return () => {};
  let scope, pushed = false;
  try { scope = new Scope(app.scope); scope.register([], "Escape", () => true); } catch { return () => {}; }
  const pop = () => { if (!pushed) return; pushed = false; try { keymap.popScope(scope); } catch {} };
  el.addEventListener("focusin", () => { if (pushed) return; try { keymap.pushScope(scope); pushed = true; } catch {} });
  el.addEventListener("focusout", event => { if (!event.relatedTarget || !el.contains(event.relatedTarget)) pop(); });
  return pop;
}
let expiry = null;
function settleAt(app, until) {
  if (!Number.isFinite(until) || typeof app?.workspace?.trigger !== "function") return;
  if (expiry && expiry.app === app && expiry.until <= until) return;
  if (expiry) clearTimeout(expiry.timer);
  const timer = setTimeout(() => { if (expiry?.timer === timer) expiry = null; try { app.workspace.trigger("orbit-comments:changed"); } catch {} }, Math.max(0, until - Date.now()) + 80);
  timer?.unref?.();
  expiry = { app, until, timer };
}
function relativeTime(at, now = Date.now()) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((time - now) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, span]) => size >= span) || ["minute", 60];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); }
  catch { return new Date(time).toLocaleString(); }
}
function excerpt(text, limit = 140) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim().slice(0, limit);
}
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
const labelOf = (members, login) => members.find(member => member?.id === login)?.label || (login ? `@${login}` : t("Unknown"));
const hiddenOf = (api, id) => { try { return api?.hidden?.("comment", id) || null; } catch { return null; } };
const fallbackDrafts = new WeakMap();
function obsidianLanguage() {
  try {
    const saved = globalThis.localStorage?.getItem?.("language");
    if (saved) return String(saved).toLowerCase().startsWith("en") ? "en" : "zh-CN";
  } catch {}
  try {
    const { moment } = require("obsidian");
    const locale = typeof moment?.locale === "function" ? moment.locale() : "";
    if (locale) return String(locale).toLowerCase().startsWith("en") ? "en" : "zh-CN";
  } catch {}
  return "zh-CN";
}

function renderDiscussion(parent, options = {}) {
  const { app, owner, topicId, sourcePath = "", drafts, notify = () => {}, onToggle = null, initiallyOpen = false, showComposer = false, placeholder = "" } = options;
  const topicKind = TOPIC_KINDS[options.topicKind];
  if (!topicKind) throw new Error("Invalid discussion context.");
  const draftStore = drafts instanceof Map ? drafts : (fallbackDrafts.get(app) || (() => { const store = new Map(); if (app && typeof app === "object") fallbackDrafts.set(app, store); return store; })());
  configureI18n(() => app?.plugins?.plugins?.["orbit-identity"]?.settings?.language || obsidianLanguage());
  const peek = Number.isInteger(options.peek) && options.peek >= 0 ? options.peek : 1;
  const foldStyle = FOLD_STYLES.includes(options.foldStyle) ? options.foldStyle : "summary";
  const foldedByDefault = options.collapsed !== false;
  const key = `${topicKind}:${topicId}`;
  if (!draftStore.has(key)) draftStore.set(key, { text: "", open: false, parentId: "" });
  const draft = draftStore.get(key), doc = parent.ownerDocument, win = doc.defaultView;
  const component = new Component(); owner.addChild(component);
  let alive = true, busy = false, expanded = Boolean(draft.toggled ? draft.open : draft.open || initiallyOpen), actionError = "", rowError = null, count = 0;
  let commentsSignature = "", commentsOwner = null, editOwner = null, editEditor = null, editForm = null, editError = null, pendingRebuild = false;
  let renderedEditId = "", renderedParentId = "", renderedConfirmId = "", lastRenderedList = [];
  let focusWanted = false, lastEditor = null, watching = false, times = [], clamps = [], measureFrame = null, measurePending = false, refreshTimer = null;
  let lastShown = new Map(), confirmBox = null, releaseConfirm = () => {}, focusAfter = null;
  const rows = new Map(), articles = new Map(), undoButtons = new Map(), moreButtons = new Map();
  const provider = () => {
    const api = app.plugins?.plugins?.["orbit-identity"]?.api;
    return api?.version === 1 ? api : null;
  };
  const root = node(parent, "section", "orbit-discussion");
  const toggle = kit.button(root, { icon: "message-square", variant: "quiet", size: "small" });
  toggle.classList.add("orbit-discussion-toggle");
  const badge = node(toggle, "span", "orbit-ui-btn-label orbit-discussion-count");
  const body = node(root, "div", "orbit-discussion-body");
  const status = node(body, "p", "orbit-discussion-status"); status.setAttribute("role", "status");
  const fold = node(body, "button", "orbit-discussion-fold"); fold.type = "button"; fold.hidden = true;
  const thread = node(body, "div", "orbit-discussion-thread");
  const empty = node(body, "p", "orbit-discussion-empty", "No comments yet."); empty.hidden = true;
  const start = node(body, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-start"); start.type = "button";
  setIcon(node(start, "span", "orbit-discussion-start-icon"), "message-square-plus");
  const startLabel = node(start, "span", "");
  const closeAll = node(body, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-start orbit-discussion-close"); closeAll.type = "button"; closeAll.hidden = true;
  setIcon(node(closeAll, "span", "orbit-discussion-start-icon"), "check-circle-2");
  node(closeAll, "span", "", "Resolve discussion");
  closeAll.title = t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it.");
  const slot = node(body, "div", "orbit-discussion-compose-slot");
  const editorBox = node(slot, "div", "orbit-discussion-editor");
  const editorAvatar = node(editorBox, "div", "orbit-discussion-avatar");
  const editorMain = node(editorBox, "div", "orbit-discussion-editor-main");
  const context = node(editorMain, "div", "orbit-discussion-context");
  const contextText = node(context, "span", "");
  action(context, "x", "Cancel reply", () => { stopReply(); composer?.focus(); });
  const stale = node(editorMain, "div", "orbit-discussion-stale"); stale.setAttribute("role", "status");
  const staleText = node(stale, "span", "");
  const review = node(stale, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-review", "Review latest topic (keep draft)"); review.type = "button";
  const composerSlot = node(editorMain, "div", "orbit-discussion-composer");
  let composer = null;

  function release(child) { if (child) component.removeChild(child); }
  function renderPath() {
    try {
      const api = provider();
      return (topicKind === "document" ? api?.comments?.location?.(topicId)?.path : topicKind === "task" ? api?.get("task", topicId)?.source?.path : "") || sourcePath;
    } catch { return sourcePath; }
  }
  function markdown(text, target, renderOwner) { return liveMarkdown(app, renderOwner, target, renderPath).update(text); }
  const topicRevision = api => api?.comments?.revision(topicKind, topicId) || {};
  function ensureComposer() {
    if (composer || !alive) return composer;
    composer = createLiveEditor(app, composerSlot, {
      owner: component, value: draft.text || "", sourcePath: renderPath, placeholder: placeholder || t("Comment… (Markdown and math supported)"),
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => {
        if (!draft.text) { draft.actor = provider()?.getActor(); try { draft.topicRevision = topicRevision(provider()); } catch { draft.topicRevision = null; } }
        draft.text = text; updateComposer();
      },
      onSubmit: () => submit(),
      onEscape: () => cancelCompose(),
    });
    return composer;
  }
  let previewPath = renderPath();
  const footer = node(editorMain, "div", "orbit-discussion-submit");
  node(footer, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
  const cancel = node(footer, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-cancel", "Cancel"); cancel.type = "button";
  const post = node(footer, "button", "orbit-ui-btn mod-primary mod-small orbit-discussion-post", "Send"); post.type = "button";
  named(post, t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
  const error = node(editorMain, "p", "orbit-discussion-error"); error.setAttribute("role", "alert");

  function records(api) {
    const shared = sharedListing(api);
    if (shared) return structuredClone(shared.byTopic.get(`${topicKind}\0${topicId}`) || []);
    return (api?.list("comment") || []).filter(record => { const topic = commentTopic(record.values); return topic.kind === topicKind && topic.id === topicId; });
  }
  function isArchived(api) {
    try {
      const record = topicKind === "decision" ? api?.get("decision", topicId) : null;
      return Boolean(record?.archived || (record && boundDecision(app, record)));
    } catch { return false; }
  }
  function available(api) {
    if (topicKind === "document") return Boolean(api?.comments?.canWrite(topicKind, topicId));
    const target = api?.get(topicKind, topicId);
    const errors = typeof api?.errors === "function" ? api.errors() : [];
    return Boolean(canEdit(target, api?.getActor()) && !target?.archived && !(topicKind === "decision" && target && boundDecision(app, target)) && !errors.length && !(api.workspace?.diagnostics || []).length);
  }
  function healthyLifecycle(api) {
    if (!api || isArchived(api)) return false;
    const errors = typeof api.errors === "function" ? api.errors() : [];
    if (errors.length || (api.workspace?.diagnostics || []).length) return false;
    if (topicKind === "document" && typeof api.comments?.healthy === "function" && !api.comments.healthy()) return false;
    return true;
  }
  function canWriteLifecycle(api) {
    if (available(api)) return true;
    if (topicKind !== "document" || !healthyLifecycle(api)) return false;
    const rootRecord = api.get("comment", topicId);
    if (!rootRecord || conflicted(rootRecord)) return false;
    const actor = api.getActor?.();
    return Boolean(actor && (rootRecord.values?.owner === actor || adminAccess(api, actor).admin));
  }
  const resolvedTopic = api => topicKind === "document" && Boolean(api?.get("comment", topicId)?.values.resolved);
  function closeTargets(api) {
    if (topicKind === "document" || typeof api?.comments?.resolve !== "function" || typeof api?.comments?.add !== "function") return null;
    const actor = api.getActor?.(), list = records(api);
    if (!actor) return null;
    const state = topicState(topicKind, api.get(topicKind, topicId), list, { admins: adminsOf(api) });
    if (state.resolved || state.closedBy || !state.responsible.includes(actor)) return null;
    const open = state.roots.filter(root => !root.resolved), own = open.filter(root => root.owner === actor);
    if (!open.length || own.length === open.length) return null;
    const latest = list.filter(record => !record.values.deleted && !conflicted(record)).sort((a, b) => createdAt(a).localeCompare(createdAt(b))).at(-1);
    return { own, note: !(latest && !latest.values.parentId && own.some(root => root.id === latest.id)) };
  }
  function closeDiscussion() {
    void write(async live => {
      const targets = closeTargets(live);
      if (!targets) return;
      const revisionNow = () => { try { return topicRevision(live); } catch { return {}; } };
      for (const root of targets.own) await live.comments.resolve(root.id, true, { ...revisionNow(), expectedHeads: live.get("comment", root.id)?.heads || root.heads });
      if (!targets.note) return;
      const added = await live.comments.add({ topicKind, topicId, text: t("Marked this discussion as resolved."), ...revisionNow() });
      const written = added?.id ? live.get("comment", added.id) || added : null;
      if (written) await live.comments.resolve(written.id, true, { ...revisionNow(), expectedHeads: written.heads || [] });
    });
  }
  function staleState(api) {
    if (!(draft.text || "").trim() || !api) return "";
    if (Object.hasOwn(draft, "actor") && draft.actor !== api.getActor()) return "actor";
    let current;
    try { current = topicRevision(api); } catch { return ""; }
    if (!draft.topicRevision || JSON.stringify(draft.topicRevision) !== JSON.stringify(current)) return "topic";
    const target = draft.parentId && records(api).find(record => record.id === draft.parentId);
    return target && draft.parentHeads && revision(target) !== JSON.stringify(draft.parentHeads) ? "topic" : "";
  }
  async function write(callback, row = "", { topic = true, lifecycle = false } = {}) {
    if (busy || !alive) return false;
    actionError = ""; rowError = null; busy = true; refresh();
    try {
      const api = provider(), actor = api?.getActor();
      const canProceed = () => Boolean(api) && (topic ? (lifecycle ? canWriteLifecycle(api) : available(api)) : healthyLifecycle(api));
      if (!canProceed()) throw new Error("This topic is unavailable, conflicted or read-only. Your draft is kept.");
      await api.refresh();
      if (!alive || provider() !== api || api.getActor() !== actor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
      if (!canProceed()) throw new Error("This topic is unavailable, conflicted or read-only. Your draft is kept.");
      await callback(api, actor);
      commentsSignature = "";
      notify();
      return true;
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "";
      const text = known(message) ? t(message, failure?.values && typeof failure.values === "object" ? failure.values : {}) : t(row ? "The action failed. Refresh and try again." : "Could not save the comment. Your draft is kept. Review the topic and diagnostics before retrying.");
      if (row) rowError = { id: row, message: text }; else actionError = text;
      return false;
    } finally { busy = false; if (alive) refresh(); }
  }
  function submit() {
    if (!alive) return;
    updateComposer();
    if (post.disabled) return;
    void write(async api => {
      const text = draft.text || "", parentId = draft.parentId || "";
      if (!text.trim()) throw new Error("Enter a comment first.");
      if (Object.hasOwn(draft, "actor") && draft.actor !== api.getActor()) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
      if (parentId) {
        const parentRecord = records(api).find(record => record.id === parentId);
        if (!parentRecord || conflicted(parentRecord) || parentRecord.values.deleted) throw new Error("The reply target is unavailable or conflicted. Your draft is kept.");
      }
      if (api.comments) {
        const replyId = parentId || (topicKind === "document" ? topicId : "");
        await api.comments.add({ topicKind, topicId, parentId: replyId, text, ...draft.topicRevision,
          expectedParentHeads: draft.parentHeads || (topicKind === "document" ? draft.topicRevision?.expectedTopicHeads : undefined) });
      } else await api.mutate("comment", newId(), {
        taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "",
        parentId, text, deleted: false,
      });
      if (draft.text === text) { draft.text = ""; if (alive) composer?.setValue(""); }
      if (draft.parentId === parentId) { draft.parentId = ""; draft.parentHeads = undefined; }
      draft.compose = false; focusWanted = false; composer?.release?.();
      if (alive) setTimeout(() => { if (alive && !start.hidden && !body.hidden && (doc.activeElement === doc.body || !doc.activeElement)) start.focus?.({ preventScroll: true }); }, 0);
    });
  }
  post.addEventListener("click", submit);
  cancel.addEventListener("click", () => cancelCompose());
  review.addEventListener("click", () => {
    try {
      const api = provider();
      if (!available(api)) throw new Error();
      const parentRecord = draft.parentId && records(api).find(record => record.id === draft.parentId);
      if (draft.parentId && (!parentRecord || conflicted(parentRecord))) throw new Error();
      draft.topicRevision = topicRevision(api); draft.actor = api.getActor();
      draft.parentHeads = parentRecord ? [...parentRecord.heads] : undefined;
      actionError = "";
    } catch { actionError = t("This topic is unavailable, conflicted or read-only. Your draft is kept."); }
    refresh();
  });
  function startReply(record) {
    draft.parentId = record.id; draft.parentHeads = record.heads ? [...record.heads] : undefined;
    expanded = true; draft.open = true; actionError = "";
    refresh(); ensureComposer()?.layout(); composer?.focus();
  }
  function stopReply() { draft.parentId = ""; draft.parentHeads = undefined; refresh(); }
  function cancelCompose() {
    if (showComposer && !draft.parentId) { setOpen(false); if (toggle.isConnected !== false && !toggle.hidden) toggle.focus?.({ preventScroll: true }); return; }
    draft.compose = false; draft.parentId = ""; draft.parentHeads = undefined; actionError = ""; focusWanted = false;
    composer?.release?.();
    refresh();
    if (!start.hidden) start.focus?.({ preventScroll: true });
  }
  function openComposer() { draft.compose = true; expanded = true; draft.open = true; refresh(); ensureComposer()?.layout(); composer?.focus(); }
  function placeComposer() {
    const target = (draft.parentId && rows.get(draft.parentId)) || slot;
    if (editorBox.parentNode === target) return;
    const focused = Boolean(composer?.hasFocus());
    moveNode(target, editorBox);
    if (focused && !composer.hasFocus()) composer.focus();
  }
  function editingInThread(list = lastRenderedList, writable = null) {
    if ((draft.confirm?.id || "") !== renderedConfirmId || (draft.editId || "") !== renderedEditId || (draft.parentId || "") !== renderedParentId) return false;
    if (writable === false) return false;
    const active = doc.activeElement;
    const parentTarget = draft.parentId && renderedParentId === draft.parentId
      && list.some(record => record.id === draft.parentId && !record.values.deleted && !conflicted(record));
    const replying = Boolean(parentTarget && thread.contains(editorBox)
      && (editorBox.contains(active) || composer?.hasFocus() || composer?.composing || (draft.text || "").trim()));
    const editTarget = draft.editId && renderedEditId === draft.editId
      && list.some(record => record.id === draft.editId && !record.values.deleted);
    const editing = Boolean(editTarget && editEditor && editForm?.isConnected
      && (editForm.contains(active) || editEditor.hasFocus() || editEditor.composing || draft.editId === renderedEditId));
    const confirming = Boolean(draft.confirm && confirmBox?.contains(active));
    return Boolean(replying || editing || confirming);
  }

  function editComment(row, record, api) {
    const form = editForm = node(row, "div", "orbit-discussion-edit");
    release(editOwner); editOwner = new Component(); component.addChild(editOwner);
    const conflictFields = Object.keys(record.conflicts || {});
    const supported = conflictFields.every(field => ["text", "deleted"].includes(field));
    const cancelEdit = () => {
      if (draft.editDrafts) delete draft.editDrafts[record.id];
      draft.editId = ""; draft.editText = ""; draft.editOriginal = ""; commentsSignature = ""; actionError = ""; refresh();
    };
    const save = () => { if (saveButton.disabled) return; void write(async (live, actor) => {
      const current = live.get("comment", record.id);
      if (!current || current.values.owner !== actor) throw new Error("Only the comment owner can edit it.");
      if (revision(current) !== draft.editHeads) throw new Error("Comment changed. Keep your draft and reopen editing to review the latest version.");
      if (!supported || (conflictFields.length && !draft.resolve)) throw new Error("Confirm every comment conflict before saving.");
      const saved = draft.editText;
      if (!saved?.trim()) throw new Error("Enter comment text.");
      if (draft.editActor && actor !== draft.editActor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
      const editOptions = { ...draft.editContext, expectedHeads: current.heads, resolve: conflictFields.length > 0 };
      if (live.comments) await live.comments.edit(current.id, { text: saved, deleted: false }, editOptions);
      else await live.mutate("comment", current.id, { text: saved, deleted: false }, editOptions);
      if (draft.editText === saved) {
        if (draft.editDrafts) delete draft.editDrafts[record.id];
        draft.editId = ""; draft.editText = ""; draft.editOriginal = "";
      }
    }); };
    editEditor = createLiveEditor(app, form, {
      owner: editOwner, value: draft.editText || "", sourcePath: renderPath,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => {
        draft.editText = text;
        if (!draft.editDrafts) draft.editDrafts = {};
        if (text !== (draft.editOriginal ?? "")) draft.editDrafts[record.id] = text;
        else delete draft.editDrafts[record.id];
      },
      onSubmit: save, onEscape: cancelEdit,
    });
    if (conflictFields.length) {
      node(form, "p", "orbit-discussion-note", "Review every version, then explicitly resolve with your text. History is retained.");
      for (const candidate of record.conflicts.text || []) void markdown(candidate.value, node(form, "div", "orbit-discussion-version orbit-ui-markdown"), commentsOwner);
      const label = node(form, "label", "orbit-discussion-note");
      const confirm = node(label, "input", ""); confirm.type = "checkbox"; confirm.checked = Boolean(draft.resolve);
      node(label, "span", "", "Resolve all comment conflicts with my text");
      confirm.addEventListener("change", () => { draft.resolve = confirm.checked; });
    }
    const buttons = node(form, "div", "orbit-discussion-submit");
    const cancelButton = node(buttons, "button", "orbit-ui-btn mod-quiet mod-small", "Cancel"); cancelButton.type = "button"; cancelButton.addEventListener("click", cancelEdit);
    const saveButton = node(buttons, "button", "orbit-ui-btn mod-primary mod-small", "Save comment"); saveButton.type = "button";
    saveButton.disabled = busy || !available(api) || !supported || record.values.owner !== api.getActor();
    saveButton.addEventListener("click", save);
    editError = node(form, "p", "orbit-discussion-error"); editError.setAttribute("role", "alert");
  }

  function reactions(main, tools, row, record, api, topicHeads) {
    const summary = api.comments.reactions(record.id);
    const actor = api.getActor(), own = api.get("reaction", `${record.id}--${actor}`);
    const disabled = busy || !available(api) || conflicted(own);
    const pills = node(main, "div", "orbit-discussion-reactions");
    const react = value => () => { void write(async live => {
      if (live.getActor() !== actor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
      await live.comments.react(record.id, summary.own === value ? "neutral" : value, { ...topicHeads, expectedCommentHeads: record.heads, expectedHeads: own?.heads || [] });
    }, record.id); };
    for (const [value, icon, label] of [["like", "thumbs-up", "Like"], ["dislike", "thumbs-down", "Dislike"]]) {
      if (tools) {
        const quick = action(tools, icon, label, react(value), "orbit-comment-reaction");
        quick.setAttribute("aria-pressed", String(summary.own === value)); quick.disabled = disabled;
      }
      if (!summary[value]) continue;
      const pill = kit.button(pills, { icon, label: String(summary[value]), size: "small", tooltip: `${t(label)} · ${summary[value]}`, pressed: summary.own === value, disabled, onClick: react(value) });
      pill.classList.add("orbit-discussion-reaction"); pill.classList.toggle("is-own", summary.own === value);
    }
    if (!pills.children.length) pills.remove();
    if (!conflicted(own) || !tools) return;
    const conflict = node(row, "div", "orbit-discussion-note");
    node(conflict, "span", "", "Your reaction conflicts. Review it before replacing or withdrawing it.");
    for (const version of own.conflicts.value || []) node(conflict, "span", "", `${t(version.value === "like" ? "Like" : version.value === "dislike" ? "Dislike" : "Withdraw reaction")} · ${version.at || ""}`);
    for (const value of ["like", "dislike", "neutral"]) {
      const resolve = node(conflict, "button", "orbit-ui-btn mod-small", value === "like" ? "Resolve as Like" : value === "dislike" ? "Resolve as Dislike" : "Withdraw reaction");
      resolve.type = "button"; resolve.disabled = busy || !available(api);
      resolve.addEventListener("click", () => { void write(async live => {
        if (live.getActor() !== actor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
        await live.comments.react(record.id, value, { ...topicHeads, expectedCommentHeads: record.heads, expectedHeads: own.heads, resolve: true });
      }, record.id); });
    }
  }

  async function setDeleted(live, actor, id, deleted, topicHeads) {
    const current = live.get("comment", id);
    if (!current) throw new Error("This item no longer exists. Refresh to see the current list.");
    if (current.values.owner !== actor && !adminAccess(live, actor).admin) throw new Error(deleted ? "Only the comment owner can delete it." : "Only the comment owner can edit it.");
    const options = { ...topicHeads, expectedHeads: current.heads };
    if (live.comments?.edit) await live.comments.edit(id, { deleted }, options);
    else await live.mutate("comment", id, { deleted }, options);
  }
  function softDelete(record, topicHeads) {
    void write(async (live, actor) => {
      const current = live.get("comment", record.id);
      if (current && revision(current) !== revision(record)) throw new Error("Comment changed. Review it before deleting.");
      await setDeleted(live, actor, record.id, true, topicHeads);
      if (draft.parentId === record.id) { draft.parentId = ""; draft.parentHeads = undefined; }
      if (draft.editDrafts) delete draft.editDrafts[record.id];
      if (draft.editId === record.id) { draft.editId = ""; draft.editText = ""; draft.editOriginal = ""; }
    }, record.id, { lifecycle: true }).then(done => { if (done) settleFocus(record.id); });
  }
  function restoreComment(record, mode) {
    void write(async (live, actor) => {
      if (mode !== "receipt") {
        let heads = {};
        try { heads = topicRevision(live); } catch {}
        return setDeleted(live, actor, record.id, false, heads);
      }
      const hidden = hiddenOf(live, record.id);
      if (!hidden) throw new Error("This deletion no longer exists. Refresh to see the current list.");
      if (hidden.actor !== actor && !adminAccess(live, actor).admin) throw new Error("Only the member who deleted these items can restore them.");
      if (typeof live.comments?.undo === "function") await live.comments.undo(record.id);
      else if (typeof live.restore === "function") await live.restore(hidden.receipt);
      else throw new Error("Update Orbit Identity to delete comments.");
    }, record.id, { topic: mode !== "receipt", lifecycle: mode !== "receipt" }).then(done => { if (!done) return; focusAfter = { kind: "more", id: record.id }; if (alive) applyFocus(); });
  }
  function purgeComment(record) {
    void write(async (live, actor) => {
      const current = live.get("comment", record.id);
      if (!current || (current.values.owner !== actor && !adminAccess(live, actor).admin)) throw new Error("Only the comment owner can delete it.");
      if (revision(current) !== revision(record)) throw new Error("Comment changed. Review it before deleting.");
      if (typeof live.comments?.remove === "function") await live.comments.remove(current.id, { expectedHeads: current.heads });
      else if (typeof live.purge === "function") await live.purge("comment", current.id, { expectedHeads: current.heads });
      else throw new Error("Update Orbit Identity to delete comments.");
      draft.confirm = null;
      const gone = id => id && !live.get("comment", id);
      if (gone(draft.parentId)) { draft.parentId = ""; draft.parentHeads = undefined; }
      if (gone(draft.editId)) { if (draft.editDrafts) delete draft.editDrafts[draft.editId]; draft.editId = ""; draft.editText = ""; draft.editOriginal = ""; }
    }, record.id, { topic: false }).then(done => { if (done) settleFocus(record.id); });
  }
  function settleFocus(id) { focusAfter = { kind: "undo", id }; if (alive) applyFocus(); }
  function applyFocus() {
    const target = focusAfter; focusAfter = null;
    if (!target || !alive) return;
    const el = target.kind === "undo" ? undoButtons.get(target.id) : target.kind === "confirm" ? confirmBox?.querySelector?.(".orbit-discussion-confirm-cancel") : target.kind === "more" ? moreButtons.get(target.id) : null;
    const fallback = !start.hidden && !body.hidden ? start : toggle;
    try { (el && el.isConnected !== false ? el : fallback).focus?.({ preventScroll: true }); } catch {}
  }
  function openConfirm(record) { draft.confirm = { id: record.id }; rowError = null; commentsSignature = ""; focusAfter = { kind: "confirm" }; refresh(); applyFocus(); }
  function closeConfirm(id) { draft.confirm = null; commentsSignature = ""; focusAfter = { kind: "more", id }; refresh(); applyFocus(); }
  function confirmPanel(main, record, replies) {
    const box = confirmBox = node(main, "div", "orbit-discussion-confirm");
    box.setAttribute("role", "group");
    const question = replies ? t(replies === 1 ? "Delete this comment and its reply?" : "Delete this comment and its {count} replies?", { count: replies }) : t("Delete this comment?");
    named(box, question);
    node(box, "p", "orbit-discussion-confirm-title").textContent = question;
    node(box, "p", "orbit-discussion-confirm-text", replies ? "No member will see them any more. The record stays in Git, and an agent can restore it." : "No member will see it any more. The record stays in Git, and an agent can restore it.");
    const buttons = node(box, "div", "orbit-discussion-submit");
    const keep = node(buttons, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-confirm-cancel", "Cancel"); keep.type = "button";
    keep.addEventListener("click", () => closeConfirm(record.id));
    const remove = node(buttons, "button", "orbit-ui-btn mod-danger mod-small orbit-discussion-confirm-delete", "Delete permanently"); remove.type = "button";
    remove.disabled = busy; remove.setAttribute("aria-busy", String(busy));
    remove.addEventListener("click", () => purgeComment(record));
    box.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation?.(); closeConfirm(record.id); } });
    releaseConfirm = escapeScope(app, box);
  }

  function measure(list) {
    if (!alive) return;
    const live = list.filter(([text]) => text.isConnected);
    measurePending = live.length < list.length;
    const open = ([, , id]) => (draft.unclamped || []).includes(id);
    for (const clamp of live) { clamp[0].classList.add("orbit-ui-clamp"); clamp[0].classList.toggle("is-expanded", open(clamp)); }
    const sizes = live.map(clamp => {
      if (open(clamp)) return null;
      let cap = NaN;
      try { cap = parseFloat(win?.getComputedStyle?.(clamp[0]).maxHeight); } catch {}
      return { cap, height: clamp[0].clientHeight || 0, scroll: clamp[0].scrollHeight || 0 };
    });
    live.forEach(([text, more, id], index) => {
      const size = sizes[index], expanded = !size;
      if (size) text.classList.toggle("orbit-ui-clamp", Number.isFinite(size.cap) && size.height >= size.cap - 1 && size.scroll - size.height > 2);
      more.hidden = !expanded && !text.classList.contains("orbit-ui-clamp");
      relabel(more, t(expanded ? "Show less" : "Show more")); more.setAttribute("aria-expanded", String(expanded));
    });
  }
  function scheduleMeasure() {
    if (measureFrame !== null || !alive) return;
    measureFrame = setTimeout(() => { measureFrame = null; measure(clamps); }, 30);
  }
  const resizes = win?.ResizeObserver ? new win.ResizeObserver(() => scheduleMeasure()) : null;

  const isFolded = () => foldStyle !== "none" && (draft.folded ?? foldedByDefault);
  function renderFold(folded, order, api, members) {
    fold.replaceChildren(); fold.className = `orbit-discussion-fold is-${foldStyle}${foldStyle === "link" ? " orbit-ui-btn mod-link mod-small" : ""}`;
    fold.setAttribute("aria-expanded", String(!folded));
    if (foldStyle === "link") { node(fold, "span", "orbit-ui-btn-label").textContent = folded ? t("Show all {count} comments", { count: order.length }) : t("Show less"); return; }
    setIcon(node(fold, "span", "orbit-discussion-fold-icon"), folded ? "chevron-right" : "chevron-down");
    const line = node(fold, "span", "orbit-discussion-fold-main");
    const byTime = [...order].sort((a, b) => createdAt(a.record).localeCompare(createdAt(b.record)));
    if (folded) {
      const people = node(line, "span", "orbit-discussion-people");
      for (const login of [...new Set([...byTime].reverse().map(entry => entry.record.values.owner).filter(Boolean))].slice(0, 3)) {
        try { api?.renderPerson?.(people, login, { members }); } catch {}
      }
    }
    node(line, "span", "orbit-discussion-fold-count").textContent = t("{count} comments", { count: order.length });
    if (!folded) return;
    node(line, "span", "orbit-discussion-excerpt").textContent = excerpt(order[0]?.record.values.text);
    const last = createdAt(byTime.at(-1)?.record);
    if (Number.isFinite(Date.parse(last))) {
      const time = node(line, "time", "orbit-discussion-time"); time.dateTime = last;
      time.title = new Date(last).toLocaleString(language()); time.textContent = relativeTime(last); times.push([time, last]);
    }
  }

  function pendingUndo(api, list) {
    const actor = api?.getActor?.(), now = Date.now(), undo = new Map(), present = new Set(list.map(record => record.id)), ghosts = [];
    for (const record of list) { const found = recentDeletion(record, null, actor, now); if (found) undo.set(record.id, found); }
    for (const [id, previous] of lastShown) {
      if (present.has(id)) continue;
      const found = recentDeletion(null, hiddenOf(api, id), actor, now);
      if (!found) continue;
      const parent = lastShown.get(previous.values.parentId);
      if (parent && !present.has(parent.id) && hiddenOf(api, parent.id)?.receipt === found.receipt) continue;
      undo.set(id, found); ghosts.push(previous.purged ? previous : { ...previous, purged: true });
    }
    for (const found of undo.values()) settleAt(app, found.until);
    return { undo, ghosts };
  }

  function renderComments(api, list) {
    lastRenderedList = list;
    let currentTopicRevision = {};
    try { currentTopicRevision = topicRevision(api); } catch {}
    const members = memberList(api), folded = isFolded(), { undo, ghosts } = pendingUndo(api, list);
    const actor = api?.getActor(), writable = available(api), archived = isArchived(api), access = adminAccess(api, actor);
    const canHealthy = healthyLifecycle(api), canLifecycle = canWriteLifecycle(api);
    const signature = JSON.stringify([threadSignature(api, list), ghosts.map(record => record.id), [...undo.keys()], renderPath(), actor, writable, canLifecycle, canHealthy, archived, currentTopicRevision, access.readiness,
      draft.editId, draft.confirm, busy, folded, draft.replies || [], rowError, members.map(member => [member?.id, member?.label])]);
    if (signature === commentsSignature) { placeComposer(); return; }
    if (editingInThread(list, writable)) { pendingRebuild = true; return; }
    pendingRebuild = false; commentsSignature = signature;
    renderedEditId = ""; renderedParentId = ""; renderedConfirmId = "";
    if (thread.contains(editorBox)) moveNode(slot, editorBox);
    if (lastEditor && lastEditor === editEditor) lastEditor = null;
    release(commentsOwner); release(editOwner); editOwner = null; editEditor = null; editForm = null; editError = null;
    releaseConfirm(); releaseConfirm = () => {}; confirmBox = null;
    commentsOwner = new Component(); component.addChild(commentsOwner);
    resizes?.disconnect();
    thread.replaceChildren(); rows.clear(); articles.clear(); undoButtons.clear(); moreButtons.clear(); times = []; clamps = [];
    const all = [...list, ...ghosts], byId = new Map(all.map(record => [record.id, record]));
    for (const record of [...all]) {
      const parentId = record.values.parentId;
      if (!parentId || byId.has(parentId) || conflicted(record) || !hiddenOf(api, parentId)) continue;
      const stub = { id: parentId, values: { owner: "", parentId: "", deleted: true }, heads: [], conflicts: {}, history: [{ at: createdAt(record) }], receiptHidden: true };
      byId.set(parentId, stub); all.push(stub);
    }
    all.sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const children = new Map();
    for (const record of all) {
      const parentId = !conflicted(record) && byId.has(record.values.parentId) && record.values.parentId !== record.id ? record.values.parentId : "";
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(record);
    }
    const kindOf = record => undo.has(record.id) ? "undo" : record.receiptHidden ? "hidden" : record.values.deleted ? "deleted" : "live";
    const visible = new Set(), visited = new Set();
    for (const first of all) {
      const stack = [[first, false]];
      while (stack.length) {
        const [record, exit] = stack.pop();
        if (exit) {
          if (["live", "undo"].includes(kindOf(record)) || (children.get(record.id) || []).some(child => visible.has(child.id))) visible.add(record.id);
          continue;
        }
        if (visited.has(record.id)) continue;
        visited.add(record.id); stack.push([record, true]);
        for (const child of children.get(record.id) || []) if (!visited.has(child.id)) stack.push([child, false]);
      }
    }
    const order = [], seen = new Set();
    const walk = first => {
      const pending = first.map(record => [record, 0, null]).reverse();
      while (pending.length) {
        const [record, depth, parentRecord] = pending.pop();
        if (seen.has(record.id)) continue;
        seen.add(record.id);
        if (!visible.has(record.id)) continue;
        order.push({ record, depth, parentRecord, kind: kindOf(record) });
        pending.push(...(children.get(record.id) || []).map(child => [child, depth + 1, record]).reverse());
      }
    };
    walk(children.get("") || []);
    for (const record of all) if (!seen.has(record.id)) walk([record]);
    const live = order.filter(entry => entry.kind === "live");
    const pinned = new Set([draft.parentId, draft.editId, draft.confirm?.id].filter(Boolean));
    const latest = new Set(live.map((entry, index) => [entry, index]).sort(([a, i], [b, j]) => createdAt(b.record).localeCompare(createdAt(a.record)) || j - i)
      .slice(0, peek).map(([entry]) => entry.record.id));
    const foldable = foldStyle !== "none" && live.length > Math.max(peek, 1);
    const foldedNow = foldable && folded && order.every(entry => !pinned.has(entry.record.id) || latest.has(entry.record.id));
    const hiddenReplies = new Set(), moreAfter = new Map();
    for (let i = 0; i < order.length;) {
      let j = i + 1;
      while (j < order.length && order[j].depth > 0) j++;
      const replies = order.slice(i + 1, j), middle = replies.slice(1, -1).filter(entry => entry.kind !== "undo"), rootId = order[i].record.id;
      if (!foldedNow && replies.length > REPLY_PEEK && middle.length && !(draft.replies || []).includes(rootId) && !middle.some(entry => pinned.has(entry.record.id))) {
        for (const entry of middle) hiddenReplies.add(entry.record.id);
        moreAfter.set(replies[0].record.id, { root: rootId, count: middle.length });
      }
      i = j;
    }
    fold.hidden = !foldable;
    root.classList.toggle("is-folded", foldedNow);
    if (foldable) renderFold(foldedNow, live, api, members);
    const liveReplies = record => {
      if (topicKind === "document" && record.id === topicId) return list.filter(item => item.id !== record.id && !item.values.deleted && !conflicted(item)).length;
      let total = 0; const stack = [...(children.get(record.id) || [])], counted = new Set([record.id]);
      while (stack.length) { const item = stack.pop(); if (counted.has(item.id)) continue; counted.add(item.id); if (kindOf(item) === "live") total++; stack.push(...(children.get(item.id) || [])); }
      return total;
    };
    const detached = record => {
      const visited = new Set([record.id]);
      for (let parentId = record.values.parentId; parentId; parentId = byId.get(parentId)?.values.parentId) {
        const parent = byId.get(parentId), gone = Boolean(parent?.receiptHidden || parent?.purged);
        if (!parent || gone || visited.has(parentId)) return gone;
        visited.add(parentId);
      }
      return false;
    };
    const docRoot = topicKind === "document" ? byId.get(topicId) || api?.get?.("comment", topicId) : null;
    const lifecycleAllowed = writable || (topicKind === "document" && canHealthy && Boolean(docRoot) && !docRoot.receiptHidden && (docRoot.values?.owner === actor || access.admin));
    const shown = new Map(), readOnly = archived;
    for (const entry of order) {
      const { record, depth, parentRecord, kind } = entry;
      if (!record.receiptHidden) shown.set(record.id, record);
      const login = record.values.owner, own = Boolean(login) && login === actor, manage = own || (Boolean(login) && access.admin), placeholderRow = kind !== "live";
      const purgeAllowed = writable || (canHealthy && !record.receiptHidden && (own || access.admin));
      const row = node(thread, "article", "orbit-discussion-comment");
      if (!record.receiptHidden) articles.set(record.id, row);
      row.classList.toggle("is-reply", depth > 0); row.classList.toggle("is-deep", depth > MAX_DEPTH);
      row.classList.toggle("is-placeholder", placeholderRow); row.classList.toggle("is-undo", kind === "undo");
      row.classList.toggle("is-resolved", !placeholderRow && !record.values.parentId && Boolean(record.values.resolved));
      row.style.setProperty("--discussion-depth", Math.min(depth, MAX_DEPTH));
      const hidden = kind === "undo" ? false : foldedNow ? !latest.has(record.id) : hiddenReplies.has(record.id);
      row.hidden = hidden; row.classList.toggle("is-peek", foldedNow && !hidden);
      const avatar = node(row, "div", "orbit-discussion-avatar");
      const main = node(row, "div", "orbit-discussion-main");
      if (placeholderRow) {
        node(avatar, "span", "orbit-discussion-ghost").setAttribute("aria-hidden", "true");
        const line = node(main, "div", "orbit-discussion-meta orbit-discussion-deleted");
        if (kind === "undo") {
          node(line, "span", "orbit-discussion-deleted-text", "Deleted");
          node(line, "span", "orbit-discussion-separator").textContent = "·";
          const restore = kit.button(line, { label: t("Undo"), variant: "link", size: "small", disabled: busy, onClick: () => restoreComment(record, undo.get(record.id)?.mode) });
          restore.classList.add("orbit-discussion-undo");
          undoButtons.set(record.id, restore);
        } else node(line, "span", "orbit-discussion-deleted-text", "This comment was deleted");
        if (kind === "deleted" && manage && !readOnly) {
          const tools = node(row, "div", "orbit-discussion-actions");
          const more = action(tools, "more-horizontal", "More actions", () => openMenu(more, [
            { title: "Restore", icon: "rotate-ccw", disabled: busy || !lifecycleAllowed || conflicted(record), action: () => restoreComment(record, "soft") },
            { title: "Delete permanently", icon: "trash-2", warning: true, disabled: busy || !purgeAllowed, action: () => openConfirm(record) },
          ]));
          more.setAttribute("aria-haspopup", "menu"); moreButtons.set(record.id, more);
        }
        if (draft.confirm?.id === record.id && manage && !readOnly) confirmPanel(main, record, liveReplies(record));
      } else {
        if (login) row.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
        try { api?.renderPerson?.(avatar, login, { members }); } catch {}
        rows.set(record.id, main);
        const meta = node(main, "div", "orbit-discussion-meta");
        node(meta, "span", "orbit-discussion-author-name").textContent = labelOf(members, login);
        if (depth > 0 && parentRecord) node(meta, "span", "orbit-discussion-reply-to").textContent = `↳ ${kindOf(parentRecord) === "live" ? labelOf(members, parentRecord.values.owner) : t("Deleted comment")}`;
        const at = createdAt(record);
        if (at && Number.isFinite(Date.parse(at))) {
          const time = node(meta, "time", "orbit-discussion-time"); time.dateTime = at;
          time.title = new Date(at).toLocaleString(language()); time.textContent = relativeTime(at); times.push([time, at]);
        }
        if ((record.history || []).slice(1).some(event => Object.hasOwn(event?.patch || {}, "text"))) node(meta, "span", "orbit-discussion-edited", "Edited");
        if (!record.values.parentId && record.values.resolved) node(meta, "span", "orbit-ui-chip orbit-discussion-badge", "Resolved").dataset.tone = "green";
        let origin = record;
        for (const visitedIds = new Set(); origin?.values.parentId && byId.has(origin.values.parentId) && !visitedIds.has(origin.id);) { visitedIds.add(origin.id); origin = byId.get(origin.values.parentId); }
        const tools = readOnly ? null : node(row, "div", "orbit-discussion-actions");
        const editing = own && !readOnly && draft.editId === record.id, cut = detached(record);
        if (conflicted(record) && !editing) node(main, "p", "orbit-discussion-note", "Comment has conflicting versions.");
        else if (!editing) {
          const text = node(main, "div", "orbit-discussion-text orbit-ui-markdown");
          const more = kit.button(main, { label: t("Show more"), variant: "link" }); more.classList.add("orbit-discussion-more-text"); more.hidden = true;
          more.addEventListener("click", () => {
            const open = new Set(draft.unclamped || []);
            if (open.has(record.id)) open.delete(record.id); else open.add(record.id);
            draft.unclamped = [...open]; measure([[text, more, record.id]]);
          });
          clamps.push([text, more, record.id]);
          void markdown(record.values.text, text, commentsOwner).then(() => {
            try { const rendered = text.children?.[0]; if (rendered && resizes) resizes.observe(rendered); } catch {}
            scheduleMeasure();
          }, () => {});
        }
        if (api?.comments?.react && !conflicted(record)) reactions(main, tools, row, record, api, currentTopicRevision);
        if (tools) {
          const reply = action(tools, "reply", "Reply", () => startReply(record));
          reply.dataset.action = "reply";
          reply.disabled = busy || !writable || conflicted(record) || cut || Boolean(origin?.values.resolved);
        }
        if (own && tools) {
          const contextRevision = currentTopicRevision;
          const edit = action(tools, "pencil", "Edit", () => {
            if (draft.editId === record.id) { editEditor?.focus(); return; }
            if (draft.editId && draft.editText !== (draft.editOriginal ?? "")) {
              draft.editDrafts = { ...(draft.editDrafts || {}), [draft.editId]: draft.editText };
            }
            const base = record.values.text || "", savedDraft = draft.editDrafts?.[record.id];
            draft.editId = record.id; draft.editOriginal = base;
            draft.editText = savedDraft !== undefined ? savedDraft : base;
            draft.editHeads = revision(record); draft.resolve = false;
            draft.editActor = api.getActor();
            try { draft.editContext = topicRevision(api); } catch { draft.editContext = {}; }
            commentsSignature = ""; actionError = ""; refresh(); editEditor?.focus();
          });
          edit.disabled = busy || !writable || cut;
          if (!record.values.parentId) {
            const resolved = Boolean(record.values.resolved);
            const resolve = action(tools, resolved ? "rotate-ccw" : "check-circle-2", resolved ? "Reopen" : "Mark as resolved", () => { void write(async live => {
              const resolveOptions = { ...contextRevision, expectedHeads: record.heads };
              if (live.comments) await live.comments.resolve(record.id, !resolved, resolveOptions);
              else await live.mutate("comment", record.id, { resolved: !resolved }, resolveOptions);
            }, record.id, { lifecycle: true }); });
            resolve.disabled = busy || !lifecycleAllowed || conflicted(record);
          }
          const replies = liveReplies(record), entries = [];
          if (!cut) entries.push({ title: "Delete", icon: "trash", disabled: busy || !lifecycleAllowed || conflicted(record), action: () => softDelete(record, contextRevision) });
          if (!record.values.parentId || replies || cut || !writable) entries.push({ title: "Delete permanently", icon: "trash-2", warning: true, disabled: busy || !purgeAllowed, action: () => openConfirm(record) });
          const more = action(tools, "more-horizontal", "More actions", () => openMenu(more, entries));
          more.setAttribute("aria-haspopup", "menu"); moreButtons.set(record.id, more);
          if (editing) editComment(main, record, api);
          if (draft.confirm?.id === record.id) confirmPanel(main, record, replies);
        } else if (tools && manage) {
          const contextRevision = currentTopicRevision;
          if (!record.values.parentId && typeof api?.comments?.resolve === "function") {
            const resolved = Boolean(record.values.resolved);
            const resolve = action(tools, resolved ? "rotate-ccw" : "check-circle-2", resolved ? "Reopen" : "Mark as resolved", () => { void write(async live => {
              await live.comments.resolve(record.id, !resolved, { ...contextRevision, expectedHeads: record.heads });
            }, record.id, { lifecycle: true }); });
            resolve.classList.add("is-admin");
            resolve.disabled = busy || !lifecycleAllowed || conflicted(record);
            resolve.title = t("As an admin, you can resolve or reopen {member}'s thread.", { member: labelOf(members, login) });
          }
          const replies = liveReplies(record), entries = [];
          if (!cut) entries.push({ title: "Delete", icon: "trash", disabled: busy || !lifecycleAllowed || conflicted(record), action: () => softDelete(record, contextRevision) });
          if (!record.values.parentId || replies || cut || !writable) entries.push({ title: "Delete permanently", icon: "trash-2", warning: true, disabled: busy || !purgeAllowed, action: () => openConfirm(record) });
          const more = action(tools, "more-horizontal", "More actions", () => openMenu(more, entries));
          more.setAttribute("aria-haspopup", "menu"); moreButtons.set(record.id, more);
          if (draft.confirm?.id === record.id) confirmPanel(main, record, replies);
        }
      }
      if (rowError?.id === record.id) { const failure = node(main, "p", "orbit-discussion-error", rowError.message); failure.setAttribute("role", "alert"); }
      if (!foldedNow && moreAfter.has(record.id)) {
        const { root: rootId, count: hiddenCount } = moreAfter.get(record.id);
        const more = kit.button(thread, { label: t("Show {count} more replies", { count: hiddenCount }), icon: "corner-down-right", variant: "link", size: "small",
          onClick: () => { draft.replies = [...new Set([...(draft.replies || []), rootId])]; refresh(); } });
        more.classList.add("orbit-discussion-replies");
      }
    }
    lastShown = shown;
    if (draft.confirm && !confirmBox) draft.confirm = null;
    renderedEditId = editForm ? draft.editId || "" : "";
    renderedParentId = draft.parentId && rows.has(draft.parentId) ? draft.parentId : "";
    renderedConfirmId = confirmBox ? draft.confirm?.id || "" : "";
    placeComposer();
    scheduleMeasure();
  }

  function showError() {
    const target = draft.editId && editError && thread.contains(editError) ? editError : editorBox.hidden ? status : error;
    for (const el of [error, editError]) if (el && el !== target) { el.textContent = ""; el.hidden = true; }
    if (target !== status) { target.textContent = actionError; target.hidden = !actionError; }
    else if (actionError) { status.textContent = actionError; status.hidden = false; }
  }
  function updateComposer(api = provider(), writable) {
    if (writable === undefined) { try { writable = available(api); } catch { writable = false; } }
    const kind = writable ? staleState(api) : "";
    stale.hidden = !kind;
    staleText.textContent = kind === "actor" ? t("Your identity changed while you were writing. Review before posting.") : kind ? t("This topic changed while you were writing.") : "";
    review.disabled = busy || !writable;
    const topicRoot = topicKind === "document" ? api?.get("comment", topicId) : null;
    post.disabled = busy || !writable || Boolean(topicRoot?.values.resolved) || conflicted(topicRoot) || Boolean(kind) || !(draft.text || "").trim();
    post.setAttribute("aria-busy", String(busy));
    toggle.classList.toggle("has-draft", Boolean((draft.text || "").trim()));
  }
  function renderWriter(api) {
    let login = "";
    try { login = api?.getActor?.() || ""; } catch { login = ""; }
    if (editorAvatar.dataset.login === login) return;
    editorAvatar.replaceChildren(); editorAvatar.dataset.login = login;
    try { if (login) api?.renderPerson?.(editorAvatar, login, { members: memberList(api) }); } catch {}
  }
  function restoreFocus() {
    if (!focusWanted || !lastEditor || body.hidden || !root.isConnected) return;
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== doc.documentElement) return;
    try { lastEditor.focus(); } catch {}
  }
  function refresh() {
    if (!alive) return;
    const api = provider();
    let list = [], writable = false, archived = false, gone = false;
    try {
      list = records(api); writable = available(api); archived = isArchived(api);
      gone = topicKind === "document" && Boolean(api) && !api.get("comment", topicId);
      if (!draft.text && writable) { draft.topicRevision = topicRevision(api); draft.actor = api?.getActor(); }
    } catch {}
    const path = renderPath();
    if (previewPath !== path) { previewPath = path; composer?.refreshPreview(); editEditor?.refreshPreview(); }
    if (composer && composer.getValue() !== (draft.text || "") && !composer.hasFocus()) composer.setValue(draft.text || "");
    count = list.filter(record => !record.values.deleted).length;
    const open = expanded, hasDraft = Boolean((draft.text || "").trim());
    body.hidden = !open; root.classList.toggle("is-open", open);
    root.classList.toggle("is-read-only", archived);
    toggle.setAttribute("aria-expanded", String(open));
    named(toggle, t("Discussion ({count})", { count }));
    badge.textContent = count ? String(count) : ""; badge.hidden = !count; toggle.classList.toggle("mod-icon", !count);
    let resolved = false;
    try { resolved = resolvedTopic(api); } catch {}
    const composing = writable && (showComposer || Boolean(draft.compose) || Boolean(draft.parentId));
    editorBox.hidden = !(composing || (hasDraft && !writable && !archived));
    if (open && !editorBox.hidden) ensureComposer();
    else composer?.release?.();
    start.hidden = !editorBox.hidden || !writable || resolved;
    let closing = null;
    try { closing = open && writable && !archived ? closeTargets(api) : null; } catch { closing = null; }
    closeAll.hidden = !closing; closeAll.disabled = busy;
    startLabel.textContent = t(hasDraft ? "Continue your draft" : topicKind === "document" ? "Reply" : "Write a comment");
    status.hidden = writable || (gone && !hasDraft);
    status.textContent = writable ? "" : t(archived ? "Decision archived. The discussion is read-only." : hasDraft ? "This topic is unavailable, conflicted or read-only. Your draft is kept." : "Comments are read-only here.");
    const members = memberList(api), replyRecord = list.find(record => record.id === draft.parentId);
    context.hidden = !draft.parentId;
    contextText.textContent = draft.parentId ? t("Replying to {member}", { member: replyRecord ? labelOf(members, replyRecord.values.owner) : t("Unavailable comment") }) : "";
    renderWriter(api);
    updateComposer(api, writable);
    try { renderComments(api, list); } catch { status.hidden = false; status.textContent = t("Comments need attention. Refresh Identity and review diagnostics."); }
    empty.hidden = !writable || resolved || !editorBox.hidden || thread.children.length > 0;
    for (const [time, at] of times) { const text = relativeTime(at); if (time.textContent !== text) time.textContent = text; }
    if (open && measurePending) scheduleMeasure();
    showError(); restoreFocus();
  }
  function setOpen(next, { focus = false } = {}) {
    const changed = expanded !== Boolean(next);
    expanded = Boolean(next); draft.open = expanded;
    if (!expanded) { focusWanted = false; watch(false); composer?.release?.(); }
    refresh();
    if (expanded) { composer?.layout(); scheduleMeasure(); if (focus && !editorBox.hidden) composer?.focus(); }
    if (changed && alive && typeof onToggle === "function") { try { onToggle(expanded); } catch {} }
  }
  function composeIfEmpty() {
    let writable = false;
    try { const api = provider(); writable = available(api) && !resolvedTopic(api); } catch { writable = false; }
    if (!count && writable) draft.compose = true;
  }
  function openInline({ focus = true, scroll = false, reply = "" } = {}) {
    if (!alive) return;
    const target = reply && records(provider()).find(record => record.id === reply && !record.values.deleted);
    if (target) { draft.parentId = target.id; draft.parentHeads = target.heads ? [...target.heads] : undefined; }
    if (focus) composeIfEmpty();
    reveal(root); setOpen(true, { focus });
    if (scroll) { try { (editorBox.hidden ? root : editorBox).scrollIntoView?.({ block: "nearest" }); } catch {} }
  }
  function focusComment(id) {
    if (!alive) return false;
    let list = [];
    try { list = records(provider()); } catch { list = []; }
    const byId = new Map(list.map(record => [record.id, record])), target = byId.get(id);
    if (target) {
      let origin = target;
      for (const seen = new Set(); origin.values.parentId && byId.has(origin.values.parentId) && !seen.has(origin.id);) { seen.add(origin.id); origin = byId.get(origin.values.parentId); }
      draft.folded = false; draft.replies = [...new Set([...(draft.replies || []), origin.id])];
    }
    commentsSignature = "";
    reveal(root); setOpen(true);
    const row = articles.get(id);
    setTimeout(() => { if (alive) flashElement(row?.isConnected ? row : root, { block: row ? "center" : "nearest" }); }, 60);
    return Boolean(row);
  }
  toggle.addEventListener("click", () => {
    draft.toggled = true;
    if (!expanded) composeIfEmpty();
    setOpen(!expanded, { focus: true });
  });
  start.addEventListener("click", () => openComposer());
  closeAll.addEventListener("click", () => closeDiscussion());
  fold.addEventListener("click", () => { draft.folded = !isFolded(); commentsSignature = ""; refresh(); });

  const outside = event => { if (!root.contains(event.target)) { focusWanted = false; watch(false); } };
  function watch(on) {
    if (on === watching) return; watching = on;
    if (on) doc.addEventListener?.("pointerdown", outside, true); else doc.removeEventListener?.("pointerdown", outside, true);
  }
  root.addEventListener("focusin", event => {
    const editor = [composer, editEditor].find(item => item?.el.contains(event.target));
    if (editor) { focusWanted = true; lastEditor = editor; watch(true); }
  });
  root.addEventListener("focusout", event => {
    if (event.relatedTarget && !root.contains(event.relatedTarget)) { focusWanted = false; watch(false); }
    if (pendingRebuild) setTimeout(() => { if (alive && pendingRebuild && !editingInThread()) refresh(); }, 0);
  });

  const refs = [], later = () => { if (refreshTimer !== null || !alive) return; refreshTimer = setTimeout(() => { refreshTimer = null; refresh(); }, 16); };
  for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-comments:changed"]) {
    if (app.workspace?.on) refs.push(app.workspace.on(event, later));
  }
  const handle = { key, root, get alive() { return alive; }, open: openInline, close: () => setOpen(false) };
  const teardown = () => {
    for (const ref of refs) app.workspace?.offref?.(ref);
    if (refreshTimer !== null) { clearTimeout(refreshTimer); refreshTimer = null; }
    watch(false); releaseConfirm(); if (root.orbitDiscussion === handle) root.orbitDiscussion = null;
    resizes?.disconnect();
    if (measureFrame !== null) { clearTimeout(measureFrame); measureFrame = null; }
    root.remove(); toggle.remove();
  };
  const cleanup = () => { if (!alive) return; alive = false; teardown(); owner.removeChild(component); };
  component.register(() => { if (!alive) return; alive = false; teardown(); });
  root.orbitDiscussion = handle;
  Object.assign(cleanup, {
    refresh, toggle, root, open: openInline, close: () => setOpen(false),
    reply: id => openInline({ reply: id }), focus: commentId => commentId ? focusComment(commentId) : ensureComposer()?.focus(), compose: () => openComposer(),
    fold: folded => { draft.folded = Boolean(folded); commentsSignature = ""; refresh(); },
  });
  Object.defineProperties(cleanup, {
    isOpen: { get: () => expanded },
    isFolded: { get: () => isFolded() },
    count: { get: () => count },
    editing: { get: () => Boolean(composer?.hasFocus() || composer?.composing || editEditor?.hasFocus() || editEditor?.composing) },
    composing: { get: () => Boolean(composer?.composing || editEditor?.composing) },
  });
  refresh();
  if (options.focusCommentId) setTimeout(() => focusComment(options.focusCommentId), 0);
  return cleanup;
}

function elementOf(anchor) {
  try {
    const value = typeof anchor === "function" ? anchor() : anchor;
    return value?.ownerDocument && typeof value.appendChild === "function" && value.isConnected !== false ? value : null;
  } catch { return null; }
}
function findDiscussion(key, anchor, docs) {
  const visible = entry => { try { return entry.root.getClientRects ? entry.root.getClientRects().length > 0 : true; } catch { return true; } };
  const within = scope => [...(scope?.querySelectorAll?.(".orbit-discussion") || [])].map(el => el.orbitDiscussion).filter(entry => entry?.key === key && entry.alive);
  const local = anchor ? within(anchor) : [];
  if (local.length) return local[0];
  const all = docs.flatMap(doc => within(doc.body));
  return all.find(visible) || all[0] || null;
}
function openDiscussion({ app, owner, anchor = null, container = null, drafts = new Map(), focus = true, ...context }) {
  const topicKind = TOPIC_KINDS[context.topicKind];
  if (!topicKind) throw new Error("Invalid discussion context.");
  const key = `${topicKind}:${context.topicId}`, anchorEl = elementOf(anchor);
  const docs = [...new Set([anchorEl?.ownerDocument, app.workspace?.containerEl?.ownerDocument, globalThis.document].filter(doc => doc?.body))];
  const found = findDiscussion(key, anchorEl, docs);
  if (found) {
    if (owner.orbitDiscussion && owner.orbitDiscussion !== found.navigated) owner.orbitDiscussion();
    found.open({ focus, scroll: true });
    const collapse = () => found.close(); collapse.root = found.root;
    return collapse;
  }
  const host = elementOf(container) || (anchorEl && !anchorEl.closest?.(".cm-editor") ? anchorEl : null);
  if (!host) throw new Error("Show this topic on the Board or in its note to discuss it.");
  owner.orbitDiscussion?.();
  const slot = node(host, "div", "orbit-discussion-host"), sectionOwner = new Component(); owner.addChild(sectionOwner);
  const cleanup = renderDiscussion(slot, { app, owner: sectionOwner, drafts, ...context, topicKind });
  let disposed = false;
  const release = () => { if (disposed) return; disposed = true; cleanup(); slot.remove(); if (owner.orbitDiscussion === dispose) owner.orbitDiscussion = null; };
  const dispose = () => { if (disposed) return; owner.removeChild(sectionOwner); release(); };
  owner.orbitDiscussion = dispose; sectionOwner.register(release);
  if (cleanup.root.orbitDiscussion) cleanup.root.orbitDiscussion.navigated = dispose;
  cleanup.open({ focus, scroll: true });
  dispose.root = cleanup.root;
  return dispose;
}
module.exports = { renderDiscussion, openDiscussion, relativeTime, excerpt, deleteButton, node, memberList, labelOf, conflicted, createdAt };
