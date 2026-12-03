"use strict";

const { Component, setIcon, Menu, Scope } = require("obsidian");
const { liveMarkdown } = require("./comment-render");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("./live-editor");
const { moveNode, reveal } = require("./comment-panel");
const { flashElement } = require("../orbit-core/collab/flash");
const { recentDeletion, topicState, adminAccess, adminsOf } = require("./comment-topics");
const { newId } = require("../orbit-core/runtime/ids");
const { canEdit } = require("./permissions");
const { commentTopic } = require("./comment-anchor");
const { personColor } = require("./person-style");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../orbit-core/runtime/i18n");
const { boundDecision } = require("../orbit-core/collab/notification-links");
const kit = require("./ui-kit");
const THREAD_CATALOGS = Object.freeze([
  () => require("../orbit-core/locales/collab/board"), () => require("../orbit-core/locales/collab/discussion"), () => require("../orbit-core/locales/collab/comments"),
  () => require("../orbit-core/locales/collab/store"), () => require("../orbit-core/locales/collab/common"),
]);
let catalogList = null;
const threadCatalogs = () => (catalogList ||= THREAD_CATALOGS.map(load => load()));
const loadingKit = () => require("../orbit-core/ui/loading");
const agentTags = () => require("./agent-tags");
function attributionOf(api, record) {
  try { return api?.comments?.attribution?.(record) || null; } catch { return null; }
}
registerCatalogs([() => require("../orbit-core/locales/shared/loading"), ...THREAD_CATALOGS]);

const TOPIC_KINDS = { task: "task", mention: "task", request: "task", decision: "decision", document: "document" };
const MAX_DEPTH = 2, REPLY_PEEK = 2;
const FOLD_STYLES = ["summary", "link", "none"];
const THREAD_EVENTS = Object.freeze(["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-comments:changed"]);
const THREAD_REFRESH_DELAY_MS = 16, CLAMP_MEASURE_DELAY_MS = 30, FOCUS_FLASH_DELAY_MS = 60, SENT_POST_KEEP_MS = 15000;
const UNAVAILABLE_MESSAGE = "This topic is unavailable, conflicted or read-only. Your draft is kept.";
const IDENTITY_CHANGED_MESSAGE = "Identity or view changed. Your draft is kept; retry after review.";
const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
const revision = record => JSON.stringify(record?.heads || []);
const known = message => threadCatalogs().some(catalog => Object.hasOwn(catalog, message));
const createdAt = record => String(record?.history?.[0]?.at || "");
const sameHeads = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());
let languageConfigured = false;
function prepareLanguage(app) {
  if (languageConfigured) return;
  languageConfigured = true;
  configureI18n(languageResolver(app, { preferredBy: "orbit-identity" }));
}
const listings = new WeakMap();
function sharedListing(api) {
  let revision = null;
  try { revision = typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch { revision = null; }
  if (revision === null || revision === undefined) return null;
  const cached = listings.get(api);
  if (cached?.revision === revision) return cached;
  const byTopic = new Map();
  for (const record of api.list("comment") || []) {
    const topic = commentTopic(record.values), key = `${topic.kind}\0${topic.id}`;
    if (byTopic.has(key)) byTopic.get(key).push(record); else byTopic.set(key, [record]);
  }
  const entry = { revision, byTopic, counts: new Map() };
  listings.set(api, entry);
  return entry;
}
function topicCount(api, kind, id) {
  const shared = sharedListing(api), key = `${kind}\0${id}`;
  if (!shared) return (api?.list?.("comment") || []).filter(record => { const topic = commentTopic(record.values); return topic.kind === kind && topic.id === id && !record.values.deleted; }).length;
  if (!shared.counts.has(key)) shared.counts.set(key, (shared.byTopic.get(key) || []).filter(record => !record.values.deleted).length);
  return shared.counts.get(key);
}
const providerIds = new WeakMap();
let providerCount = 0;
const providerId = api => {
  if (!api || typeof api !== "object") return 0;
  if (!providerIds.has(api)) providerIds.set(api, ++providerCount);
  return providerIds.get(api);
};
const hubs = new WeakMap();
function threadHub(app) {
  const existing = app && typeof app === "object" ? hubs.get(app) : null;
  if (existing) return existing;
  const threads = new Set();
  let refs = [], timer = null;
  const flush = () => {
    timer = null;
    for (const thread of [...threads]) {
      try { thread.refresh(); } catch (error) { require("../orbit-core/runtime/frame").reportUncaught(thread.root?.ownerDocument?.defaultView, error, "discussion.refresh-failed"); }
    }
  };
  const schedule = () => { if (timer === null && threads.size) timer = setTimeout(flush, THREAD_REFRESH_DELAY_MS); };
  const hub = {
    add(thread) {
      threads.add(thread);
      if (threads.size === 1 && typeof app?.workspace?.on === "function") refs = THREAD_EVENTS.map(name => app.workspace.on(name, schedule));
    },
    delete(thread) {
      if (!threads.delete(thread) || threads.size) return;
      for (const ref of refs) app?.workspace?.offref?.(ref);
      refs = [];
      if (timer !== null) { clearTimeout(timer); timer = null; }
    },
    get size() { return threads.size; },
    get listeners() { return refs.length; },
  };
  if (app && typeof app === "object") hubs.set(app, hub);
  return hub;
}
const relativeFormats = new Map();
function relativeFormat(lang) {
  if (!relativeFormats.has(lang)) {
    let format = null;
    try { format = new Intl.RelativeTimeFormat(lang, { numeric: "auto" }); } catch { format = null; }
    relativeFormats.set(lang, format);
  }
  return relativeFormats.get(lang);
}
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
function placeInOrder(container, nodes) {
  const children = [...container.children];
  if (children.length === nodes.length && children.every((child, index) => child === nodes[index])) return;
  const wanted = new Set(nodes);
  for (const child of children) if (!wanted.has(child)) child.remove();
  if (typeof container.insertBefore !== "function") { for (const item of nodes) container.appendChild(item); return; }
  nodes.forEach((item, index) => { const at = container.children[index]; if (at !== item) container.insertBefore(item, at || null); });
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
function excerpt(text, limit = 140) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim().slice(0, limit);
}
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
const labelOf = (members, login) => members.find(member => member?.id === login)?.label || (login ? `@${login}` : t("Unknown"));
const hiddenOf = (api, id) => { try { return api?.hidden?.("comment", id) || null; } catch { return null; } };
const heldOf = (api, id) => { try { return api?.held?.("comment", id) || null; } catch { return null; } };
const heldStub = (entry, rootId) => ({ id: entry.id, values: { owner: "", parentId: entry.parentId || rootId, deleted: false, text: "" }, heads: [], conflicts: {}, history: [{ at: entry.at || "" }], held: { hold: entry.hold, reason: entry.reason } });
const fallbackDrafts = new WeakMap();
function relativeTime(at, now = Date.now()) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((time - now) / 1000), size = Math.abs(seconds);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, span]) => size >= span) || ["minute", 60];
  const format = relativeFormat(language());
  if (!format) return new Date(time).toLocaleString();
  try { return format.format(Math.round(seconds / span), unit); }
  catch { return new Date(time).toLocaleString(); }
}

function renderDiscussion(parent, options = {}) {
  const { app, owner, topicId, sourcePath = "", drafts, notify = () => {}, onToggle = null, initiallyOpen = false, showComposer = false, placeholder = "" } = options;
  const topicKind = TOPIC_KINDS[options.topicKind];
  if (!topicKind) throw new Error("Invalid discussion context.");
  prepareLanguage(app);
  const draftStore = drafts instanceof Map ? drafts : (fallbackDrafts.get(app) || (() => { const store = new Map(); if (app && typeof app === "object") fallbackDrafts.set(app, store); return store; })());
  const peek = Number.isInteger(options.peek) && options.peek >= 0 ? options.peek : 1, pinRoot = options.pinRoot === true;
  const foldStyle = FOLD_STYLES.includes(options.foldStyle) ? options.foldStyle : "summary";
  const foldedByDefault = options.collapsed !== false;
  const key = `${topicKind}:${topicId}`;
  if (!draftStore.has(key)) draftStore.set(key, { text: "", open: false, parentId: "" });
  const draft = draftStore.get(key), doc = parent.ownerDocument, win = doc.defaultView;
  const component = new Component(); owner.addChild(component);
  const hub = threadHub(app);
  let alive = true, busy = false, expanded = Boolean(draft.toggled ? draft.open : draft.open || initiallyOpen), actionError = "", rowError = null, count = 0;
  let body = null, status = null, fold = null, thread = null, empty = null, start = null, startLabel = null, closeAll = null, slot = null;
  let editorBox = null, editorAvatar = null, context = null, contextText = null, stale = null, staleText = null, review = null, composerSlot = null, post = null, error = null, resizes = null;
  let composer = null, previewPath = "", writableNow = false, staleKind = "", topicBlocked = false, rowsBroken = false, foldKey = "";
  let editEditor = null, editForm = null, editError = null, pendingRebuild = false;
  let focusWanted = false, lastEditor = null, watching = false, measureTimer = null, measurePending = false;
  let lastShown = new Map(), confirmBox = null, releaseConfirm = () => {}, focusAfter = null, clamps = [];
  const rowStates = new Map(), bodies = new Map(), rows = new Map(), articles = new Map(), undoButtons = new Map(), moreButtons = new Map();
  const provider = () => {
    const api = app.plugins?.plugins?.["orbit-identity"]?.api;
    return api?.version === 1 ? api : null;
  };
  const root = node(parent, "section", "orbit-discussion");
  const toggle = kit.button(root, { icon: "message-square", variant: "quiet", size: "small" });
  toggle.classList.add("orbit-discussion-toggle");
  const badge = node(toggle, "span", "orbit-ui-btn-label orbit-discussion-count");

  function release(child) { if (child) component.removeChild(child); }
  function renderPath() {
    try {
      const api = provider();
      return (topicKind === "document" ? api?.comments?.location?.(topicId)?.path : topicKind === "task" ? api?.get("task", topicId)?.source?.path : "") || sourcePath;
    } catch { return sourcePath; }
  }
  const topicRevision = api => api?.comments?.revision(topicKind, topicId) || {};
  function reviewedRevision(api, captured) {
    const reviewed = captured && typeof captured === "object" ? { ...captured } : {};
    if (topicKind !== "document") return reviewed;
    let current = null;
    try { current = topicRevision(api); } catch { current = null; }
    if (current && Object.hasOwn(current, "expectedSourceHash")) reviewed.expectedSourceHash = current.expectedSourceHash;
    return reviewed;
  }
  function buildShell() {
    if (body || !alive) return;
    body = node(root, "div", "orbit-discussion-body");
    status = node(body, "p", "orbit-discussion-status"); status.setAttribute("role", "status");
    fold = node(body, "button", "orbit-discussion-fold"); fold.type = "button"; fold.hidden = true;
    thread = node(body, "div", "orbit-discussion-thread");
    empty = node(body, "p", "orbit-discussion-empty", "No comments yet."); empty.hidden = true;
    start = node(body, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-start"); start.type = "button";
    setIcon(node(start, "span", "orbit-discussion-start-icon"), "message-square-plus");
    startLabel = node(start, "span", "");
    closeAll = node(body, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-start orbit-discussion-close"); closeAll.type = "button"; closeAll.hidden = true;
    setIcon(node(closeAll, "span", "orbit-discussion-start-icon"), "check-circle-2");
    node(closeAll, "span", "", "Resolve discussion");
    closeAll.title = t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it.");
    slot = node(body, "div", "orbit-discussion-compose-slot");
    editorBox = node(slot, "div", "orbit-discussion-editor");
    editorAvatar = node(editorBox, "div", "orbit-discussion-avatar");
    const editorMain = node(editorBox, "div", "orbit-discussion-editor-main");
    context = node(editorMain, "div", "orbit-discussion-context");
    contextText = node(context, "span", "");
    action(context, "x", "Cancel reply", () => { stopReply(); composer?.focus(); });
    stale = node(editorMain, "div", "orbit-discussion-stale"); stale.setAttribute("role", "status");
    staleText = node(stale, "span", "");
    review = node(stale, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-review", "Review latest topic (keep draft)"); review.type = "button";
    composerSlot = node(editorMain, "div", "orbit-discussion-composer");
    const footer = node(editorMain, "div", "orbit-discussion-submit");
    node(footer, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
    const cancel = node(footer, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-cancel", "Cancel"); cancel.type = "button";
    post = node(footer, "button", "orbit-ui-btn mod-primary mod-small orbit-discussion-post", "Send"); post.type = "button";
    named(post, t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
    error = node(editorMain, "p", "orbit-discussion-error"); error.setAttribute("role", "alert");
    previewPath = renderPath();
    resizes = win?.ResizeObserver ? new win.ResizeObserver(() => scheduleMeasure()) : null;
    post.addEventListener("click", submit);
    cancel.addEventListener("click", () => cancelCompose());
    review.addEventListener("click", reviewLatest);
    start.addEventListener("click", () => openComposer());
    closeAll.addEventListener("click", () => closeDiscussion());
    fold.addEventListener("click", () => { draft.folded = !isFolded(); refresh(); });
    root.addEventListener("focusin", event => {
      const editor = [composer, editEditor].find(item => item?.el.contains(event.target));
      if (editor) { focusWanted = true; lastEditor = editor; watch(true); }
    });
    root.addEventListener("focusout", event => {
      if (event.relatedTarget && !root.contains(event.relatedTarget)) { focusWanted = false; watch(false); }
      if (pendingRebuild) setTimeout(() => { if (alive && pendingRebuild) refresh(); }, 0);
    });
  }
  function ensureComposer() {
    if (composer || !alive || !body) return composer;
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

  function records(api) {
    const shared = sharedListing(api);
    if (shared) return [...(shared.byTopic.get(`${topicKind}\0${topicId}`) || [])];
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
  function closeTargets(api, list = records(api)) {
    if (topicKind === "document" || typeof api?.comments?.resolve !== "function" || typeof api?.comments?.add !== "function") return null;
    const actor = api.getActor?.();
    if (!actor) return null;
    const state = topicState(topicKind, api.get(topicKind, topicId), list, { admins: adminsOf(api) });
    if (state.resolved || state.closedBy || !state.responsible.includes(actor)) return null;
    const open = state.roots.filter(item => !item.resolved), own = open.filter(item => item.owner === actor);
    if (!open.length || own.length === open.length) return null;
    const latest = list.filter(record => !record.values.deleted && !conflicted(record)).sort((a, b) => createdAt(a).localeCompare(createdAt(b))).at(-1);
    return { own, note: !(latest && !latest.values.parentId && own.some(item => item.id === latest.id)) };
  }
  function closeDiscussion() {
    void write(async live => {
      const targets = closeTargets(live);
      if (!targets) return;
      const revisionNow = () => { try { return topicRevision(live); } catch { return {}; } };
      for (const item of targets.own) await live.comments.resolve(item.id, true, { ...revisionNow(), expectedHeads: live.get("comment", item.id)?.heads || item.heads });
      if (!targets.note) return;
      const added = await live.comments.add({ topicKind, topicId, text: t("Marked this discussion as resolved."), ...revisionNow() });
      const written = added?.id ? live.get("comment", added.id) || added : null;
      if (written) await live.comments.resolve(written.id, true, { ...revisionNow(), expectedHeads: written.heads || [] });
    }, "", { control: closeAll });
  }
  function staleState(api) {
    if (!(draft.text || "").trim() || !api) return "";
    if (Object.hasOwn(draft, "actor") && draft.actor !== api.getActor()) return "actor";
    let current;
    try { current = topicRevision(api); } catch { return ""; }
    const captured = draft.topicRevision;
    if (!captured) return "topic";
    if (topicKind === "document" ? !sameHeads(captured.expectedTopicHeads, current.expectedTopicHeads) : JSON.stringify(captured) !== JSON.stringify(current)) return "topic";
    const target = draft.parentId && records(api).find(record => record.id === draft.parentId);
    return target && draft.parentHeads && revision(target) !== JSON.stringify(draft.parentHeads) ? "topic" : "";
  }
  function failureText(failure, row) {
    const message = failure instanceof Error ? failure.message : "";
    return known(message) ? t(message, failure?.values && typeof failure.values === "object" ? failure.values : {}) : t(row ? "The action failed. Refresh and try again." : "Could not save the comment. Your draft is kept. Review the topic and diagnostics before retrying.");
  }
  async function write(callback, row = "", { topic = true, lifecycle = false, control = null } = {}) {
    if (busy || !alive) return false;
    actionError = ""; rowError = null; busy = true; refresh();
    const running = (async () => {
      const api = provider(), actor = api?.getActor();
      const canProceed = () => Boolean(api) && (topic ? (lifecycle ? canWriteLifecycle(api) : available(api)) : healthyLifecycle(api));
      if (!canProceed()) throw new Error(UNAVAILABLE_MESSAGE);
      await api.refresh();
      if (!alive || provider() !== api || api.getActor() !== actor) throw new Error(IDENTITY_CHANGED_MESSAGE);
      if (!canProceed()) throw new Error(UNAVAILABLE_MESSAGE);
      await callback(api, actor);
    })();
    if (control?.isConnected) loadingKit().runBusy(control, () => running).catch(() => {});
    try {
      await running;
      notify();
      return true;
    } catch (failure) {
      const text = failureText(failure, Boolean(row));
      if (row) rowError = { id: row, message: text }; else actionError = text;
      return false;
    } finally { busy = false; if (alive) refresh(); }
  }

  function knownIds() { return new Set(records(provider()).map(record => record.id)); }
  function pendingPosts() { return Array.isArray(draft.pendingPosts) ? draft.pendingPosts : (draft.pendingPosts = []); }
  function dropPost(entry) { draft.pendingPosts = pendingPosts().filter(item => item !== entry); }
  function submit() {
    if (!alive || !body) return;
    updateComposer();
    if (post.disabled) return;
    const text = draft.text || "", parentId = draft.parentId || "";
    if (!text.trim()) return;
    let actor = "";
    try { actor = Object.hasOwn(draft, "actor") ? draft.actor : provider()?.getActor?.() || ""; } catch { actor = ""; }
    const entry = { token: newId(), text, parentId, parentHeads: draft.parentHeads ? [...draft.parentHeads] : undefined, topicRevision: draft.topicRevision ? { ...draft.topicRevision } : null,
      actor, at: new Date().toISOString(), state: "pending", known: knownIds(), recordId: "", message: "" };
    pendingPosts().push(entry);
    draft.text = ""; composer?.setValue("");
    draft.parentId = ""; draft.parentHeads = undefined;
    draft.compose = false; focusWanted = false; composer?.release?.();
    actionError = "";
    refresh();
    setTimeout(() => { if (alive && body && !start.hidden && !body.hidden && (doc.activeElement === doc.body || !doc.activeElement)) start.focus?.({ preventScroll: true }); }, 0);
    void sendPost(entry);
  }
  async function sendPost(entry) {
    const api = provider();
    try {
      if (!api || !available(api)) throw new Error(UNAVAILABLE_MESSAGE);
      const actor = api.getActor();
      if (entry.actor && entry.actor !== actor) throw new Error(IDENTITY_CHANGED_MESSAGE);
      await api.refresh();
      if (provider() !== api || api.getActor() !== actor) throw new Error(IDENTITY_CHANGED_MESSAGE);
      if (!available(api)) throw new Error(UNAVAILABLE_MESSAGE);
      if (entry.parentId) {
        const parentRecord = records(api).find(record => record.id === entry.parentId);
        if (!parentRecord || conflicted(parentRecord) || parentRecord.values.deleted) throw new Error("The reply target is unavailable or conflicted. Your draft is kept.");
      }
      let result;
      if (api.comments) {
        const reviewed = reviewedRevision(api, entry.topicRevision), replyId = entry.parentId || (topicKind === "document" ? topicId : "");
        result = await api.comments.add({ topicKind, topicId, parentId: replyId, text: entry.text, ...reviewed,
          expectedParentHeads: entry.parentHeads || (topicKind === "document" ? reviewed.expectedTopicHeads : undefined) });
      } else result = await api.mutate("comment", newId(), {
        taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "",
        parentId: entry.parentId, text: entry.text, deleted: false,
      });
      entry.state = "sent"; entry.recordId = typeof result?.id === "string" ? result.id : entry.recordId; entry.sentAt = Date.now();
      notify();
    } catch (failure) {
      if (entry.recordId) { entry.state = "sent"; entry.sentAt = Date.now(); return; }
      entry.state = "failed"; entry.message = failureText(failure, false);
      if (!(draft.text || "").trim()) restorePost(entry);
    } finally { if (alive) refresh(); }
  }
  function restorePost(entry) {
    dropPost(entry);
    draft.text = entry.text; draft.parentId = entry.parentId; draft.parentHeads = entry.parentHeads ? [...entry.parentHeads] : undefined;
    if (entry.topicRevision) draft.topicRevision = entry.topicRevision;
    if (entry.actor) draft.actor = entry.actor;
    draft.compose = true; draft.open = true; expanded = true;
    actionError = entry.message;
    if (alive && composer && !String(composer.getValue() || "").trim()) composer.setValue(entry.text);
  }
  function retryPost(entry) {
    entry.state = "pending"; entry.message = ""; entry.known = knownIds();
    refresh();
    return sendPost(entry);
  }
  function editFailedPost(entry) {
    dropPost(entry);
    const current = draft.text || "";
    draft.text = current.trim() ? `${entry.text}\n\n${current}` : entry.text;
    if (!draft.parentId && entry.parentId && records(provider()).some(record => record.id === entry.parentId && !record.values.deleted)) { draft.parentId = entry.parentId; draft.parentHeads = entry.parentHeads; }
    if (!current.trim() && entry.topicRevision) draft.topicRevision = entry.topicRevision;
    draft.compose = true; expanded = true; draft.open = true; actionError = "";
    refresh(); ensureComposer()?.layout(); composer?.focus();
  }
  function settlePosts(list) {
    const ids = new Set(list.map(record => record.id)), now = Date.now();
    draft.pendingPosts = pendingPosts().filter(entry => {
      if (entry.state === "failed") return true;
      const landed = entry.recordId && ids.has(entry.recordId) ? entry.recordId
        : list.find(record => !entry.known?.has(record.id) && record.values.owner === entry.actor && (record.values.text || "") === entry.text
          && (record.values.parentId || "") === (entry.parentId || (topicKind === "document" ? topicId : "")))?.id;
      if (landed) {
        entry.recordId = landed;
        const shown = bodies.get(`pending:${entry.token}`);
        if (shown && shown.text === entry.text && !bodies.has(landed)) { bodies.delete(`pending:${entry.token}`); bodies.set(landed, shown); }
        return false;
      }
      return !(entry.state === "sent" && now - (entry.sentAt || 0) > SENT_POST_KEEP_MS);
    });
  }
  function reviewLatest() {
    try {
      const api = provider();
      if (!available(api)) throw new Error();
      const parentRecord = draft.parentId && records(api).find(record => record.id === draft.parentId);
      if (draft.parentId && (!parentRecord || conflicted(parentRecord))) throw new Error();
      draft.topicRevision = topicRevision(api); draft.actor = api.getActor();
      draft.parentHeads = parentRecord ? [...parentRecord.heads] : undefined;
      actionError = "";
    } catch { actionError = t(UNAVAILABLE_MESSAGE); }
    refresh();
  }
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
    if (start && !start.hidden) start.focus?.({ preventScroll: true });
  }
  function openComposer() { draft.compose = true; expanded = true; draft.open = true; refresh(); ensureComposer()?.layout(); composer?.focus(); }
  function placeComposer() {
    if (!body) return;
    const target = (draft.parentId && rows.get(draft.parentId)) || slot;
    if (editorBox.parentNode === target) return;
    const focused = Boolean(composer?.hasFocus());
    moveNode(target, editorBox);
    if (focused && !composer.hasFocus()) composer.focus();
  }
  const formKeyOf = id => `${draft.editId === id ? "edit" : ""}:${draft.confirm?.id === id ? "confirm" : ""}:${draft.parentId === id ? "reply" : ""}`;
  function rowFrozen(state) {
    if (!state || !state.el || state.formKey !== formKeyOf(state.id)) return false;
    const active = doc.activeElement;
    if (state.edit && draft.editId === state.id && editForm === state.edit.form && editForm.isConnected !== false) return true;
    if (state.confirm && draft.confirm?.id === state.id && state.confirm.contains(active)) return true;
    return Boolean(state.main && draft.parentId === state.id && state.main.contains(editorBox)
      && (editorBox.contains(active) || composer?.hasFocus() || composer?.composing || (draft.text || "").trim()));
  }

  function editComment(state, record, api, base) {
    const main = state.main;
    const form = editForm = node(main, "div", "orbit-discussion-edit");
    const formOwner = new Component(); component.addChild(formOwner);
    const conflictFields = Object.keys(record.conflicts || {});
    const supported = conflictFields.every(field => ["text", "deleted"].includes(field));
    const cancelEdit = () => {
      if (draft.editDrafts) delete draft.editDrafts[record.id];
      draft.editId = ""; draft.editText = ""; draft.editOriginal = ""; actionError = ""; refresh();
    };
    const save = () => { if (saveButton.disabled) return; void write(async (live, actor) => {
      const current = live.get("comment", record.id);
      if (!current || current.values.owner !== actor) throw new Error("Only the comment owner can edit it.");
      if (revision(current) !== draft.editHeads) throw new Error("Comment changed. Keep your draft and reopen editing to review the latest version.");
      if (!supported || (conflictFields.length && !draft.resolve)) throw new Error("Confirm every comment conflict before saving.");
      const saved = draft.editText;
      if (!saved?.trim()) throw new Error("Enter comment text.");
      if (draft.editActor && actor !== draft.editActor) throw new Error(IDENTITY_CHANGED_MESSAGE);
      const editOptions = { ...reviewedRevision(live, draft.editContext), expectedHeads: current.heads, resolve: conflictFields.length > 0 };
      if (live.comments) await live.comments.edit(current.id, { text: saved, deleted: false }, editOptions);
      else await live.mutate("comment", current.id, { text: saved, deleted: false }, editOptions);
      if (draft.editText === saved) {
        if (draft.editDrafts) delete draft.editDrafts[record.id];
        draft.editId = ""; draft.editText = ""; draft.editOriginal = "";
      }
    }, "", { control: saveButton }); };
    editEditor = createLiveEditor(app, form, {
      owner: formOwner, value: draft.editText || "", sourcePath: renderPath,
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
      for (const candidate of record.conflicts.text || []) void liveMarkdown(app, formOwner, node(form, "div", "orbit-discussion-version orbit-ui-markdown"), renderPath).update(candidate.value);
      const label = node(form, "label", "orbit-discussion-note");
      const confirm = node(label, "input", ""); confirm.type = "checkbox"; confirm.checked = Boolean(draft.resolve);
      node(label, "span", "", "Resolve all comment conflicts with my text");
      confirm.addEventListener("change", () => { draft.resolve = confirm.checked; });
    }
    const buttons = node(form, "div", "orbit-discussion-submit");
    const cancelButton = node(buttons, "button", "orbit-ui-btn mod-quiet mod-small", "Cancel"); cancelButton.type = "button"; cancelButton.addEventListener("click", cancelEdit);
    const saveButton = node(buttons, "button", "orbit-ui-btn mod-primary mod-small", "Save comment"); saveButton.type = "button";
    state.controls.push([saveButton, !base.writable || !supported || record.values.owner !== base.actor]);
    saveButton.addEventListener("click", save);
    editError = node(form, "p", "orbit-discussion-error"); editError.setAttribute("role", "alert");
    state.edit = { form, editor: editEditor, error: editError, owner: formOwner };
  }

  function reactions(state, tools, record, base) {
    const { api, actor } = base, main = state.main, row = state.el;
    const summary = api.comments.reactions(record.id);
    const own = api.get("reaction", `${record.id}--${actor}`);
    const blocked = !base.writable || conflicted(own);
    const pills = node(main, "div", "orbit-discussion-reactions");
    const react = (value, control) => () => { void write(async live => {
      if (live.getActor() !== actor) throw new Error(IDENTITY_CHANGED_MESSAGE);
      await live.comments.react(record.id, summary.own === value ? "neutral" : value, { ...reviewedRevision(live, base.topicHeads), expectedCommentHeads: record.heads, expectedHeads: own?.heads || [] });
    }, record.id, { control: control() }); };
    for (const [value, icon, label] of [["like", "thumbs-up", "Like"], ["dislike", "thumbs-down", "Dislike"]]) {
      if (tools) {
        const quick = action(tools, icon, label, null, "orbit-comment-reaction");
        quick.addEventListener("click", react(value, () => quick));
        quick.setAttribute("aria-pressed", String(summary.own === value));
        state.controls.push([quick, blocked]);
      }
      if (!summary[value]) continue;
      let pill = null;
      pill = kit.button(pills, { icon, label: String(summary[value]), size: "small", tooltip: `${t(label)} · ${summary[value]}`, pressed: summary.own === value, disabled: busy || blocked, onClick: react(value, () => pill) });
      pill.classList.add("orbit-discussion-reaction"); pill.classList.toggle("is-own", summary.own === value);
      state.controls.push([pill, blocked]);
    }
    if (!pills.children.length) pills.remove();
    if (!conflicted(own) || !tools) return;
    const conflict = node(row, "div", "orbit-discussion-note");
    node(conflict, "span", "", "Your reaction conflicts. Review it before replacing or withdrawing it.");
    for (const version of own.conflicts.value || []) node(conflict, "span", "", `${t(version.value === "like" ? "Like" : version.value === "dislike" ? "Dislike" : "Withdraw reaction")} · ${version.at || ""}`);
    for (const value of ["like", "dislike", "neutral"]) {
      const resolve = node(conflict, "button", "orbit-ui-btn mod-small", value === "like" ? "Resolve as Like" : value === "dislike" ? "Resolve as Dislike" : "Withdraw reaction");
      resolve.type = "button";
      state.controls.push([resolve, !base.writable]);
      resolve.addEventListener("click", () => { void write(async live => {
        if (live.getActor() !== actor) throw new Error(IDENTITY_CHANGED_MESSAGE);
        await live.comments.react(record.id, value, { ...reviewedRevision(live, base.topicHeads), expectedCommentHeads: record.heads, expectedHeads: own.heads, resolve: true });
      }, record.id, { control: resolve }); });
    }
  }
  function reactionKey(api, record, actor) {
    if (!api?.comments?.react || conflicted(record)) return null;
    const own = api.get("reaction", `${record.id}--${actor}`);
    return [api.comments.reactions(record.id), own?.heads || [], Object.keys(own?.conflicts || {}), own?.conflicts?.value || null];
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
      await setDeleted(live, actor, record.id, true, reviewedRevision(live, topicHeads));
      if (draft.parentId === record.id) { draft.parentId = ""; draft.parentHeads = undefined; }
      if (draft.editDrafts) delete draft.editDrafts[record.id];
      if (draft.editId === record.id) { draft.editId = ""; draft.editText = ""; draft.editOriginal = ""; }
    }, record.id, { lifecycle: true }).then(done => { if (done) settleFocus(record.id); });
  }
  function restoreComment(record, mode, control) {
    void write(async (live, actor) => {
      if (mode !== "receipt") {
        let heads = {};
        try { heads = topicRevision(live); } catch { heads = {}; }
        return setDeleted(live, actor, record.id, false, heads);
      }
      const hidden = hiddenOf(live, record.id);
      if (!hidden) throw new Error("This deletion no longer exists. Refresh to see the current list.");
      if (hidden.actor !== actor && !adminAccess(live, actor).admin) throw new Error("Only the member who deleted these items can restore them.");
      if (typeof live.comments?.undo === "function") await live.comments.undo(record.id);
      else if (typeof live.restore === "function") await live.restore(hidden.receipt);
      else throw new Error("Update Orbit Identity to delete comments.");
    }, record.id, { topic: mode !== "receipt", lifecycle: mode !== "receipt", control }).then(done => { if (!done) return; focusAfter = { kind: "more", id: record.id }; if (alive) applyFocus(); });
  }
  function purgeComment(record, control) {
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
    }, record.id, { topic: false, control }).then(done => { if (done) settleFocus(record.id); });
  }
  function settleFocus(id) { focusAfter = { kind: "undo", id }; if (alive) applyFocus(); }
  function applyFocus() {
    const target = focusAfter; focusAfter = null;
    if (!target || !alive) return;
    const el = target.kind === "undo" ? undoButtons.get(target.id) : target.kind === "confirm" ? confirmBox?.querySelector?.(".orbit-discussion-confirm-cancel") : target.kind === "more" ? moreButtons.get(target.id) : null;
    const fallback = start && !start.hidden && body && !body.hidden ? start : toggle;
    try { (el && el.isConnected !== false ? el : fallback).focus?.({ preventScroll: true }); } catch {}
  }
  function openConfirm(record) { draft.confirm = { id: record.id }; rowError = null; focusAfter = { kind: "confirm" }; refresh(); applyFocus(); }
  function closeConfirm(id) { draft.confirm = null; focusAfter = { kind: "more", id }; refresh(); applyFocus(); }
  function confirmPanel(state, record, replies) {
    const box = node(state.main, "div", "orbit-discussion-confirm");
    box.setAttribute("role", "group");
    const question = replies ? t(replies === 1 ? "Delete this comment and its reply?" : "Delete this comment and its {count} replies?", { count: replies }) : t("Delete this comment?");
    named(box, question);
    node(box, "p", "orbit-discussion-confirm-title").textContent = question;
    node(box, "p", "orbit-discussion-confirm-text", replies ? "No member will see them any more. The record stays in Git, and an agent can restore it." : "No member will see it any more. The record stays in Git, and an agent can restore it.");
    const buttons = node(box, "div", "orbit-discussion-submit");
    const keep = node(buttons, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-confirm-cancel", "Cancel"); keep.type = "button";
    keep.addEventListener("click", () => closeConfirm(record.id));
    const remove = node(buttons, "button", "orbit-ui-btn mod-danger mod-small orbit-discussion-confirm-delete", "Delete permanently"); remove.type = "button";
    state.controls.push([remove, false]);
    remove.addEventListener("click", () => purgeComment(record, remove));
    box.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation?.(); closeConfirm(record.id); } });
    releaseConfirm();
    releaseConfirm = escapeScope(app, box);
    state.confirm = box;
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
    live.forEach(([text, more], index) => {
      const size = sizes[index], unfolded = !size;
      if (size) text.classList.toggle("orbit-ui-clamp", Number.isFinite(size.cap) && size.height >= size.cap - 1 && size.scroll - size.height > 2);
      more.hidden = !unfolded && !text.classList.contains("orbit-ui-clamp");
      const label = t(unfolded ? "Show less" : "Show more");
      if (more.textContent !== label) relabel(more, label);
      more.setAttribute("aria-expanded", String(unfolded));
    });
  }
  function scheduleMeasure() {
    if (measureTimer !== null || !alive) return;
    measureTimer = setTimeout(() => { measureTimer = null; measure(clamps); }, CLAMP_MEASURE_DELAY_MS);
  }

  const isFolded = () => foldStyle !== "none" && (draft.folded ?? foldedByDefault);
  function renderFold(folded, order, api, members) {
    const byTime = [...order].sort((a, b) => createdAt(a.record).localeCompare(createdAt(b.record)));
    const people = folded ? [...new Set([...byTime].reverse().map(entry => entry.record.values.owner).filter(Boolean))].slice(0, 3) : [];
    const last = createdAt(byTime.at(-1)?.record);
    const signature = JSON.stringify([foldStyle, folded, order.length, people, people.map(login => labelOf(members, login)), folded ? excerpt(order[0]?.record.values.text) : "", folded ? last : "", language()]);
    if (signature === foldKey) return;
    foldKey = signature; fold.orbitTime = null;
    fold.replaceChildren(); fold.className = `orbit-discussion-fold is-${foldStyle}${foldStyle === "link" ? " orbit-ui-btn mod-link mod-small" : ""}`;
    fold.setAttribute("aria-expanded", String(!folded));
    if (foldStyle === "link") { node(fold, "span", "orbit-ui-btn-label").textContent = folded ? t("Show all {count} comments", { count: order.length }) : t("Show less"); return; }
    setIcon(node(fold, "span", "orbit-discussion-fold-icon"), folded ? "chevron-right" : "chevron-down");
    const line = node(fold, "span", "orbit-discussion-fold-main");
    if (folded) {
      const avatars = node(line, "span", "orbit-discussion-people");
      for (const login of people) {
        try { api?.renderPerson?.(avatars, login, { members }); } catch {}
      }
    }
    node(line, "span", "orbit-discussion-fold-count").textContent = t("{count} comments", { count: order.length });
    if (!folded) return;
    node(line, "span", "orbit-discussion-excerpt").textContent = excerpt(order[0]?.record.values.text);
    if (Number.isFinite(Date.parse(last))) {
      const time = node(line, "time", "orbit-discussion-time"); time.dateTime = last;
      time.title = new Date(last).toLocaleString(language()); time.textContent = relativeTime(last);
      fold.orbitTime = [time, last];
    }
  }

  function pendingUndo(api, list) {
    const actor = api?.getActor?.(), now = Date.now(), undo = new Map(), present = new Set(list.map(record => record.id)), ghosts = [];
    for (const record of list) { const found = recentDeletion(record, null, actor, now); if (found) undo.set(record.id, found); }
    for (const [id, previous] of lastShown) {
      if (present.has(id)) continue;
      const found = recentDeletion(null, hiddenOf(api, id), actor, now);
      if (!found) continue;
      const parentRecord = lastShown.get(previous.values.parentId);
      if (parentRecord && !present.has(parentRecord.id) && hiddenOf(api, parentRecord.id)?.receipt === found.receipt) continue;
      undo.set(id, found); ghosts.push(previous.purged ? previous : { ...previous, purged: true });
    }
    for (const found of undo.values()) settleAt(app, found.until);
    return { undo, ghosts };
  }
  function pendingRecords(actor) {
    return pendingPosts().filter(entry => !entry.recordId || entry.state === "failed").map(entry => ({
      id: `pending:${entry.token}`, heads: [], conflicts: {}, history: [{ at: entry.at }], pending: entry,
      values: { owner: entry.actor || actor || "", parentId: entry.parentId || (topicKind === "document" ? topicId : ""), text: entry.text, deleted: false },
    }));
  }

  function heldEntries(api) { try { return api?.comments?.heldIn?.(topicKind, topicId) || []; } catch { return []; } }
  function threadLayout(api, list, base) {
    const { undo, ghosts } = pendingUndo(api, list);
    const all = [...list, ...ghosts, ...pendingRecords(base.actor)], byId = new Map(all.map(record => [record.id, record]));
    for (const entry of heldEntries(api)) {
      if (byId.has(entry.id)) continue;
      const stub = heldStub(entry, topicKind === "document" && entry.id !== topicId ? topicId : "");
      byId.set(entry.id, stub); all.push(stub);
    }
    for (const record of [...all]) {
      const parentId = record.values.parentId;
      if (!parentId || byId.has(parentId) || conflicted(record)) continue;
      const held = heldOf(api, parentId);
      if (!held && !hiddenOf(api, parentId)) continue;
      const stub = held ? heldStub({ id: parentId, hold: held.hold, reason: held.reason, at: createdAt(record) }, "")
        : { id: parentId, values: { owner: "", parentId: "", deleted: true }, heads: [], conflicts: {}, history: [{ at: createdAt(record) }], receiptHidden: true };
      byId.set(parentId, stub); all.push(stub);
    }
    all.sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const children = new Map();
    for (const record of all) {
      const parentId = !conflicted(record) && byId.has(record.values.parentId) && record.values.parentId !== record.id ? record.values.parentId : "";
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(record);
    }
    const kindOf = record => record.held ? "held" : record.pending ? "pending" : undo.has(record.id) ? "undo" : record.receiptHidden ? "hidden" : record.values.deleted ? "deleted" : "live";
    const visible = new Set(), visited = new Set();
    for (const first of all) {
      const stack = [[first, false]];
      while (stack.length) {
        const [record, exit] = stack.pop();
        if (exit) {
          if (["live", "undo", "pending", "held"].includes(kindOf(record)) || (children.get(record.id) || []).some(child => visible.has(child.id))) visible.add(record.id);
          continue;
        }
        if (visited.has(record.id)) continue;
        visited.add(record.id); stack.push([record, true]);
        for (const child of children.get(record.id) || []) if (!visited.has(child.id)) stack.push([child, false]);
      }
    }
    const order = [], seen = new Set();
    const walk = first => {
      const waiting = first.map(record => [record, 0, null]).reverse();
      while (waiting.length) {
        const [record, depth, parentRecord] = waiting.pop();
        if (seen.has(record.id)) continue;
        seen.add(record.id);
        if (!visible.has(record.id)) continue;
        order.push({ record, depth, parentRecord, kind: kindOf(record) });
        waiting.push(...(children.get(record.id) || []).map(child => [child, depth + 1, record]).reverse());
      }
    };
    walk(children.get("") || []);
    for (const record of all) if (!seen.has(record.id)) walk([record]);
    const live = order.filter(entry => entry.kind === "live" || entry.kind === "held");
    const pinned = new Set([draft.parentId, draft.editId, draft.confirm?.id].filter(Boolean));
    const latest = new Set(live.map((entry, index) => [entry, index]).sort(([a, i], [b, j]) => createdAt(b.record).localeCompare(createdAt(a.record)) || j - i)
      .slice(0, peek).map(([entry]) => entry.record.id));
    if (pinRoot) { const first = live.find(entry => entry.depth === 0); if (first) latest.add(first.record.id); }
    const foldable = foldStyle !== "none" && live.length > Math.max(peek, 1);
    const foldedNow = foldable && isFolded() && order.every(entry => !pinned.has(entry.record.id) || latest.has(entry.record.id));
    const rootId = live.find(entry => entry.depth === 0)?.record.id || "";
    const earlier = pinRoot && foldedNow ? live.filter(entry => !latest.has(entry.record.id)).length : 0;
    const hiddenReplies = new Set(), moreAfter = new Map();
    for (let i = 0; i < order.length;) {
      let j = i + 1;
      while (j < order.length && order[j].depth > 0) j++;
      const replies = order.slice(i + 1, j), middle = replies.slice(1, -1).filter(entry => !["undo", "pending"].includes(entry.kind)), rootId = order[i].record.id;
      if (!foldedNow && replies.length > REPLY_PEEK && middle.length && !(draft.replies || []).includes(rootId) && !middle.some(entry => pinned.has(entry.record.id))) {
        for (const entry of middle) hiddenReplies.add(entry.record.id);
        moreAfter.set(replies[0].record.id, { root: rootId, count: middle.length });
      }
      i = j;
    }
    const liveReplies = record => {
      if (topicKind === "document" && record.id === topicId) return list.filter(item => item.id !== record.id && !item.values.deleted && !conflicted(item)).length;
      let total = 0; const stack = [...(children.get(record.id) || [])], counted = new Set([record.id]);
      while (stack.length) { const item = stack.pop(); if (counted.has(item.id)) continue; counted.add(item.id); if (kindOf(item) === "live") total++; stack.push(...(children.get(item.id) || [])); }
      return total;
    };
    const detached = record => {
      const walked = new Set([record.id]);
      for (let parentId = record.values.parentId; parentId; parentId = byId.get(parentId)?.values.parentId) {
        const parentRecord = byId.get(parentId), gone = Boolean(parentRecord?.receiptHidden || parentRecord?.purged);
        if (!parentRecord || gone || walked.has(parentId)) return gone;
        walked.add(parentId);
      }
      return false;
    };
    const originOf = record => {
      let origin = record;
      for (const walked = new Set(); origin?.values.parentId && byId.has(origin.values.parentId) && !walked.has(origin.id);) { walked.add(origin.id); origin = byId.get(origin.values.parentId); }
      return origin;
    };
    const docRoot = topicKind === "document" ? byId.get(topicId) || api?.get?.("comment", topicId) : null;
    const lifecycleAllowed = base.writable || (topicKind === "document" && base.canHealthy && Boolean(docRoot) && !docRoot.receiptHidden && (docRoot.values?.owner === base.actor || base.access.admin));
    return { order, live, latest, foldable, foldedNow, earlier, rootId, hiddenReplies, moreAfter, undo, liveReplies, detached, originOf, lifecycleAllowed, kindOf };
  }

  function rowItem(entry, layout, base) {
    const { record, depth, parentRecord, kind } = entry, id = record.id;
    const hidden = kind === "undo" || kind === "pending" ? false : layout.foldedNow ? !layout.latest.has(id) : layout.hiddenReplies.has(id);
    const login = record.values.owner, own = Boolean(login) && login === base.actor, manage = own || (Boolean(login) && base.access.admin);
    const purgeAllowed = base.writable || (base.canHealthy && !record.receiptHidden && (own || base.access.admin));
    const row = { entry, hidden, own, manage, purgeAllowed, peeked: layout.foldedNow && !hidden };
    const shared = [kind, depth, hidden, row.peeked, rowError?.id === id ? rowError.message : "", Boolean(record.values.parentId), Boolean(record.values.resolved), base.providerId, base.language];
    let detail;
    if (kind === "held") detail = [record.held.hold, record.held.reason, createdAt(record)];
    else if (kind === "pending") detail = [record.pending.state, record.pending.message, record.values.text, labelOf(base.members, login), parentRecord ? [layout.kindOf(parentRecord), parentRecord.values.owner] : null];
    else if (kind !== "live") {
      const confirming = draft.confirm?.id === id && manage && !base.readOnly;
      detail = [layout.undo.get(id)?.mode || "", manage, base.readOnly, layout.lifecycleAllowed, purgeAllowed, conflicted(record), confirming, confirming ? layout.liveReplies(record) : 0];
    } else {
      const editing = own && !base.readOnly && draft.editId === id, cut = layout.detached(record), origin = layout.originOf(record);
      const attribution = attributionOf(base.api, record);
      row.editing = editing; row.cut = cut; row.origin = origin; row.attribution = attribution;
      row.replies = (own || manage) ? layout.liveReplies(record) : 0;
      detail = [record.heads, Object.keys(record.conflicts || {}), record.values.text, login, labelOf(base.members, login), base.colors.get(login) ?? null,
        depth > 0 && parentRecord ? [layout.kindOf(parentRecord), labelOf(base.members, parentRecord.values.owner)] : null, createdAt(record),
        (record.history || []).slice(1).some(event => Object.hasOwn(event?.patch || {}, "text")), Boolean(origin?.values.resolved), cut, editing,
        draft.confirm?.id === id, row.replies, base.writable, base.readOnly, own, manage, base.access.admin, layout.lifecycleAllowed, purgeAllowed,
        base.topicKey, reactionKey(base.api, record, base.actor), attribution ? [attribution.authors, attribution.agent.harness, attribution.agent.model] : null];
    }
    return { key: id, sig: JSON.stringify([shared, detail]), build: () => buildRow(row, base, layout) };
  }

  function bodyFor(id, text) {
    let entry = bodies.get(id);
    if (entry && entry.text !== text) { dropBody(id); entry = null; }
    if (entry) return entry;
    const holder = doc.createElement("div");
    const el = node(holder, "div", "orbit-discussion-text orbit-ui-markdown");
    const more = kit.button(holder, { label: t("Show more"), variant: "link" }); more.classList.add("orbit-discussion-more-text"); more.hidden = true;
    more.addEventListener("click", () => {
      const open = new Set(draft.unclamped || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      draft.unclamped = [...open]; measure([[el, more, id]]);
    });
    entry = { id, text, el, more, owner: null, rendered: false };
    bodies.set(id, entry);
    return entry;
  }
  function showBody(entry) {
    if (entry.rendered || !alive) return;
    entry.rendered = true;
    entry.owner = new Component(); component.addChild(entry.owner);
    void liveMarkdown(app, entry.owner, entry.el, renderPath).update(entry.text).then(() => {
      try { const rendered = entry.el.children?.[0]; if (rendered && resizes) resizes.observe(rendered); } catch {}
      scheduleMeasure();
    }, () => {});
  }
  function dropBody(id) {
    const entry = bodies.get(id);
    if (!entry) return;
    bodies.delete(id);
    release(entry.owner);
    entry.el.remove(); entry.more.remove();
  }

  function buildRow(row, base, layout) {
    const { entry, hidden } = row, { record, depth, kind } = entry, id = record.id;
    const el = doc.createElement("article"); el.className = "orbit-discussion-comment";
    const state = { id, el, main: null, controls: [], time: null, body: null, edit: null, confirm: null, undo: null, more: null, live: false, article: kind !== "pending" && !record.receiptHidden, formKey: formKeyOf(id) };
    el.classList.toggle("is-reply", depth > 0); el.classList.toggle("is-deep", depth > MAX_DEPTH);
    el.classList.toggle("is-placeholder", kind !== "live" && kind !== "pending"); el.classList.toggle("is-undo", kind === "undo");
    el.classList.toggle("is-resolved", kind === "live" && !record.values.parentId && Boolean(record.values.resolved));
    el.style.setProperty("--discussion-depth", Math.min(depth, MAX_DEPTH));
    el.hidden = hidden; el.classList.toggle("is-peek", row.peeked);
    const avatar = node(el, "div", "orbit-discussion-avatar");
    const main = state.main = node(el, "div", "orbit-discussion-main");
    const login = record.values.owner;
    if (kind === "held") {
      node(avatar, "span", "orbit-discussion-ghost").setAttribute("aria-hidden", "true");
      const line = node(main, "div", "orbit-discussion-meta orbit-discussion-deleted orbit-discussion-held");
      node(line, "span", "orbit-discussion-deleted-text", "This comment cannot be read on this device.");
      node(line, "span", "orbit-discussion-held-reason", record.held.hold === "newer" ? "Written by a newer build." : "Its file needs repair.");
      el.classList.add("is-held"); el.dataset.held = record.held.hold === "newer" ? "newer" : "repair";
    } else if (kind === "pending") {
      buildPendingRow(state, entry, avatar, base, layout);
    } else if (kind !== "live") {
      node(avatar, "span", "orbit-discussion-ghost").setAttribute("aria-hidden", "true");
      const line = node(main, "div", "orbit-discussion-meta orbit-discussion-deleted");
      if (kind === "undo") {
        node(line, "span", "orbit-discussion-deleted-text", "Deleted");
        node(line, "span", "orbit-discussion-separator").textContent = "·";
        let restore = null;
        restore = kit.button(line, { label: t("Undo"), variant: "link", size: "small", disabled: busy, onClick: () => restoreComment(record, layout.undo.get(id)?.mode, restore) });
        restore.classList.add("orbit-discussion-undo");
        state.undo = restore; state.controls.push([restore, false]);
      } else node(line, "span", "orbit-discussion-deleted-text", "This comment was deleted");
      if (kind === "deleted" && row.manage && !base.readOnly) {
        const tools = node(el, "div", "orbit-discussion-actions");
        const more = action(tools, "more-horizontal", "More actions", () => openMenu(more, [
          { title: "Restore", icon: "rotate-ccw", disabled: busy || !layout.lifecycleAllowed || conflicted(record), action: () => restoreComment(record, "soft") },
          { title: "Delete permanently", icon: "trash-2", warning: true, disabled: busy || !row.purgeAllowed, action: () => openConfirm(record) },
        ]));
        more.setAttribute("aria-haspopup", "menu"); state.more = more;
      }
      if (draft.confirm?.id === id && row.manage && !base.readOnly) confirmPanel(state, record, layout.liveReplies(record));
    } else {
      buildLiveRow(state, row, base, layout, avatar);
    }
    if (rowError?.id === id) { const failure = node(main, "p", "orbit-discussion-error", rowError.message); failure.setAttribute("role", "alert"); }
    if (login && kind === "live") el.style.setProperty("--orbit-person-hue", String(base.colors.get(login)));
    return state;
  }
  function buildPendingRow(state, entry, avatar, base, layout) {
    const { record, depth, parentRecord } = entry, pending = record.pending, main = state.main, login = record.values.owner;
    try { base.api?.renderPerson?.(avatar, login, { members: base.members }); } catch {}
    const meta = node(main, "div", "orbit-discussion-meta");
    node(meta, "span", "orbit-discussion-author-name").textContent = labelOf(base.members, login);
    if (depth > 0 && parentRecord) node(meta, "span", "orbit-discussion-reply-to").textContent = `↳ ${layout.kindOf(parentRecord) === "live" ? labelOf(base.members, parentRecord.values.owner) : t(layout.kindOf(parentRecord) === "held" ? "Unreadable comment" : "Deleted comment")}`;
    const shown = bodyFor(record.id, record.values.text);
    main.appendChild(shown.el); main.appendChild(shown.more);
    showBody(shown); state.body = shown;
    if (pending.state === "failed") {
      loadingKit().markFailed(main, { message: pending.message, retry: () => retryPost(pending) });
      const edit = kit.button(main, { label: t("Edit"), icon: "pencil", variant: "link", size: "small", onClick: () => editFailedPost(pending) });
      edit.classList.add("orbit-discussion-pending-edit");
    } else loadingKit().markPending(state.el);
  }
  function buildLiveRow(state, row, base, layout, avatar) {
    const { record, depth, parentRecord } = row.entry, { api, members } = base, id = record.id, main = state.main, login = record.values.owner;
    try { api?.renderPerson?.(avatar, login, { members }); } catch {}
    state.live = true;
    const meta = node(main, "div", "orbit-discussion-meta");
    if (row.attribution) agentTags().renderAgentTags(meta, { agent: row.attribution.agent, authors: row.attribution.authors, members, className: "orbit-discussion-agent" });
    else node(meta, "span", "orbit-discussion-author-name").textContent = labelOf(members, login);
    if (depth > 0 && parentRecord) node(meta, "span", "orbit-discussion-reply-to").textContent = `↳ ${layout.kindOf(parentRecord) === "live" ? labelOf(members, parentRecord.values.owner) : t(layout.kindOf(parentRecord) === "held" ? "Unreadable comment" : "Deleted comment")}`;
    const at = createdAt(record);
    if (at && Number.isFinite(Date.parse(at))) {
      const time = node(meta, "time", "orbit-discussion-time"); time.dateTime = at;
      time.title = new Date(at).toLocaleString(language()); time.textContent = relativeTime(at); state.time = [time, at];
    }
    if ((record.history || []).slice(1).some(event => Object.hasOwn(event?.patch || {}, "text"))) node(meta, "span", "orbit-discussion-edited", "Edited");
    if (!record.values.parentId && record.values.resolved) node(meta, "span", "orbit-ui-chip orbit-discussion-badge", "Resolved").dataset.tone = "green";
    const tools = base.readOnly ? null : node(state.el, "div", "orbit-discussion-actions");
    if (conflicted(record) && !row.editing) node(main, "p", "orbit-discussion-note", "Comment has conflicting versions.");
    else if (!row.editing) {
      const shown = bodyFor(id, record.values.text);
      main.appendChild(shown.el); main.appendChild(shown.more);
      state.body = shown;
      if (!row.hidden) showBody(shown);
    }
    if (api?.comments?.react && !conflicted(record)) reactions(state, tools, record, base);
    if (tools) {
      const reply = action(tools, "reply", "Reply", () => startReply(record));
      reply.dataset.action = "reply";
      state.controls.push([reply, !base.writable || conflicted(record) || row.cut || Boolean(row.origin?.values.resolved)]);
    }
    const menu = entries => { const more = action(tools, "more-horizontal", "More actions", () => openMenu(more, entries())); more.setAttribute("aria-haspopup", "menu"); state.more = more; };
    const deleteEntries = () => {
      const list = [];
      if (!row.cut) list.push({ title: "Delete", icon: "trash", disabled: busy || !layout.lifecycleAllowed || conflicted(record), action: () => softDelete(record, base.topicHeads) });
      if (!record.values.parentId || row.replies || row.cut || !base.writable) list.push({ title: "Delete permanently", icon: "trash-2", warning: true, disabled: busy || !row.purgeAllowed, action: () => openConfirm(record) });
      return list;
    };
    const resolveControl = admin => {
      const resolved = Boolean(record.values.resolved);
      let resolve = null;
      resolve = action(tools, resolved ? "rotate-ccw" : "check-circle-2", resolved ? "Reopen" : "Mark as resolved", () => { void write(async live => {
        const resolveOptions = { ...reviewedRevision(live, base.topicHeads), expectedHeads: record.heads };
        if (live.comments) await live.comments.resolve(record.id, !resolved, resolveOptions);
        else await live.mutate("comment", record.id, { resolved: !resolved }, resolveOptions);
      }, record.id, { lifecycle: true, control: resolve }); });
      if (admin) { resolve.classList.add("is-admin"); resolve.title = t("As an admin, you can resolve or reopen {member}'s thread.", { member: labelOf(members, login) }); }
      state.controls.push([resolve, !layout.lifecycleAllowed || conflicted(record)]);
    };
    if (row.own && tools) {
      const edit = action(tools, "pencil", "Edit", () => {
        if (draft.editId === record.id) { editEditor?.focus(); return; }
        if (draft.editId && draft.editText !== (draft.editOriginal ?? "")) {
          draft.editDrafts = { ...draft.editDrafts, [draft.editId]: draft.editText };
        }
        const original = record.values.text || "", savedDraft = draft.editDrafts?.[record.id];
        draft.editId = record.id; draft.editOriginal = original;
        draft.editText = savedDraft !== undefined ? savedDraft : original;
        draft.editHeads = revision(record); draft.resolve = false;
        draft.editActor = api.getActor();
        try { draft.editContext = topicRevision(api); } catch { draft.editContext = {}; }
        actionError = ""; refresh(); editEditor?.focus();
      });
      state.controls.push([edit, !base.writable || row.cut]);
      if (!record.values.parentId) resolveControl(false);
      menu(deleteEntries);
      if (row.editing) editComment(state, record, api, base);
      if (draft.confirm?.id === record.id) confirmPanel(state, record, row.replies);
    } else if (tools && row.manage) {
      if (!record.values.parentId && typeof api?.comments?.resolve === "function") resolveControl(true);
      menu(deleteEntries);
      if (draft.confirm?.id === record.id) confirmPanel(state, record, row.replies);
    }
  }
  function earlierItem(count, rootId) {
    return { key: "earlier", sig: JSON.stringify([count, language()]), build: () => {
      const line = kit.button(doc.createElement("div"), { label: t("Earlier replies: {count}", { count }), icon: "chevrons-up-down", variant: "quiet", size: "small",
        onClick: () => { draft.folded = false; draft.replies = [...new Set([...(draft.replies || []), rootId])]; refresh(); } });
      line.classList.add("orbit-discussion-earlier");
      line.setAttribute("aria-expanded", "false");
      line.remove();
      return { id: "earlier", el: line, main: null, controls: [], time: null, body: null, edit: null, confirm: null, undo: null, more: null };
    } };
  }
  function moreRepliesItem(info) {
    return { key: `more:${info.root}`, sig: JSON.stringify([info.count, language()]), build: () => {
      const more = kit.button(doc.createElement("div"), { label: t("Show {count} more replies", { count: info.count }), icon: "corner-down-right", variant: "link", size: "small",
        onClick: () => { draft.replies = [...new Set([...(draft.replies || []), info.root])]; refresh(); } });
      more.classList.add("orbit-discussion-replies");
      more.remove();
      return { id: `more:${info.root}`, el: more, main: null, controls: [], time: null, body: null, edit: null, confirm: null, undo: null, more: null };
    } };
  }
  function retireRow(state) {
    if (body && state.main?.contains(editorBox)) moveNode(slot, editorBox);
    if (state.body) { state.body.el.remove(); state.body.more.remove(); }
    if (state.edit) {
      release(state.edit.owner);
      if (editForm === state.edit.form) { if (lastEditor === editEditor) lastEditor = null; editForm = null; editEditor = null; editError = null; }
    }
    if (state.confirm && confirmBox === state.confirm) { releaseConfirm(); releaseConfirm = () => {}; confirmBox = null; }
    state.el.remove();
  }
  function reconcile(items) {
    const wanted = new Set(items.map(item => item.key));
    for (const [itemKey, state] of [...rowStates]) if (!wanted.has(itemKey)) { retireRow(state); rowStates.delete(itemKey); }
    const nodes = [];
    let broken = false, built = 0;
    pendingRebuild = false;
    for (const item of items) {
      let state = rowStates.get(item.key);
      if (state && state.sig !== item.sig) {
        if (rowFrozen(state)) pendingRebuild = true;
        else { retireRow(state); rowStates.delete(item.key); state = null; }
      }
      if (!state) {
        try { state = item.build(); state.sig = item.sig; rowStates.set(item.key, state); built++; }
        catch { broken = true; continue; }
      }
      nodes.push(state.el);
    }
    placeInOrder(thread, nodes);
    rows.clear(); articles.clear(); undoButtons.clear(); moreButtons.clear();
    const used = new Set();
    confirmBox = null;
    clamps = [];
    for (const state of rowStates.values()) {
      if (state.live) rows.set(state.id, state.main);
      if (state.article) articles.set(state.id, state.el);
      if (state.undo) undoButtons.set(state.id, state.undo);
      if (state.more) moreButtons.set(state.id, state.more);
      if (state.confirm) confirmBox = state.confirm;
      if (state.body) { used.add(state.body.id); if (!state.el.hidden) clamps.push([state.body.el, state.body.more, state.body.id]); }
    }
    for (const id of [...bodies.keys()]) if (!used.has(id)) dropBody(id);
    return { broken, built };
  }
  function renderRows(api, list, { writable, archived }) {
    let topicHeads = {};
    try { topicHeads = topicRevision(api); } catch { topicHeads = {}; }
    const members = memberList(api), actor = api?.getActor(), access = adminAccess(api, actor);
    const colors = new Map();
    for (const record of list) { const login = record.values.owner; if (login && !colors.has(login)) colors.set(login, personColor(login, members)); }
    const base = { api, actor, members, access, writable, readOnly: archived, canHealthy: healthyLifecycle(api), topicHeads, colors, providerId: providerId(api), language: language(),
      topicKey: topicKind === "document" ? topicHeads.expectedTopicHeads || [] : topicHeads };
    settlePosts(list);
    const layout = threadLayout(api, list, base);
    fold.hidden = !layout.foldable || (pinRoot && layout.foldedNow);
    root.classList.toggle("is-folded", layout.foldedNow);
    if (layout.foldable) renderFold(layout.foldedNow, layout.live, api, members);
    else foldKey = "";
    const items = [];
    for (const entry of layout.order) {
      items.push(rowItem(entry, layout, base));
      if (layout.earlier > 0 && entry.record.id === layout.rootId) items.push(earlierItem(layout.earlier, layout.rootId));
      if (!layout.foldedNow && layout.moreAfter.has(entry.record.id)) items.push(moreRepliesItem(layout.moreAfter.get(entry.record.id)));
    }
    const { broken, built } = reconcile(items);
    lastShown = new Map(layout.order.filter(entry => !entry.record.receiptHidden && !entry.record.pending).map(entry => [entry.record.id, entry.record]));
    if (draft.confirm && !confirmBox) draft.confirm = null;
    placeComposer();
    if (built) scheduleMeasure();
    return broken;
  }

  function showError() {
    const target = draft.editId && editError && thread.contains(editError) ? editError : editorBox.hidden ? status : error;
    for (const el of [error, editError]) if (el && el !== target) { el.textContent = ""; el.hidden = true; }
    if (target !== status) { target.textContent = actionError; target.hidden = !actionError; }
    else if (actionError) { status.textContent = actionError; status.hidden = false; }
  }
  function updateComposer() {
    toggle.classList.toggle("has-draft", Boolean((draft.text || "").trim()));
    if (!body) return;
    stale.hidden = !staleKind;
    setText(staleText, staleKind === "actor" ? t("Your identity changed while you were writing. Review before posting.") : staleKind ? t("This topic changed while you were writing.") : "");
    review.disabled = busy || !writableNow;
    post.disabled = busy || !writableNow || topicBlocked || Boolean(staleKind) || !(draft.text || "").trim();
  }
  function applyBusy() {
    for (const state of rowStates.values()) for (const [control, blocked] of state.controls) control.disabled = busy || blocked;
    if (closeAll) closeAll.disabled = busy;
    updateComposer();
  }
  function renderWriter(api) {
    let login = "";
    try { login = api?.getActor?.() || ""; } catch { login = ""; }
    if (editorAvatar.dataset.login === login) return;
    editorAvatar.replaceChildren(); editorAvatar.dataset.login = login;
    try { if (login) api?.renderPerson?.(editorAvatar, login, { members: memberList(api) }); } catch {}
  }
  function restoreFocus() {
    if (!focusWanted || !lastEditor || !body || body.hidden || !root.isConnected) return;
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== doc.documentElement) return;
    try { lastEditor.focus(); } catch {}
  }
  function refreshToggle(api, list) {
    let total = 0;
    try { total = list ? list.filter(record => !record.values.deleted).length : topicCount(api, topicKind, topicId); } catch { total = 0; }
    if (list) { const ids = new Set(list.map(record => record.id)); total += heldEntries(api).filter(entry => !ids.has(entry.id)).length; }
    total += pendingPosts().filter(entry => entry.state === "pending" && !entry.recordId).length;
    count = total;
    if (toggle.getAttribute("aria-expanded") !== String(expanded)) toggle.setAttribute("aria-expanded", String(expanded));
    const label = t("Discussion ({count})", { count });
    if (toggle.getAttribute("aria-label") !== label) named(toggle, label);
    setText(badge, count ? String(count) : ""); badge.hidden = !count; toggle.classList.toggle("mod-icon", !count);
    toggle.classList.toggle("has-draft", Boolean((draft.text || "").trim()));
  }
  function refresh() {
    if (!alive) return;
    if (expanded) buildShell();
    const api = provider();
    if (!body || !expanded) {
      refreshToggle(api, null);
      if (body && !body.hidden) { body.hidden = true; root.classList.remove("is-open"); }
      return;
    }
    let list = [], writable = false, archived = false, gone = false;
    try {
      list = records(api); writable = available(api); archived = isArchived(api);
      gone = topicKind === "document" && Boolean(api) && !api.get("comment", topicId);
      if (!draft.text && writable) { draft.topicRevision = topicRevision(api); draft.actor = api?.getActor(); }
    } catch {}
    writableNow = writable;
    const path = renderPath();
    if (previewPath !== path) { previewPath = path; composer?.refreshPreview(); editEditor?.refreshPreview(); }
    if (composer && composer.getValue() !== (draft.text || "") && !composer.hasFocus()) composer.setValue(draft.text || "");
    refreshToggle(api, list);
    const hasDraft = Boolean((draft.text || "").trim());
    body.hidden = false; root.classList.add("is-open");
    root.classList.toggle("is-read-only", archived);
    let resolved = false, topicRoot = null;
    try { resolved = resolvedTopic(api); topicRoot = topicKind === "document" ? api?.get("comment", topicId) : null; } catch { resolved = false; }
    topicBlocked = Boolean(topicRoot?.values.resolved) || conflicted(topicRoot);
    const composing = writable && (showComposer || Boolean(draft.compose) || Boolean(draft.parentId));
    editorBox.hidden = !(composing || (hasDraft && !writable && !archived));
    if (!editorBox.hidden) ensureComposer();
    else composer?.release?.();
    start.hidden = !editorBox.hidden || !writable || resolved;
    let closing = null;
    try { closing = writable && !archived ? closeTargets(api, list) : null; } catch { closing = null; }
    closeAll.hidden = !closing;
    setText(startLabel, t(hasDraft ? "Continue your draft" : topicKind === "document" ? "Reply" : "Write a comment"));
    const statusText = writable ? "" : t(archived ? "Decision archived. The discussion is read-only." : hasDraft ? UNAVAILABLE_MESSAGE : "Comments are read-only here.");
    status.hidden = writable || (gone && !hasDraft);
    setText(status, statusText);
    const members = memberList(api), replyRecord = list.find(record => record.id === draft.parentId);
    context.hidden = !draft.parentId;
    setText(contextText, draft.parentId ? t("Replying to {member}", { member: replyRecord ? labelOf(members, replyRecord.values.owner) : t("Unavailable comment") }) : "");
    renderWriter(api);
    staleKind = writable ? staleState(api) : "";
    try { rowsBroken = renderRows(api, list, { writable, archived }); } catch { rowsBroken = true; }
    if (rowsBroken) { status.hidden = false; setText(status, t("Comments need attention. Refresh Identity and review diagnostics.")); }
    empty.hidden = !writable || resolved || !editorBox.hidden || thread.children.length > 0;
    for (const state of rowStates.values()) if (state.time) { const text = relativeTime(state.time[1]); if (state.time[0].textContent !== text) state.time[0].textContent = text; }
    if (fold.orbitTime) { const text = relativeTime(fold.orbitTime[1]); if (fold.orbitTime[0].textContent !== text) fold.orbitTime[0].textContent = text; }
    if (measurePending) scheduleMeasure();
    applyBusy();
    showError(); restoreFocus();
  }
  function setOpen(next, { focus = false } = {}) {
    const changed = expanded !== Boolean(next);
    expanded = Boolean(next); draft.open = expanded;
    if (expanded) buildShell();
    if (!expanded) { focusWanted = false; watch(false); composer?.release?.(); }
    refresh();
    if (expanded) { composer?.layout(); scheduleMeasure(); if (focus && editorBox && !editorBox.hidden) composer?.focus(); }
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
      for (const walked = new Set(); origin.values.parentId && byId.has(origin.values.parentId) && !walked.has(origin.id);) { walked.add(origin.id); origin = byId.get(origin.values.parentId); }
      draft.folded = false; draft.replies = [...new Set([...(draft.replies || []), origin.id])];
    }
    reveal(root); setOpen(true);
    const row = articles.get(id);
    setTimeout(() => { if (alive) flashElement(row?.isConnected ? row : root, { block: row ? "center" : "nearest" }); }, FOCUS_FLASH_DELAY_MS);
    return Boolean(row);
  }
  toggle.addEventListener("click", () => {
    draft.toggled = true;
    if (!expanded) composeIfEmpty();
    setOpen(!expanded, { focus: true });
  });

  const outside = event => { if (!root.contains(event.target)) { focusWanted = false; watch(false); } };
  function watch(on) {
    if (on === watching) return; watching = on;
    if (on) doc.addEventListener?.("pointerdown", outside, true); else doc.removeEventListener?.("pointerdown", outside, true);
  }

  const handle = { key, root, get alive() { return alive; }, open: openInline, close: () => setOpen(false) };
  const member = { root, refresh: () => refresh() };
  const teardown = () => {
    hub.delete(member);
    watch(false); releaseConfirm(); if (root.orbitDiscussion === handle) root.orbitDiscussion = null;
    resizes?.disconnect();
    if (measureTimer !== null) { clearTimeout(measureTimer); measureTimer = null; }
    root.remove(); toggle.remove();
  };
  const cleanup = () => { if (!alive) return; alive = false; teardown(); owner.removeChild(component); };
  component.register(() => { if (!alive) return; alive = false; teardown(); });
  root.orbitDiscussion = handle;
  Object.assign(cleanup, {
    refresh, toggle, root, open: openInline, close: () => setOpen(false),
    reply: id => openInline({ reply: id }), focus: commentId => commentId ? focusComment(commentId) : (buildShell(), ensureComposer()?.focus()), compose: () => { buildShell(); openComposer(); },
    fold: folded => { draft.folded = Boolean(folded); refresh(); },
  });
  Object.defineProperties(cleanup, {
    isOpen: { get: () => expanded },
    isFolded: { get: () => isFolded() },
    count: { get: () => count },
    editing: { get: () => Boolean(composer?.hasFocus() || composer?.composing || editEditor?.hasFocus() || editEditor?.composing) },
    composing: { get: () => Boolean(composer?.composing || editEditor?.composing) },
  });
  hub.add(member);
  if (expanded) buildShell();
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
module.exports = { renderDiscussion, openDiscussion, relativeTime, node, memberList, labelOf, conflicted, createdAt };
