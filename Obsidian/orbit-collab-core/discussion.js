"use strict";

const { Component, setIcon } = require("obsidian");
const { liveMarkdown } = require("./comment-render");
const { createLiveEditor, SUBMIT_SHORTCUT } = require("./live-editor");
const { moveNode, reveal } = require("./comment-panel");
const { newId } = require("./core");
const { canEdit } = require("./permissions");
const { commentTopic } = require("./comment-anchor");
const { personColor } = require("./person-style");
const { t, language, configureI18n } = require("./i18n");
// Only catalogued messages reach the UI: provider diagnostics may carry raw record identifiers.
const catalogs = [require("./locales/board"), require("./locales/discussion"), require("./locales/comments"), require("./locales/store")];

// Posts rows may pass mention/request topics: they are task discussions.
const TOPIC_KINDS = { task: "task", mention: "task", request: "task", decision: "decision", document: "document" };
// --discussion-depth is capped for the style variable; replies indent once and deeper answers name their parent.
// A root's replies beyond REPLY_PEEK fold behind one control; an armed delete waits ARM_MS for the second click.
const MAX_DEPTH = 4, REPLY_PEEK = 2, ARM_MS = 4000;
const FOLD_STYLES = ["summary", "link", "none"];
const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
const revision = record => JSON.stringify(record?.heads || []);
const known = message => catalogs.some(catalog => Object.hasOwn(catalog, message));
const createdAt = record => String(record?.history?.[0]?.at || "");
// There is no floating panel any more; the shim keeps former panel callers harmless.
const PANEL = Object.freeze({ get opened() { return false; }, show() {}, hide() {}, place() {}, setAnchor() {}, close() {}, dispose() {} });
function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el);
  return el;
}
// Icon-only controls are named by aria-label, which Obsidian shows as their tooltip.
function named(el, label) { el.setAttribute("aria-label", label); return el; }
function action(parent, icon, label, callback, className = "") {
  const el = node(parent, "button", `orbit-ui-icon-btn mod-small orbit-discussion-action ${className}`.trim());
  el.type = "button"; named(el, t(label)); setIcon(el, icon);
  if (callback) el.addEventListener("click", callback);
  return el;
}
// Two-step delete: the first click arms the button (solid red, it says what goes with it); a second click
// within ARM_MS deletes. Blur, Escape or the timeout disarms it.
function deleteButton(parent, armedLabel, onConfirm) {
  const el = action(parent, "trash-2", "Delete", null, "mod-delete");
  const text = node(el, "span", "orbit-discussion-armed"); text.hidden = true;
  let timer = null;
  const disarm = () => {
    if (timer === null) return;
    clearTimeout(timer); timer = null;
    el.classList.remove("is-armed"); text.hidden = true; named(el, t("Delete"));
  };
  el.addEventListener("click", event => {
    event.stopPropagation?.();
    if (timer !== null) { disarm(); onConfirm(); return; }
    el.classList.add("is-armed"); text.hidden = false; text.textContent = armedLabel; named(el, armedLabel);
    timer = setTimeout(disarm, ARM_MS);
  });
  el.addEventListener("blur", disarm);
  el.addEventListener("keydown", event => { if (event.key === "Escape" && timer !== null) { event.preventDefault(); event.stopPropagation?.(); disarm(); } });
  return el;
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
// One plain line from Markdown for summaries: no syntax, links reduced to their text.
function excerpt(text, limit = 140) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim().slice(0, limit);
}
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
// Aliases are user content: never pass them through t().
const labelOf = (members, login) => members.find(member => member?.id === login)?.label || (login ? `@${login}` : t("Unknown"));

// Inline discussion: a toggle (icon + count) and a section in normal flow under its card. Hosts may fold the
// thread to its latest `peek` comments behind a one-line summary ("summary"), behind a quiet "show all" link
// ("link", when the host already shows people and time) or never ("none"). The view owns `drafts`; text is
// never written until an explicit post/save. The returned cleanup is idempotent; `owner` must be a loaded
// Obsidian Component.
function renderDiscussion(parent, options = {}) {
  const { app, owner, topicId, sourcePath = "", drafts, notify = () => {}, onOpen = null, onToggle = null, initiallyOpen = false, showComposer = false, maxVisible = 0, placeholder = "" } = options;
  const topicKind = TOPIC_KINDS[options.topicKind];
  if (!topicKind || !(drafts instanceof Map)) throw new Error("Invalid discussion context.");
  configureI18n(() => app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
  const peek = Number.isInteger(options.peek) && options.peek >= 0 ? options.peek : maxVisible > 0 ? maxVisible : 1;
  const foldStyle = FOLD_STYLES.includes(options.foldStyle) ? options.foldStyle : maxVisible > 0 ? "link" : "summary";
  const foldedByDefault = options.collapsed !== false;
  const key = `${topicKind}:${topicId}`;
  if (!drafts.has(key)) drafts.set(key, { text: "", open: false, parentId: "" });
  const draft = drafts.get(key), doc = parent.ownerDocument, win = doc.defaultView;
  const component = new Component(); owner.addChild(component);
  let alive = true, busy = false, expanded = Boolean(draft.toggled ? draft.open : draft.open || initiallyOpen), actionError = "", rowError = null, count = 0;
  let commentsSignature = "", commentsOwner = null, editOwner = null, editEditor = null, editForm = null, editError = null, pendingRebuild = false;
  let focusWanted = false, lastEditor = null, watching = false, times = [], clamps = [], measureFrame = null;
  const rows = new Map();
  const provider = () => {
    const api = app.plugins?.plugins?.["orbit-identity"]?.api;
    return api?.version === 1 ? api : null;
  };
  const root = node(parent, "section", "orbit-discussion");
  const toggle = node(root, "button", "orbit-discussion-toggle"); toggle.type = "button";
  setIcon(toggle, "message-square");
  const badge = node(toggle, "span", "orbit-discussion-count");
  const body = node(root, "div", "orbit-discussion-body");
  const status = node(body, "p", "orbit-discussion-status"); status.setAttribute("role", "status");
  const fold = node(body, "button", "orbit-discussion-fold"); fold.type = "button"; fold.hidden = true;
  const thread = node(body, "div", "orbit-discussion-thread");
  const start = node(body, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-start"); start.type = "button";
  setIcon(node(start, "span", "orbit-discussion-start-icon"), "message-square-plus");
  const startLabel = node(start, "span", "");
  const slot = node(body, "div", "orbit-discussion-compose-slot");
  const editorBox = node(slot, "div", "orbit-discussion-editor");
  const context = node(editorBox, "div", "orbit-discussion-context");
  const contextText = node(context, "span", "");
  action(context, "x", "Cancel reply", () => { stopReply(); composer.focus(); });
  const stale = node(editorBox, "div", "orbit-discussion-stale"); stale.setAttribute("role", "status");
  const staleText = node(stale, "span", "");
  const review = node(stale, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-review", "Review latest topic (keep draft)"); review.type = "button";

  function release(child) { if (child) component.removeChild(child); }
  function renderPath() {
    try {
      const api = provider();
      return (topicKind === "document" ? api?.comments?.location?.(topicId)?.path : topicKind === "task" ? api?.get("task", topicId)?.source?.path : "") || sourcePath;
    } catch { return sourcePath; }
  }
  function markdown(text, target, renderOwner) { return liveMarkdown(app, renderOwner, target, renderPath).update(text); }
  const topicRevision = api => api?.comments?.revision(topicKind, topicId) || {};
  const composer = createLiveEditor(app, editorBox, {
    owner: component, value: draft.text || "", sourcePath: renderPath, placeholder: placeholder || t("Comment… (Markdown and math supported)"),
    className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
    onChange: text => {
      if (!draft.text) { draft.actor = provider()?.getActor(); try { draft.topicRevision = topicRevision(provider()); } catch { draft.topicRevision = null; } }
      draft.text = text; updateComposer();
    },
    onSubmit: () => submit(),
    onEscape: () => cancelCompose(),
  });
  let previewPath = renderPath();
  const footer = node(editorBox, "div", "orbit-discussion-submit");
  node(footer, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
  const cancel = node(footer, "button", "orbit-ui-btn mod-quiet mod-small orbit-discussion-cancel", "Cancel"); cancel.type = "button";
  const post = node(footer, "button", "orbit-ui-btn mod-primary mod-small orbit-discussion-post", "Send"); post.type = "button";
  named(post, t("Send ({shortcut})", { shortcut: SUBMIT_SHORTCUT }));
  const error = node(editorBox, "p", "orbit-discussion-error"); error.setAttribute("role", "alert");

  function records(api) {
    return (api?.list("comment") || []).filter(record => { const topic = commentTopic(record.values); return topic.kind === topicKind && topic.id === topicId; });
  }
  function available(api) {
    if (topicKind === "document") return Boolean(api?.comments?.canWrite(topicKind, topicId));
    const target = api?.get(topicKind, topicId);
    return Boolean(canEdit(target, api?.getActor()) && !api.errors().length && !(api.workspace?.diagnostics || []).length);
  }
  const resolvedTopic = api => topicKind === "document" && Boolean(api?.get("comment", topicId)?.values.resolved);
  // A draft is stale only when its captured identity/topic/parent revision no longer matches.
  function staleState(api) {
    if (!(draft.text || "").trim() || !api) return "";
    if (Object.hasOwn(draft, "actor") && draft.actor !== api.getActor()) return "actor";
    let current;
    try { current = topicRevision(api); } catch { return ""; }
    if (!draft.topicRevision || JSON.stringify(draft.topicRevision) !== JSON.stringify(current)) return "topic";
    const target = draft.parentId && records(api).find(record => record.id === draft.parentId);
    return target && draft.parentHeads && revision(target) !== JSON.stringify(draft.parentHeads) ? "topic" : "";
  }
  // `row` scopes the error to the comment that caused it (react, resolve, delete); otherwise it shows at the composer.
  async function write(callback, row = "") {
    if (busy || !alive) return false;
    actionError = ""; rowError = null; busy = true; refresh();
    try {
      const api = provider(), actor = api?.getActor();
      if (!available(api)) throw new Error("This topic is unavailable, conflicted or read-only. Your draft is kept.");
      await api.refresh();
      if (!alive || provider() !== api || api.getActor() !== actor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
      if (!available(api)) throw new Error("This topic is unavailable, conflicted or read-only. Your draft is kept.");
      await callback(api, actor);
      commentsSignature = "";
      notify();
      return true;
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "";
      // Provider diagnostics may contain raw record identifiers; keep them out of ordinary UI.
      const text = known(message) ? t(message) : t(row ? "The action failed. Refresh and try again." : "Could not save the comment. Your draft is kept. Review the topic and diagnostics before retrying.");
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
        if (!parentRecord || conflicted(parentRecord)) throw new Error("The reply target is unavailable or conflicted. Your draft is kept.");
      }
      if (api.comments) {
        const replyId = parentId || (topicKind === "document" ? topicId : "");
        await api.comments.add({ topicKind, topicId, parentId: replyId, text, ...draft.topicRevision,
          expectedParentHeads: draft.parentHeads || (topicKind === "document" ? draft.topicRevision?.expectedTopicHeads : undefined) });
      } else await api.mutate("comment", newId(), {
        taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "",
        parentId, text, deleted: false,
      });
      if (draft.text === text) { draft.text = ""; if (alive) composer.setValue(""); }
      if (draft.parentId === parentId) { draft.parentId = ""; draft.parentHeads = undefined; }
      // The composer closes after a post; focus moves to the control that opens it again.
      draft.compose = false; focusWanted = false;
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
    refresh(); composer.layout(); composer.focus();
  }
  function stopReply() { draft.parentId = ""; draft.parentHeads = undefined; refresh(); }
  // Escape and Cancel close the composer; the text stays as a draft for the next reply or comment.
  function cancelCompose() {
    if (showComposer && !draft.parentId) { setOpen(false); if (toggle.isConnected !== false && !toggle.hidden) toggle.focus?.({ preventScroll: true }); return; }
    draft.compose = false; draft.parentId = ""; draft.parentHeads = undefined; actionError = ""; focusWanted = false;
    refresh();
    if (!start.hidden) start.focus?.({ preventScroll: true });
  }
  function openComposer() { draft.compose = true; expanded = true; draft.open = true; refresh(); composer.layout(); composer.focus(); }
  // The one composer moves under the comment being answered, or back to the thread's end.
  function placeComposer() {
    const target = (draft.parentId && rows.get(draft.parentId)) || slot;
    if (editorBox.parentNode === target) return;
    const focused = composer.hasFocus();
    moveNode(target, editorBox);
    if (focused && !composer.hasFocus()) composer.focus();
  }
  // Rebuilding the thread would replace an editor (or move the reply form under the pointer)
  // while the member works in it; wait until focus leaves that form.
  function editingInThread() {
    const active = doc.activeElement;
    const replying = draft.parentId && thread.contains(editorBox) && (editorBox.contains(active) || composer.hasFocus() || composer.composing);
    const editing = draft.editId && editEditor && (editForm?.contains(active) || editEditor.hasFocus() || editEditor.composing);
    return Boolean(replying || editing);
  }

  function editComment(row, record, api) {
    const form = editForm = node(row, "div", "orbit-discussion-edit");
    release(editOwner); editOwner = new Component(); component.addChild(editOwner);
    const conflictFields = Object.keys(record.conflicts || {});
    const supported = conflictFields.every(field => ["text", "deleted"].includes(field));
    const cancelEdit = () => { draft.editId = ""; draft.editText = ""; commentsSignature = ""; actionError = ""; refresh(); };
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
      if (draft.editText === saved) { draft.editId = ""; draft.editText = ""; }
    }); };
    editEditor = createLiveEditor(app, form, {
      owner: editOwner, value: draft.editText || "", sourcePath: renderPath,
      className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
      onChange: text => { draft.editText = text; }, onSubmit: save, onEscape: cancelEdit,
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

  // Reaction totals are small pills under the text (click to toggle your own); the hover bar adds one.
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
      const quick = action(tools, icon, label, react(value), "orbit-comment-reaction");
      quick.setAttribute("aria-pressed", String(summary.own === value)); quick.disabled = disabled;
      if (!summary[value]) continue;
      const pill = node(pills, "button", `orbit-discussion-reaction${summary.own === value ? " is-own" : ""}`); pill.type = "button";
      setIcon(node(pill, "span", "orbit-discussion-reaction-icon"), icon); node(pill, "span", "").textContent = String(summary[value]);
      named(pill, `${t(label)} · ${summary[value]}`); pill.setAttribute("aria-pressed", String(summary.own === value)); pill.disabled = disabled;
      pill.addEventListener("click", react(value));
    }
    if (!pills.children.length) pills.remove();
    if (!conflicted(own)) return;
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

  // Long comments clamp to about six lines, measured from the rendered height; "Show more" reveals the rest. Only a
  // box that reaches the cap counts: inline math may hang a few pixels below a short line.
  function measure(text, more, id) {
    if (!alive || !text.isConnected) return;
    const open = (draft.unclamped || []).includes(id);
    text.classList.add("orbit-ui-clamp"); text.classList.toggle("is-expanded", open);
    if (!open) {
      let cap = NaN;
      try { cap = parseFloat(win?.getComputedStyle?.(text).maxHeight); } catch { /* No layout: never clamp. */ }
      const height = text.clientHeight || 0;
      text.classList.toggle("orbit-ui-clamp", Number.isFinite(cap) && height >= cap - 1 && (text.scrollHeight || 0) - height > 2);
    }
    more.hidden = !open && !text.classList.contains("orbit-ui-clamp");
    more.textContent = t(open ? "Show less" : "Show more"); more.setAttribute("aria-expanded", String(open));
  }
  // A short timer, not an animation frame: a window in the background runs no frames, yet a thread moved into it
  // (hosts re-render by re-attaching sections) must be measured before it is shown.
  function scheduleMeasure() {
    if (measureFrame !== null || !alive) return;
    measureFrame = setTimeout(() => { measureFrame = null; for (const clamp of clamps) measure(...clamp); }, 30);
  }
  const resizes = win?.ResizeObserver ? new win.ResizeObserver(() => scheduleMeasure()) : null;

  const isFolded = () => foldStyle !== "none" && (draft.folded ?? foldedByDefault);
  function renderFold(folded, order, api, members) {
    fold.replaceChildren(); fold.className = `orbit-discussion-fold is-${foldStyle}`;
    fold.setAttribute("aria-expanded", String(!folded));
    if (foldStyle === "link") { fold.textContent = folded ? t("Show all {count} comments", { count: order.length }) : t("Show less"); return; }
    setIcon(node(fold, "span", "orbit-discussion-fold-icon"), folded ? "chevron-right" : "chevron-down");
    const byTime = [...order].sort((a, b) => createdAt(a.record).localeCompare(createdAt(b.record)));
    if (folded) {
      const people = node(fold, "span", "orbit-discussion-people");
      for (const login of [...new Set([...byTime].reverse().map(entry => entry.record.values.owner).filter(Boolean))].slice(0, 3)) {
        try { api?.renderPerson?.(people, login, { members }); } catch { /* Avatars are optional. */ }
      }
    }
    node(fold, "span", "orbit-discussion-fold-count").textContent = t("{count} comments", { count: order.length });
    if (!folded) return;
    // First words of the root (the first comment in reading order), then the time of the latest one.
    node(fold, "span", "orbit-discussion-excerpt").textContent = excerpt(order[0]?.record.values.text);
    const last = createdAt(byTime.at(-1)?.record);
    if (Number.isFinite(Date.parse(last))) {
      const time = node(fold, "time", "orbit-discussion-time"); time.dateTime = last;
      time.title = new Date(last).toLocaleString(language()); time.textContent = relativeTime(last); times.push([time, last]);
    }
  }

  function renderComments(api, list) {
    let currentTopicRevision = {};
    try { currentTopicRevision = topicRevision(api); } catch { /* Keep unavailable topic history readable. */ }
    const members = memberList(api), folded = isFolded();
    const signature = JSON.stringify([list, renderPath(), api?.list("reaction"), api?.getActor(), available(api), currentTopicRevision, draft.editId, busy, folded, draft.replies || [], rowError, members.map(member => [member?.id, member?.label])]);
    if (signature === commentsSignature) { placeComposer(); return; }
    if (editingInThread()) { pendingRebuild = true; return; }
    pendingRebuild = false; commentsSignature = signature;
    if (thread.contains(editorBox)) moveNode(slot, editorBox);
    if (lastEditor && lastEditor === editEditor) lastEditor = null;
    release(commentsOwner); release(editOwner); editOwner = null; editEditor = null; editForm = null; editError = null;
    commentsOwner = new Component(); component.addChild(commentsOwner);
    resizes?.disconnect();
    thread.replaceChildren(); rows.clear(); times = []; clamps = [];
    // Journal order follows event file names; a conversation reads in time order.
    list = [...list].sort((a, b) => createdAt(a).localeCompare(createdAt(b)));
    const byId = new Map(list.map(record => [record.id, record])), children = new Map(), seen = new Set();
    for (const record of list) {
      const parentId = !conflicted(record) && byId.has(record.values.parentId) && record.values.parentId !== record.id ? record.values.parentId : "";
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(record);
    }
    const threadRoot = record => {
      const visited = new Set();
      while (record?.values.parentId && byId.has(record.values.parentId) && !visited.has(record.id)) { visited.add(record.id); record = byId.get(record.values.parentId); }
      return record;
    };
    // Display order: depth-first, cycle-safe. Legacy tombstones (`deleted`) are never drawn; their live replies
    // take their place at their depth, so a deleted root's replies read as top-level comments.
    const order = [];
    const walk = first => {
      const pending = first.map(record => [record, 0, null]).reverse();
      while (pending.length) {
        const [record, depth, parentRecord] = pending.pop();
        if (seen.has(record.id)) continue;
        seen.add(record.id);
        const next = children.get(record.id) || [];
        if (record.values.deleted) { pending.push(...next.map(child => [child, depth, parentRecord]).reverse()); continue; }
        order.push({ record, depth, parentRecord });
        pending.push(...next.map(child => [child, depth + 1, record]).reverse());
      }
    };
    walk(children.get("") || []);
    for (const record of list) if (!seen.has(record.id)) walk([record]);
    // Folded: only the latest `peek` comments (newest by time, later rows first on ties) stay visible. A comment
    // being answered or edited is never hidden.
    const pinned = new Set([draft.parentId, draft.editId].filter(Boolean));
    const latest = new Set(order.map((entry, index) => [entry, index]).sort(([a, i], [b, j]) => createdAt(b.record).localeCompare(createdAt(a.record)) || j - i)
      .slice(0, peek).map(([entry]) => entry.record.id));
    const foldable = foldStyle !== "none" && order.length > Math.max(peek, 1);
    const foldedNow = foldable && folded && order.every(entry => !pinned.has(entry.record.id) || latest.has(entry.record.id));
    // Unfolded: a root's replies beyond REPLY_PEEK fold behind one control; the first and the latest stay.
    const hiddenReplies = new Set(), moreAfter = new Map();
    for (let i = 0; i < order.length;) {
      let j = i + 1;
      while (j < order.length && order[j].depth > 0) j++;
      const replies = order.slice(i + 1, j), middle = replies.slice(1, -1), rootId = order[i].record.id;
      if (!foldedNow && replies.length > REPLY_PEEK && !(draft.replies || []).includes(rootId) && !middle.some(entry => pinned.has(entry.record.id))) {
        for (const entry of middle) hiddenReplies.add(entry.record.id);
        moreAfter.set(replies[0].record.id, { root: rootId, count: middle.length });
      }
      i = j;
    }
    fold.hidden = !foldable;
    root.classList.toggle("is-folded", foldedNow);
    if (foldable) renderFold(foldedNow, order, api, members);
    const descendants = id => {
      let total = 0; const stack = [...(children.get(id) || [])], visited = new Set([id]);
      while (stack.length) { const item = stack.pop(); if (visited.has(item.id)) continue; visited.add(item.id); if (!item.values.deleted) total++; stack.push(...(children.get(item.id) || [])); }
      return total;
    };
    const actor = api?.getActor(), writable = available(api);
    for (const { record, depth, parentRecord } of order) {
      const login = record.values.owner, own = Boolean(login) && login === actor;
      const row = node(thread, "article", "orbit-discussion-comment");
      row.classList.toggle("is-reply", depth > 0); row.classList.toggle("is-deep", depth > 1);
      row.classList.toggle("is-resolved", !record.values.parentId && Boolean(record.values.resolved));
      row.style.setProperty("--discussion-depth", Math.min(depth, MAX_DEPTH));
      if (login) row.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
      const hidden = foldedNow ? !latest.has(record.id) : hiddenReplies.has(record.id);
      row.hidden = hidden; row.classList.toggle("is-peek", foldedNow && !hidden);
      const avatar = node(row, "div", "orbit-discussion-avatar");
      try { api?.renderPerson?.(avatar, login, { members }); } catch { /* Avatars are optional. */ }
      const main = node(row, "div", "orbit-discussion-main");
      rows.set(record.id, main);
      const meta = node(main, "div", "orbit-discussion-meta");
      node(meta, "span", "orbit-discussion-author-name").textContent = labelOf(members, login);
      // Replies indent once; deeper answers (and replies shown alone while folded) name the comment they answer.
      if (depth > 0 && parentRecord) node(meta, "span", "orbit-discussion-reply-to").textContent = `↳ ${labelOf(members, parentRecord.values.owner)}`;
      const at = createdAt(record);
      if (at && Number.isFinite(Date.parse(at))) {
        const time = node(meta, "time", "orbit-discussion-time"); time.dateTime = at;
        time.title = new Date(at).toLocaleString(language()); time.textContent = relativeTime(at); times.push([time, at]);
      }
      if ((record.history || []).slice(1).some(event => Object.hasOwn(event?.patch || {}, "text"))) node(meta, "span", "orbit-discussion-edited", "Edited");
      if (!record.values.parentId && record.values.resolved) node(meta, "span", "orbit-ui-chip orbit-discussion-badge", "Resolved").dataset.tone = "green";
      const origin = threadRoot(record);
      const tools = node(row, "div", "orbit-discussion-actions");
      const editing = own && draft.editId === record.id;
      if (conflicted(record) && !editing) node(main, "p", "orbit-discussion-note", "Comment has conflicting versions.");
      else if (!editing) {
        const text = node(main, "div", "orbit-discussion-text orbit-ui-markdown");
        const more = node(main, "button", "orbit-ui-more orbit-discussion-more-text"); more.type = "button"; more.hidden = true;
        more.addEventListener("click", () => {
          const open = new Set(draft.unclamped || []);
          if (open.has(record.id)) open.delete(record.id); else open.add(record.id);
          draft.unclamped = [...open]; measure(text, more, record.id);
        });
        clamps.push([text, more, record.id]);
        void markdown(record.values.text, text, commentsOwner).then(() => {
          try { const rendered = text.children?.[0]; if (rendered && resizes) resizes.observe(rendered); } catch { /* Detached. */ }
          scheduleMeasure();
        }, () => {});
      }
      if (api?.comments?.react && !conflicted(record)) reactions(main, tools, row, record, api, currentTopicRevision);
      const reply = action(tools, "reply", "Reply", () => startReply(record));
      reply.disabled = busy || !writable || conflicted(record) || Boolean(origin?.values.resolved);
      if (own) {
        const contextRevision = currentTopicRevision;
        const edit = action(tools, "pencil", "Edit", () => {
          draft.editId = record.id; draft.editText = record.values.text || ""; draft.editHeads = revision(record); draft.resolve = false;
          draft.editActor = api.getActor();
          try { draft.editContext = topicRevision(api); } catch { draft.editContext = {}; }
          commentsSignature = ""; actionError = ""; refresh(); editEditor?.focus();
        });
        edit.disabled = busy || !writable;
        if (!record.values.parentId) {
          const resolved = Boolean(record.values.resolved);
          const resolve = action(tools, resolved ? "rotate-ccw" : "check-circle-2", resolved ? "Reopen" : "Mark as resolved", () => { void write(async live => {
            const resolveOptions = { ...contextRevision, expectedHeads: record.heads };
            if (live.comments) await live.comments.resolve(record.id, !resolved, resolveOptions);
            else await live.mutate("comment", record.id, { resolved: !resolved }, resolveOptions);
          }, record.id); });
          resolve.disabled = busy || !writable || conflicted(record);
        }
        // True deletion: the comment, its replies (a document root takes its whole thread) and their reactions.
        const replies = topicKind === "document" && record.id === topicId ? order.length - 1 : descendants(record.id);
        const armed = replies ? t(replies === 1 ? "Click again to delete. 1 reply will be deleted too." : "Click again to delete. {count} replies will be deleted too.", { count: replies }) : t("Click again to delete");
        const remove = deleteButton(tools, armed, () => { void write(async (live, actor) => {
          const current = live.get("comment", record.id);
          if (!current || current.values.owner !== actor) throw new Error("Only the comment owner can delete it.");
          if (revision(current) !== revision(record)) throw new Error("Comment changed. Review it before deleting.");
          if (typeof live.comments?.remove === "function") await live.comments.remove(current.id, { expectedHeads: current.heads });
          else if (typeof live.purge === "function") await live.purge("comment", current.id, { expectedHeads: current.heads });
          else throw new Error("Update Orbit Identity to delete comments.");
          const gone = id => id && !live.get("comment", id);
          if (gone(draft.parentId)) { draft.parentId = ""; draft.parentHeads = undefined; }
          if (gone(draft.editId)) { draft.editId = ""; draft.editText = ""; }
        }, record.id).then(done => { if (done && alive && !start.hidden) start.focus?.({ preventScroll: true }); }); });
        remove.disabled = busy || !writable;
        if (editing) editComment(main, record, api);
      }
      if (rowError?.id === record.id) { const failure = node(main, "p", "orbit-discussion-error", rowError.message); failure.setAttribute("role", "alert"); }
      if (!foldedNow && moreAfter.has(record.id)) {
        const { root: rootId, count: hiddenCount } = moreAfter.get(record.id);
        const more = node(thread, "button", "orbit-discussion-replies"); more.type = "button";
        setIcon(node(more, "span", "orbit-discussion-replies-icon"), "corner-down-right");
        node(more, "span", "").textContent = t("Show {count} more replies", { count: hiddenCount });
        more.addEventListener("click", () => { draft.replies = [...new Set([...(draft.replies || []), rootId])]; refresh(); });
      }
    }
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
  function restoreFocus() {
    // A host re-render may detach and re-attach this section; give the editor its focus back.
    if (!focusWanted || !lastEditor || body.hidden || !root.isConnected) return;
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== doc.documentElement) return;
    try { lastEditor.focus(); } catch { /* The editor was replaced. */ }
  }
  function refresh() {
    if (!alive) return;
    const api = provider();
    let list = [], writable = false;
    try {
      list = records(api); writable = available(api);
      if (!draft.text && writable) { draft.topicRevision = topicRevision(api); draft.actor = api?.getActor(); }
    } catch { /* Retain unsent text when a provider is unavailable. */ }
    const path = renderPath();
    if (previewPath !== path) { previewPath = path; composer.refreshPreview(); editEditor?.refreshPreview(); }
    if (composer.getValue() !== (draft.text || "") && !composer.hasFocus()) composer.setValue(draft.text || "");
    // Legacy tombstones are not comments any more: counts exclude them.
    count = list.filter(record => !record.values.deleted).length;
    const open = expanded && !onOpen, hasDraft = Boolean((draft.text || "").trim());
    body.hidden = !open; root.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    named(toggle, t("Discussion ({count})", { count }));
    badge.textContent = count ? String(count) : ""; badge.hidden = !count;
    let resolved = false;
    try { resolved = resolvedTopic(api); } catch { /* Unavailable topic. */ }
    const composing = writable && (showComposer || Boolean(draft.compose) || Boolean(draft.parentId));
    editorBox.hidden = !(composing || (hasDraft && !writable));
    start.hidden = !editorBox.hidden || !writable || resolved;
    startLabel.textContent = t(hasDraft ? "Continue your draft" : topicKind === "document" ? "Reply" : "Write a comment");
    status.hidden = writable;
    status.textContent = writable ? "" : t(hasDraft ? "This topic is unavailable, conflicted or read-only. Your draft is kept." : "Comments are read-only here.");
    const members = memberList(api), replyRecord = list.find(record => record.id === draft.parentId);
    context.hidden = !draft.parentId;
    contextText.textContent = draft.parentId ? t("Replying to {member}", { member: replyRecord ? labelOf(members, replyRecord.values.owner) : t("Unavailable comment") }) : "";
    updateComposer(api, writable);
    try { renderComments(api, list); } catch { status.hidden = false; status.textContent = t("Comments need attention. Refresh Identity and review diagnostics."); }
    for (const [time, at] of times) { const text = relativeTime(at); if (time.textContent !== text) time.textContent = text; }
    // Hosts re-attach sections on every render (no resize to observe), so clamps are measured again.
    if (open && clamps.length) scheduleMeasure();
    showError(); restoreFocus();
  }
  function setOpen(next, { focus = false } = {}) {
    const changed = expanded !== Boolean(next);
    expanded = Boolean(next); draft.open = expanded;
    if (!expanded) { focusWanted = false; watch(false); }
    refresh();
    if (expanded) { composer.layout(); scheduleMeasure(); if (focus && !editorBox.hidden) composer.focus(); }
    // Hosts that frame the thread (margin notes) follow its open state.
    if (changed && alive && typeof onToggle === "function") { try { onToggle(expanded); } catch { /* A host callback never breaks the thread. */ } }
  }
  // An empty thread opened on purpose starts with the composer: there is nothing to read yet.
  function composeIfEmpty() {
    let writable = false;
    try { const api = provider(); writable = available(api) && !resolvedTopic(api); } catch { writable = false; }
    if (!count && writable) draft.compose = true;
  }
  function openInline({ focus = true, scroll = false, reply = "" } = {}) {
    if (!alive) return;
    if (onOpen) { onOpen(); return; }
    const target = reply && records(provider()).find(record => record.id === reply);
    if (target) { draft.parentId = target.id; draft.parentHeads = target.heads ? [...target.heads] : undefined; }
    if (focus) composeIfEmpty();
    reveal(root); setOpen(true, { focus });
    if (scroll) { try { (editorBox.hidden ? root : editorBox).scrollIntoView?.({ block: "nearest" }); } catch { /* Detached. */ } }
  }
  toggle.addEventListener("click", () => {
    if (onOpen) { onOpen(); return; }
    draft.toggled = true;
    if (!expanded) composeIfEmpty();
    setOpen(!expanded, { focus: true });
  });
  start.addEventListener("click", () => openComposer());
  fold.addEventListener("click", () => { draft.folded = !isFolded(); commentsSignature = ""; refresh(); });

  // Focus bookkeeping: an editor that had focus when its host re-rendered gets it back, unless
  // the member moved elsewhere (pointer or keyboard) in the meantime.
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

  const refs = [];
  for (const event of ["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-comments:changed"]) {
    if (app.workspace?.on) refs.push(app.workspace.on(event, () => refresh()));
  }
  const handle = { key, root, handoff: Boolean(onOpen), get alive() { return alive; }, open: openInline, close: () => setOpen(false) };
  const teardown = () => {
    for (const ref of refs) app.workspace?.offref?.(ref);
    watch(false); if (root.orbitDiscussion === handle) root.orbitDiscussion = null;
    resizes?.disconnect();
    if (measureFrame !== null) { clearTimeout(measureFrame); measureFrame = null; }
    root.remove(); toggle.remove();
  };
  const cleanup = () => { if (!alive) return; alive = false; teardown(); owner.removeChild(component); };
  // Component unload also removes subscriptions, including when the parent forgets cleanup.
  component.register(() => { if (!alive) return; alive = false; teardown(); });
  // DOM expando (no IDs in markup) lets openDiscussion find this section from any bundle.
  root.orbitDiscussion = handle;
  // Board may move `toggle` into its icon rail; this component still owns its handler and body.
  Object.assign(cleanup, {
    refresh, toggle, root, panel: PANEL, open: openInline, close: () => setOpen(false),
    reply: id => openInline({ reply: id }), focus: () => composer.focus(), compose: () => openComposer(),
    fold: folded => { draft.folded = Boolean(folded); commentsSignature = ""; refresh(); },
  });
  Object.defineProperties(cleanup, {
    isOpen: { get: () => expanded && !onOpen },
    isFolded: { get: () => isFolded() },
    count: { get: () => count },
    editing: { get: () => Boolean(composer.hasFocus() || composer.composing || editEditor?.hasFocus() || editEditor?.composing) },
    composing: { get: () => Boolean(composer.composing || editEditor?.composing) },
  });
  refresh();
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
  const within = scope => [...(scope?.querySelectorAll?.(".orbit-discussion") || [])].map(el => el.orbitDiscussion).filter(entry => entry?.key === key && entry.alive && !entry.handoff);
  const local = anchor ? within(anchor) : [];
  if (local.length) return local[0];
  const all = docs.flatMap(doc => within(doc.body));
  return all.find(visible) || all[0] || null;
}
// Navigation (Posts, reminders, legacy modal hand-offs) opens the topic's inline discussion:
// the one already rendered under its card when present, else an inline section inside the
// given `container` or `anchor` element. Never a floating or centered panel.
function openDiscussion({ app, owner, anchor = null, container = null, drafts = new Map(), focus = true, ...context }) {
  const topicKind = TOPIC_KINDS[context.topicKind];
  if (!topicKind) throw new Error("Invalid discussion context.");
  const key = `${topicKind}:${context.topicId}`, anchorEl = elementOf(anchor);
  const docs = [...new Set([anchorEl?.ownerDocument, app.workspace?.containerEl?.ownerDocument, globalThis.document].filter(doc => doc?.body))];
  const found = findDiscussion(key, anchorEl, docs);
  if (found) {
    if (owner.orbitDiscussion && owner.orbitDiscussion !== found.navigated) owner.orbitDiscussion();
    found.open({ focus, scroll: true });
    // `root` lets a host that tracks results tell when the section is gone.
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
module.exports = { renderDiscussion, openDiscussion, relativeTime, excerpt, deleteButton };
