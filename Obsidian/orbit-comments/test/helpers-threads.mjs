import path from "node:path";
import { createRequire } from "node:module";

import { printsAs } from "../../orbit-testkit/print.mjs";
import { cm, Component, coreDir, documentFixture, host, srcDir, storageApp, tick } from "./helpers-margin.mjs";

const require = createRequire(import.meta.url);
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const { Element } = require("../../orbit-collab-core/test/comment-dom.cjs");

if (!("insertBefore" in Element.prototype)) {
  Element.prototype.insertBefore = function (child, before) {
    if (!before) return this.appendChild(child);
    child.remove();
    this.children.splice(this.children.indexOf(before), 0, child);
    child.parentNode = this;
    return child;
  };
  Object.defineProperties(Element.prototype, {
    firstChild: { get() { return this.children[0] || null; } },
    nextSibling: { get() { const siblings = this.parentNode?.children || []; return siblings[siblings.indexOf(this) + 1] || null; } },
  });
}

export const THREAD_KEY = "document:t1";
export const STORED_DRAFTS = "orbit-comments-drafts:alice";
export const STORED_UNSENT = "orbit-comments-unsent:alice";
export const ID_TAKEN = "This record changed during your action. Refresh and review before saving; your draft is not discarded.";
export const nextFrame = () => new Promise(resolve => setTimeout(resolve, 0));
export const settle = async (turns = 12) => { for (let turn = 0; turn < turns; turn++) await tick(); };

export function threadEditors() {
  const editors = [];
  return {
    editors,
    module: {
      SUBMIT_SHORTCUT: "Mod+Enter",
      getLiveEditorFacet: () => null,
      createLiveEditor(_app, parent, options) {
        const doc = parent.ownerDocument, el = doc.createElement("div");
        el.className = `orbit-live-editor ${options.className || ""}`;
        parent.appendChild(el);
        let value = options.value || "";
        const editor = {
          el, options, destroyed: false, composing: false,
          getValue: () => value,
          setValue(text) { value = String(text ?? ""); },
          type(text) { value = text; options.onChange?.(text); },
          focus() { doc.activeElement = el; },
          hasFocus: () => doc.activeElement === el,
          layout() {}, release() {}, refreshPreview() {},
          destroy() { editor.destroyed = true; el.remove(); },
        };
        options.owner?.register?.(() => editor.destroy());
        editors.push(editor);
        return editor;
      },
    },
  };
}

export function commentRecord(id, { owner = "alice", text = `Comment ${id}`, parentId = "", at = "2026-11-20T10:00:00.000Z", heads = [`h-${id}`] } = {}) {
  return {
    id, heads, conflicts: {}, history: [{ at, by: owner, actor: owner, patch: {} }],
    values: { owner, text, parentId, documentId: "t1", taskId: "", decisionId: "", deleted: false, resolved: false, anchor: parentId ? null : { kind: "document", path: "a.md" } },
  };
}

export function threadService(records, { add = null, edit = null, refresh = async () => {}, comments = {} } = {}) {
  const state = { actor: "alice", revision: 1, calls: [] };
  const save = (id, patch) => {
    const saved = records.find(item => item.id === id);
    Object.assign(saved.values, patch);
    saved.heads = [`h${state.calls.length}-${id}`];
    state.revision++;
    return saved;
  };
  const create = options => {
    const id = options.id || `r${records.length}`;
    if (records.some(item => item.id === id)) throw new Error(ID_TAKEN);
    const saved = commentRecord(id, { owner: state.actor, text: options.text, parentId: options.parentId, at: new Date().toISOString() });
    records.push(saved);
    state.revision++;
    return saved;
  };
  const api = {
    version: 1, getActor: () => state.actor, getMembers: () => [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }],
    admins: () => [], isAdmin: () => false, errors: () => [], refresh, workspace: { diagnostics: [] }, registerCommentsProvider: () => () => {},
    journalRevision: () => state.revision,
    list: kind => (kind === "comment" ? records : []),
    get: (_kind, id) => records.find(item => item.id === id) || null,
    comments: {
      version: 1, locationsVersion: 0, healthy: () => true, canWrite: () => true, query: () => [], pendingUndo: () => null,
      location: () => ({ status: "attached", path: "a.md", from: 0, to: 1, exact: true }),
      document: name => ({ path: name, documentHash: "h" }),
      revision: () => ({ expectedTopicHeads: records[0]?.heads || [] }),
      reactions: () => ({ like: 0, dislike: 0, own: "neutral" }),
      add: async options => { state.calls.push(["add", options]); return add ? add(options, create) : create(options); },
      edit: async (id, patch, options) => { state.calls.push(["edit", id, patch, options]); return edit ? edit(id, patch, save, options) : save(id, patch); },
      ...comments,
    },
  };
  return { api, state, create, save };
}

export function threadSandbox(globals) {
  const live = threadEditors(), box = createSandbox(host, { globals, overrides: { ...cm, "../ui/live-editor": live.module } });
  return { editors: live.editors, core: name => box.require(path.join(coreDir, name)), source: name => box.require(path.join(srcDir, name)) };
}

export function threadScene(options = {}) {
  const doc = documentFixture(), box = threadSandbox(options.globals), records = options.records || [commentRecord("t1", { owner: "bob" })];
  const { api, state, create, save } = threadService(records, options), app = storageApp(doc);
  app.plugins.plugins["orbit-identity"] = { api, settings: { language: "en" } };
  box.core("edition.js").useEdition(box.source("team-adapter.js").TEAM_ADAPTER);
  const { ComposeDrafts, KeptDrafts, draftKeeper } = box.core("drafts.js"), { renderDiscussion } = box.core("discussion.js");
  const device = ({ account = "alice" } = {}) => {
    let keeper = null, due = null;
    const reports = [], changed = now => keeper?.changed(now), compose = new ComposeDrafts(changed), replies = new KeptDrafts(changed);
    keeper = draftKeeper(app, { prefix: "orbit-comments-", compose, replies, report: kept => reports.push(kept), setTimer: save => (due = save), clearTimer() { due = null; } });
    if (account) keeper.useAccount(account);
    return { compose, replies, keeper, reports, saveWhenDue() { const save = due; due = null; save?.(); } };
  };
  const editorIn = (view, place) => box.editors.find(editor => !editor.destroyed && view.root.querySelector(place)?.contains(editor.el));
  const open = drafts => {
    const owner = new Component(), slot = doc.createElement("div");
    owner.load();
    doc.body.appendChild(slot);
    return renderDiscussion(slot, { app, owner, topicKind: "document", topicId: "t1", sourcePath: "a.md", drafts, initiallyOpen: true, collapsed: false, foldStyle: "none" });
  };
  const composer = () => box.editors.filter(editor => !editor.destroyed).at(-1);
  const stored = () => { const kept = [STORED_DRAFTS, STORED_UNSENT].map(key => app.loadLocalStorage(key)).filter(Boolean); return kept.length ? kept : null; };
  return printsAs({ doc, box, app, api, state, records, create, save, device, open, composer, stored, form: view => editorIn(view, ".orbit-discussion-edit"), reply: view => editorIn(view, ".orbit-discussion-editor") }, "thread scene");
}

export function olderBuild(app, login = "alice") {
  const key = `orbit-comments-drafts:${login}`, kept = app.loadLocalStorage(key) || { compose: {}, replies: {} }, filled = text => typeof text === "string" && text.trim().length > 0;
  const compose = new Map(Object.entries(kept.compose).filter(([, text]) => filled(text))), replies = new Map(Object.entries(kept.replies).filter(([, draft]) => filled(draft.text)).map(([topic, draft]) => [topic, { ...draft }]));
  const fields = ["text", "open", "compose", "parentId", "parentHeads", "topicRevision", "actor"];
  return {
    compose, replies,
    quit() {
      const snap = { version: 1, compose: Object.fromEntries([...compose].filter(([, text]) => filled(text))), replies: {} };
      for (const [topic, draft] of replies) if (filled(draft.text)) snap.replies[topic] = JSON.parse(JSON.stringify(Object.fromEntries(fields.filter(field => draft[field] !== undefined).map(field => [field, draft[field]]))));
      app.saveLocalStorage(key, Object.keys(snap.compose).length || Object.keys(snap.replies).length ? snap : null);
    },
  };
}

export const rowOf = (thread, id) => [...thread.root.querySelectorAll(".orbit-discussion-comment")].find(row => row.dataset.commentId === id);

export const buttonsOf = (thread, label) => [...thread.root.querySelectorAll("button")].filter(button => button.getAttribute("aria-label") === label || button.textContent === label);
export const press = (thread, label) => { const button = buttonsOf(thread, label).at(-1); if (!button) throw new Error(`No button "${label}"`); button.emit("click"); };
export const toastAction = doc => doc.body.querySelectorAll(".orbit-ui-toast").flatMap(toast => toast.querySelectorAll("button")).find(button => button.getAttribute("data-action") === "toast-action");
export const failedRows = thread => [...thread.root.querySelectorAll(".orbit-discussion-comment")].filter(row => row.querySelector(".orbit-ui-mark-failed"));
export const errorsOf = thread => [...thread.root.querySelectorAll(".orbit-discussion-error")].filter(line => !line.hidden).map(line => line.textContent).filter(Boolean);
