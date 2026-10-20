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
const catalogs = [require("./locales/board"), require("./locales/discussion"), require("./locales/comments")];

// Posts rows may pass mention/request topics: they are task discussions.
const TOPIC_KINDS = { task: "task", mention: "task", request: "task", decision: "decision", document: "document" };
const MAX_DEPTH = 4;
const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
const revision = record => JSON.stringify(record?.heads || []);
const known = message => catalogs.some(catalog => Object.hasOwn(catalog, message));
// There is no floating panel any more; the shim keeps former panel callers harmless.
const PANEL = Object.freeze({ get opened() { return false; }, show() {}, hide() {}, place() {}, setAnchor() {}, close() {}, dispose() {} });
function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = t(text);
  parent.appendChild(el);
  return el;
}
function action(parent, icon, label, callback, className = "") {
  const el = node(parent, "button", `orbit-discussion-action clickable-icon ${className}`.trim());
  el.type = "button"; el.title = t(label); el.setAttribute("aria-label", t(label));
  setIcon(el, icon); el.addEventListener("click", callback); return el;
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
const memberList = api => { try { return api?.getMembers?.() || []; } catch { return []; } };
// Aliases are user content: never pass them through t().
const labelOf = (members, login) => members.find(member => member?.id === login)?.label || (login ? `@${login}` : t("Unknown"));

// Inline discussion: a toggle (icon + count) and a section in normal flow under its card.
// The view owns `drafts`; text is never written until an explicit post/save. The returned
// cleanup is idempotent; `owner` must be a loaded Obsidian Component.
function renderDiscussion(parent, options = {}) {
  const { app, owner, topicId, sourcePath = "", drafts, notify = () => {}, onOpen = null, onToggle = null, initiallyOpen = false, showComposer = true, maxVisible = 0, placeholder = "" } = options;
  const topicKind = TOPIC_KINDS[options.topicKind];
  if (!topicKind || !(drafts instanceof Map)) throw new Error("Invalid discussion context.");
  configureI18n(() => app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
  const key = `${topicKind}:${topicId}`;
  if (!drafts.has(key)) drafts.set(key, { text: "", open: false, parentId: "" });
  const draft = drafts.get(key), doc = parent.ownerDocument;
  const component = new Component(); owner.addChild(component);
  let alive = true, busy = false, expanded = Boolean(draft.toggled ? draft.open : draft.open || initiallyOpen), actionError = "", count = 0;
  let commentsSignature = "", commentsOwner = null, editOwner = null, editEditor = null, editForm = null, editError = null, pendingRebuild = false;
  let focusWanted = false, lastEditor = null, watching = false, times = [];
  const rows = new Map();
  const provider = () => {
    const api = app.plugins?.plugins?.["orbit-identity"]?.api;
    return api?.version === 1 ? api : null;
  };
  const root = node(parent, "section", "orbit-discussion");
  const toggle = node(root, "button", "orbit-discussion-toggle clickable-icon"); toggle.type = "button";
  setIcon(toggle, "message-square");
  const badge = node(toggle, "span", "orbit-discussion-count");
  const body = node(root, "div", "orbit-discussion-body");
  const status = node(body, "p", "orbit-discussion-status"); status.setAttribute("role", "status");
  const thread = node(body, "div", "orbit-discussion-thread");
  const start = node(body, "button", "orbit-discussion-start", "Write a comment"); start.type = "button";
  const slot = node(body, "div", "orbit-discussion-compose-slot");
  const editorBox = node(slot, "div", "orbit-discussion-editor");
  const context = node(editorBox, "div", "orbit-discussion-context");
  const contextText = node(context, "span", "");
  action(context, "x", "Cancel reply", () => { stopReply(); composer.focus(); });
  const stale = node(editorBox, "div", "orbit-discussion-stale"); stale.setAttribute("role", "status");
  const staleText = node(stale, "span", "");
  const review = node(stale, "button", "orbit-discussion-review", "Review latest topic (keep draft)"); review.type = "button";

  function release(child) { if (child) component.removeChild(child); }
  function renderPath() {
    try {
      const api = provider();
      return (topicKind === "document" ? api?.comments?.location?.(topicId)?.path : topicKind === "task" ? api?.get("task", topicId)?.source?.path : "") || sourcePath;
    } catch { return sourcePath; }
  }
  function markdown(text, target, renderOwner) { void liveMarkdown(app, renderOwner, target, renderPath).update(text); }
  const topicRevision = api => api?.comments?.revision(topicKind, topicId) || {};
  const composer = createLiveEditor(app, editorBox, {
    owner: component, value: draft.text || "", sourcePath: renderPath, placeholder: placeholder || t("Markdown and LaTeX are supported."),
    className: "orbit-discussion-live", inputClass: "orbit-discussion-input", previewClass: "orbit-discussion-preview",
    onChange: text => {
      if (!draft.text) { draft.actor = provider()?.getActor(); try { draft.topicRevision = topicRevision(provider()); } catch { draft.topicRevision = null; } }
      draft.text = text; updateComposer();
    },
    onSubmit: () => submit(),
    onEscape: () => {
      if (draft.parentId) { stopReply(); composer.focus(); return; }
      setOpen(false); if (toggle.isConnected !== false && !toggle.hidden) toggle.focus?.({ preventScroll: true });
    },
  });
  let previewPath = renderPath();
  const footer = node(editorBox, "div", "orbit-discussion-submit");
  node(footer, "span", "orbit-discussion-hint").textContent = SUBMIT_SHORTCUT;
  const post = node(footer, "button", "mod-cta orbit-discussion-post", "Post comment"); post.type = "button";
  post.title = t("Post comment ({shortcut})", { shortcut: SUBMIT_SHORTCUT });
  const error = node(editorBox, "p", "orbit-discussion-error"); error.setAttribute("role", "alert");

  function records(api) {
    return (api?.list("comment") || []).filter(record => { const topic = commentTopic(record.values); return topic.kind === topicKind && topic.id === topicId; });
  }
  function available(api) {
    if (topicKind === "document") return Boolean(api?.comments?.canWrite(topicKind, topicId));
    const target = api?.get(topicKind, topicId);
    return Boolean(canEdit(target, api?.getActor()) && !api.errors().length && !(api.workspace?.diagnostics || []).length);
  }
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
  async function write(callback) {
    if (busy || !alive) return;
    actionError = ""; busy = true; refresh();
    try {
      const api = provider(), actor = api?.getActor();
      if (!available(api)) throw new Error("This topic is unavailable, conflicted or read-only. Your draft is kept.");
      await api.refresh();
      if (!alive || provider() !== api || api.getActor() !== actor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
      if (!available(api)) throw new Error("This topic is unavailable, conflicted or read-only. Your draft is kept.");
      await callback(api, actor);
      commentsSignature = "";
      notify();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "";
      // Provider diagnostics may contain raw record identifiers; keep them out of ordinary UI.
      actionError = known(message) ? t(message) : t("Could not save the comment. Your draft is kept. Review the topic and diagnostics before retrying.");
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
      if (!parentId) draft.compose = false;
    });
  }
  post.addEventListener("click", submit);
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
    const cancel = () => { draft.editId = ""; draft.editText = ""; commentsSignature = ""; actionError = ""; refresh(); };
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
      onChange: text => { draft.editText = text; }, onSubmit: save, onEscape: cancel,
    });
    if (conflictFields.length) {
      node(form, "p", "orbit-discussion-note", "Review every version, then explicitly resolve with your text. History is retained.");
      for (const candidate of record.conflicts.text || []) markdown(candidate.value, node(form, "div", "orbit-discussion-version markdown-rendered"), commentsOwner);
      const label = node(form, "label", "orbit-discussion-note");
      const confirm = node(label, "input", ""); confirm.type = "checkbox"; confirm.checked = Boolean(draft.resolve);
      node(label, "span", "", "Resolve all comment conflicts with my text");
      confirm.addEventListener("change", () => { draft.resolve = confirm.checked; });
    }
    const buttons = node(form, "div", "orbit-discussion-submit");
    const cancelButton = node(buttons, "button", "", "Cancel"); cancelButton.type = "button"; cancelButton.addEventListener("click", cancel);
    const saveButton = node(buttons, "button", "mod-cta", "Save comment"); saveButton.type = "button";
    saveButton.disabled = busy || !available(api) || !supported || record.values.owner !== api.getActor();
    saveButton.addEventListener("click", save);
    editError = node(form, "p", "orbit-discussion-error"); editError.setAttribute("role", "alert");
  }

  function reactions(meta, tools, row, record, api, topicHeads) {
    const summary = api.comments.reactions(record.id);
    const actor = api.getActor(), own = api.get("reaction", `${record.id}--${actor}`);
    const totals = node(meta, "span", "orbit-discussion-reactions");
    for (const [value, icon] of [["like", "thumbs-up"], ["dislike", "thumbs-down"]]) {
      const label = `${t(value === "like" ? "Like" : "Dislike")} · ${summary[value]}`;
      if (summary[value]) {
        const total = node(totals, "span", `orbit-discussion-reaction-total${summary.own === value ? " is-own" : ""}`);
        setIcon(total, icon); node(total, "span", "").textContent = String(summary[value]); total.title = label;
      }
      const button = action(tools, icon, label, () => { void write(async live => {
        if (live.getActor() !== actor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
        await live.comments.react(record.id, summary.own === value ? "neutral" : value, { ...topicHeads, expectedCommentHeads: record.heads, expectedHeads: own?.heads || [] });
      }); }, "orbit-comment-reaction");
      button.setAttribute("aria-pressed", String(summary.own === value));
      button.disabled = busy || !available(api) || conflicted(own);
    }
    if (!totals.children.length) totals.remove();
    if (!conflicted(own)) return;
    const review = node(row, "div", "orbit-discussion-note");
    node(review, "span", "", "Your reaction conflicts. Review it before replacing or withdrawing it.");
    for (const version of own.conflicts.value || []) node(review, "span", "", `${t(version.value === "like" ? "Like" : version.value === "dislike" ? "Dislike" : "Withdraw reaction")} · ${version.at || ""}`);
    for (const value of ["like", "dislike", "neutral"]) {
      const resolve = node(review, "button", "", value === "like" ? "Resolve as Like" : value === "dislike" ? "Resolve as Dislike" : "Withdraw reaction");
      resolve.type = "button"; resolve.disabled = busy || !available(api);
      resolve.addEventListener("click", () => { void write(async live => {
        if (live.getActor() !== actor) throw new Error("Identity or view changed. Your draft is kept; retry after review.");
        await live.comments.react(record.id, value, { ...topicHeads, expectedCommentHeads: record.heads, expectedHeads: own.heads, resolve: true });
      }); });
    }
  }

  function renderComments(api, list) {
    let currentTopicRevision = {};
    try { currentTopicRevision = topicRevision(api); } catch { /* Keep unavailable topic history readable. */ }
    const members = memberList(api);
    const signature = JSON.stringify([list, renderPath(), api?.list("reaction"), api?.getActor(), available(api), currentTopicRevision, draft.editId, busy, Boolean(draft.showAll), members.map(member => [member?.id, member?.label])]);
    if (signature === commentsSignature) { placeComposer(); return; }
    if (editingInThread()) { pendingRebuild = true; return; }
    pendingRebuild = false; commentsSignature = signature;
    if (thread.contains(editorBox)) moveNode(slot, editorBox);
    if (lastEditor && lastEditor === editEditor) lastEditor = null;
    release(commentsOwner); release(editOwner); editOwner = null; editEditor = null; editForm = null; editError = null;
    commentsOwner = new Component(); component.addChild(commentsOwner);
    thread.replaceChildren(); rows.clear(); times = [];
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
    // maxVisible keeps the latest root threads; a thread being answered or edited stays visible.
    const roots = children.get("") || [];
    let hidden = new Set();
    if (maxVisible > 0 && !draft.showAll && roots.length > maxVisible) {
      for (const first of roots.slice(0, roots.length - maxVisible)) {
        const stack = [first];
        while (stack.length) { const item = stack.pop(); if (hidden.has(item.id)) continue; hidden.add(item.id); stack.push(...(children.get(item.id) || [])); }
      }
      if (hidden.has(draft.parentId) || hidden.has(draft.editId)) hidden = new Set();
    }
    if (hidden.size) {
      const more = node(thread, "button", "orbit-discussion-more"); more.type = "button";
      // One click reveals every comment, so the label counts the whole thread.
      more.textContent = t("Show all {count} comments", { count: list.length });
      more.addEventListener("click", () => { draft.showAll = true; refresh(); });
      for (const id of hidden) seen.add(id);
    }
    const draw = (record, depth, parentRecord) => {
      if (seen.has(record.id)) return []; seen.add(record.id);
      const login = record.values.owner, own = Boolean(login) && login === api?.getActor();
      const row = node(thread, "article", `orbit-discussion-comment${depth ? " is-reply" : ""}`);
      row.style.setProperty("--discussion-depth", Math.min(depth, MAX_DEPTH));
      if (login) row.style.setProperty("--orbit-person-hue", String(personColor(login, members)));
      rows.set(record.id, row);
      const meta = node(row, "div", "orbit-discussion-meta");
      const author = node(meta, "span", "orbit-discussion-author");
      try { api?.renderPerson?.(author, login); } catch { /* Avatars are optional. */ }
      const name = node(author, "span", "orbit-discussion-author-name"); name.textContent = labelOf(members, login);
      // Visual indentation is capped; deeper replies name their parent so structure is kept.
      if (depth > MAX_DEPTH && parentRecord) node(meta, "span", "orbit-discussion-reply-to").textContent = `↳ ${labelOf(members, parentRecord.values.owner)}`;
      const at = record.history?.[0]?.at;
      if (at && Number.isFinite(Date.parse(at))) {
        const time = node(meta, "time", "orbit-discussion-time"); time.dateTime = at;
        time.title = new Date(at).toLocaleString(language()); time.textContent = relativeTime(at); times.push([time, at]);
      }
      if ((record.history || []).slice(1).some(event => Object.hasOwn(event?.patch || {}, "text"))) node(meta, "span", "orbit-discussion-edited", "Edited");
      const origin = threadRoot(record);
      if (!record.values.parentId && record.values.resolved) node(meta, "span", "orbit-discussion-badge", "Resolved thread");
      const tools = node(row, "div", "orbit-discussion-actions");
      if (api?.comments?.react && !record.values.deleted && !conflicted(record)) reactions(meta, tools, row, record, api, currentTopicRevision);
      const reply = action(tools, "reply", "Reply", () => startReply(record));
      reply.disabled = busy || !available(api) || conflicted(record) || Boolean(origin?.values.resolved);
      const editing = own && draft.editId === record.id && !record.values.deleted;
      if (record.values.deleted) node(row, "p", "orbit-discussion-note", "Comment deleted. Replies and history are retained.");
      else if (conflicted(record) && !editing) node(row, "p", "orbit-discussion-note", "Comment has conflicting versions.");
      else if (!editing) markdown(record.values.text, node(row, "div", "orbit-discussion-text markdown-rendered"), commentsOwner);
      if (own) {
        const contextRevision = currentTopicRevision;
        const edit = action(tools, "pencil", "Edit your comment", () => {
          draft.editId = record.id; draft.editText = record.values.text || ""; draft.editHeads = revision(record); draft.resolve = false;
          draft.editActor = api.getActor();
          try { draft.editContext = topicRevision(api); } catch { draft.editContext = {}; }
          commentsSignature = ""; actionError = ""; refresh(); editEditor?.focus();
        });
        edit.disabled = busy || !available(api) || record.values.deleted;
        const remove = action(tools, "trash-2", "Delete your comment", () => { void write(async (live, actor) => {
          const current = live.get("comment", record.id);
          if (!current || current.values.owner !== actor) throw new Error("Only the comment owner can edit it.");
          if (conflicted(current) || revision(current) !== revision(record)) throw new Error("Comment changed. Keep your draft and reopen editing to review the latest version.");
          const removeOptions = { ...contextRevision, expectedHeads: current.heads };
          if (live.comments) await live.comments.edit(current.id, { deleted: true }, removeOptions);
          else await live.mutate("comment", current.id, { deleted: true }, removeOptions);
        }); });
        remove.disabled = busy || !available(api) || conflicted(record) || record.values.deleted;
        if (!record.values.parentId) {
          const resolve = action(tools, record.values.resolved ? "rotate-ccw" : "check", record.values.resolved ? "Reopen thread" : "Resolve thread", () => { void write(async live => {
            const resolveOptions = { ...contextRevision, expectedHeads: record.heads };
            if (live.comments) await live.comments.resolve(record.id, !record.values.resolved, resolveOptions);
            else await live.mutate("comment", record.id, { resolved: !record.values.resolved }, resolveOptions);
          }); });
          resolve.disabled = busy || !available(api) || conflicted(record);
        }
        if (editing) editComment(row, record, api);
      }
      // Flat sibling rows with capped indentation: cycles and very deep threads cannot
      // create recursively nested DOM or unbounded indentation.
      return (children.get(record.id) || []).map(child => [child, depth + 1, record]);
    };
    const walk = list => {
      const pending = list.map(record => [record, 0, null]).reverse();
      while (pending.length) {
        const [record, depth, parentRecord] = pending.pop();
        pending.push(...draw(record, depth, parentRecord).reverse());
      }
    };
    walk(roots);
    for (const record of list) if (!seen.has(record.id)) walk([record]);
    placeComposer();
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
    post.disabled = busy || !writable || Boolean(topicRoot?.values.resolved) || conflicted(topicRoot) || Boolean(kind);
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
    count = list.filter(record => !record.values.deleted).length;
    const open = expanded && !onOpen, hasDraft = Boolean((draft.text || "").trim());
    body.hidden = !open; root.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.title = t("Discussion ({count})", { count }); toggle.setAttribute("aria-label", toggle.title);
    badge.textContent = count ? String(count) : ""; badge.hidden = !count;
    editorBox.hidden = !(hasDraft || (writable && (showComposer || draft.parentId || draft.compose)));
    start.hidden = !editorBox.hidden || !writable;
    status.hidden = writable;
    status.textContent = writable ? "" : t(hasDraft ? "This topic is unavailable, conflicted or read-only. Your draft is kept." : "Comments are read-only here.");
    const members = memberList(api), replyRecord = list.find(record => record.id === draft.parentId);
    context.hidden = !draft.parentId;
    contextText.textContent = draft.parentId ? t("Replying to {member}", { member: replyRecord ? labelOf(members, replyRecord.values.owner) : t("Unavailable comment") }) : "";
    updateComposer(api, writable);
    try { renderComments(api, list); } catch { status.hidden = false; status.textContent = t("Comments need attention. Refresh Identity and review diagnostics."); }
    for (const [time, at] of times) { const text = relativeTime(at); if (time.textContent !== text) time.textContent = text; }
    showError(); restoreFocus();
  }
  function setOpen(next, { focus = false } = {}) {
    const changed = expanded !== Boolean(next);
    expanded = Boolean(next); draft.open = expanded;
    if (!expanded) { focusWanted = false; watch(false); }
    refresh();
    if (expanded) { composer.layout(); if (focus && !editorBox.hidden) composer.focus(); }
    // Hosts that frame the thread (margin notes) follow its open state, including Escape.
    if (changed && alive && typeof onToggle === "function") { try { onToggle(expanded); } catch { /* A host callback never breaks the thread. */ } }
  }
  function openInline({ focus = true, scroll = false, reply = "" } = {}) {
    if (!alive) return;
    if (onOpen) { onOpen(); return; }
    const target = reply && records(provider()).find(record => record.id === reply);
    if (target) { draft.parentId = target.id; draft.parentHeads = target.heads ? [...target.heads] : undefined; }
    reveal(root); setOpen(true, { focus });
    if (scroll) { try { (editorBox.hidden ? root : editorBox).scrollIntoView?.({ block: "nearest" }); } catch { /* Detached. */ } }
  }
  toggle.addEventListener("click", () => {
    if (onOpen) { onOpen(); return; }
    draft.toggled = true; setOpen(!expanded, { focus: true });
  });
  start.addEventListener("click", () => { draft.compose = true; refresh(); composer.layout(); composer.focus(); });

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
    reply: id => openInline({ reply: id }), focus: () => composer.focus(),
  });
  Object.defineProperties(cleanup, {
    isOpen: { get: () => expanded && !onOpen },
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
module.exports = { renderDiscussion, openDiscussion, relativeTime };
