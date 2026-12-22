"use strict";

const { Component, setIcon, Menu, Scope } = require("obsidian");
const { liveMarkdown } = require("../collab/comment-render");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("../ui/live-editor");
const { safe, noteName, moveNode, reveal, node, writeText: setText, setLabel: relabel, iconAction, kitBtn } = require("./comment-panel");
const { flashElement } = require("../collab/flash");
const { recentDeletion, topicState, adminAccess, adminsOf } = require("./comment-topics");
const { newId } = require("../runtime/ids");
const { commentTopic } = require("../collab/comment-anchor");
const { personColor } = require("../collab/person-style");
const { t, language, configureI18n, registerCatalogs, languageResolver } = require("../runtime/i18n");
const { serviceOf, allows, wordingOf, eventsOf, hostOf, catalogsOf, knownMessage, edition } = require("./edition");
const { boundDecision } = require("../collab/notification-links");

const loadingKit = () => require("../ui/loading");
const agentTags = () => require("../collab/agent-tags");
const attributionOf = (api, r) => safe(() => api?.comments?.attribution?.(r) || null);

const TOPIC_KINDS = { task: "task", mention: "task", request: "task", decision: "decision", document: "document" };
const FOLD_STYLES = ["summary", "link", "none"];
const UNAVAILABLE = "This topic is unavailable, conflicted or read-only. Your draft is kept.";
const ID_CHANGED = "Identity or view changed. Your draft is kept; retry after review.";
const CLOSED_BEFORE_SAVED = "Obsidian closed before this reply was saved.";
const EDIT_CHANGED = "This comment changed while you were editing it. Compare your text with the latest version, then save again.";
const TOPIC_CHANGED = "This topic changed while you were editing. Read its latest version, then save again.";
const EDIT_FIELDS = Object.freeze(["text", "deleted"]);

const conflicted = r => Object.keys(r?.conflicts || {}).length > 0;
const revision = r => JSON.stringify(r?.heads || []);
const wordsOf = r => r?.values?.text || "";
const editorValue = editor => String(editor?.getValue() ?? "");
const replyLine = name => t(wordingOf("replying-to"), { member: name, name });
const createdAt = r => String(r?.history?.[0]?.at || "");
const sameHeads = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());
const memberList = api => safe(() => api?.getMembers?.() || [], []);
const labelOf = (members, login) => members.find(m => m?.id === login)?.label || (login ? `@${login}` : t("Unknown"));
const hiddenOf = (api, id) => safe(() => api?.hidden?.("comment", id) || null);
const landed = (api, id) => Boolean(id && (safe(() => api?.get?.("comment", id)) || hiddenOf(api, id)));
const heldOf = (api, id) => safe(() => api?.held?.("comment", id) || null);
const canAdmin = (api, actor) => adminAccess(api, actor).admin;
const heldStub = (e, rootId) => ({
  id: e.id, values: { owner: "", parentId: e.parentId || rootId, deleted: false, text: "" },
  heads: [], conflicts: {}, history: [{ at: e.at || "" }], held: { hold: e.hold, reason: e.reason },
});
const dCls = name => (name ? name.split(" ").map(p => (p.startsWith("orbit-") || p.startsWith("is-") ? p : `orbit-discussion-${p}`)).join(" ") : "");
const dNode = (p, tag, name, opts) => node(p, tag, dCls(name), opts);
const named = (el, label) => { el.setAttribute("aria-label", label); return el; };

let catalogsReady = false, langReady = false, providerCount = 0;
const listings = new WeakMap(), providerIds = new WeakMap(), hubs = new WeakMap();
const relativeFormats = new Map(), fallbackDrafts = new WeakMap(), expiries = new WeakMap();

function prepareLanguage(app) {
  if (!catalogsReady) { catalogsReady = true; registerCatalogs(catalogsOf()); }
  if (!langReady) { langReady = true; configureI18n(languageResolver(app, { preferredBy: hostOf() })); }
}

function sharedListing(api) {
  const rev = safe(() => (typeof api?.journalRevision === "function" ? api.journalRevision() : null));
  if (rev == null) return null;
  const cached = listings.get(api);
  if (cached?.revision === rev) return cached;
  const byTopic = new Map();
  for (const r of api.list("comment") || []) {
    const tp = commentTopic(r.values), k = `${tp.kind}\0${tp.id}`;
    (byTopic.get(k) || byTopic.set(k, []).get(k)).push(r);
  }
  const entry = { revision: rev, byTopic, counts: new Map() };
  listings.set(api, entry);
  return entry;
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
  const threads = new Set();
  let refs = [], timer = null;
  const flush = () => {
    timer = null;
    for (const th of [...threads]) {
      try { th.refresh(); } catch (e) { require("../runtime/frame").reportUncaught(th.root?.ownerDocument?.defaultView, e, "discussion.refresh-failed"); }
    }
  };
  const schedule = () => { if (timer === null && threads.size) timer = setTimeout(flush, 16); };
  const hub = {
    add(th) {
      threads.add(th);
      if (threads.size === 1 && typeof app?.workspace?.on === "function") refs = eventsOf("thread").map(n => app.workspace.on(n, schedule));
    },
    delete(th) {
      if (!threads.delete(th) || threads.size) return;
      for (const r of refs) app?.workspace?.offref?.(r);
      refs = [];
      if (timer !== null) { clearTimeout(timer); timer = null; }
    },
    of: draft => [...threads].filter(th => th.draft === draft),
    get size() { return threads.size; },
    get listeners() { return refs.length; },
  };
  if (app && typeof app === "object") hubs.set(app, hub);
  return hub;
}

function relativeTime(at, now = Date.now()) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return "";
  const sec = Math.round((time - now) / 1000), size = Math.abs(sec);
  if (size < 45) return t("Just now");
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600]].find(([, s]) => size >= s) || ["minute", 60];
  const lang = language();
  if (!relativeFormats.has(lang)) relativeFormats.set(lang, safe(() => new Intl.RelativeTimeFormat(lang, { numeric: "auto" })));
  const fmt = relativeFormats.get(lang);
  return safe(() => (fmt ? fmt.format(Math.round(sec / span), unit) : new Date(time).toLocaleString()), new Date(time).toLocaleString());
}

function placeInOrder(container, nodes) {
  const kids = [...container.children];
  if (kids.length === nodes.length && kids.every((c, i) => c === nodes[i])) return;
  const wanted = new Set(nodes);
  for (const c of kids) if (!wanted.has(c)) c.remove();
  if (typeof container.insertBefore !== "function") { for (const n of nodes) container.appendChild(n); return; }
  nodes.forEach((n, i) => { const at = container.children[i]; if (at !== n) container.insertBefore(n, at || null); });
}

const action = (parent, icon, label, onClick, cls = "") => iconAction(parent, icon, label, onClick, `orbit-discussion-action ${cls}`.trim());

function openMenu(btn, entries) {
  if (typeof Menu !== "function") return null;
  const menu = new Menu();
  for (const e of entries) {
    menu.addItem(item => {
      item.setTitle(t(e.title));
      if (e.icon) item.setIcon(e.icon);
      if (e.warning) item.setWarning?.(true);
      if (e.disabled) item.setDisabled?.(true);
      item.onClick(() => { if (!e.disabled) e.action(); });
    });
  }
  const box = btn.getBoundingClientRect?.();
  if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, btn.ownerDocument);
  return menu;
}

function escapeScope(app, el) {
  const keymap = app?.keymap;
  if (typeof Scope !== "function" || typeof keymap?.pushScope !== "function") return () => {};
  let scope, pushed = false;
  try { scope = new Scope(app.scope); scope.register([], 'Escape', () => true); } catch { return () => {}; }
  const pop = () => { if (pushed) { pushed = false; safe(() => keymap.popScope(scope)); } };
  el.addEventListener("focusin", () => { if (!pushed) safe(() => { keymap.pushScope(scope); pushed = true; }); });
  el.addEventListener("focusout", e => { if (!e.relatedTarget || !el.contains(e.relatedTarget)) pop(); });
  return pop;
}

function settleAt(app, until) {
  if (!Number.isFinite(until) || typeof app?.workspace?.trigger !== "function") return;
  const state = expiries.get(app) || (s => (expiries.set(app, s), s))({ times: new Set(), timer: null, next: Infinity });
  state.times.add(until);
  const arm = () => {
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    const now = Date.now();
    let soonest = Infinity;
    for (const ts of [...state.times]) {
      if (ts <= now) state.times.delete(ts);
      else if (ts < soonest) soonest = ts;
    }
    if (!Number.isFinite((state.next = soonest))) return;
    const timer = setTimeout(() => {
      if (state.timer === timer) { state.timer = null; state.next = Infinity; }
      const tNow = Date.now();
      for (const ts of [...state.times]) if (ts <= tNow + 80) state.times.delete(ts);
      safe(() => app.workspace.trigger("orbit-comments:changed"));
      arm();
    }, Math.max(0, soonest - now) + 80);
    timer?.unref?.();
    state.timer = timer;
  };
  if (until < state.next) arm();
}

function excerpt(text, limit = 140) {
  const clean = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= limit) return clean;
  let end = limit;
  if (end > 0 && clean.charCodeAt(end - 1) >= 0xd800 && clean.charCodeAt(end - 1) <= 0xdbff) end--;
  return clean.slice(0, end);
}

function renderDiscussion(parent, options = {}) {
  const { app, owner, topicId, sourcePath = "", drafts, notify = () => {}, onToggle = null, initiallyOpen = false, showComposer = false, placeholder = "" } = options;
  const topicKind = TOPIC_KINDS[options.topicKind];
  if (!topicKind) throw new Error("Invalid discussion context.");
  prepareLanguage(app);
  let draftStore = drafts instanceof Map ? drafts : (fallbackDrafts.get(app) || (s => (app && typeof app === "object" && fallbackDrafts.set(app, s), s))(new Map()));
  const peek = Number.isInteger(options.peek) && options.peek >= 0 ? options.peek : 1;
  const pinRoot = options.pinRoot === true;
  const foldStyle = FOLD_STYLES.includes(options.foldStyle) ? options.foldStyle : "summary";
  const foldedByDefault = options.collapsed !== false;
  const key = `${topicKind}:${topicId}`;
  if (!draftStore.has(key)) draftStore.set(key, { text: "", open: false, parentId: "" });
  let draft = draftStore.get(key);
  const ownDrafts = typeof draftStore.restore === "function";
  const touchDraft = now => draftStore.touch?.(key, now);
  const doc = parent.ownerDocument, win = doc.defaultView;
  const component = owner.addChild(new Component()), hub = threadHub(app);

  const S = {
    alive: true, busy: false, expanded: Boolean(draft.toggled ? draft.open : draft.open || initiallyOpen),
    actionError: "", rowError: null, count: 0, ui: null, resizes: null, composer: null, previewPath: "",
    writableNow: false, staleKind: "", topicBlocked: false, foldKey: "", latestHeads: {},
    edit: null, reopen: draft.editId || "", drawn: 0, pendingRebuild: false, focusWanted: false,
    lastEditor: null, watching: false, measureTimer: null, measurePending: false,
    lastShown: new Map(), confirmBox: null, releaseConfirm: () => {}, focusAfter: null, clamps: [],
  };
  const rowStates = new Map(), bodies = new Map(), rows = new Map(), articles = new Map(), undoButtons = new Map(), moreButtons = new Map();

  const provider = () => { const api = serviceOf(app); return api?.version === 1 ? api : null; };
  const root = node(parent, "section", "orbit-discussion");
  const toggle = kitBtn(root, { icon: "message-square", variant: "quiet", size: "small" }, "orbit-discussion-toggle");
  const badge = node(toggle, "span", "orbit-ui-btn-label orbit-discussion-count");

  const release = child => { if (child) component.removeChild(child); };
  const hasDraftText = () => Boolean((draft.text || "").trim());
  const focusIsFree = form => { const at = doc.activeElement; return !at || at === doc.body || at === doc.documentElement || at.isConnected === false || Boolean(form?.contains(at)); };
  const openReplies = id => { draft.replies = [...new Set([...(draft.replies || []), id])]; };
  const views = () => hub.of(draft), others = () => views().filter(v => v !== member);
  const onView = () => S.expanded && safe(() => !root.getClientRects || root.getClientRects().length > 0, true);
  const adoptDraft = () => {
    if (draftStore.current) draftStore = draftStore.current();
    if (!ownDrafts || draftStore.get(key) === draft) return;
    if (!draftStore.has(key)) draftStore.set(key, { text: "", open: S.expanded, parentId: "" });
    draft = draftStore.get(key);
    S.edit = null;
    S.reopen = draft.editId || "";
    S.composer?.setValue(draft.text || "");
  };
  const showText = () => {
    const text = draft.text || "", shown = editorValue(S.composer);
    if (S.composer && shown !== text && (!S.composer.hasFocus() || !shown.trim())) S.composer.setValue(text);
  };
  const tellUnsaved = words => {
    const body = app.workspace?.containerEl?.ownerDocument?.body || doc.body, path = topicKind === "document" ? renderPath() : "";
    const name = path ? noteName(path) : safe(() => provider()?.get(topicKind, topicId)?.values.title) || topicId;
    draft.notice?.close();
    draft.notice = require("../ui/overlay").toast(body, ownDrafts && !draftStore.current ? {
      text: t("What you wrote in “{name}” was not saved. The text is kept there.", { name }), timeoutMs: 0,
      action: { label: t("Open"), onClick: () => app.workspace.trigger("orbit-comments:open-thread", { topicId }) },
    } : {
      text: t("What you wrote in “{name}” was not saved. Copy it, then send it again.", { name }), timeoutMs: 0,
      action: require("../ui/comment-copy").copyAction(body.ownerDocument.defaultView, words),
    });
  };
  const resetReply = () => { draft.parentId = ""; draft.parentHeads = undefined; };
  const renderPath = () => safe(() => {
    const api = provider();
    return (topicKind === "document" ? api?.comments?.location?.(topicId)?.path : topicKind === "task" ? api?.get("task", topicId)?.source?.path : "") || sourcePath;
  }, sourcePath);
  const topicRevision = api => api?.comments?.revision(topicKind, topicId) || {};
  const reviewedRevision = (api, cap) => {
    const rev = cap && typeof cap === "object" ? { ...cap } : {};
    const cur = safe(() => topicRevision(api));
    if (cur && Object.hasOwn(cur, "expectedSourceHash")) rev.expectedSourceHash = cur.expectedSourceHash;
    return rev;
  };
  const stampTime = (parentEl, at) => {
    const tm = dNode(parentEl, "time", "time", { raw: relativeTime(at) });
    tm.dateTime = at;
    tm.title = new Date(at).toLocaleString(language());
    return [tm, at];
  };
  const showEditor = () => {
    draft.compose = S.expanded = draft.open = true;
    S.actionError = "";
    touchDraft();
    refresh();
    ensureComposer()?.layout();
    S.composer?.focus();
  };

  function startBtn(parentEl, icon, label, extraCls, onClick) {
    const btn = kitBtn(parentEl, { label: "", variant: "quiet", size: "small", onClick }, `orbit-discussion-start ${extraCls}`.trim());
    btn.replaceChildren();
    setIcon(dNode(btn, "span", "start-icon"), icon);
    return [btn, node(btn, "span", "", label ? { text: label } : undefined)];
  }

  function buildShell() {
    if (S.ui || !S.alive) return;
    const body = dNode(root, "div", "body");
    const status = dNode(body, "p", "status", { role: "status" });
    const fold = dNode(body, "button", "fold", { type: "button", hidden: true });
    const thread = dNode(body, "div", "thread");
    const empty = dNode(body, "p", "empty", { text: "No comments yet.", hidden: true });
    const [start, startLabel] = startBtn(body, "message-square-plus", "", "", () => showEditor());
    const [closeAll] = startBtn(body, "check-circle-2", "Resolve discussion", "orbit-discussion-close", () => closeDiscussion());
    closeAll.hidden = true;
    closeAll.title = t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it.");
    const slot = dNode(body, "div", "compose-slot");
    const editorBox = dNode(slot, "div", "editor");
    const editorAvatar = dNode(editorBox, "div", "avatar");
    const edMain = dNode(editorBox, "div", "editor-main");
    const context = dNode(edMain, "div", "context");
    const contextText = node(context, "span", "");
    action(context, "x", "Cancel reply", () => { resetReply(); touchDraft(); refresh(); S.composer?.focus(); });
    const stale = dNode(edMain, "div", "stale", { role: "status" });
    const staleText = node(stale, "span", "");
    const review = kitBtn(stale, { label: t("Review latest topic (keep draft)"), variant: "quiet", size: "small", onClick: reviewLatest }, "orbit-discussion-review");
    const composerSlot = dNode(edMain, "div", "composer");
    const footer = dNode(edMain, "div", "submit");
    dNode(footer, "span", "hint", { raw: SUBMIT_SHORTCUT });
    kitBtn(footer, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => cancelCompose() }, "orbit-discussion-cancel");
    const post = named(kitBtn(footer, { label: t("Send"), variant: "primary", size: "small", onClick: submit }, "orbit-discussion-post"), t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
    const error = dNode(edMain, "p", "error", { role: "alert" });
    S.ui = { body, status, fold, thread, empty, start, startLabel, closeAll, slot, editorBox, editorAvatar, context, contextText, stale, staleText, review, composerSlot, post, error };
    S.previewPath = renderPath();
    S.resizes = win?.ResizeObserver ? new win.ResizeObserver(() => scheduleMeasure()) : null;
    fold.addEventListener("click", () => { draft.folded = !isFolded(); refresh(); });
    root.addEventListener("focusin", e => {
      const ed = [S.composer, S.edit?.editor].find(x => x?.el.contains(e.target));
      if (ed) { S.focusWanted = true; S.lastEditor = ed; watch(true); }
    });
    root.addEventListener("focusout", e => {
      if (e.relatedTarget && !root.contains(e.relatedTarget)) { S.focusWanted = false; watch(false); }
      if (S.pendingRebuild) setTimeout(() => { if (S.alive && S.pendingRebuild) refresh(); }, 0);
    });
  }

  function ensureComposer() {
    if (S.composer || !S.alive || !S.ui) return S.composer;
    return (S.composer = createLiveEditor(app, S.ui.composerSlot, {
      owner: component, value: draft.text || "", sourcePath: renderPath,
      placeholder: placeholder || t("Comment… (Markdown and math supported)"),
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => {
        if (!draft.text) { draft.actor = provider()?.getActor(); draft.topicRevision = safe(() => topicRevision(provider())); }
        draft.text = text;
        touchDraft();
        updateComposer();
        for (const v of others()) v.showText();
      },
      onSubmit: () => submit(),
      onEscape: () => cancelCompose(),
    }));
  }

  const records = api => {
    const s = sharedListing(api);
    return s ? [...(s.byTopic.get(`${topicKind}\0${topicId}`) || [])] : (api?.list("comment") || []).filter(r => {
      const tp = commentTopic(r.values);
      return tp.kind === topicKind && tp.id === topicId;
    });
  };
  const isArchived = api => safe(() => {
    const r = topicKind === "decision" ? api?.get("decision", topicId) : null;
    return Boolean(r?.archived || (r && boundDecision(app, r)));
  }, false);
  const noErrors = api => !(typeof api.errors === "function" ? api.errors() : []).length && !(api.workspace?.diagnostics || []).length;
  const available = api => {
    if (topicKind === "document") return Boolean(api?.comments?.canWrite(topicKind, topicId));
    const target = api?.get(topicKind, topicId);
    return Boolean(allows("edit", target, api?.getActor()) && !target?.archived && !(topicKind === "decision" && target && boundDecision(app, target)) && noErrors(api));
  };
  const healthyLifecycle = api => Boolean(api && !isArchived(api) && noErrors(api) && !(topicKind === "document" && typeof api.comments?.healthy === "function" && !api.comments.healthy()));
  const canWriteLifecycle = api => {
    if (available(api)) return true;
    if (topicKind !== "document" || !healthyLifecycle(api)) return false;
    const r = api.get("comment", topicId), actor = api.getActor?.();
    return Boolean(r && !conflicted(r) && actor && (r.values?.owner === actor || canAdmin(api, actor)));
  };
  const resolvedTopic = api => topicKind === "document" && Boolean(api?.get("comment", topicId)?.values.resolved);

  function closeTargets(api, list = records(api)) {
    if (topicKind === "document" || typeof api?.comments?.resolve !== "function" || typeof api?.comments?.add !== "function") return null;
    const actor = api.getActor?.();
    if (!actor) return null;
    const st = topicState(topicKind, api.get(topicKind, topicId), list, { admins: adminsOf(api) });
    if (st.resolved || st.closedBy || !st.responsible.includes(actor)) return null;
    const open = st.roots.filter(x => !x.resolved), own = open.filter(x => x.owner === actor);
    if (!open.length || own.length === open.length) return null;
    const latest = list.filter(r => !r.values.deleted && !conflicted(r)).sort((a, b) => createdAt(a).localeCompare(createdAt(b))).at(-1);
    return { own, note: !(latest && !latest.values.parentId && own.some(x => x.id === latest.id)) };
  }

  function closeDiscussion() {
    void write(async live => {
      const targets = closeTargets(live);
      if (!targets) return;
      const revNow = () => safe(() => topicRevision(live), {});
      for (const item of targets.own) await live.comments.resolve(item.id, true, { ...revNow(), expectedHeads: live.get("comment", item.id)?.heads || item.heads });
      if (!targets.note) return;
      const added = await live.comments.add({ topicKind, topicId, text: t("Marked this discussion as resolved."), ...revNow() });
      const written = added?.id ? live.get("comment", added.id) || added : null;
      if (written) await live.comments.resolve(written.id, true, { ...revNow(), expectedHeads: written.heads || [] });
    }, "", { control: S.ui.closeAll });
  }

  function staleState(api) {
    if (!hasDraftText() || !api) return "";
    if (Object.hasOwn(draft, "actor") && draft.actor !== api.getActor()) return "actor";
    const cur = safe(() => topicRevision(api));
    if (!cur) return "";
    if (!draft.topicRevision || !sameHeads(draft.topicRevision.expectedTopicHeads, cur.expectedTopicHeads)) return "topic";
    const target = draft.parentId && records(api).find(r => r.id === draft.parentId);
    return target && draft.parentHeads && revision(target) !== JSON.stringify(draft.parentHeads) ? "topic" : "";
  }

  const failureText = (err, row) => {
    const msg = err instanceof Error ? err.message : "";
    return knownMessage(msg)
      ? t(msg, err?.values && typeof err.values === "object" ? err.values : {})
      : t(row ? "The action failed. Refresh and try again." : "Could not save the comment. Your draft is kept. Review the topic and diagnostics before retrying.");
  };

  async function verifyLive(check, expectedActor = null, requireAlive = true) {
    const api = provider();
    const actor = api?.getActor();
    if (!api || !check(api)) throw new Error(UNAVAILABLE);
    if (expectedActor && expectedActor !== actor) throw new Error(ID_CHANGED);
    await api.refresh();
    if ((requireAlive && !S.alive) || provider() !== api || api.getActor() !== actor) throw new Error(ID_CHANGED);
    if (!check(api)) throw new Error(UNAVAILABLE);
    return { api, actor };
  }

  async function write(cb, row = "", { topic = true, lifecycle = false, control = null, failed = null } = {}) {
    if (S.busy || !S.alive) return null;
    S.actionError = "";
    S.rowError = null;
    if (S.edit) S.edit.message = "";
    S.busy = true;
    refresh();
    const check = api => (topic ? (lifecycle ? canWriteLifecycle(api) : available(api)) : healthyLifecycle(api));
    const running = verifyLive(check).then(({ api, actor }) => cb(api, actor));
    if (control?.isConnected) loadingKit().runBusy(control, () => running).catch(() => {});
    try { await running; notify(); return true; }
    catch (err) {
      const msg = failureText(err, Boolean(row));
      if (failed) failed(msg);
      else if (row) S.rowError = { id: row, message: msg };
      else S.actionError = msg;
      return false;
    } finally { S.busy = false; if (S.alive) refresh(); }
  }

  const pendingPosts = () => (Array.isArray(draft.pendingPosts) ? draft.pendingPosts : (draft.pendingPosts = []));
  const dropPost = (e, target = draft) => { target.pendingPosts = target.pendingPosts.filter(x => x !== e); };

  function submit() {
    if (!S.alive || !S.ui) return;
    updateComposer();
    if (S.ui.post.disabled) return;
    const text = draft.text || "", parentId = draft.parentId || "";
    if (!text.trim()) return;
    const actor = safe(() => (Object.hasOwn(draft, "actor") ? draft.actor : provider()?.getActor?.() || ""), "");
    const entry = {
      token: newId(), text, parentId, parentHeads: draft.parentHeads ? [...draft.parentHeads] : undefined,
      topicRevision: draft.topicRevision ? { ...draft.topicRevision } : null,
      actor, at: new Date().toISOString(), state: "pending", recordId: "", message: "",
    };
    pendingPosts().push(entry);
    draft.text = "";
    S.composer?.setValue("");
    resetReply();
    draft.compose = S.focusWanted = false;
    S.composer?.release?.();
    S.actionError = "";
    touchDraft(true);
    refresh();
    setTimeout(() => {
      if (S.alive && S.ui && !S.ui.start.hidden && !S.ui.body.hidden && (doc.activeElement === doc.body || !doc.activeElement)) S.ui.start.focus?.({ preventScroll: true });
    }, 0);
    void sendPost(entry);
  }

  async function sendPost(entry) {
    const sending = draftStore, original = draft;
    const sent = id => Object.assign(entry, { state: "sent", recordId: typeof id === "string" ? id : entry.recordId, sentAt: Date.now() });
    let api = null;
    try {
      ({ api } = await verifyLive(available, entry.actor || null, false));
      if (landed(api, entry.token)) { sent(entry.token); return; }
      if (entry.parentId) {
        const p = records(api).find(r => r.id === entry.parentId);
        if (!p || conflicted(p) || p.values.deleted) throw new Error("The reply target is unavailable or conflicted. Your draft is kept.");
      }
      const rev = api.comments ? reviewedRevision(api, entry.topicRevision) : null;
      const res = api.comments
        ? await api.comments.add({
          id: entry.token, topicKind, topicId, parentId: entry.parentId || (topicKind === "document" ? topicId : ""), text: entry.text, ...rev,
          expectedParentHeads: entry.parentHeads || (topicKind === "document" ? rev.expectedTopicHeads : undefined),
        })
        : await api.mutate("comment", entry.token, {
          taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "",
          parentId: entry.parentId, text: entry.text, deleted: false,
        });
      sent(res?.id);
      notify();
    } catch (err) {
      if (entry.recordId || landed(api, entry.token)) { sent(entry.recordId || entry.token); return; }
      Object.assign(entry, { state: "failed", message: failureText(err, false) });
      const current = original === draft && (!sending.current || sending.current() === sending);
      if (current && !views().some(v => v.onView())) tellUnsaved(entry.text);
      if (!original.text?.trim()) restorePost(entry, original, current);
    } finally { sending.touch?.(key); for (const v of views()) v.refresh(); }
  }

  function restorePost(e, target, current) {
    dropPost(e, target);
    Object.assign(target, { text: e.text, parentId: e.parentId, parentHeads: e.parentHeads ? [...e.parentHeads] : undefined, compose: true, open: true });
    if (e.topicRevision) target.topicRevision = e.topicRevision;
    if (e.actor) target.actor = e.actor;
    if (!current) return;
    S.expanded = true;
    touchDraft();
    for (const v of views()) v.tell(e.message);
  }

  const waits = e => e.state === "failed" && pendingPosts().includes(e);

  function retryPost(e) {
    if (!waits(e)) { refresh(); return; }
    Object.assign(e, { state: "pending", message: "" });
    for (const v of views()) v.refresh();
    void sendPost(e);
  }

  function editFailedPost(e) {
    if (!waits(e)) { refresh(); return; }
    dropPost(e);
    const cur = draft.text || "";
    draft.text = cur.trim() ? `${e.text}\n\n${cur}` : e.text;
    if (!draft.parentId && e.parentId && records(provider()).some(r => r.id === e.parentId && !r.values.deleted)) {
      draft.parentId = e.parentId;
      draft.parentHeads = e.parentHeads;
    }
    if (!cur.trim() && e.topicRevision) draft.topicRevision = e.topicRevision;
    showEditor();
  }

  function settlePosts(api) {
    const posts = pendingPosts(), now = Date.now();
    const kept = posts.filter(e => {
      const id = [e.token, e.recordId].find(x => landed(api, x));
      if (!id) return !(e.state === "sent" && now - (e.sentAt || 0) > 15000);
      const shown = bodies.get(`pending:${e.token}`);
      if (shown && shown.text === e.text && !bodies.has(id)) { bodies.delete(`pending:${e.token}`); shown.id = id; bodies.set(id, shown); }
      return false;
    });
    if (kept.length !== posts.length) { draft.pendingPosts = kept; touchDraft(); }
  }

  function reviewLatest() {
    try {
      const api = provider();
      if (!available(api)) throw new Error();
      const p = draft.parentId && records(api).find(r => r.id === draft.parentId);
      if (draft.parentId && (!p || conflicted(p))) throw new Error();
      Object.assign(draft, { topicRevision: topicRevision(api), actor: api.getActor(), parentHeads: p ? [...p.heads] : undefined });
      S.actionError = "";
      touchDraft();
    } catch { S.actionError = t(UNAVAILABLE); }
    refresh();
  }

  const startReply = r => { draft.parentId = r.id; draft.parentHeads = r.heads ? [...r.heads] : undefined; showEditor(); };

  function cancelCompose() {
    if (showComposer && !draft.parentId) {
      setOpen(false);
      if (toggle.isConnected !== false && !toggle.hidden) toggle.focus?.({ preventScroll: true });
      return;
    }
    draft.compose = S.focusWanted = false;
    resetReply();
    S.actionError = "";
    S.composer?.release?.();
    touchDraft();
    refresh();
    if (S.ui?.start && !S.ui.start.hidden) S.ui.start.focus?.({ preventScroll: true });
  }

  function placeComposer() {
    if (!S.ui) return;
    const target = (draft.parentId && rows.get(draft.parentId)) || S.ui.slot;
    if (S.ui.editorBox.parentNode === target) return;
    const focused = Boolean(S.composer?.hasFocus());
    moveNode(target, S.ui.editorBox);
    if (focused && !S.composer.hasFocus()) S.composer.focus();
  }

  const formKeyOf = id => `${S.edit?.id === id ? `edit${S.edit.drawn}` : ""}:${draft.confirm?.id === id ? "confirm" : ""}:${draft.parentId === id ? "reply" : ""}`;

  function rowFrozen(st) {
    if (!st?.el || st.formKey !== formKeyOf(st.id)) return false;
    const active = doc.activeElement;
    if (st.edit && S.edit?.form === st.edit.form && st.edit.form.isConnected !== false) return true;
    if (st.confirm && draft.confirm?.id === st.id && st.confirm.contains(active)) return true;
    return Boolean(st.main && draft.parentId === st.id && st.main.contains(S.ui.editorBox)
      && (S.ui.editorBox.contains(active) || S.composer?.hasFocus() || S.composer?.composing || (draft.text || "").trim()));
  }

  function endUndo(id) {
    draft.discarded?.get(id)?.close();
    draft.discarded?.delete(id);
  }

  function forgetEdit(id) {
    if (draft.editDrafts) delete draft.editDrafts[id];
    if (draft.editId === id) draft.editId = "";
    touchDraft();
  }

  function dropEdit(id) {
    forgetEdit(id);
    for (const v of views()) v.leaveEdit(id);
  }

  function keepEdit(edit, text) {
    const kept = draft.editDrafts ||= {}, { id, original } = edit;
    edit.text = text;
    if (text === original) delete kept[id];
    else {
      kept[id] = { text, original, at: Date.now() };
      endUndo(id);
    }
    touchDraft();
  }

  function keptEdit(record) {
    const words = wordsOf(record), held = draft.editDrafts?.[record.id], kept = typeof held === "string" ? { text: held, original: words } : held;
    if (!kept || kept.text !== words) return kept || null;
    forgetEdit(record.id);
    return null;
  }

  function openEdit(record) {
    const { text, original } = keptEdit(record) || { text: wordsOf(record), original: wordsOf(record) };
    S.edit = { id: record.id, actor: provider()?.getActor(), text, original, heads: "", shown: "", topic: null, agreed: "", saving: null, message: "", drawn: ++S.drawn, form: null, editor: null, error: null, notes: [] };
    S.reopen = "";
    draft.editId = record.id;
    for (const v of others()) v.leaveEdit(record.id);
  }

  function editRecord(id, focus = true) {
    const record = S.alive && records(provider()).find(r => r.id === id);
    if (!record) return;
    openEdit(record);
    S.actionError = "";
    refresh();
    if (focus) S.edit?.editor?.focus();
  }

  function reopenEdit(list, actor) {
    const record = S.reopen && !S.edit && actor && list.find(r => r.id === S.reopen);
    if (!record) return;
    const had = Boolean(draft.editDrafts?.[record.id]), kept = keptEdit(record);
    S.reopen = "";
    if (record.values.owner === actor && (kept || !had) && !others().some(v => v.edits(record.id))) openEdit(record);
  }

  function rescueEdits(api) {
    for (const [id, kept] of Object.entries(draft.editDrafts || {})) {
      if (api?.get("comment", id) || !hiddenOf(api, id)) continue;
      const words = kept.text ?? kept;
      forgetEdit(id);
      if (S.edit?.id === id) S.edit = null;
      for (const v of others()) v.leaveEdit(id);
      draft.text = (draft.text || "").trim() ? `${words}\n\n${draft.text}` : words;
      draft.compose = true;
      S.actionError = t("The comment you were editing was deleted. Your text is in the reply box.");
    }
  }

  function offerEditBack(id, kept) {
    const undo = () => {
      endUndo(id);
      if (draft.editDrafts?.[id]) return;
      (draft.editDrafts ||= {})[id] = kept;
      draft.editId = id;
      touchDraft();
      (views().find(v => v.edits(id)) || member).editRecord(id);
    };
    endUndo(id);
    (draft.discarded ||= new Map()).set(id, require("../ui/overlay").toast(doc.body, { text: t("Draft discarded."), timeoutMs: 10000, action: { label: t("Undo"), onClick: undo } }));
  }

  function cancelEdit(edit) {
    const kept = draft.editDrafts?.[edit.id], onItsWay = edit.saving === edit.text;
    S.edit = null;
    S.actionError = "";
    if (!onItsWay) forgetEdit(edit.id);
    else if (draft.editId === edit.id) draft.editId = "";
    refresh();
    if (kept && !onItsWay) offerEditBack(edit.id, kept);
  }

  function editSaved(id, text, record) {
    const kept = draft.editDrafts?.[id];
    if (kept && kept.text !== text) kept.original = text;
    else forgetEdit(id);
    endUndo(id);
    for (const v of views()) v.editSaved(id, text, record);
    touchDraft();
  }

  function editFailed(id, text, msg) {
    const seen = views().filter(v => v.onView());
    (views().find(v => v.edits(id)) || seen[0])?.tell(msg, id);
    if (!seen.length) tellUnsaved(text);
  }

  const topicText = (api, id) => safe(() => {
    if (id === topicId) return "";
    const v = api.get(topicKind === "document" ? "comment" : topicKind, topicId).values, passage = v.anchor?.quote ? v.anchor.quote.replace(/^/gm, "> ") : "";
    return [passage, v.title, v.deleted ? "" : v.text, v.description, (v.options || []).map(o => `- ${o.label}`).join("\n"), v.rationale].filter(Boolean).join("\n\n");
  }, "");

  async function saveEdit(edit, text, seen, live, actor) {
    const cur = live.get("comment", edit.id), clash = conflicted(cur), asItWas = !clash && !cur?.values.deleted;
    const askAgain = msg => { edit.drawn = ++S.drawn; throw new Error(msg); };
    if (!cur) throw new Error("This item no longer exists. Refresh to see the current list.");
    if (cur.values.owner !== actor) throw new Error(wordingOf("owner-only-edit"));
    if (edit.actor && actor !== edit.actor) throw new Error(ID_CHANGED);
    if (!text.trim()) throw new Error("Enter comment text.");
    if (asItWas && wordsOf(cur) === text) { editSaved(edit.id, text, cur); return; }
    if (revision(cur) !== seen.heads && !(asItWas && [seen.original, seen.shown].includes(wordsOf(cur)))) askAgain(EDIT_CHANGED);
    if (clash && (seen.agreed !== revision(cur) || !Object.keys(cur.conflicts).every(f => EDIT_FIELDS.includes(f)))) throw new Error("Confirm every comment conflict before saving.");
    if (topicText(live, edit.id) !== seen.topic) askAgain(TOPIC_CHANGED);
    const opts = { ...safe(() => topicRevision(live), {}), expectedHeads: cur.heads, resolve: clash }, patch = { text, deleted: false };
    const done = live.comments ? await live.comments.edit(cur.id, patch, opts) : await live.mutate("comment", cur.id, patch, opts);
    editSaved(edit.id, text, done?.heads ? done : live.get("comment", edit.id));
  }

  function editComment(state, record, base) {
    const edit = S.edit, form = edit.form = dNode(state.main, "div", "edit"), formOwner = component.addChild(new Component());
    const rev = revision(record), fields = Object.keys(record.conflicts || {}), supported = fields.every(f => EDIT_FIELDS.includes(f)), topic = topicText(base.api, record.id);
    const note = text => { edit.notes.push(dNode(form, "p", "note", text)); };
    const showVersion = text => { const box = dNode(form, "div", "version orbit-ui-markdown"); edit.notes.push(box); void liveMarkdown(app, formOwner, box, renderPath).update(text); };
    const save = () => {
      if (saveBtn.disabled || S.edit !== edit) return;
      const text = editorValue(edit.editor), seen = { heads: edit.heads, original: edit.original, shown: edit.shown, topic: edit.topic, agreed: edit.agreed };
      edit.saving = text;
      void write((live, actor) => saveEdit(edit, text, seen, live, actor), "", { control: saveBtn, failed: msg => editFailed(edit.id, text, msg) }).then(ok => {
        edit.saving = null;
        if (ok === false && S.edit === edit && focusIsFree(edit.form)) edit.editor?.focus();
      });
    };
    edit.editor = createLiveEditor(app, form, {
      owner: formOwner, value: edit.text, sourcePath: renderPath,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => keepEdit(edit, text), onSubmit: save, onEscape: () => cancelEdit(edit),
    });
    edit.notes = [];
    if (edit.topic !== null && edit.topic !== topic) { note("The latest version of this topic:"); showVersion(topic); }
    if (fields.length) {
      note("Review every version, then explicitly resolve with your text. History is retained.");
      for (const c of record.conflicts.text || []) showVersion(c.value);
      const label = dNode(form, "label", "note"), cb = node(label, "input", "", { type: "checkbox" });
      edit.notes.push(label);
      cb.checked = edit.agreed === rev;
      node(label, "span", "", "Resolve all comment conflicts with my text");
      cb.addEventListener("change", () => { edit.agreed = cb.checked ? rev : ""; });
    } else if (record.values.deleted) note("This comment was deleted meanwhile. Saving your text brings it back.");
    else if (wordsOf(record) !== edit.original) { note("The latest version of this comment:"); showVersion(wordsOf(record)); }
    Object.assign(edit, { heads: rev, shown: wordsOf(record), topic });
    const btns = dNode(form, "div", "submit");
    kitBtn(btns, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => cancelEdit(edit) });
    const saveBtn = kitBtn(btns, { label: t("Save comment"), variant: "primary", size: "small", onClick: save });
    state.controls.push([saveBtn, !base.writable || !supported || record.values.owner !== base.actor]);
    edit.error = dNode(form, "p", "error", { role: "alert" });
    state.edit = { form, owner: formOwner };
  }

  function reactions(state, tools, record, base) {
    const { api, actor } = base, summary = api.comments.reactions(record.id), own = api.get("reaction", `${record.id}--${actor}`);
    const blocked = !base.writable || conflicted(own), pills = dNode(state.main, "div", "reactions");
    const react = (val, ctrl, resolve = false) => () => {
      void write(async live => {
        if (live.getActor() !== actor) throw new Error(ID_CHANGED);
        await live.comments.react(record.id, !resolve && summary.own === val ? "neutral" : val, {
          ...reviewedRevision(live, S.latestHeads), expectedCommentHeads: record.heads, expectedHeads: own?.heads || [], ...(resolve ? { resolve: true } : {}),
        });
      }, record.id, { control: ctrl() });
    };
    for (const [val, icon, label] of [["like", "thumbs-up", "Like"], ["dislike", "thumbs-down", "Dislike"]]) {
      if (tools) {
        let q = null;
        q = action(tools, icon, label, react(val, () => q), "orbit-comment-reaction");
        q.setAttribute("aria-pressed", String(summary.own === val));
        state.controls.push([q, blocked]);
      }
      if (!summary[val]) continue;
      let pill = null;
      pill = kitBtn(pills, {
        icon, label: String(summary[val]), size: "small", tooltip: `${t(label)} · ${summary[val]}`,
        pressed: summary.own === val, disabled: S.busy || blocked, onClick: react(val, () => pill),
      }, "orbit-discussion-reaction");
      pill.classList.toggle("is-own", summary.own === val);
      state.controls.push([pill, blocked]);
    }
    if (!pills.children.length) pills.remove();
    if (!conflicted(own) || !tools) return;
    const box = dNode(state.el, "div", "note");
    node(box, "span", "", "Your reaction conflicts. Review it before replacing or withdrawing it.");
    for (const v of own.conflicts.value || []) node(box, "span", "", { raw: `${t(v.value === "like" ? "Like" : v.value === "dislike" ? "Dislike" : "Withdraw reaction")} · ${v.at || ""}` });
    for (const [val, lbl] of [["like", "Resolve as Like"], ["dislike", "Resolve as Dislike"], ["neutral", "Withdraw reaction"]]) {
      let btn = null;
      btn = kitBtn(box, { label: t(lbl), size: "small", onClick: react(val, () => btn, true) });
      state.controls.push([btn, !base.writable]);
    }
  }

  const reactionKey = (api, r, actor) => {
    if (!api?.comments?.react || conflicted(r)) return null;
    const o = api.get("reaction", `${r.id}--${actor}`);
    return [api.comments.reactions(r.id), o?.heads || [], Object.keys(o?.conflicts || {}), o?.conflicts?.value || null];
  };

  async function setDeleted(live, actor, id, deleted, topicHeads) {
    const cur = live.get("comment", id);
    if (!cur) throw new Error("This item no longer exists. Refresh to see the current list.");
    if (cur.values.owner !== actor && !canAdmin(live, actor)) throw new Error(wordingOf(deleted ? "owner-only-delete" : "owner-only-edit"));
    const opts = { ...topicHeads, expectedHeads: cur.heads };
    if (live.comments?.edit) await live.comments.edit(id, { deleted }, opts);
    else await live.mutate("comment", id, { deleted }, opts);
  }

  function softDelete(record) {
    void write(async (live, actor) => {
      const cur = live.get("comment", record.id);
      if (cur && revision(cur) !== revision(record)) throw new Error("Comment changed. Review it before deleting.");
      await setDeleted(live, actor, record.id, true, reviewedRevision(live, S.latestHeads));
      if (draft.parentId === record.id) resetReply();
      dropEdit(record.id);
    }, record.id, { lifecycle: true }).then(done => { if (done) settleFocus("undo", record.id); });
  }

  function restoreComment(record, mode, control) {
    void write(async (live, actor) => {
      if (mode !== "receipt") return setDeleted(live, actor, record.id, false, safe(() => topicRevision(live), {}));
      const h = hiddenOf(live, record.id);
      if (!h) throw new Error("This deletion no longer exists. Refresh to see the current list.");
      if (h.actor !== actor && !canAdmin(live, actor)) throw new Error(wordingOf("deleter-only-restore"));
      if (typeof live.comments?.undo === "function") await live.comments.undo(record.id);
      else if (typeof live.restore === "function") await live.restore(h.receipt);
      else throw new Error("Update Orbit Identity to delete comments.");
    }, record.id, { topic: mode !== "receipt", lifecycle: mode !== "receipt", control }).then(done => { if (done) settleFocus("more", record.id); });
  }

  function purgeComment(record, control) {
    void write(async (live, actor) => {
      const cur = live.get("comment", record.id);
      if (!cur || (cur.values.owner !== actor && !canAdmin(live, actor))) throw new Error(wordingOf("owner-only-delete"));
      if (revision(cur) !== revision(record)) throw new Error("Comment changed. Review it before deleting.");
      if (typeof live.comments?.remove === "function") await live.comments.remove(cur.id, { expectedHeads: cur.heads });
      else if (typeof live.purge === "function") await live.purge("comment", cur.id, { expectedHeads: cur.heads });
      else throw new Error("Update Orbit Identity to delete comments.");
      draft.confirm = null;
      if (draft.parentId && !live.get("comment", draft.parentId)) resetReply();
      if (draft.editId && !live.get("comment", draft.editId)) dropEdit(draft.editId);
    }, record.id, { topic: false, control }).then(done => { if (done) settleFocus("undo", record.id); });
  }

  function applyFocus() {
    const target = S.focusAfter;
    S.focusAfter = null;
    if (!target || !S.alive) return;
    const el = target.kind === "undo" ? undoButtons.get(target.id)
      : target.kind === "confirm" ? S.confirmBox?.querySelector?.(".orbit-discussion-confirm-cancel")
        : target.kind === "more" ? moreButtons.get(target.id) : null;
    safe(() => (el && el.isConnected !== false ? el : S.ui?.start && !S.ui.start.hidden && !S.ui.body.hidden ? S.ui.start : toggle).focus?.({ preventScroll: true }));
  }
  const settleFocus = (kind, id) => { S.focusAfter = { kind, id }; if (S.alive) applyFocus(); };
  const openConfirm = r => { draft.confirm = { id: r.id }; S.rowError = null; refresh(); settleFocus("confirm"); };
  const closeConfirm = id => { draft.confirm = null; refresh(); settleFocus("more", id); };

  function confirmPanel(state, record, replies) {
    const q = replies ? t(replies === 1 ? "Delete this comment and its reply?" : "Delete this comment and its {count} replies?", { count: replies }) : t("Delete this comment?");
    const box = named(dNode(state.main, "div", "confirm", { role: "group" }), q);
    dNode(box, "p", "confirm-title", { raw: q });
    dNode(box, "p", "confirm-text", wordingOf(replies ? "purge-many" : "purge-one"));
    const btns = dNode(box, "div", "submit");
    kitBtn(btns, { label: t("Cancel"), variant: "quiet", size: "small", onClick: () => closeConfirm(record.id) }, "orbit-discussion-confirm-cancel");
    let remove = null;
    remove = kitBtn(btns, { label: t("Delete permanently"), variant: "danger", size: "small", onClick: () => purgeComment(record, remove) }, "orbit-discussion-confirm-delete");
    state.controls.push([remove, false]);
    box.addEventListener("keydown", e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation?.(); closeConfirm(record.id); } });
    S.releaseConfirm();
    S.releaseConfirm = escapeScope(app, box);
    state.confirm = box;
  }

  function measure(list) {
    if (!S.alive) return;
    const live = list.filter(([el]) => el.isConnected), open = ([, , id]) => (draft.unclamped || []).includes(id);
    S.measurePending = live.length < list.length;
    for (const c of live) { c[0].classList.add("orbit-ui-clamp"); c[0].classList.toggle("is-expanded", open(c)); }
    const sizes = live.map(c => (open(c) ? null : { cap: safe(() => parseFloat(win?.getComputedStyle?.(c[0]).maxHeight), NaN), h: c[0].clientHeight || 0, s: c[0].scrollHeight || 0 }));
    live.forEach(([el, more], i) => {
      const sz = sizes[i], unfolded = !sz;
      if (sz) el.classList.toggle("orbit-ui-clamp", Number.isFinite(sz.cap) && sz.h >= sz.cap - 1 && sz.s - sz.h > 2);
      more.hidden = !unfolded && !el.classList.contains("orbit-ui-clamp");
      relabel(more, t(unfolded ? "Show less" : "Show more"));
      more.setAttribute("aria-expanded", String(unfolded));
    });
  }
  const scheduleMeasure = () => { if (S.measureTimer === null && S.alive) S.measureTimer = setTimeout(() => { S.measureTimer = null; measure(S.clamps); }, 30); };
  const isFolded = () => foldStyle !== "none" && (draft.folded ?? foldedByDefault);

  function renderFold(folded, order, api, members) {
    const byTime = [...order].sort((a, b) => createdAt(a.record).localeCompare(createdAt(b.record)));
    const people = folded ? [...new Set([...byTime].reverse().map(e => e.record.values.owner).filter(Boolean))].slice(0, 3) : [];
    const last = createdAt(byTime.at(-1)?.record);
    const sig = JSON.stringify([foldStyle, folded, order.length, people, people.map(l => labelOf(members, l)), folded ? excerpt(order[0]?.record.values.text) : "", folded ? last : "", language()]);
    if (sig === S.foldKey) return;
    S.foldKey = sig;
    S.ui.fold.orbitTime = null;
    S.ui.fold.replaceChildren();
    S.ui.fold.className = `orbit-discussion-fold is-${foldStyle}${foldStyle === "link" ? " orbit-ui-btn mod-link mod-small" : ""}`;
    S.ui.fold.setAttribute("aria-expanded", String(!folded));
    if (foldStyle === "link") { node(S.ui.fold, "span", "orbit-ui-btn-label", { raw: folded ? t("Show all {count} comments", { count: order.length }) : t("Show less") }); return; }
    setIcon(dNode(S.ui.fold, "span", "fold-icon"), folded ? "chevron-right" : "chevron-down");
    const line = dNode(S.ui.fold, "span", "fold-main");
    if (folded) { const av = dNode(line, "span", "people"); for (const l of people) safe(() => api?.renderPerson?.(av, l, { members })); }
    dNode(line, "span", "fold-count", { raw: t("{count} comments", { count: order.length }) });
    if (!folded) return;
    dNode(line, "span", "excerpt", { raw: excerpt(order[0]?.record.values.text) });
    if (Number.isFinite(Date.parse(last))) S.ui.fold.orbitTime = stampTime(line, last);
  }

  function pendingUndo(api, list) {
    const actor = api?.getActor?.(), now = Date.now(), undo = new Map(), present = new Set(list.map(r => r.id)), ghosts = [];
    for (const r of list) { const f = recentDeletion(r, null, actor, now); if (f) undo.set(r.id, f); }
    for (const [id, prev] of S.lastShown) {
      if (present.has(id)) continue;
      const f = recentDeletion(null, hiddenOf(api, id), actor, now);
      if (!f) continue;
      const p = S.lastShown.get(prev.values.parentId);
      if (p && !present.has(p.id) && hiddenOf(api, p.id)?.receipt === f.receipt) continue;
      undo.set(id, f);
      ghosts.push(prev.purged ? prev : { ...prev, purged: true });
    }
    for (const f of undo.values()) settleAt(app, f.until);
    return { undo, ghosts };
  }

  const pendingRecords = actor => pendingPosts().filter(e => !e.recordId || e.state === "failed").map(e => ({
    id: `pending:${e.token}`, heads: [], conflicts: {}, history: [{ at: e.at }], pending: e,
    values: { owner: e.actor || actor || "", parentId: e.parentId || (topicKind === "document" ? topicId : ""), text: e.text, deleted: false },
  }));
  const heldEntries = api => safe(() => api?.comments?.heldIn?.(topicKind, topicId) || [], []);

  function threadLayout(api, list, base) {
    const { undo, ghosts } = pendingUndo(api, list);
    const all = [...list, ...ghosts, ...pendingRecords(base.actor)], byId = new Map(all.map(r => [r.id, r]));
    const addStub = s => { if (!byId.has(s.id)) { byId.set(s.id, s); all.push(s); } };
    for (const e of heldEntries(api)) addStub(heldStub(e, topicKind === "document" && e.id !== topicId ? topicId : ""));
    for (const r of [...all]) {
      const pid = r.values.parentId;
      if (!pid || byId.has(pid) || conflicted(r)) continue;
      const held = heldOf(api, pid);
      if (held) addStub(heldStub({ id: pid, hold: held.hold, reason: held.reason, at: createdAt(r) }, ""));
      else if (hiddenOf(api, pid)) addStub({ id: pid, values: { owner: "", parentId: "", deleted: true }, heads: [], conflicts: {}, history: [{ at: createdAt(r) }], receiptHidden: true });
    }
    all.sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const kids = new Map();
    for (const r of all) {
      const p = !conflicted(r) && byId.has(r.values.parentId) && r.values.parentId !== r.id ? r.values.parentId : "";
      (kids.get(p) || kids.set(p, []).get(p)).push(r);
    }
    const kindOf = r => (r.held ? "held" : r.pending ? "pending" : r.receiptHidden ? "hidden" : S.edit?.id === r.id ? "live" : undo.has(r.id) ? "undo" : r.values.deleted ? "deleted" : "live");
    const visible = new Set(), visited = new Set(), order = [], seen = new Set();
    const markVis = r => {
      if (visited.has(r.id)) return visible.has(r.id);
      visited.add(r.id);
      let ok = ["live", "undo", "pending", "held"].includes(kindOf(r));
      for (const c of kids.get(r.id) || []) if (markVis(c)) ok = true;
      if (ok) visible.add(r.id);
      return ok;
    };
    for (const r of all) markVis(r);
    const walk = (r, d, pr) => {
      if (seen.has(r.id)) return;
      seen.add(r.id);
      if (!visible.has(r.id)) return;
      order.push({ record: r, depth: d, parentRecord: pr, kind: kindOf(r) });
      for (const c of kids.get(r.id) || []) walk(c, d + 1, r);
    };
    for (const r of kids.get("") || []) walk(r, 0, null);
    for (const r of all) if (!seen.has(r.id)) walk(r, 0, null);
    const live = order.filter(e => e.kind === "live" || e.kind === "held");
    const pinned = new Set([draft.parentId, S.edit?.id, draft.confirm?.id].filter(Boolean));
    const latest = new Set(live.map((e, i) => [e, i]).sort(([a, i], [b, j]) => createdAt(b.record).localeCompare(createdAt(a.record)) || j - i).slice(0, peek).map(([e]) => e.record.id));
    if (pinRoot) { const first = live.find(e => e.depth === 0); if (first) latest.add(first.record.id); }
    const foldable = foldStyle !== "none" && live.length > Math.max(peek, 1);
    const foldedNow = foldable && isFolded() && order.every(e => !pinned.has(e.record.id) || latest.has(e.record.id));
    const rootId = live.find(e => e.depth === 0)?.record.id || "";
    const earlier = pinRoot && foldedNow ? live.filter(e => !latest.has(e.record.id)).length : 0;
    const hiddenReplies = new Set(), moreAfter = new Map();
    for (let i = 0; i < order.length;) {
      let j = i + 1;
      while (j < order.length && order[j].depth > 0) j++;
      const replies = order.slice(i + 1, j), mid = replies.slice(1, -1).filter(e => e.kind !== "undo" && e.kind !== "pending"), rid = order[i].record.id;
      if (!foldedNow && replies.length > 2 && mid.length && !(draft.replies || []).includes(rid) && !mid.some(e => pinned.has(e.record.id))) {
        for (const e of mid) hiddenReplies.add(e.record.id);
        moreAfter.set(replies[0].record.id, { root: rid, count: mid.length });
      }
      i = j;
    }
    const liveReplies = r => {
      if (topicKind === "document" && r.id === topicId) return list.filter(x => x.id !== r.id && !x.values.deleted && !conflicted(x)).length;
      const cnt = new Set([r.id]);
      const sum = x => (kids.get(x.id) || []).reduce((n, c) => (cnt.has(c.id) ? n : (cnt.add(c.id), n + (kindOf(c) === "live" ? 1 : 0) + sum(c))), 0);
      return sum(r);
    };
    const ancestry = r => {
      let o = r, cut = false;
      for (const w = new Set([r.id]); o?.values.parentId && byId.has(o.values.parentId);) {
        const pr = byId.get(o.values.parentId);
        if (pr?.receiptHidden || pr?.purged) cut = true;
        if (!pr || w.has(pr.id)) break;
        w.add(pr.id);
        o = pr;
      }
      return { origin: o, cut };
    };
    const docRoot = topicKind === "document" ? byId.get(topicId) || api?.get?.("comment", topicId) : null;
    const lifecycleAllowed = base.writable || (topicKind === "document" && base.canHealthy && Boolean(docRoot) && !docRoot.receiptHidden && (docRoot.values?.owner === base.actor || base.access.admin));
    return { order, live, latest, foldable, foldedNow, earlier, rootId, hiddenReplies, moreAfter, undo, liveReplies, ancestry, lifecycleAllowed, kindOf };
  }

  function rowItem(entry, layout, base) {
    const { record, depth, parentRecord, kind } = entry, id = record.id;
    const hidden = kind === "undo" || kind === "pending" ? false : layout.foldedNow ? !layout.latest.has(id) : layout.hiddenReplies.has(id);
    const login = record.values.owner, own = Boolean(login) && login === base.actor, manage = own || (Boolean(login) && base.access.admin);
    const purgeAllowed = base.writable || (base.canHealthy && !record.receiptHidden && (own || base.access.admin));
    const row = { entry, hidden, own, manage, purgeAllowed, peeked: layout.foldedNow && !hidden };
    const shared = [kind, depth, hidden, row.peeked, S.rowError?.id === id ? S.rowError.message : "", Boolean(record.values.parentId), Boolean(record.values.resolved), base.providerId, base.language];
    let detail;
    if (kind === "held") detail = [record.held.hold, record.held.reason, createdAt(record)];
    else if (kind === "pending") detail = [record.pending.state, record.pending.message, record.values.text, labelOf(base.members, login), parentRecord ? [layout.kindOf(parentRecord), parentRecord.values.owner] : null];
    else if (kind !== "live") {
      const c = draft.confirm?.id === id && manage && !base.readOnly;
      detail = [layout.undo.get(id)?.mode || "", manage, base.readOnly, layout.lifecycleAllowed, purgeAllowed, conflicted(record), c, c ? layout.liveReplies(record) : 0];
    } else {
      const editing = own && !base.readOnly && S.edit?.id === id && S.edit.drawn, { origin, cut } = layout.ancestry(record), attribution = attributionOf(base.api, record);
      Object.assign(row, { editing, cut, origin, attribution, replies: (own || manage) ? layout.liveReplies(record) : 0 });
      detail = [
        record.heads, Object.keys(record.conflicts || {}), record.values.text, login, labelOf(base.members, login), base.colors.get(login) ?? null,
        depth > 0 && parentRecord ? [layout.kindOf(parentRecord), labelOf(base.members, parentRecord.values.owner)] : null, createdAt(record),
        (record.history || []).slice(1).some(e => Object.hasOwn(e?.patch || {}, "text")), Boolean(origin?.values.resolved), cut, editing,
        draft.confirm?.id === id, row.replies, base.writable, base.readOnly, own, manage, base.access.admin, layout.lifecycleAllowed, purgeAllowed,
        reactionKey(base.api, record, base.actor), attribution ? [attribution.authors, attribution.agent.harness, attribution.agent.model] : null,
      ];
    }
    return { key: id, sig: JSON.stringify([shared, detail]), build: () => buildRow(row, base, layout) };
  }

  function bodyFor(id, text) {
    let entry = bodies.get(id);
    if (entry && entry.text !== text) { dropBody(id); entry = null; }
    if (entry) return entry;
    const holder = doc.createElement("div"), el = dNode(holder, "div", "text orbit-ui-markdown");
    const more = kitBtn(holder, { label: t("Show more"), variant: "link" }, "orbit-discussion-more-text");
    more.hidden = true;
    more.addEventListener("click", () => {
      const open = new Set(draft.unclamped || []);
      open.has(id) ? open.delete(id) : open.add(id);
      draft.unclamped = [...open];
      measure([[el, more, id]]);
    });
    return (entry = { id, text, el, more, owner: null, rendered: false }), bodies.set(id, entry), entry;
  }

  function showBody(entry) {
    if (entry.rendered || !S.alive) return;
    entry.rendered = true;
    entry.owner = component.addChild(new Component());
    void liveMarkdown(app, entry.owner, entry.el, renderPath).update(entry.text).then(() => {
      safe(() => { const r = entry.el.children?.[0]; if (r && S.resizes) S.resizes.observe(r); });
      scheduleMeasure();
    }, () => {});
  }

  const dropBody = id => { const e = bodies.get(id); if (e) { bodies.delete(id); release(e.owner); e.el.remove(); e.more.remove(); } };
  const parentReplyText = (pr, layout, members) => {
    const k = layout.kindOf(pr);
    return replyLine(k === "live" ? labelOf(members, pr.values.owner) : t(k === "held" ? "Unreadable comment" : "Deleted comment"));
  };

  function buildRow(row, base, layout) {
    const { entry, hidden } = row, { record, depth, kind } = entry, id = record.id;
    const el = doc.createElement("article");
    el.className = "orbit-discussion-comment";
    el.dataset.commentId = id;
    const state = {
      id, el, main: null, controls: [], time: null, body: null, edit: null, confirm: null, undo: null, more: null,
      live: false, article: kind !== "pending" && !record.receiptHidden, formKey: formKeyOf(id),
    };
    el.classList.toggle("is-reply", depth > 0);
    el.classList.toggle("is-deep", depth > 2);
    el.classList.toggle("is-placeholder", kind !== "live" && kind !== "pending");
    el.classList.toggle("is-undo", kind === "undo");
    el.classList.toggle("is-resolved", kind === "live" && !record.values.parentId && Boolean(record.values.resolved));
    el.style.setProperty("--discussion-depth", Math.min(depth, 2));
    el.hidden = hidden;
    el.classList.toggle("is-peek", row.peeked);
    const avatar = dNode(el, "div", "avatar"), main = state.main = dNode(el, "div", "main"), login = record.values.owner;
    if (kind === "held") {
      dNode(avatar, "span", "ghost", { attrs: { "aria-hidden": "true" } });
      const line = dNode(main, "div", "meta deleted held");
      dNode(line, "span", "deleted-text", "This comment cannot be read on this device.");
      dNode(line, "span", "held-reason", record.held.hold === "newer" ? "Written by a newer build." : "Its file needs repair.");
      el.classList.add("is-held");
      el.dataset.held = record.held.hold === "newer" ? "newer" : "repair";
    } else if (kind === "pending") {
      const pending = record.pending;
      safe(() => base.api?.renderPerson?.(avatar, login, { members: base.members }));
      const meta = dNode(main, "div", "meta");
      dNode(meta, "span", "author-name", { raw: labelOf(base.members, login) });
      if (depth > 0 && entry.parentRecord) dNode(meta, "span", "reply-to", { raw: parentReplyText(entry.parentRecord, layout, base.members) });
      const shown = bodyFor(id, record.values.text);
      main.appendChild(shown.el);
      main.appendChild(shown.more);
      showBody(shown);
      state.body = shown;
      if (pending.state === "failed") {
        loadingKit().markFailed(main, { message: pending.message || t(CLOSED_BEFORE_SAVED), retry: () => retryPost(pending) });
        kitBtn(main, { label: t("Edit"), icon: "pencil", variant: "link", size: "small", onClick: () => editFailedPost(pending) }, "orbit-discussion-pending-edit");
      } else loadingKit().markPending(el);
    } else if (kind !== "live") {
      dNode(avatar, "span", "ghost", { attrs: { "aria-hidden": "true" } });
      const line = dNode(main, "div", "meta deleted");
      if (kind === "undo") {
        dNode(line, "span", "deleted-text", "Deleted");
        dNode(line, "span", "separator", { raw: "·" });
        let restore = null;
        restore = kitBtn(line, { label: t("Undo"), variant: "link", size: "small", disabled: S.busy, onClick: () => restoreComment(record, layout.undo.get(id)?.mode, restore) }, "orbit-discussion-undo");
        state.undo = restore;
        state.controls.push([restore, false]);
      } else dNode(line, "span", "deleted-text", "This comment was deleted");
      if (kind === "deleted" && row.manage && !base.readOnly) {
        const more = action(dNode(el, "div", "actions"), "more-horizontal", "More actions", () => openMenu(more, [
          { title: "Restore", icon: "rotate-ccw", disabled: S.busy || !layout.lifecycleAllowed || conflicted(record), action: () => restoreComment(record, "soft") },
          ...(edition()?.purge === false ? [] : [{ title: "Delete permanently", icon: "trash-2", warning: true, disabled: S.busy || !row.purgeAllowed, action: () => openConfirm(record) }]),
        ]));
        more.setAttribute("aria-haspopup", "menu");
        state.more = more;
      }
      if (draft.confirm?.id === id && row.manage && !base.readOnly) confirmPanel(state, record, layout.liveReplies(record));
    } else buildLiveRow(state, row, base, layout, avatar);
    if (S.rowError?.id === id) dNode(main, "p", "error", { text: S.rowError.message, role: "alert" });
    if (login && kind === "live") el.style.setProperty("--orbit-person-hue", String(base.colors.get(login)));
    return state;
  }

  function buildLiveRow(state, row, base, layout, avatar) {
    const { record, depth, parentRecord } = row.entry, { api, members } = base, id = record.id, main = state.main, login = record.values.owner;
    safe(() => api?.renderPerson?.(avatar, login, { members }));
    state.live = true;
    const meta = dNode(main, "div", "meta");
    if (row.attribution) agentTags().renderAgentTags(meta, { agent: row.attribution.agent, authors: row.attribution.authors, members, className: "orbit-discussion-agent" });
    else dNode(meta, "span", "author-name", { raw: labelOf(members, login) });
    if (depth > 0 && parentRecord) dNode(meta, "span", "reply-to", { raw: parentReplyText(parentRecord, layout, members) });
    const at = createdAt(record);
    if (at && Number.isFinite(Date.parse(at))) state.time = stampTime(meta, at);
    if ((record.history || []).slice(1).some(e => Object.hasOwn(e?.patch || {}, "text"))) dNode(meta, "span", "edited", "Edited");
    if (!record.values.parentId && record.values.resolved) node(meta, "span", "orbit-ui-chip orbit-discussion-badge", "Resolved").dataset.tone = "green";
    const tools = base.readOnly ? null : dNode(state.el, "div", "actions");
    if (conflicted(record) && !row.editing) dNode(main, "p", "note", "Comment has conflicting versions.");
    else if (!row.editing) {
      require("../ui/comment-copy").copyCommentButton(tools || dNode(state.el, "div", "actions"), () => record.values.text);
      const shown = bodyFor(id, record.values.text);
      main.appendChild(shown.el);
      main.appendChild(shown.more);
      state.body = shown;
      if (!row.hidden) showBody(shown);
    }
    if (api?.comments?.react && !conflicted(record)) reactions(state, tools, record, base);
    if (tools) {
      const reply = action(tools, "reply", "Reply", () => startReply(record));
      reply.dataset.action = "reply";
      state.controls.push([reply, !base.writable || conflicted(record) || row.cut || Boolean(row.origin?.values.resolved)]);
    }
    const delMenu = () => [
      ...(row.cut ? [] : [{ title: "Delete", icon: "trash", disabled: S.busy || !layout.lifecycleAllowed || conflicted(record), action: () => softDelete(record) }]),
      ...(edition()?.purge !== false && (!record.values.parentId || row.replies || row.cut || !base.writable)
        ? [{ title: "Delete permanently", icon: "trash-2", warning: true, disabled: S.busy || !row.purgeAllowed, action: () => openConfirm(record) }] : []),
    ];
    if (tools && (row.own || row.manage)) {
      if (row.own) {
        const edit = action(tools, "pencil", "Edit", () => (S.edit?.id === id ? S.edit.editor?.focus() : editRecord(id)));
        state.controls.push([edit, !base.writable || row.cut]);
      }
      if (!record.values.parentId && (row.own || typeof api?.comments?.resolve === "function")) {
        const resolved = Boolean(record.values.resolved);
        let btn = null;
        btn = action(tools, resolved ? "rotate-ccw" : "check-circle-2", resolved ? "Reopen" : "Mark as resolved", () => {
          void write(async live => {
            const opts = { ...reviewedRevision(live, S.latestHeads), expectedHeads: record.heads };
            if (live.comments) await live.comments.resolve(record.id, !resolved, opts);
            else await live.mutate("comment", record.id, { resolved: !resolved }, opts);
          }, record.id, { lifecycle: true, control: btn });
        });
        if (!row.own) { btn.classList.add("is-admin"); const who = labelOf(members, login); btn.title = t(wordingOf("admin-resolve"), { member: who, name: who }); }
        state.controls.push([btn, !layout.lifecycleAllowed || conflicted(record)]);
      }
      const more = action(tools, "more-horizontal", "More actions", () => openMenu(more, delMenu()));
      more.setAttribute("aria-haspopup", "menu");
      state.more = more;
      if (row.own && row.editing) editComment(state, record, base);
      if (draft.confirm?.id === id) confirmPanel(state, record, row.replies);
    }
  }

  const extraBtn = (id, sig, opts, cls, attr) => ({
    key: id, sig,
    build: () => {
      const el = kitBtn(doc.createElement("div"), opts, cls);
      if (attr) el.setAttribute(...attr);
      el.remove();
      return { id, el, main: null, controls: [], time: null, body: null, edit: null, confirm: null, undo: null, more: null };
    },
  });

  function retireRow(st) {
    if (S.ui && st.main?.contains(S.ui.editorBox)) moveNode(S.ui.slot, S.ui.editorBox);
    if (st.body) { st.body.el.remove(); st.body.more.remove(); }
    if (st.edit) {
      release(st.edit.owner);
      if (S.lastEditor && st.edit.form.contains(S.lastEditor.el)) S.lastEditor = null;
      if (S.edit?.form === st.edit.form) S.edit.form = S.edit.editor = S.edit.error = null;
    }
    if (st.confirm && S.confirmBox === st.confirm) { S.releaseConfirm(); S.releaseConfirm = () => {}; S.confirmBox = null; }
    st.el.remove();
  }

  function reconcile(items) {
    const wanted = new Set(items.map(x => x.key));
    for (const [k, st] of [...rowStates]) if (!wanted.has(k)) { retireRow(st); rowStates.delete(k); }
    const nodes = [];
    let broken = false, built = 0;
    S.pendingRebuild = false;
    for (const item of items) {
      let st = rowStates.get(item.key);
      if (st && st.sig !== item.sig) {
        if (rowFrozen(st)) S.pendingRebuild = true;
        else { retireRow(st); rowStates.delete(item.key); st = null; }
      }
      if (!st) {
        try { st = item.build(); st.sig = item.sig; rowStates.set(item.key, st); built++; }
        catch { broken = true; continue; }
      }
      nodes.push(st.el);
    }
    placeInOrder(S.ui.thread, nodes);
    for (const m of [rows, articles, undoButtons, moreButtons]) m.clear();
    S.confirmBox = null;
    S.clamps = [];
    const used = new Set();
    for (const st of rowStates.values()) {
      if (st.live) rows.set(st.id, st.main);
      if (st.article) articles.set(st.id, st.el);
      if (st.undo) undoButtons.set(st.id, st.undo);
      if (st.more) moreButtons.set(st.id, st.more);
      if (st.confirm) S.confirmBox = st.confirm;
      if (st.body) { used.add(st.body.id); if (!st.el.hidden) S.clamps.push([st.body.el, st.body.more, st.body.id]); }
    }
    for (const id of [...bodies.keys()]) if (!used.has(id)) dropBody(id);
    return { broken, built };
  }

  function renderRows(api, list, { writable, archived }) {
    S.latestHeads = safe(() => topicRevision(api), {});
    const members = memberList(api), actor = api?.getActor(), access = adminAccess(api, actor), colors = new Map();
    for (const r of list) { const l = r.values.owner; if (l && !colors.has(l)) colors.set(l, personColor(l, members)); }
    const base = { api, actor, members, access, writable, readOnly: archived, canHealthy: healthyLifecycle(api), colors, providerId: providerId(api), language: language() };
    settlePosts(api);
    if (!archived) reopenEdit(list, actor);
    const layout = threadLayout(api, list, base);
    S.ui.fold.hidden = !layout.foldable || (pinRoot && layout.foldedNow);
    root.classList.toggle("is-folded", layout.foldedNow);
    if (layout.foldable) renderFold(layout.foldedNow, layout.live, api, members);
    else S.foldKey = "";
    const items = [];
    for (const e of layout.order) {
      items.push(rowItem(e, layout, base));
      if (layout.earlier > 0 && e.record.id === layout.rootId) {
        items.push(extraBtn("earlier", JSON.stringify([layout.earlier, base.language]), {
          label: t("Earlier replies: {count}", { count: layout.earlier }), icon: "chevrons-up-down", variant: "quiet", size: "small",
          onClick: () => { draft.folded = false; openReplies(layout.rootId); refresh(); },
        }, "orbit-discussion-earlier", ["aria-expanded", "false"]));
      }
      if (!layout.foldedNow && layout.moreAfter.has(e.record.id)) {
        const info = layout.moreAfter.get(e.record.id);
        items.push(extraBtn(`more:${info.root}`, JSON.stringify([info.count, base.language]), {
          label: t("Show {count} more replies", { count: info.count }), icon: "corner-down-right", variant: "link", size: "small",
          onClick: () => { openReplies(info.root); refresh(); },
        }, "orbit-discussion-replies"));
      }
    }
    const { broken, built } = reconcile(items);
    S.lastShown = new Map(layout.order.filter(e => !e.record.receiptHidden && !e.record.pending).map(e => [e.record.id, e.record]));
    if (draft.confirm && !S.confirmBox) draft.confirm = null;
    placeComposer();
    if (built) scheduleMeasure();
    return broken;
  }

  function updateComposer() {
    toggle.classList.toggle("has-draft", hasDraftText());
    if (!S.ui) return;
    S.ui.stale.hidden = !S.staleKind;
    setText(S.ui.staleText, S.staleKind === "actor" ? t("Your identity changed while you were writing. Review before posting.") : S.staleKind ? t("This topic changed while you were writing.") : "");
    S.ui.review.disabled = S.busy || !S.writableNow;
    S.ui.post.disabled = S.busy || !S.writableNow || S.topicBlocked || Boolean(S.staleKind) || !hasDraftText();
  }

  function refreshToggle(api, list) {
    let total = safe(() => (list ? list.filter(r => !r.values.deleted).length : topicCount(api, topicKind, topicId)), 0);
    if (list) { const ids = new Set(list.map(r => r.id)); total += heldEntries(api).filter(e => !ids.has(e.id)).length; }
    S.count = total + pendingPosts().filter(e => e.state === "pending" && !e.recordId).length;
    if (toggle.getAttribute("aria-expanded") !== String(S.expanded)) toggle.setAttribute("aria-expanded", String(S.expanded));
    const label = t("Discussion ({count})", { count: S.count });
    if (toggle.getAttribute("aria-label") !== label) named(toggle, label);
    setText(badge, S.count ? String(S.count) : "");
    badge.hidden = !S.count;
    toggle.classList.toggle("mod-icon", !S.count);
    toggle.classList.toggle("has-draft", hasDraftText());
  }

  function refresh() {
    if (!S.alive) return;
    adoptDraft();
    if (S.expanded) buildShell();
    const api = provider();
    if (!S.ui || !S.expanded) {
      refreshToggle(api, null);
      if (S.ui && !S.ui.body.hidden) { S.ui.body.hidden = true; root.classList.remove("is-open"); }
      return;
    }
    let list = [], writable = false, archived = false, gone = false;
    safe(() => {
      list = records(api); writable = available(api); archived = isArchived(api);
      gone = topicKind === "document" && Boolean(api) && !api.get("comment", topicId);
      if (!draft.text && writable) { draft.topicRevision = topicRevision(api); draft.actor = api?.getActor(); }
      rescueEdits(api);
    });
    if (draft.notice && onView()) { draft.notice.close(); draft.notice = null; }
    S.writableNow = writable;
    const path = renderPath(), ui = S.ui;
    if (S.previewPath !== path) { S.previewPath = path; S.composer?.refreshPreview(); S.edit?.editor?.refreshPreview(); }
    showText();
    refreshToggle(api, list);
    const hasDraft = hasDraftText(), resolved = safe(() => resolvedTopic(api), false);
    const topicRoot = safe(() => (topicKind === "document" ? api?.get("comment", topicId) : null));
    ui.body.hidden = false;
    root.classList.add("is-open");
    root.classList.toggle("is-read-only", archived);
    S.topicBlocked = Boolean(topicRoot?.values.resolved) || conflicted(topicRoot);
    ui.editorBox.hidden = !(writable && (showComposer || Boolean(draft.compose) || Boolean(draft.parentId)) || (hasDraft && !writable && !archived));
    if (!ui.editorBox.hidden) ensureComposer();
    else S.composer?.release?.();
    ui.start.hidden = !ui.editorBox.hidden || !writable || resolved;
    ui.closeAll.hidden = !safe(() => (writable && !archived ? closeTargets(api, list) : null));
    setText(ui.startLabel, t(hasDraft ? "Continue your draft" : topicKind === "document" ? "Reply" : "Write a comment"));
    ui.status.hidden = writable || (gone && !hasDraft);
    setText(ui.status, writable ? "" : t(archived ? "Decision archived. The discussion is read-only." : hasDraft ? UNAVAILABLE : "Comments are read-only here."));
    const members = memberList(api), replyRec = list.find(r => r.id === draft.parentId);
    ui.context.hidden = !draft.parentId;
    setText(ui.contextText, draft.parentId ? replyLine(replyRec ? labelOf(members, replyRec.values.owner) : t("Unavailable comment")) : "");
    const login = safe(() => api?.getActor?.() || "", "");
    if (ui.editorAvatar.dataset.login !== login) {
      ui.editorAvatar.replaceChildren();
      ui.editorAvatar.dataset.login = login;
      if (login) safe(() => api?.renderPerson?.(ui.editorAvatar, login, { members }));
    }
    S.staleKind = writable ? staleState(api) : "";
    if (safe(() => renderRows(api, list, { writable, archived }), true)) {
      ui.status.hidden = false;
      setText(ui.status, t("Comments need attention. Refresh Identity and review diagnostics."));
    }
    ui.empty.hidden = !writable || resolved || !ui.editorBox.hidden || ui.thread.children.length > 0;
    for (const st of rowStates.values()) {
      if (st.time) setText(st.time[0], relativeTime(st.time[1]));
      for (const [ctrl, blk] of st.controls) ctrl.disabled = S.busy || blk;
    }
    if (ui.fold.orbitTime) setText(ui.fold.orbitTime[0], relativeTime(ui.fold.orbitTime[1]));
    if (S.measurePending) scheduleMeasure();
    ui.closeAll.disabled = S.busy;
    updateComposer();
    const say = (line, message) => { if (line) { line.textContent = message; line.hidden = !message; } };
    say(S.edit?.error, S.edit?.message);
    say(ui.error, ui.editorBox.hidden ? "" : S.actionError);
    if (S.actionError && ui.editorBox.hidden) say(ui.status, S.actionError);
    if (S.focusWanted && S.lastEditor && !ui.body.hidden && root.isConnected && (!doc.activeElement || doc.activeElement === doc.body || doc.activeElement === doc.documentElement)) {
      safe(() => S.lastEditor.focus());
    }
  }

  function setOpen(next, { focus = false } = {}) {
    const changed = S.expanded !== Boolean(next);
    S.expanded = draft.open = Boolean(next);
    touchDraft();
    if (S.expanded) buildShell();
    else { S.focusWanted = false; watch(false); S.composer?.release?.(); }
    refresh();
    if (S.expanded) { S.composer?.layout(); scheduleMeasure(); if (focus && S.ui && !S.ui.editorBox.hidden) S.composer?.focus(); }
    if (changed && S.alive && typeof onToggle === "function") safe(() => onToggle(S.expanded));
  }

  const composeIfEmpty = () => {
    if (!S.count && safe(() => { const api = provider(); return available(api) && !resolvedTopic(api); }, false)) draft.compose = true;
  };

  function openInline({ focus = true, scroll = false, reply = "" } = {}) {
    if (!S.alive) return;
    const target = reply && records(provider()).find(r => r.id === reply && !r.values.deleted);
    if (target) { draft.parentId = target.id; draft.parentHeads = target.heads ? [...target.heads] : undefined; touchDraft(); }
    if (focus) composeIfEmpty();
    reveal(root);
    setOpen(true, { focus });
    if (scroll) safe(() => (S.ui.editorBox.hidden ? root : S.ui.editorBox).scrollIntoView?.({ block: "nearest" }));
  }

  function focusComment(id) {
    if (!S.alive) return false;
    const list = safe(() => records(provider()), []), byId = new Map(list.map(r => [r.id, r])), target = byId.get(id);
    if (target) {
      let o = target;
      for (const w = new Set(); o.values.parentId && byId.has(o.values.parentId) && !w.has(o.id);) { w.add(o.id); o = byId.get(o.values.parentId); }
      draft.folded = false;
      openReplies(o.id);
    }
    reveal(root);
    setOpen(true);
    const row = articles.get(id);
    setTimeout(() => { if (S.alive) flashElement(row?.isConnected ? row : root, { block: row ? "center" : "nearest" }); }, 60);
    return Boolean(row);
  }

  toggle.addEventListener("click", () => { draft.toggled = true; if (!S.expanded) composeIfEmpty(); setOpen(!S.expanded, { focus: true }); });
  const outside = e => { if (!root.contains(e.target)) { S.focusWanted = false; watch(false); } };
  const watch = on => {
    if (on === S.watching) return;
    S.watching = on;
    on ? doc.addEventListener?.("pointerdown", outside, true) : doc.removeEventListener?.("pointerdown", outside, true);
  };

  const handle = { key, root, get alive() { return S.alive; }, open: openInline, close: () => setOpen(false) };
  const member = {
    root, onView, editRecord, get draft() { return draft; }, refresh: () => refresh(),
    edits: id => S.edit?.id === id,
    leaveEdit(id) { if (S.edit?.id === id) { S.edit = null; refresh(); } },
    editSaved(id, text, record) {
      const edit = S.edit;
      if (edit?.id !== id) return;
      if (edit.text === text) { this.leaveEdit(id); return; }
      Object.assign(edit, { original: text, shown: text, heads: revision(record) });
      for (const n of edit.notes.splice(0)) n.remove();
    },
    showText() { showText(); updateComposer(); },
    tell(message, id = "") {
      if (id && S.edit?.id === id) S.edit.message = message; else S.actionError = message;
      showText();
      refresh();
    },
  };
  const teardown = () => {
    const { edit } = S;
    S.edit = null;
    hub.delete(member);
    if (edit && draft.editDrafts?.[edit.id]) safe(() => views().find(v => v.onView())?.editRecord(edit.id, false));
    watch(false);
    S.releaseConfirm();
    if (root.orbitDiscussion === handle) root.orbitDiscussion = null;
    S.resizes?.disconnect();
    if (S.measureTimer !== null) { clearTimeout(S.measureTimer); S.measureTimer = null; }
    root.remove();
    toggle.remove();
  };
  const cleanup = () => { if (!S.alive) return; S.alive = false; teardown(); owner.removeChild(component); };
  component.register(() => { if (!S.alive) return; S.alive = false; teardown(); });
  root.orbitDiscussion = handle;
  Object.assign(cleanup, {
    refresh, toggle, root, open: openInline, close: () => setOpen(false), reply: id => openInline({ reply: id }),
    focus: cid => (cid ? focusComment(cid) : (buildShell(), ensureComposer()?.focus())),
    showComment: cid => focusComment(cid), compose: () => { buildShell(); showEditor(); },
    fold: f => { draft.folded = Boolean(f); refresh(); },
  });
  Object.defineProperties(cleanup, {
    isOpen: { get: () => S.expanded },
    isFolded: { get: () => isFolded() },
    count: { get: () => S.count },
    editing: { get: () => Boolean(S.composer?.hasFocus() || S.composer?.composing || S.edit?.editor?.hasFocus() || S.edit?.editor?.composing) },
    composing: { get: () => Boolean(S.composer?.composing || S.edit?.editor?.composing) },
  });
  hub.add(member);
  if (S.expanded) buildShell();
  refresh();
  if (options.focusCommentId) setTimeout(() => focusComment(options.focusCommentId), 0);
  return cleanup;
}

const elementOf = a => safe(() => {
  const v = typeof a === "function" ? a() : a;
  return v?.ownerDocument && typeof v.appendChild === "function" && v.isConnected !== false ? v : null;
});

function findDiscussion(key, anchor, docs) {
  const vis = e => safe(() => (e.root.getClientRects ? e.root.getClientRects().length > 0 : true), true);
  const within = sc => [...(sc?.querySelectorAll?.(".orbit-discussion") || [])].map(el => el.orbitDiscussion).filter(e => e?.key === key && e.alive);
  const local = anchor ? within(anchor) : [];
  if (local.length) return local[0];
  const all = docs.flatMap(d => within(d.body));
  return all.find(vis) || all[0] || null;
}

function openDiscussion({ app, owner, anchor = null, container = null, drafts = new Map(), focus = true, ...context }) {
  const topicKind = TOPIC_KINDS[context.topicKind];
  if (!topicKind) throw new Error("Invalid discussion context.");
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
  const release = () => { if (!disposed) { disposed = true; cleanup(); slot.remove(); if (owner.orbitDiscussion === dispose) owner.orbitDiscussion = null; } };
  const dispose = () => { if (!disposed) { owner.removeChild(secOwner); release(); } };
  owner.orbitDiscussion = dispose;
  secOwner.register(release);
  if (cleanup.root.orbitDiscussion) cleanup.root.orbitDiscussion.navigated = dispose;
  cleanup.open({ focus, scroll: true });
  dispose.root = cleanup.root;
  return dispose;
}

module.exports = { renderDiscussion, openDiscussion, relativeTime, node, memberList, labelOf, conflicted, createdAt };
