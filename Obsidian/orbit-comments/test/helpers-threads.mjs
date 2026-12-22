import { printsAs } from "../../orbit-testkit/print.mjs";
import { createIdentityFake } from "../../orbit-testkit/fakes/providers.mjs";
import { commentsHost } from "./helpers-host.mjs";

export const THREAD_KEY = "document:t1";
export const STORED_DRAFTS = "orbit-comments-drafts:alice";
export const STORED_UNSENT = "orbit-comments-unsent:alice";
export const THREAD_CHANGED = "Document thread changed. Review it before replying.";
export const COMMENT_CHANGED = "Comment changed. Refresh and review before saving.";

export function commentRecord(id, { owner = "alice", text = `Comment ${id}`, parentId = "", at = "2026-11-20T10:00:00.000Z", heads = [`h-${id}`] } = {}) {
  return {
    id, heads, conflicts: {}, history: [{ at, by: owner, actor: owner, patch: {} }],
    values: { owner, text, parentId, documentId: "t1", taskId: "", decisionId: "", deleted: false, resolved: false, anchor: parentId ? null : { kind: "document", path: "a.md" } },
  };
}

function threadService(records, clock, { add = null, edit = null, refresh = async () => {}, comments = {} } = {}) {
  const state = { actor: "alice", revision: 1, calls: [] };
  const isLatest = (id, heads) => JSON.stringify(records.find(item => item.id === id)?.heads || []) === JSON.stringify(heads);
  const save = (id, patch, { expectedHeads } = {}) => {
    const saved = records.find(item => item.id === id);
    if (expectedHeads && !isLatest(id, expectedHeads)) throw new Error(COMMENT_CHANGED);
    Object.assign(saved.values, patch);
    saved.heads = [`h${state.calls.length}-${id}`];
    state.revision++;
    return saved;
  };
  const create = options => {
    const id = options.id || `r${records.length}`;
    if (options.expectedTopicHeads && !isLatest(records[0].id, options.expectedTopicHeads)) throw new Error(THREAD_CHANGED);
    if (records.some(item => item.id === id)) throw new Error(COMMENT_CHANGED);
    const saved = commentRecord(id, { owner: state.actor, text: options.text, parentId: options.parentId, at: new Date(clock.now()).toISOString() });
    records.push(saved);
    state.revision++;
    return saved;
  };
  const api = {
    ...createIdentityFake({ actor: state.actor }), getActor: () => state.actor, getMembers: () => [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }],
    admins: () => [], isAdmin: () => false, errors: () => [], refresh, workspace: { diagnostics: [] },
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
      edit: async (id, patch, options) => { state.calls.push(["edit", id, patch, options]); return edit ? edit(id, patch, save, options) : save(id, patch, options); },
      ...comments,
    },
  };
  return { api, state, create, save };
}

export function threadScene(t, options = {}) {
  const host = commentsHost(t, options), { app, doc, clock, obsidian: { Component } } = host;
  const records = options.records || [commentRecord("t1", { owner: "bob" })];
  const { api, state, create, save } = threadService(records, clock, options);
  app.plugins.plugins["orbit-identity"] = { api, settings: { language: "en" } };
  host.core("edition.js").useEdition(host.source("team-adapter.js").TEAM_ADAPTER);
  const { ComposeDrafts, KeptDrafts, draftKeeper } = host.core("drafts.js"), { renderDiscussion } = host.core("discussion.js");
  const device = ({ account = "alice" } = {}) => {
    let keeper;
    const reports = [], changed = now => keeper?.changed(now), compose = new ComposeDrafts(changed), replies = new KeptDrafts(changed);
    keeper = draftKeeper(app, { prefix: "orbit-comments-", compose, replies, report: kept => reports.push(kept) });
    if (account) keeper.useAccount(account);
    return { compose, replies, keeper, reports, saveWhenDue: () => clock.advanceSync(400) };
  };
  const editorIn = (view, place) => host.editors.find(editor => !editor.destroyed && view.root.querySelector(place)?.contains(editor.el));
  const open = drafts => {
    const owner = new Component(), slot = doc.createElement("div");
    owner.load();
    doc.body.appendChild(slot);
    host.cleanup.push(() => owner.unload());
    return renderDiscussion(slot, { app, owner, topicKind: "document", topicId: "t1", sourcePath: "a.md", drafts, initiallyOpen: true, collapsed: false, foldStyle: "none" });
  };
  const composer = () => host.editors.filter(editor => !editor.destroyed).at(-1);
  const stored = () => { const kept = [STORED_DRAFTS, STORED_UNSENT].map(key => app.loadLocalStorage(key)).filter(Boolean); return kept.length ? kept : null; };
  return printsAs({ doc, box: host, clock, app, setQuota: host.setQuota, storedBytes: host.storedBytes, api, state, records, create, save, device, open, composer, stored, form: view => editorIn(view, ".orbit-discussion-edit"), reply: view => editorIn(view, ".orbit-discussion-editor") }, "thread scene");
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
export const press = (thread, label) => { const button = buttonsOf(thread, label).at(-1); if (!button) throw new Error(`No button "${label}"`); button.click(); };
export const toastAction = doc => doc.body.querySelector('.orbit-ui-toast button[data-action="toast-action"]');
export const failedRows = thread => [...thread.root.querySelectorAll(".orbit-discussion-comment")].filter(row => row.querySelector(".orbit-ui-mark-failed"));
export const errorsOf = thread => [...thread.root.querySelectorAll(".orbit-discussion-error")].filter(line => !line.hidden).map(line => line.textContent).filter(Boolean);
