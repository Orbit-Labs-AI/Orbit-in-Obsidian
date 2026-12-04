"use strict";

const { Component, setIcon, Menu, Scope } = require("obsidian");
const { liveMarkdown } = require("../collab/comment-render");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("../ui/live-editor");
const { moveNode, reveal, node, writeText: setText, setLabel: relabel } = require("./comment-panel");
const { flashElement } = require("../collab/flash");
const { recentDeletion, topicState, adminAccess, adminsOf } = require("./comment-topics");
const { newId } = require("../runtime/ids");
const { commentTopic } = require("../collab/comment-anchor");
const { personColor } = require("../collab/person-style");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../runtime/i18n");
const { serviceOf, allows, wordingOf, eventsOf, hostOf, catalogsOf, knownMessage, edition } = require("./edition");
const { boundDecision } = require("../collab/notification-links");
const kit = require("../collab/ui-kit");

const loadingKit = () => require("../ui/loading");
const agentTags = () => require("../collab/agent-tags");
const attributionOf = (api, r) => { try { return api?.comments?.attribution?.(r) || null; } catch { return null; } };

const TOPIC_KINDS = { task: "task", mention: "task", request: "task", decision: "decision", document: "document" };
const MAX_DEPTH = 2, REPLY_PEEK = 2, FOLD_STYLES = ["summary", "link", "none"];
const THREAD_DELAY = 16, CLAMP_DELAY = 30, FLASH_DELAY = 60, SENT_KEEP = 15000;
const UNAVAILABLE = "This topic is unavailable, conflicted or read-only. Your draft is kept.";
const ID_CHANGED = "Identity or view changed. Your draft is kept; retry after review.";

const conflicted = r => Object.keys(r?.conflicts || {}).length > 0;
const revision = r => JSON.stringify(r?.heads || []);
const replyLine = name => t(wordingOf("replying-to"), { member: name, name });
const createdAt = r => String(r?.history?.[0]?.at || "");
const sameHeads = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
const labelOf = (members, login) => members.find(m => m?.id === login)?.label || (login ? `@${login}` : t("Unknown"));
const hiddenOf = (api, id) => { try { return api?.hidden?.("comment", id) || null; } catch { return null; } };
const heldOf = (api, id) => { try { return api?.held?.("comment", id) || null; } catch { return null; } };
const heldStub = (e, rootId) => ({ id: e.id, values: { owner: "", parentId: e.parentId || rootId, deleted: false, text: "" }, heads: [], conflicts: {}, history: [{ at: e.at || "" }], held: { hold: e.hold, reason: e.reason } });
const named = (el, label) => { el.setAttribute("aria-label", label); return el; };

let catalogsRegistered = false, languageConfigured = false, providerCount = 0;
const listings = new WeakMap(), providerIds = new WeakMap(), hubs = new WeakMap(), relativeFormats = new Map(), fallbackDrafts = new WeakMap(), expiries = new WeakMap();

function prepareLanguage(app) {
  if (!catalogsRegistered) { catalogsRegistered = true; registerCatalogs(catalogsOf()); }
  if (!languageConfigured) { languageConfigured = true; configureI18n(languageResolver(app, { preferredBy: hostOf() })); }
}
function sharedListing(api) {
  let rev = null; try { rev = typeof api?.journalRevision === "function" ? api.journalRevision() : null; } catch {}
  if (rev === null || rev === undefined) return null;
  const cached = listings.get(api); if (cached?.revision === rev) return cached;
  const byTopic = new Map();
  for (const r of api.list("comment") || []) { const tp = commentTopic(r.values), k = `${tp.kind}\0${tp.id}`; (byTopic.get(k) || byTopic.set(k, []).get(k)).push(r); }
  const entry = { revision: rev, byTopic, counts: new Map() }; listings.set(api, entry); return entry;
}
function topicCount(api, kind, id) {
  const s = sharedListing(api), k = `${kind}\0${id}`;
  if (!s) return (api?.list?.("comment") || []).filter(r => { const tp = commentTopic(r.values); return tp.kind === kind && tp.id === id && !r.values.deleted; }).length;
  if (!s.counts.has(k)) s.counts.set(k, (s.byTopic.get(k) || []).filter(r => !r.values.deleted).length);
  return s.counts.get(k);
}
const providerId = api => (!api || typeof api !== "object" ? 0 : providerIds.get(api) || (providerIds.set(api, ++providerCount), providerCount));

function threadHub(app) {
  const existing = app && typeof app === "object" ? hubs.get(app) : null;
  if (existing) return existing;
  const threads = new Set(); let refs = [], timer = null;
  const flush = () => { timer = null; for (const th of [...threads]) { try { th.refresh(); } catch (e) { require("../runtime/frame").reportUncaught(th.root?.ownerDocument?.defaultView, e, "discussion.refresh-failed"); } } };
  const schedule = () => { if (timer === null && threads.size) timer = setTimeout(flush, THREAD_DELAY); };
  const hub = {
    add(th) { threads.add(th); if (threads.size === 1 && typeof app?.workspace?.on === "function") refs = eventsOf("thread").map(n => app.workspace.on(n, schedule)); },
    delete(th) { if (!threads.delete(th) || threads.size) return; for (const r of refs) app?.workspace?.offref?.(r); refs = []; if (timer !== null) { clearTimeout(timer); timer = null; } },
    get size() { return threads.size; }, get listeners() { return refs.length; },
  };
  if (app && typeof app === "object") hubs.set(app, hub);
  return hub;
}

function relativeTime(at, now = Date.now()) {
  const time = Date.parse(at || ""); if (!Number.isFinite(time)) return "";
  const sec = Math.round((time - now) / 1000), size = Math.abs(sec);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, s]) => size >= s) || ["minute", 60];
  const lang = language();
  if (!relativeFormats.has(lang)) { let f = null; try { f = new Intl.RelativeTimeFormat(lang, { numeric: "auto" }); } catch {} relativeFormats.set(lang, f); }
  const fmt = relativeFormats.get(lang);
  try { return fmt ? fmt.format(Math.round(sec / span), unit) : new Date(time).toLocaleString(); } catch { return new Date(time).toLocaleString(); }
}

function placeInOrder(container, nodes) {
  const kids = [...container.children];
  if (kids.length === nodes.length && kids.every((c, i) => c === nodes[i])) return;
  const wanted = new Set(nodes);
  for (const c of kids) if (!wanted.has(c)) c.remove();
  if (typeof container.insertBefore !== "function") { for (const n of nodes) container.appendChild(n); return; }
  nodes.forEach((n, i) => { const at = container.children[i]; if (at !== n) container.insertBefore(n, at || null); });
}
function action(parent, icon, label, onClick, cls = "") {
  const el = kit.iconButton(parent, { icon, label: t(label), size: "small", onClick });
  el.classList.add("orbit-discussion-action", ...cls.split(/\s+/).filter(Boolean));
  return el;
}
function openMenu(btn, entries) {
  if (typeof Menu !== "function") return null;
  const menu = new Menu();
  for (const e of entries) menu.addItem(item => { item.setTitle(t(e.title)); if (e.icon) item.setIcon(e.icon); if (e.warning) item.setWarning?.(true); if (e.disabled) item.setDisabled?.(true); item.onClick(() => { if (!e.disabled) e.action(); }); });
  const box = btn.getBoundingClientRect?.(); if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, btn.ownerDocument);
  return menu;
}
function escapeScope(app, el) {
  const keymap = app?.keymap; if (typeof Scope !== "function" || typeof keymap?.pushScope !== "function") return () => {};
  let scope, pushed = false;
  try { scope = new Scope(app.scope); scope.register([], "Escape", () => true); } catch { return () => {}; }
  const pop = () => { if (pushed) { pushed = false; try { keymap.popScope(scope); } catch {} } };
  el.addEventListener("focusin", () => { if (!pushed) { try { keymap.pushScope(scope); pushed = true; } catch {} } });
  el.addEventListener("focusout", e => { if (!e.relatedTarget || !el.contains(e.relatedTarget)) pop(); });
  return pop;
}
function settleAt(app, until) {
  if (!Number.isFinite(until) || typeof app?.workspace?.trigger !== "function") return;
  const state = expiries.get(app) || (s => (expiries.set(app, s), s))({ times: new Set(), timer: null, next: Infinity });
  state.times.add(until);
  const arm = () => {
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    const now = Date.now(); let soonest = Infinity;
    for (const ts of [...state.times]) { if (ts <= now) state.times.delete(ts); else if (ts < soonest) soonest = ts; }
    if (!Number.isFinite((state.next = soonest))) return;
    const timer = setTimeout(() => {
      if (state.timer === timer) { state.timer = null; state.next = Infinity; }
      const tNow = Date.now(); for (const ts of [...state.times]) if (ts <= tNow + 80) state.times.delete(ts);
      try { app.workspace.trigger("orbit-comments:changed"); } catch {}
      arm();
    }, Math.max(0, soonest - now) + 80);
    timer?.unref?.(); state.timer = timer;
  };
  if (until < state.next) arm();
}
function excerpt(text, limit = 140) {
  const clean = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= limit) return clean;
  let end = limit; if (end > 0 && clean.charCodeAt(end - 1) >= 0xd800 && clean.charCodeAt(end - 1) <= 0xdbff) end--;
  return clean.slice(0, end);
}

function renderDiscussion(parent, options = {}) {
  const { app, owner, topicId, sourcePath = "", drafts, notify = () => {}, onToggle = null, initiallyOpen = false, showComposer = false, placeholder = "" } = options;
  const topicKind = TOPIC_KINDS[options.topicKind];
  if (!topicKind) throw new Error("Invalid discussion context.");
  prepareLanguage(app);
  const draftStore = drafts instanceof Map ? drafts : (fallbackDrafts.get(app) || (() => { const s = new Map(); if (app && typeof app === "object") fallbackDrafts.set(app, s); return s; })());
  const peek = Number.isInteger(options.peek) && options.peek >= 0 ? options.peek : 1, pinRoot = options.pinRoot === true;
  const foldStyle = FOLD_STYLES.includes(options.foldStyle) ? options.foldStyle : "summary", foldedByDefault = options.collapsed !== false;
  const key = `${topicKind}:${topicId}`;
  if (!draftStore.has(key)) draftStore.set(key, { text: "", open: false, parentId: "" });
  const draft = draftStore.get(key), touchDraft = () => draftStore.touch?.(), doc = parent.ownerDocument, win = doc.defaultView;
  const component = owner.addChild(new Component()), hub = threadHub(app);
  let alive = true, busy = false, expanded = Boolean(draft.toggled ? draft.open : draft.open || initiallyOpen), actionError = "", rowError = null, count = 0;
  let body = null, status = null, fold = null, thread = null, empty = null, start = null, startLabel = null, closeAll = null, slot = null;
  let editorBox = null, editorAvatar = null, context = null, contextText = null, stale = null, staleText = null, review = null, composerSlot = null, post = null, error = null, resizes = null;
  let composer = null, previewPath = "", writableNow = false, staleKind = "", topicBlocked = false, rowsBroken = false, foldKey = "", latestTopicHeads = {};
  let editEditor = null, editForm = null, editError = null, pendingRebuild = false, focusWanted = false, lastEditor = null, watching = false, measureTimer = null, measurePending = false;
  let lastShown = new Map(), confirmBox = null, releaseConfirm = () => {}, focusAfter = null, clamps = [];
  const rowStates = new Map(), bodies = new Map(), rows = new Map(), articles = new Map(), undoButtons = new Map(), moreButtons = new Map();
  const provider = () => { const api = serviceOf(app); return api?.version === 1 ? api : null; };
  const root = node(parent, "section", "orbit-discussion");
  const toggle = kit.button(root, { icon: "message-square", variant: "quiet", size: "small" }); toggle.classList.add("orbit-discussion-toggle");
  const badge = node(toggle, "span", "orbit-ui-btn-label orbit-discussion-count");

  const release = child => { if (child) component.removeChild(child); };
  const resetEdit = id => { if (id && draft.editDrafts) delete draft.editDrafts[id]; draft.editId = draft.editText = draft.editOriginal = ""; };
  const resetReply = () => { draft.parentId = ""; draft.parentHeads = undefined; };
  const renderPath = () => {
    try { const api = provider(); return (topicKind === "document" ? api?.comments?.location?.(topicId)?.path : topicKind === "task" ? api?.get("task", topicId)?.source?.path : "") || sourcePath; }
    catch { return sourcePath; }
  };
  const topicRevision = api => api?.comments?.revision(topicKind, topicId) || {};
  const reviewedRevision = (api, cap) => {
    const rev = cap && typeof cap === "object" ? { ...cap } : {};
    let cur = null; try { cur = topicRevision(api); } catch {}
    if (cur && Object.hasOwn(cur, "expectedSourceHash")) rev.expectedSourceHash = cur.expectedSourceHash;
    return rev;
  };
  const stampTime = (parentEl, at) => { const tm = node(parentEl, "time", "orbit-discussion-time"); tm.dateTime = at; tm.title = new Date(at).toLocaleString(language()); tm.textContent = relativeTime(at); return [tm, at]; };

  function buildShell() {
    if (body || !alive) return;
    body = node(root, "div", "orbit-discussion-body");
    status = node(body, "p", "orbit-discussion-status"); status.setAttribute("role", "status");
    fold = node(body, "button", "orbit-discussion-fold"); fold.type = "button"; fold.hidden = true;
    thread = node(body, "div", "orbit-discussion-thread");
    empty = node(body, "p", "orbit-discussion-empty", "No comments yet."); empty.hidden = true;
    start = kit.button(body, { label: "", variant: "quiet", size: "small", onClick: () => openComposer() });
    start.classList.add("orbit-discussion-start"); start.replaceChildren();
    setIcon(node(start, "span", "orbit-discussion-start-icon"), "message-square-plus"); startLabel = node(start, "span", "");
    closeAll = kit.button(body, { label: "", variant: "quiet", size: "small", onClick: () => closeDiscussion() });
    closeAll.classList.add("orbit-discussion-start", "orbit-discussion-close"); closeAll.hidden = true; closeAll.replaceChildren();
    setIcon(node(closeAll, "span", "orbit-discussion-start-icon"), "check-circle-2"); node(closeAll, "span", "", "Resolve discussion");
    closeAll.title = t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it.");
    slot = node(body, "div", "orbit-discussion-compose-slot");
    editorBox = node(slot, "div", "orbit-discussion-editor"); editorAvatar = node(editorBox, "div", "orbit-discussion-avatar");
    const edMain = node(editorBox, "div", "orbit-discussion-editor-main");
    context = node(edMain, "div", "orbit-discussion-context"); contextText = node(context, "span", "");
    action(context, "x", "Cancel reply", () => { stopReply(); composer?.focus(); });
    stale = node(edMain, "div", "orbit-discussion-stale"); stale.setAttribute("role", "status"); staleText = node(stale, "span", "");
    review = kit.button(stale, { label: t("Review latest topic (keep draft)"), variant: "quiet", size: "small", onClick: reviewLatest }); review.classList.add("orbit-discussion-review");
    composerSlot = node(edMain, "div", "orbit-discussion-composer");
    const footer = node(edMain, "div", "orbit-discussion-submit");
    node(footer, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
    kit.button(footer, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => cancelCompose() }).classList.add("orbit-discussion-cancel");
    post = kit.button(footer, { label: t("Send"), variant: "primary", size: "small", onClick: submit });
    post.classList.add("orbit-discussion-post"); named(post, t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
    error = node(edMain, "p", "orbit-discussion-error"); error.setAttribute("role", "alert");
    previewPath = renderPath();
    resizes = win?.ResizeObserver ? new win.ResizeObserver(() => scheduleMeasure()) : null;
    fold.addEventListener("click", () => { draft.folded = !isFolded(); refresh(); });
    root.addEventListener("focusin", e => { const ed = [composer, editEditor].find(x => x?.el.contains(e.target)); if (ed) { focusWanted = true; lastEditor = ed; watch(true); } });
    root.addEventListener("focusout", e => { if (e.relatedTarget && !root.contains(e.relatedTarget)) { focusWanted = false; watch(false); } if (pendingRebuild) setTimeout(() => { if (alive && pendingRebuild) refresh(); }, 0); });
  }
  function ensureComposer() {
    if (composer || !alive || !body) return composer;
    return (composer = createLiveEditor(app, composerSlot, {
      owner: component, value: draft.text || "", sourcePath: renderPath, placeholder: placeholder || t("Comment… (Markdown and math supported)"),
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => { if (!draft.text) { draft.actor = provider()?.getActor(); try { draft.topicRevision = topicRevision(provider()); } catch { draft.topicRevision = null; } } draft.text = text; touchDraft(); updateComposer(); },
      onSubmit: () => submit(), onEscape: () => cancelCompose(),
    }));
  }

  const records = api => { const s = sharedListing(api); return s ? [...(s.byTopic.get(`${topicKind}\0${topicId}`) || [])] : (api?.list("comment") || []).filter(r => { const tp = commentTopic(r.values); return tp.kind === topicKind && tp.id === topicId; }); };
  const isArchived = api => { try { const r = topicKind === "decision" ? api?.get("decision", topicId) : null; return Boolean(r?.archived || (r && boundDecision(app, r))); } catch { return false; } };
  const available = api => {
    if (topicKind === "document") return Boolean(api?.comments?.canWrite(topicKind, topicId));
    const target = api?.get(topicKind, topicId), errs = typeof api?.errors === "function" ? api.errors() : [];
    return Boolean(allows("edit", target, api?.getActor()) && !target?.archived && !(topicKind === "decision" && target && boundDecision(app, target)) && !errs.length && !(api.workspace?.diagnostics || []).length);
  };
  const healthyLifecycle = api => Boolean(api && !isArchived(api) && !(typeof api.errors === "function" ? api.errors() : []).length && !(api.workspace?.diagnostics || []).length && !(topicKind === "document" && typeof api.comments?.healthy === "function" && !api.comments.healthy()));
  const canWriteLifecycle = api => {
    if (available(api)) return true;
    if (topicKind !== "document" || !healthyLifecycle(api)) return false;
    const r = api.get("comment", topicId), actor = api.getActor?.();
    return Boolean(r && !conflicted(r) && actor && (r.values?.owner === actor || adminAccess(api, actor).admin));
  };
  const resolvedTopic = api => topicKind === "document" && Boolean(api?.get("comment", topicId)?.values.resolved);

  function closeTargets(api, list = records(api)) {
    if (topicKind === "document" || typeof api?.comments?.resolve !== "function" || typeof api?.comments?.add !== "function") return null;
    const actor = api.getActor?.(); if (!actor) return null;
    const st = topicState(topicKind, api.get(topicKind, topicId), list, { admins: adminsOf(api) });
    if (st.resolved || st.closedBy || !st.responsible.includes(actor)) return null;
    const open = st.roots.filter(x => !x.resolved), own = open.filter(x => x.owner === actor);
    if (!open.length || own.length === open.length) return null;
    const latest = list.filter(r => !r.values.deleted && !conflicted(r)).sort((a, b) => createdAt(a).localeCompare(createdAt(b))).at(-1);
    return { own, note: !(latest && !latest.values.parentId && own.some(x => x.id === latest.id)) };
  }
  function closeDiscussion() {
    void write(async live => {
      const targets = closeTargets(live); if (!targets) return;
      const revNow = () => { try { return topicRevision(live); } catch { return {}; } };
      for (const item of targets.own) await live.comments.resolve(item.id, true, { ...revNow(), expectedHeads: live.get("comment", item.id)?.heads || item.heads });
      if (!targets.note) return;
      const added = await live.comments.add({ topicKind, topicId, text: t("Marked this discussion as resolved."), ...revNow() });
      const written = added?.id ? live.get("comment", added.id) || added : null;
      if (written) await live.comments.resolve(written.id, true, { ...revNow(), expectedHeads: written.heads || [] });
    }, "", { control: closeAll });
  }
  function staleState(api) {
    if (!(draft.text || "").trim() || !api) return "";
    if (Object.hasOwn(draft, "actor") && draft.actor !== api.getActor()) return "actor";
    let cur; try { cur = topicRevision(api); } catch { return ""; }
    if (!draft.topicRevision || !sameHeads(draft.topicRevision.expectedTopicHeads, cur.expectedTopicHeads)) return "topic";
    const target = draft.parentId && records(api).find(r => r.id === draft.parentId);
    return target && draft.parentHeads && revision(target) !== JSON.stringify(draft.parentHeads) ? "topic" : "";
  }
  const failureText = (err, row) => {
    const msg = err instanceof Error ? err.message : "";
    return knownMessage(msg) ? t(msg, err?.values && typeof err.values === "object" ? err.values : {}) : t(row ? "The action failed. Refresh and try again." : "Could not save the comment. Your draft is kept. Review the topic and diagnostics before retrying.");
  };
  async function write(cb, row = "", { topic = true, lifecycle = false, control = null } = {}) {
    if (busy || !alive) return false;
    actionError = ""; rowError = null; busy = true; refresh();
    const running = (async () => {
      const api = provider(), actor = api?.getActor();
      const can = () => Boolean(api) && (topic ? (lifecycle ? canWriteLifecycle(api) : available(api)) : healthyLifecycle(api));
      if (!can()) throw new Error(UNAVAILABLE);
      await api.refresh();
      if (!alive || provider() !== api || api.getActor() !== actor) throw new Error(ID_CHANGED);
      if (!can()) throw new Error(UNAVAILABLE);
      await cb(api, actor);
    })();
    if (control?.isConnected) loadingKit().runBusy(control, () => running).catch(() => {});
    try { await running; notify(); return true; }
    catch (err) { const msg = failureText(err, Boolean(row)); if (row) rowError = { id: row, message: msg }; else actionError = msg; return false; }
    finally { busy = false; if (alive) refresh(); }
  }

  const knownIds = () => new Set(records(provider()).map(r => r.id));
  const pendingPosts = () => (Array.isArray(draft.pendingPosts) ? draft.pendingPosts : (draft.pendingPosts = []));
  const dropPost = e => { draft.pendingPosts = pendingPosts().filter(x => x !== e); };
  function submit() {
    if (!alive || !body) return;
    updateComposer(); if (post.disabled) return;
    const text = draft.text || "", parentId = draft.parentId || ""; if (!text.trim()) return;
    let actor = ""; try { actor = Object.hasOwn(draft, "actor") ? draft.actor : provider()?.getActor?.() || ""; } catch {}
    const entry = { token: newId(), text, parentId, parentHeads: draft.parentHeads ? [...draft.parentHeads] : undefined, topicRevision: draft.topicRevision ? { ...draft.topicRevision } : null, actor, at: new Date().toISOString(), state: "pending", known: knownIds(), recordId: "", message: "" };
    pendingPosts().push(entry);
    draft.text = ""; composer?.setValue(""); resetReply(); draft.compose = focusWanted = false; composer?.release?.(); actionError = ""; touchDraft();
    refresh();
    setTimeout(() => { if (alive && body && !start.hidden && !body.hidden && (doc.activeElement === doc.body || !doc.activeElement)) start.focus?.({ preventScroll: true }); }, 0);
    void sendPost(entry);
  }
  async function sendPost(entry) {
    const api = provider();
    try {
      if (!api || !available(api)) throw new Error(UNAVAILABLE);
      const actor = api.getActor(); if (entry.actor && entry.actor !== actor) throw new Error(ID_CHANGED);
      await api.refresh();
      if (provider() !== api || api.getActor() !== actor) throw new Error(ID_CHANGED);
      if (!available(api)) throw new Error(UNAVAILABLE);
      if (entry.parentId) { const p = records(api).find(r => r.id === entry.parentId); if (!p || conflicted(p) || p.values.deleted) throw new Error("The reply target is unavailable or conflicted. Your draft is kept."); }
      let res;
      if (api.comments) {
        const rev = reviewedRevision(api, entry.topicRevision), replyId = entry.parentId || (topicKind === "document" ? topicId : "");
        res = await api.comments.add({ topicKind, topicId, parentId: replyId, text: entry.text, ...rev, expectedParentHeads: entry.parentHeads || (topicKind === "document" ? rev.expectedTopicHeads : undefined) });
      } else res = await api.mutate("comment", newId(), { taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "", parentId: entry.parentId, text: entry.text, deleted: false });
      entry.state = "sent"; entry.recordId = typeof res?.id === "string" ? res.id : entry.recordId; entry.sentAt = Date.now(); notify();
    } catch (err) {
      if (entry.recordId) { entry.state = "sent"; entry.sentAt = Date.now(); return; }
      entry.state = "failed"; entry.message = failureText(err, false);
      if (!(draft.text || "").trim()) restorePost(entry);
    } finally { if (alive) refresh(); }
  }
  function restorePost(e) {
    dropPost(e); draft.text = e.text; draft.parentId = e.parentId; draft.parentHeads = e.parentHeads ? [...e.parentHeads] : undefined;
    if (e.topicRevision) draft.topicRevision = e.topicRevision; if (e.actor) draft.actor = e.actor;
    draft.compose = draft.open = expanded = true; actionError = e.message; touchDraft();
    if (alive && composer && !String(composer.getValue() || "").trim()) composer.setValue(e.text);
  }
  const retryPost = e => { e.state = "pending"; e.message = ""; e.known = knownIds(); refresh(); return sendPost(e); };
  function editFailedPost(e) {
    dropPost(e); const cur = draft.text || "";
    draft.text = cur.trim() ? `${e.text}\n\n${cur}` : e.text;
    if (!draft.parentId && e.parentId && records(provider()).some(r => r.id === e.parentId && !r.values.deleted)) { draft.parentId = e.parentId; draft.parentHeads = e.parentHeads; }
    if (!cur.trim() && e.topicRevision) draft.topicRevision = e.topicRevision;
    draft.compose = expanded = draft.open = true; actionError = ""; touchDraft(); refresh(); ensureComposer()?.layout(); composer?.focus();
  }
  function settlePosts(list) {
    const ids = new Set(list.map(r => r.id)), now = Date.now();
    draft.pendingPosts = pendingPosts().filter(e => {
      if (e.state === "failed") return true;
      const landed = e.recordId && ids.has(e.recordId) ? e.recordId
        : list.find(r => !e.known?.has(r.id) && r.values.owner === e.actor && (r.values.text || "") === e.text && (r.values.parentId || "") === (e.parentId || (topicKind === "document" ? topicId : "")))?.id;
      if (landed) {
        e.recordId = landed; const shown = bodies.get(`pending:${e.token}`);
        if (shown && shown.text === e.text && !bodies.has(landed)) { bodies.delete(`pending:${e.token}`); shown.id = landed; bodies.set(landed, shown); }
        return false;
      }
      return !(e.state === "sent" && now - (e.sentAt || 0) > SENT_KEEP);
    });
  }
  function reviewLatest() {
    try {
      const api = provider(); if (!available(api)) throw new Error();
      const p = draft.parentId && records(api).find(r => r.id === draft.parentId);
      if (draft.parentId && (!p || conflicted(p))) throw new Error();
      draft.topicRevision = topicRevision(api); draft.actor = api.getActor(); draft.parentHeads = p ? [...p.heads] : undefined; actionError = ""; touchDraft();
    } catch { actionError = t(UNAVAILABLE); }
    refresh();
  }
  const startReply = r => { draft.parentId = r.id; draft.parentHeads = r.heads ? [...r.heads] : undefined; expanded = draft.open = true; actionError = ""; touchDraft(); refresh(); ensureComposer()?.layout(); composer?.focus(); };
  const stopReply = () => { resetReply(); touchDraft(); refresh(); };
  function cancelCompose() {
    if (showComposer && !draft.parentId) { setOpen(false); if (toggle.isConnected !== false && !toggle.hidden) toggle.focus?.({ preventScroll: true }); return; }
    draft.compose = focusWanted = false; resetReply(); actionError = ""; composer?.release?.(); touchDraft(); refresh();
    if (start && !start.hidden) start.focus?.({ preventScroll: true });
  }
  const openComposer = () => { draft.compose = expanded = draft.open = true; touchDraft(); refresh(); ensureComposer()?.layout(); composer?.focus(); };
  function placeComposer() {
    if (!body) return;
    const target = (draft.parentId && rows.get(draft.parentId)) || slot;
    if (editorBox.parentNode === target) return;
    const focused = Boolean(composer?.hasFocus()); moveNode(target, editorBox); if (focused && !composer.hasFocus()) composer.focus();
  }
  const formKeyOf = id => `${draft.editId === id ? "edit" : ""}:${draft.confirm?.id === id ? "confirm" : ""}:${draft.parentId === id ? "reply" : ""}`;
  function rowFrozen(st) {
    if (!st?.el || st.formKey !== formKeyOf(st.id)) return false;
    const active = doc.activeElement;
    if (st.edit && draft.editId === st.id && editForm === st.edit.form && editForm.isConnected !== false) return true;
    if (st.confirm && draft.confirm?.id === st.id && st.confirm.contains(active)) return true;
    return Boolean(st.main && draft.parentId === st.id && st.main.contains(editorBox) && (editorBox.contains(active) || composer?.hasFocus() || composer?.composing || (draft.text || "").trim()));
  }

  function editComment(state, record, base) {
    const form = editForm = node(state.main, "div", "orbit-discussion-edit"), formOwner = component.addChild(new Component());
    const conflictFields = Object.keys(record.conflicts || {}), supported = conflictFields.every(f => f === "text" || f === "deleted");
    const cancelEdit = () => { resetEdit(record.id); actionError = ""; refresh(); };
    const save = () => { if (saveBtn.disabled) return; void write(async (live, actor) => {
      const cur = live.get("comment", record.id);
      if (!cur || cur.values.owner !== actor) throw new Error(wordingOf("owner-only-edit"));
      if (revision(cur) !== draft.editHeads) throw new Error("Comment changed. Keep your draft and reopen editing to review the latest version.");
      if (!supported || (conflictFields.length && !draft.resolve)) throw new Error("Confirm every comment conflict before saving.");
      const saved = draft.editText; if (!saved?.trim()) throw new Error("Enter comment text.");
      if (draft.editActor && actor !== draft.editActor) throw new Error(ID_CHANGED);
      const opts = { ...reviewedRevision(live, draft.editContext), expectedHeads: cur.heads, resolve: conflictFields.length > 0 };
      if (live.comments) await live.comments.edit(cur.id, { text: saved, deleted: false }, opts); else await live.mutate("comment", cur.id, { text: saved, deleted: false }, opts);
      if (draft.editText === saved) resetEdit(record.id);
    }, "", { control: saveBtn }); };
    editEditor = createLiveEditor(app, form, {
      owner: formOwner, value: draft.editText || "", sourcePath: renderPath, className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => { draft.editText = text; draft.editDrafts ||= {}; if (text !== (draft.editOriginal ?? "")) draft.editDrafts[record.id] = text; else delete draft.editDrafts[record.id]; },
      onSubmit: save, onEscape: cancelEdit,
    });
    if (conflictFields.length) {
      node(form, "p", "orbit-discussion-note", "Review every version, then explicitly resolve with your text. History is retained.");
      for (const c of record.conflicts.text || []) void liveMarkdown(app, formOwner, node(form, "div", "orbit-discussion-version orbit-ui-markdown"), renderPath).update(c.value);
      const label = node(form, "label", "orbit-discussion-note"), cb = node(label, "input", ""); cb.type = "checkbox"; cb.checked = Boolean(draft.resolve);
      node(label, "span", "", "Resolve all comment conflicts with my text"); cb.addEventListener("change", () => { draft.resolve = cb.checked; });
    }
    const btns = node(form, "div", "orbit-discussion-submit");
    kit.button(btns, { label: t("Cancel"), variant: "quiet", size: "small", onClick: cancelEdit });
    const saveBtn = kit.button(btns, { label: t("Save comment"), variant: "primary", size: "small", onClick: save });
    state.controls.push([saveBtn, !base.writable || !supported || record.values.owner !== base.actor]);
    editError = node(form, "p", "orbit-discussion-error"); editError.setAttribute("role", "alert");
    state.edit = { form, editor: editEditor, error: editError, owner: formOwner };
  }

  function reactions(state, tools, record, base) {
    const { api, actor } = base, summary = api.comments.reactions(record.id), own = api.get("reaction", `${record.id}--${actor}`), blocked = !base.writable || conflicted(own);
    const pills = node(state.main, "div", "orbit-discussion-reactions");
    const react = (val, ctrl, resolve = false) => () => { void write(async live => {
      if (live.getActor() !== actor) throw new Error(ID_CHANGED);
      await live.comments.react(record.id, !resolve && summary.own === val ? "neutral" : val, { ...reviewedRevision(live, latestTopicHeads), expectedCommentHeads: record.heads, expectedHeads: own?.heads || [], ...(resolve ? { resolve: true } : {}) });
    }, record.id, { control: ctrl() }); };
    for (const [val, icon, label] of [["like", "thumbs-up", "Like"], ["dislike", "thumbs-down", "Dislike"]]) {
      if (tools) { let q = null; q = action(tools, icon, label, react(val, () => q), "orbit-comment-reaction"); q.setAttribute("aria-pressed", String(summary.own === val)); state.controls.push([q, blocked]); }
      if (!summary[val]) continue;
      let pill = null; pill = kit.button(pills, { icon, label: String(summary[val]), size: "small", tooltip: `${t(label)} · ${summary[val]}`, pressed: summary.own === val, disabled: busy || blocked, onClick: react(val, () => pill) });
      pill.classList.add("orbit-discussion-reaction"); pill.classList.toggle("is-own", summary.own === val); state.controls.push([pill, blocked]);
    }
    if (!pills.children.length) pills.remove();
    if (!conflicted(own) || !tools) return;
    const box = node(state.el, "div", "orbit-discussion-note");
    node(box, "span", "", "Your reaction conflicts. Review it before replacing or withdrawing it.");
    for (const v of own.conflicts.value || []) node(box, "span", "", `${t(v.value === "like" ? "Like" : v.value === "dislike" ? "Dislike" : "Withdraw reaction")} · ${v.at || ""}`);
    for (const [val, lbl] of [["like", "Resolve as Like"], ["dislike", "Resolve as Dislike"], ["neutral", "Withdraw reaction"]]) {
      let btn = null; btn = kit.button(box, { label: t(lbl), size: "small", onClick: react(val, () => btn, true) });
      state.controls.push([btn, !base.writable]);
    }
  }
  const reactionKey = (api, r, actor) => { if (!api?.comments?.react || conflicted(r)) return null; const o = api.get("reaction", `${r.id}--${actor}`); return [api.comments.reactions(r.id), o?.heads || [], Object.keys(o?.conflicts || {}), o?.conflicts?.value || null]; };

  async function setDeleted(live, actor, id, deleted, topicHeads) {
    const cur = live.get("comment", id);
    if (!cur) throw new Error("This item no longer exists. Refresh to see the current list.");
    if (cur.values.owner !== actor && !adminAccess(live, actor).admin) throw new Error(deleted ? wordingOf("owner-only-delete") : wordingOf("owner-only-edit"));
    const opts = { ...topicHeads, expectedHeads: cur.heads };
    if (live.comments?.edit) await live.comments.edit(id, { deleted }, opts); else await live.mutate("comment", id, { deleted }, opts);
  }
  function softDelete(record) {
    void write(async (live, actor) => {
      const cur = live.get("comment", record.id);
      if (cur && revision(cur) !== revision(record)) throw new Error("Comment changed. Review it before deleting.");
      await setDeleted(live, actor, record.id, true, reviewedRevision(live, latestTopicHeads));
      if (draft.parentId === record.id) resetReply();
      if (draft.editId === record.id) resetEdit(record.id); else if (draft.editDrafts) delete draft.editDrafts[record.id];
    }, record.id, { lifecycle: true }).then(done => { if (done) settleFocus(record.id); });
  }
  function restoreComment(record, mode, control) {
    void write(async (live, actor) => {
      if (mode !== "receipt") { let h = {}; try { h = topicRevision(live); } catch {} return setDeleted(live, actor, record.id, false, h); }
      const h = hiddenOf(live, record.id);
      if (!h) throw new Error("This deletion no longer exists. Refresh to see the current list.");
      if (h.actor !== actor && !adminAccess(live, actor).admin) throw new Error(wordingOf("deleter-only-restore"));
      if (typeof live.comments?.undo === "function") await live.comments.undo(record.id);
      else if (typeof live.restore === "function") await live.restore(h.receipt);
      else throw new Error("Update Orbit Identity to delete comments.");
    }, record.id, { topic: mode !== "receipt", lifecycle: mode !== "receipt", control }).then(done => { if (done) { focusAfter = { kind: "more", id: record.id }; if (alive) applyFocus(); } });
  }
  function purgeComment(record, control) {
    void write(async (live, actor) => {
      const cur = live.get("comment", record.id);
      if (!cur || (cur.values.owner !== actor && !adminAccess(live, actor).admin)) throw new Error(wordingOf("owner-only-delete"));
      if (revision(cur) !== revision(record)) throw new Error("Comment changed. Review it before deleting.");
      if (typeof live.comments?.remove === "function") await live.comments.remove(cur.id, { expectedHeads: cur.heads });
      else if (typeof live.purge === "function") await live.purge("comment", cur.id, { expectedHeads: cur.heads });
      else throw new Error("Update Orbit Identity to delete comments.");
      draft.confirm = null;
      if (draft.parentId && !live.get("comment", draft.parentId)) resetReply();
      if (draft.editId && !live.get("comment", draft.editId)) resetEdit(draft.editId);
    }, record.id, { topic: false, control }).then(done => { if (done) settleFocus(record.id); });
  }
  const settleFocus = id => { focusAfter = { kind: "undo", id }; if (alive) applyFocus(); };
  function applyFocus() {
    const target = focusAfter; focusAfter = null; if (!target || !alive) return;
    const el = target.kind === "undo" ? undoButtons.get(target.id) : target.kind === "confirm" ? confirmBox?.querySelector?.(".orbit-discussion-confirm-cancel") : target.kind === "more" ? moreButtons.get(target.id) : null;
    try { (el && el.isConnected !== false ? el : start && !start.hidden && body && !body.hidden ? start : toggle).focus?.({ preventScroll: true }); } catch {}
  }
  const openConfirm = r => { draft.confirm = { id: r.id }; rowError = null; focusAfter = { kind: "confirm" }; refresh(); applyFocus(); };
  const closeConfirm = id => { draft.confirm = null; focusAfter = { kind: "more", id }; refresh(); applyFocus(); };
  function confirmPanel(state, record, replies) {
    const box = node(state.main, "div", "orbit-discussion-confirm"); box.setAttribute("role", "group");
    const q = replies ? t(replies === 1 ? "Delete this comment and its reply?" : "Delete this comment and its {count} replies?", { count: replies }) : t("Delete this comment?");
    named(box, q); node(box, "p", "orbit-discussion-confirm-title").textContent = q;
    node(box, "p", "orbit-discussion-confirm-text", replies ? wordingOf("purge-many") : wordingOf("purge-one"));
    const btns = node(box, "div", "orbit-discussion-submit");
    kit.button(btns, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => closeConfirm(record.id) }).classList.add("orbit-discussion-confirm-cancel");
    let remove = null; remove = kit.button(btns, { label: t("Delete permanently"), variant: "danger", size: "small", onClick: () => purgeComment(record, remove) });
    remove.classList.add("orbit-discussion-confirm-delete"); state.controls.push([remove, false]);
    box.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation?.(); closeConfirm(record.id); } });
    releaseConfirm(); releaseConfirm = escapeScope(app, box); state.confirm = box;
  }

  function measure(list) {
    if (!alive) return;
    const live = list.filter(([el]) => el.isConnected), open = ([, , id]) => (draft.unclamped || []).includes(id);
    measurePending = live.length < list.length;
    for (const c of live) { c[0].classList.add("orbit-ui-clamp"); c[0].classList.toggle("is-expanded", open(c)); }
    const sizes = live.map(c => { if (open(c)) return null; let cap = NaN; try { cap = parseFloat(win?.getComputedStyle?.(c[0]).maxHeight); } catch {} return { cap, h: c[0].clientHeight || 0, s: c[0].scrollHeight || 0 }; });
    live.forEach(([el, more], i) => {
      const sz = sizes[i], unfolded = !sz;
      if (sz) el.classList.toggle("orbit-ui-clamp", Number.isFinite(sz.cap) && sz.h >= sz.cap - 1 && sz.s - sz.h > 2);
      more.hidden = !unfolded && !el.classList.contains("orbit-ui-clamp");
      relabel(more, t(unfolded ? "Show less" : "Show more")); more.setAttribute("aria-expanded", String(unfolded));
    });
  }
  const scheduleMeasure = () => { if (measureTimer === null && alive) measureTimer = setTimeout(() => { measureTimer = null; measure(clamps); }, CLAMP_DELAY); };
  const isFolded = () => foldStyle !== "none" && (draft.folded ?? foldedByDefault);

  function renderFold(folded, order, api, members) {
    const byTime = [...order].sort((a, b) => createdAt(a.record).localeCompare(createdAt(b.record)));
    const people = folded ? [...new Set([...byTime].reverse().map(e => e.record.values.owner).filter(Boolean))].slice(0, 3) : [];
    const last = createdAt(byTime.at(-1)?.record), sig = JSON.stringify([foldStyle, folded, order.length, people, people.map(l => labelOf(members, l)), folded ? excerpt(order[0]?.record.values.text) : "", folded ? last : "", language()]);
    if (sig === foldKey) return;
    foldKey = sig; fold.orbitTime = null; fold.replaceChildren();
    fold.className = `orbit-discussion-fold is-${foldStyle}${foldStyle === "link" ? " orbit-ui-btn mod-link mod-small" : ""}`;
    fold.setAttribute("aria-expanded", String(!folded));
    if (foldStyle === "link") { node(fold, "span", "orbit-ui-btn-label").textContent = folded ? t("Show all {count} comments", { count: order.length }) : t("Show less"); return; }
    setIcon(node(fold, "span", "orbit-discussion-fold-icon"), folded ? "chevron-right" : "chevron-down");
    const line = node(fold, "span", "orbit-discussion-fold-main");
    if (folded) { const av = node(line, "span", "orbit-discussion-people"); for (const l of people) { try { api?.renderPerson?.(av, l, { members }); } catch {} } }
    node(line, "span", "orbit-discussion-fold-count").textContent = t("{count} comments", { count: order.length });
    if (!folded) return;
    node(line, "span", "orbit-discussion-excerpt").textContent = excerpt(order[0]?.record.values.text);
    if (Number.isFinite(Date.parse(last))) fold.orbitTime = stampTime(line, last);
  }

  function pendingUndo(api, list) {
    const actor = api?.getActor?.(), now = Date.now(), undo = new Map(), present = new Set(list.map(r => r.id)), ghosts = [];
    for (const r of list) { const f = recentDeletion(r, null, actor, now); if (f) undo.set(r.id, f); }
    for (const [id, prev] of lastShown) {
      if (present.has(id)) continue;
      const f = recentDeletion(null, hiddenOf(api, id), actor, now); if (!f) continue;
      const p = lastShown.get(prev.values.parentId);
      if (p && !present.has(p.id) && hiddenOf(api, p.id)?.receipt === f.receipt) continue;
      undo.set(id, f); ghosts.push(prev.purged ? prev : { ...prev, purged: true });
    }
    for (const f of undo.values()) settleAt(app, f.until);
    return { undo, ghosts };
  }
  const pendingRecords = actor => pendingPosts().filter(e => !e.recordId || e.state === "failed").map(e => ({ id: `pending:${e.token}`, heads: [], conflicts: {}, history: [{ at: e.at }], pending: e, values: { owner: e.actor || actor || "", parentId: e.parentId || (topicKind === "document" ? topicId : ""), text: e.text, deleted: false } }));
  const heldEntries = api => { try { return api?.comments?.heldIn?.(topicKind, topicId) || []; } catch { return []; } };

  function threadLayout(api, list, base) {
    const { undo, ghosts } = pendingUndo(api, list), all = [...list, ...ghosts, ...pendingRecords(base.actor)], byId = new Map(all.map(r => [r.id, r]));
    for (const e of heldEntries(api)) if (!byId.has(e.id)) { const s = heldStub(e, topicKind === "document" && e.id !== topicId ? topicId : ""); byId.set(e.id, s); all.push(s); }
    for (const r of [...all]) {
      const pid = r.values.parentId; if (!pid || byId.has(pid) || conflicted(r)) continue;
      const held = heldOf(api, pid); if (!held && !hiddenOf(api, pid)) continue;
      const s = held ? heldStub({ id: pid, hold: held.hold, reason: held.reason, at: createdAt(r) }, "") : { id: pid, values: { owner: "", parentId: "", deleted: true }, heads: [], conflicts: {}, history: [{ at: createdAt(r) }], receiptHidden: true };
      byId.set(pid, s); all.push(s);
    }
    all.sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const kids = new Map();
    for (const r of all) { const p = !conflicted(r) && byId.has(r.values.parentId) && r.values.parentId !== r.id ? r.values.parentId : ""; (kids.get(p) || kids.set(p, []).get(p)).push(r); }
    const kindOf = r => r.held ? "held" : r.pending ? "pending" : undo.has(r.id) ? "undo" : r.receiptHidden ? "hidden" : r.values.deleted ? "deleted" : "live";
    const visible = new Set(), visited = new Set(), order = [], seen = new Set();
    for (const first of all) {
      const st = [[first, false]];
      while (st.length) {
        const [r, exit] = st.pop();
        if (exit) { if (["live", "undo", "pending", "held"].includes(kindOf(r)) || (kids.get(r.id) || []).some(c => visible.has(c.id))) visible.add(r.id); continue; }
        if (visited.has(r.id)) continue; visited.add(r.id); st.push([r, true]);
        for (const c of kids.get(r.id) || []) if (!visited.has(c.id)) st.push([c, false]);
      }
    }
    const walk = first => {
      const st = first.map(r => [r, 0, null]).reverse();
      while (st.length) {
        const [r, d, pr] = st.pop(); if (seen.has(r.id)) continue; seen.add(r.id);
        if (visible.has(r.id)) { order.push({ record: r, depth: d, parentRecord: pr, kind: kindOf(r) }); st.push(...(kids.get(r.id) || []).map(c => [c, d + 1, r]).reverse()); }
      }
    };
    walk(kids.get("") || []); for (const r of all) if (!seen.has(r.id)) walk([r]);
    const live = order.filter(e => e.kind === "live" || e.kind === "held"), pinned = new Set([draft.parentId, draft.editId, draft.confirm?.id].filter(Boolean));
    const latest = new Set(live.map((e, i) => [e, i]).sort(([a, i], [b, j]) => createdAt(b.record).localeCompare(createdAt(a.record)) || j - i).slice(0, peek).map(([e]) => e.record.id));
    if (pinRoot) { const first = live.find(e => e.depth === 0); if (first) latest.add(first.record.id); }
    const foldable = foldStyle !== "none" && live.length > Math.max(peek, 1), foldedNow = foldable && isFolded() && order.every(e => !pinned.has(e.record.id) || latest.has(e.record.id));
    const rootId = live.find(e => e.depth === 0)?.record.id || "", earlier = pinRoot && foldedNow ? live.filter(e => !latest.has(e.record.id)).length : 0;
    const hiddenReplies = new Set(), moreAfter = new Map();
    for (let i = 0; i < order.length;) {
      let j = i + 1; while (j < order.length && order[j].depth > 0) j++;
      const replies = order.slice(i + 1, j), mid = replies.slice(1, -1).filter(e => e.kind !== "undo" && e.kind !== "pending"), rid = order[i].record.id;
      if (!foldedNow && replies.length > REPLY_PEEK && mid.length && !(draft.replies || []).includes(rid) && !mid.some(e => pinned.has(e.record.id))) {
        for (const e of mid) hiddenReplies.add(e.record.id);
        moreAfter.set(replies[0].record.id, { root: rid, count: mid.length });
      }
      i = j;
    }
    const liveReplies = r => {
      if (topicKind === "document" && r.id === topicId) return list.filter(x => x.id !== r.id && !x.values.deleted && !conflicted(x)).length;
      let total = 0; const st = [...(kids.get(r.id) || [])], cnt = new Set([r.id]);
      while (st.length) { const x = st.pop(); if (!cnt.has(x.id)) { cnt.add(x.id); if (kindOf(x) === "live") total++; st.push(...(kids.get(x.id) || [])); } }
      return total;
    };
    const detached = r => { const w = new Set([r.id]); for (let pid = r.values.parentId; pid; pid = byId.get(pid)?.values.parentId) { const pr = byId.get(pid), gone = Boolean(pr?.receiptHidden || pr?.purged); if (!pr || gone || w.has(pid)) return gone; w.add(pid); } return false; };
    const originOf = r => { let o = r; for (const w = new Set(); o?.values.parentId && byId.has(o.values.parentId) && !w.has(o.id);) { w.add(o.id); o = byId.get(o.values.parentId); } return o; };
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
      const c = draft.confirm?.id === id && manage && !base.readOnly;
      detail = [layout.undo.get(id)?.mode || "", manage, base.readOnly, layout.lifecycleAllowed, purgeAllowed, conflicted(record), c, c ? layout.liveReplies(record) : 0];
    } else {
      const editing = own && !base.readOnly && draft.editId === id, cut = layout.detached(record), origin = layout.originOf(record), attribution = attributionOf(base.api, record);
      Object.assign(row, { editing, cut, origin, attribution, replies: (own || manage) ? layout.liveReplies(record) : 0 });
      detail = [record.heads, Object.keys(record.conflicts || {}), record.values.text, login, labelOf(base.members, login), base.colors.get(login) ?? null,
        depth > 0 && parentRecord ? [layout.kindOf(parentRecord), labelOf(base.members, parentRecord.values.owner)] : null, createdAt(record),
        (record.history || []).slice(1).some(e => Object.hasOwn(e?.patch || {}, "text")), Boolean(origin?.values.resolved), cut, editing,
        draft.confirm?.id === id, row.replies, base.writable, base.readOnly, own, manage, base.access.admin, layout.lifecycleAllowed, purgeAllowed,
        reactionKey(base.api, record, base.actor), attribution ? [attribution.authors, attribution.agent.harness, attribution.agent.model] : null];
    }
    return { key: id, sig: JSON.stringify([shared, detail]), build: () => buildRow(row, base, layout) };
  }

  function bodyFor(id, text) {
    let entry = bodies.get(id);
    if (entry && entry.text !== text) { dropBody(id); entry = null; }
    if (entry) return entry;
    const holder = doc.createElement("div"), el = node(holder, "div", "orbit-discussion-text orbit-ui-markdown");
    const more = kit.button(holder, { label: t("Show more"), variant: "link" }); more.classList.add("orbit-discussion-more-text"); more.hidden = true;
    more.addEventListener("click", () => { const open = new Set(draft.unclamped || []); open.has(id) ? open.delete(id) : open.add(id); draft.unclamped = [...open]; measure([[el, more, id]]); });
    entry = { id, text, el, more, owner: null, rendered: false }; bodies.set(id, entry); return entry;
  }
  function showBody(entry) {
    if (entry.rendered || !alive) return;
    entry.rendered = true; entry.owner = component.addChild(new Component());
    void liveMarkdown(app, entry.owner, entry.el, renderPath).update(entry.text).then(() => { try { const r = entry.el.children?.[0]; if (r && resizes) resizes.observe(r); } catch {} scheduleMeasure(); }, () => {});
  }
  const dropBody = id => { const e = bodies.get(id); if (e) { bodies.delete(id); release(e.owner); e.el.remove(); e.more.remove(); } };
  const parentReplyText = (pr, layout, members) => { const k = layout.kindOf(pr); return replyLine(k === "live" ? labelOf(members, pr.values.owner) : t(k === "held" ? "Unreadable comment" : "Deleted comment")); };

  function buildRow(row, base, layout) {
    const { entry, hidden } = row, { record, depth, kind } = entry, id = record.id;
    const el = doc.createElement("article"); el.className = "orbit-discussion-comment"; el.dataset.commentId = id;
    const state = { id, el, main: null, controls: [], time: null, body: null, edit: null, confirm: null, undo: null, more: null, live: false, article: kind !== "pending" && !record.receiptHidden, formKey: formKeyOf(id) };
    el.classList.toggle("is-reply", depth > 0); el.classList.toggle("is-deep", depth > MAX_DEPTH);
    el.classList.toggle("is-placeholder", kind !== "live" && kind !== "pending"); el.classList.toggle("is-undo", kind === "undo");
    el.classList.toggle("is-resolved", kind === "live" && !record.values.parentId && Boolean(record.values.resolved));
    el.style.setProperty("--discussion-depth", Math.min(depth, MAX_DEPTH)); el.hidden = hidden; el.classList.toggle("is-peek", row.peeked);
    const avatar = node(el, "div", "orbit-discussion-avatar"), main = state.main = node(el, "div", "orbit-discussion-main"), login = record.values.owner;
    if (kind === "held") {
      node(avatar, "span", "orbit-discussion-ghost").setAttribute("aria-hidden", "true");
      const line = node(main, "div", "orbit-discussion-meta orbit-discussion-deleted orbit-discussion-held");
      node(line, "span", "orbit-discussion-deleted-text", "This comment cannot be read on this device.");
      node(line, "span", "orbit-discussion-held-reason", record.held.hold === "newer" ? "Written by a newer build." : "Its file needs repair.");
      el.classList.add("is-held"); el.dataset.held = record.held.hold === "newer" ? "newer" : "repair";
    } else if (kind === "pending") {
      const pending = record.pending;
      try { base.api?.renderPerson?.(avatar, login, { members: base.members }); } catch {}
      const meta = node(main, "div", "orbit-discussion-meta");
      node(meta, "span", "orbit-discussion-author-name").textContent = labelOf(base.members, login);
      if (depth > 0 && entry.parentRecord) node(meta, "span", "orbit-discussion-reply-to").textContent = parentReplyText(entry.parentRecord, layout, base.members);
      const shown = bodyFor(id, record.values.text); main.appendChild(shown.el); main.appendChild(shown.more); showBody(shown); state.body = shown;
      if (pending.state === "failed") {
        loadingKit().markFailed(main, { message: pending.message, retry: () => retryPost(pending) });
        kit.button(main, { label: t("Edit"), icon: "pencil", variant: "link", size: "small", onClick: () => editFailedPost(pending) }).classList.add("orbit-discussion-pending-edit");
      } else loadingKit().markPending(el);
    } else if (kind !== "live") {
      node(avatar, "span", "orbit-discussion-ghost").setAttribute("aria-hidden", "true");
      const line = node(main, "div", "orbit-discussion-meta orbit-discussion-deleted");
      if (kind === "undo") {
        node(line, "span", "orbit-discussion-deleted-text", "Deleted"); node(line, "span", "orbit-discussion-separator").textContent = "·";
        let restore = null; restore = kit.button(line, { label: t("Undo"), variant: "link", size: "small", disabled: busy, onClick: () => restoreComment(record, layout.undo.get(id)?.mode, restore) });
        restore.classList.add("orbit-discussion-undo"); state.undo = restore; state.controls.push([restore, false]);
      } else node(line, "span", "orbit-discussion-deleted-text", "This comment was deleted");
      if (kind === "deleted" && row.manage && !base.readOnly) {
        const more = action(node(el, "div", "orbit-discussion-actions"), "more-horizontal", "More actions", () => openMenu(more, [
          { title: "Restore", icon: "rotate-ccw", disabled: busy || !layout.lifecycleAllowed || conflicted(record), action: () => restoreComment(record, "soft") },
          ...(edition()?.purge === false ? [] : [{ title: "Delete permanently", icon: "trash-2", warning: true, disabled: busy || !row.purgeAllowed, action: () => openConfirm(record) }]),
        ]));
        more.setAttribute("aria-haspopup", "menu"); state.more = more;
      }
      if (draft.confirm?.id === id && row.manage && !base.readOnly) confirmPanel(state, record, layout.liveReplies(record));
    } else buildLiveRow(state, row, base, layout, avatar);
    if (rowError?.id === id) node(main, "p", "orbit-discussion-error", rowError.message).setAttribute("role", "alert");
    if (login && kind === "live") el.style.setProperty("--orbit-person-hue", String(base.colors.get(login)));
    return state;
  }

  function buildLiveRow(state, row, base, layout, avatar) {
    const { record, depth, parentRecord } = row.entry, { api, members } = base, id = record.id, main = state.main, login = record.values.owner;
    try { api?.renderPerson?.(avatar, login, { members }); } catch {}
    state.live = true;
    const meta = node(main, "div", "orbit-discussion-meta");
    if (row.attribution) agentTags().renderAgentTags(meta, { agent: row.attribution.agent, authors: row.attribution.authors, members, className: "orbit-discussion-agent" });
    else node(meta, "span", "orbit-discussion-author-name").textContent = labelOf(members, login);
    if (depth > 0 && parentRecord) node(meta, "span", "orbit-discussion-reply-to").textContent = parentReplyText(parentRecord, layout, members);
    const at = createdAt(record); if (at && Number.isFinite(Date.parse(at))) state.time = stampTime(meta, at);
    if ((record.history || []).slice(1).some(e => Object.hasOwn(e?.patch || {}, "text"))) node(meta, "span", "orbit-discussion-edited", "Edited");
    if (!record.values.parentId && record.values.resolved) node(meta, "span", "orbit-ui-chip orbit-discussion-badge", "Resolved").dataset.tone = "green";
    const tools = base.readOnly ? null : node(state.el, "div", "orbit-discussion-actions");
    if (conflicted(record) && !row.editing) node(main, "p", "orbit-discussion-note", "Comment has conflicting versions.");
    else if (!row.editing) { const shown = bodyFor(id, record.values.text); main.appendChild(shown.el); main.appendChild(shown.more); state.body = shown; if (!row.hidden) showBody(shown); }
    if (api?.comments?.react && !conflicted(record)) reactions(state, tools, record, base);
    if (tools) {
      const reply = action(tools, "reply", "Reply", () => startReply(record));
      reply.dataset.action = "reply"; state.controls.push([reply, !base.writable || conflicted(record) || row.cut || Boolean(row.origin?.values.resolved)]);
    }
    const delMenu = () => [
      ...(row.cut ? [] : [{ title: "Delete", icon: "trash", disabled: busy || !layout.lifecycleAllowed || conflicted(record), action: () => softDelete(record) }]),
      ...(edition()?.purge !== false && (!record.values.parentId || row.replies || row.cut || !base.writable) ? [{ title: "Delete permanently", icon: "trash-2", warning: true, disabled: busy || !row.purgeAllowed, action: () => openConfirm(record) }] : []),
    ];
    const resolveCtrl = admin => {
      const resolved = Boolean(record.values.resolved); let btn = null;
      btn = action(tools, resolved ? "rotate-ccw" : "check-circle-2", resolved ? "Reopen" : "Mark as resolved", () => { void write(async live => {
        const opts = { ...reviewedRevision(live, latestTopicHeads), expectedHeads: record.heads };
        if (live.comments) await live.comments.resolve(record.id, !resolved, opts); else await live.mutate("comment", record.id, { resolved: !resolved }, opts);
      }, record.id, { lifecycle: true, control: btn }); });
      if (admin) { btn.classList.add("is-admin"); btn.title = t(wordingOf("admin-resolve"), { member: labelOf(members, login), name: labelOf(members, login) }); }
      state.controls.push([btn, !layout.lifecycleAllowed || conflicted(record)]);
    };
    if (tools && (row.own || row.manage)) {
      if (row.own) {
        const edit = action(tools, "pencil", "Edit", () => {
          if (draft.editId === id) { editEditor?.focus(); return; }
          if (draft.editId && draft.editText !== (draft.editOriginal ?? "")) draft.editDrafts = { ...draft.editDrafts, [draft.editId]: draft.editText };
          const orig = record.values.text || "", saved = draft.editDrafts?.[id];
          Object.assign(draft, { editId: id, editOriginal: orig, editText: saved !== undefined ? saved : orig, editHeads: revision(record), resolve: false, editActor: api.getActor() });
          try { draft.editContext = topicRevision(api); } catch { draft.editContext = {}; }
          actionError = ""; refresh(); editEditor?.focus();
        });
        state.controls.push([edit, !base.writable || row.cut]);
      }
      if (!record.values.parentId && (row.own || typeof api?.comments?.resolve === "function")) resolveCtrl(!row.own);
      const more = action(tools, "more-horizontal", "More actions", () => openMenu(more, delMenu())); more.setAttribute("aria-haspopup", "menu"); state.more = more;
      if (row.own && row.editing) editComment(state, record, base);
      if (draft.confirm?.id === id) confirmPanel(state, record, row.replies);
    }
  }

  const extraBtn = (id, sig, opts, cls, attr) => ({ key: id, sig, build: () => {
    const el = kit.button(doc.createElement("div"), opts); el.classList.add(cls); if (attr) el.setAttribute(...attr); el.remove();
    return { id, el, main: null, controls: [], time: null, body: null, edit: null, confirm: null, undo: null, more: null };
  } });

  function retireRow(st) {
    if (body && st.main?.contains(editorBox)) moveNode(slot, editorBox);
    if (st.body) { st.body.el.remove(); st.body.more.remove(); }
    if (st.edit) { release(st.edit.owner); if (editForm === st.edit.form) { if (lastEditor === editEditor) lastEditor = null; editForm = editEditor = editError = null; } }
    if (st.confirm && confirmBox === st.confirm) { releaseConfirm(); releaseConfirm = () => {}; confirmBox = null; }
    st.el.remove();
  }
  function reconcile(items) {
    const wanted = new Set(items.map(x => x.key));
    for (const [k, st] of [...rowStates]) if (!wanted.has(k)) { retireRow(st); rowStates.delete(k); }
    const nodes = []; let broken = false, built = 0; pendingRebuild = false;
    for (const item of items) {
      let st = rowStates.get(item.key);
      if (st && st.sig !== item.sig) { if (rowFrozen(st)) pendingRebuild = true; else { retireRow(st); rowStates.delete(item.key); st = null; } }
      if (!st) { try { st = item.build(); st.sig = item.sig; rowStates.set(item.key, st); built++; } catch { broken = true; continue; } }
      nodes.push(st.el);
    }
    placeInOrder(thread, nodes);
    rows.clear(); articles.clear(); undoButtons.clear(); moreButtons.clear(); confirmBox = null; clamps = [];
    const used = new Set();
    for (const st of rowStates.values()) {
      if (st.live) rows.set(st.id, st.main); if (st.article) articles.set(st.id, st.el);
      if (st.undo) undoButtons.set(st.id, st.undo); if (st.more) moreButtons.set(st.id, st.more);
      if (st.confirm) confirmBox = st.confirm;
      if (st.body) { used.add(st.body.id); if (!st.el.hidden) clamps.push([st.body.el, st.body.more, st.body.id]); }
    }
    for (const id of [...bodies.keys()]) if (!used.has(id)) dropBody(id);
    return { broken, built };
  }

  function renderRows(api, list, { writable, archived }) {
    try { latestTopicHeads = topicRevision(api); } catch { latestTopicHeads = {}; }
    const members = memberList(api), actor = api?.getActor(), access = adminAccess(api, actor), colors = new Map();
    for (const r of list) { const l = r.values.owner; if (l && !colors.has(l)) colors.set(l, personColor(l, members)); }
    const base = { api, actor, members, access, writable, readOnly: archived, canHealthy: healthyLifecycle(api), colors, providerId: providerId(api), language: language() };
    settlePosts(list);
    const layout = threadLayout(api, list, base);
    fold.hidden = !layout.foldable || (pinRoot && layout.foldedNow); root.classList.toggle("is-folded", layout.foldedNow);
    if (layout.foldable) renderFold(layout.foldedNow, layout.live, api, members); else foldKey = "";
    const items = [];
    for (const e of layout.order) {
      items.push(rowItem(e, layout, base));
      if (layout.earlier > 0 && e.record.id === layout.rootId)
        items.push(extraBtn("earlier", JSON.stringify([layout.earlier, base.language]), { label: t("Earlier replies: {count}", { count: layout.earlier }), icon: "chevrons-up-down", variant: "quiet", size: "small", onClick: () => { draft.folded = false; draft.replies = [...new Set([...(draft.replies || []), layout.rootId])]; refresh(); } }, "orbit-discussion-earlier", ["aria-expanded", "false"]));
      if (!layout.foldedNow && layout.moreAfter.has(e.record.id)) {
        const info = layout.moreAfter.get(e.record.id);
        items.push(extraBtn(`more:${info.root}`, JSON.stringify([info.count, base.language]), { label: t("Show {count} more replies", { count: info.count }), icon: "corner-down-right", variant: "link", size: "small", onClick: () => { draft.replies = [...new Set([...(draft.replies || []), info.root])]; refresh(); } }, "orbit-discussion-replies"));
      }
    }
    const { broken, built } = reconcile(items);
    lastShown = new Map(layout.order.filter(e => !e.record.receiptHidden && !e.record.pending).map(e => [e.record.id, e.record]));
    if (draft.confirm && !confirmBox) draft.confirm = null;
    placeComposer(); if (built) scheduleMeasure();
    return broken;
  }

  function updateComposer() {
    toggle.classList.toggle("has-draft", Boolean((draft.text || "").trim()));
    if (!body) return;
    stale.hidden = !staleKind;
    setText(staleText, staleKind === "actor" ? t("Your identity changed while you were writing. Review before posting.") : staleKind ? t("This topic changed while you were writing.") : "");
    review.disabled = busy || !writableNow;
    post.disabled = busy || !writableNow || topicBlocked || Boolean(staleKind) || !(draft.text || "").trim();
  }
  function refreshToggle(api, list) {
    let total = 0;
    try { total = list ? list.filter(r => !r.values.deleted).length : topicCount(api, topicKind, topicId); } catch {}
    if (list) { const ids = new Set(list.map(r => r.id)); total += heldEntries(api).filter(e => !ids.has(e.id)).length; }
    count = total + pendingPosts().filter(e => e.state === "pending" && !e.recordId).length;
    if (toggle.getAttribute("aria-expanded") !== String(expanded)) toggle.setAttribute("aria-expanded", String(expanded));
    const label = t("Discussion ({count})", { count }); if (toggle.getAttribute("aria-label") !== label) named(toggle, label);
    setText(badge, count ? String(count) : ""); badge.hidden = !count; toggle.classList.toggle("mod-icon", !count);
    toggle.classList.toggle("has-draft", Boolean((draft.text || "").trim()));
  }
  function refresh() {
    if (!alive) return;
    if (expanded) buildShell();
    const api = provider();
    if (!body || !expanded) { refreshToggle(api, null); if (body && !body.hidden) { body.hidden = true; root.classList.remove("is-open"); } return; }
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
    body.hidden = false; root.classList.add("is-open"); root.classList.toggle("is-read-only", archived);
    let resolved = false, topicRoot = null;
    try { resolved = resolvedTopic(api); topicRoot = topicKind === "document" ? api?.get("comment", topicId) : null; } catch {}
    topicBlocked = Boolean(topicRoot?.values.resolved) || conflicted(topicRoot);
    editorBox.hidden = !(writable && (showComposer || Boolean(draft.compose) || Boolean(draft.parentId)) || (hasDraft && !writable && !archived));
    if (!editorBox.hidden) ensureComposer(); else composer?.release?.();
    start.hidden = !editorBox.hidden || !writable || resolved;
    let closing = null; try { closing = writable && !archived ? closeTargets(api, list) : null; } catch {}
    closeAll.hidden = !closing;
    setText(startLabel, t(hasDraft ? "Continue your draft" : topicKind === "document" ? "Reply" : "Write a comment"));
    status.hidden = writable || (gone && !hasDraft);
    setText(status, writable ? "" : t(archived ? "Decision archived. The discussion is read-only." : hasDraft ? UNAVAILABLE : "Comments are read-only here."));
    const members = memberList(api), replyRec = list.find(r => r.id === draft.parentId);
    context.hidden = !draft.parentId;
    setText(contextText, draft.parentId ? replyLine(replyRec ? labelOf(members, replyRec.values.owner) : t("Unavailable comment")) : "");
    let login = ""; try { login = api?.getActor?.() || ""; } catch {}
    if (editorAvatar.dataset.login !== login) { editorAvatar.replaceChildren(); editorAvatar.dataset.login = login; try { if (login) api?.renderPerson?.(editorAvatar, login, { members }); } catch {} }
    staleKind = writable ? staleState(api) : "";
    try { rowsBroken = renderRows(api, list, { writable, archived }); } catch { rowsBroken = true; }
    if (rowsBroken) { status.hidden = false; setText(status, t("Comments need attention. Refresh Identity and review diagnostics.")); }
    empty.hidden = !writable || resolved || !editorBox.hidden || thread.children.length > 0;
    for (const st of rowStates.values()) { if (st.time) setText(st.time[0], relativeTime(st.time[1])); for (const [ctrl, blk] of st.controls) ctrl.disabled = busy || blk; }
    if (fold.orbitTime) setText(fold.orbitTime[0], relativeTime(fold.orbitTime[1]));
    if (measurePending) scheduleMeasure();
    if (closeAll) closeAll.disabled = busy;
    updateComposer();
    const target = draft.editId && editError && thread.contains(editError) ? editError : editorBox.hidden ? status : error;
    for (const el of [error, editError]) if (el && el !== target) { el.textContent = ""; el.hidden = true; }
    if (target !== status) { target.textContent = actionError; target.hidden = !actionError; } else if (actionError) { status.textContent = actionError; status.hidden = false; }
    if (focusWanted && lastEditor && body && !body.hidden && root.isConnected && (!doc.activeElement || doc.activeElement === doc.body || doc.activeElement === doc.documentElement)) { try { lastEditor.focus(); } catch {} }
  }

  function setOpen(next, { focus = false } = {}) {
    const changed = expanded !== Boolean(next); expanded = draft.open = Boolean(next); touchDraft();
    if (expanded) buildShell(); else { focusWanted = false; watch(false); composer?.release?.(); }
    refresh();
    if (expanded) { composer?.layout(); scheduleMeasure(); if (focus && editorBox && !editorBox.hidden) composer?.focus(); }
    if (changed && alive && typeof onToggle === "function") { try { onToggle(expanded); } catch {} }
  }
  const composeIfEmpty = () => { let w = false; try { const api = provider(); w = available(api) && !resolvedTopic(api); } catch {} if (!count && w) draft.compose = true; };
  function openInline({ focus = true, scroll = false, reply = "" } = {}) {
    if (!alive) return;
    const target = reply && records(provider()).find(r => r.id === reply && !r.values.deleted);
    if (target) { draft.parentId = target.id; draft.parentHeads = target.heads ? [...target.heads] : undefined; touchDraft(); }
    if (focus) composeIfEmpty();
    reveal(root); setOpen(true, { focus });
    if (scroll) { try { (editorBox.hidden ? root : editorBox).scrollIntoView?.({ block: "nearest" }); } catch {} }
  }
  function focusComment(id) {
    if (!alive) return false;
    let list = []; try { list = records(provider()); } catch {}
    const byId = new Map(list.map(r => [r.id, r])), target = byId.get(id);
    if (target) {
      let o = target; for (const w = new Set(); o.values.parentId && byId.has(o.values.parentId) && !w.has(o.id);) { w.add(o.id); o = byId.get(o.values.parentId); }
      draft.folded = false; draft.replies = [...new Set([...(draft.replies || []), o.id])];
    }
    reveal(root); setOpen(true);
    const row = articles.get(id);
    setTimeout(() => { if (alive) flashElement(row?.isConnected ? row : root, { block: row ? "center" : "nearest" }); }, FLASH_DELAY);
    return Boolean(row);
  }
  toggle.addEventListener("click", () => { draft.toggled = true; if (!expanded) composeIfEmpty(); setOpen(!expanded, { focus: true }); });
  const outside = e => { if (!root.contains(e.target)) { focusWanted = false; watch(false); } };
  const watch = on => { if (on === watching) return; watching = on; on ? doc.addEventListener?.("pointerdown", outside, true) : doc.removeEventListener?.("pointerdown", outside, true); };

  const handle = { key, root, get alive() { return alive; }, open: openInline, close: () => setOpen(false) }, member = { root, refresh: () => refresh() };
  const teardown = () => { hub.delete(member); watch(false); releaseConfirm(); if (root.orbitDiscussion === handle) root.orbitDiscussion = null; resizes?.disconnect(); if (measureTimer !== null) { clearTimeout(measureTimer); measureTimer = null; } root.remove(); toggle.remove(); };
  const cleanup = () => { if (!alive) return; alive = false; teardown(); owner.removeChild(component); };
  component.register(() => { if (!alive) return; alive = false; teardown(); });
  root.orbitDiscussion = handle;
  Object.assign(cleanup, { refresh, toggle, root, open: openInline, close: () => setOpen(false), reply: id => openInline({ reply: id }), focus: cid => cid ? focusComment(cid) : (buildShell(), ensureComposer()?.focus()), showComment: cid => focusComment(cid), compose: () => { buildShell(); openComposer(); }, fold: f => { draft.folded = Boolean(f); refresh(); } });
  Object.defineProperties(cleanup, { isOpen: { get: () => expanded }, isFolded: { get: () => isFolded() }, count: { get: () => count }, editing: { get: () => Boolean(composer?.hasFocus() || composer?.composing || editEditor?.hasFocus() || editEditor?.composing) }, composing: { get: () => Boolean(composer?.composing || editEditor?.composing) } });
  hub.add(member); if (expanded) buildShell(); refresh();
  if (options.focusCommentId) setTimeout(() => focusComment(options.focusCommentId), 0);
  return cleanup;
}

const elementOf = a => { try { const v = typeof a === "function" ? a() : a; return v?.ownerDocument && typeof v.appendChild === "function" && v.isConnected !== false ? v : null; } catch { return null; } };
function findDiscussion(key, anchor, docs) {
  const vis = e => { try { return e.root.getClientRects ? e.root.getClientRects().length > 0 : true; } catch { return true; } };
  const within = sc => [...(sc?.querySelectorAll?.(".orbit-discussion") || [])].map(el => el.orbitDiscussion).filter(e => e?.key === key && e.alive);
  const local = anchor ? within(anchor) : []; if (local.length) return local[0];
  const all = docs.flatMap(d => within(d.body)); return all.find(vis) || all[0] || null;
}
function openDiscussion({ app, owner, anchor = null, container = null, drafts = new Map(), focus = true, ...context }) {
  const topicKind = TOPIC_KINDS[context.topicKind]; if (!topicKind) throw new Error("Invalid discussion context.");
  const key = `${topicKind}:${context.topicId}`, anchorEl = elementOf(anchor);
  const docs = [...new Set([anchorEl?.ownerDocument, app.workspace?.containerEl?.ownerDocument, globalThis.document].filter(d => d?.body))];
  const found = findDiscussion(key, anchorEl, docs);
  if (found) {
    if (owner.orbitDiscussion && owner.orbitDiscussion !== found.navigated) owner.orbitDiscussion();
    found.open({ focus, scroll: true });
    return Object.assign(() => found.close(), { root: found.root });
  }
  const host = elementOf(container) || (anchorEl && !anchorEl.closest?.(".cm-editor") ? anchorEl : null);
  if (!host) throw new Error("Show this topic on the Board or in its note to discuss it.");
  owner.orbitDiscussion?.();
  const slot = node(host, "div", "orbit-discussion-host"), secOwner = owner.addChild(new Component());
  const cleanup = renderDiscussion(slot, { app, owner: secOwner, drafts, ...context, topicKind });
  let disposed = false;
  const release = () => { if (disposed) return; disposed = true; cleanup(); slot.remove(); if (owner.orbitDiscussion === dispose) owner.orbitDiscussion = null; };
  const dispose = () => { if (disposed) return; owner.removeChild(secOwner); release(); };
  owner.orbitDiscussion = dispose; secOwner.register(release);
  if (cleanup.root.orbitDiscussion) cleanup.root.orbitDiscussion.navigated = dispose;
  cleanup.open({ focus, scroll: true }); dispose.root = cleanup.root;
  return dispose;
}

module.exports = { renderDiscussion, openDiscussion, relativeTime, node, memberList, labelOf, conflicted, createdAt };
