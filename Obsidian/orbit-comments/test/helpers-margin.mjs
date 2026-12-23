import { commentsHost } from "./helpers-host.mjs";

export const keptTexts = plugin => [...plugin.composeDrafts.values()].map(draft => draft.text);

export function topicOf(id, { line = 1, resolved = false, owner = "alice", kind = "range" } = {}) {
  return {
    kind: "document", id, resolved, source: { status: "attached", line },
    comments: [{ id, values: { owner, text: `Note ${id}` }, heads: ["h"], conflicts: {}, history: [{ at: "2026-11-20T10:00:00Z" }] }],
    record: { id, values: { owner, text: `Note ${id}`, anchor: { kind, path: "a.md" } }, history: [{ at: "2026-11-20T10:00:00Z" }] },
  };
}

function placeMargin({ doc, dom }, { width = 1400, contentRight = 800, ...rest }) {
  const root = doc.body.createDiv(), scroller = root.createDiv(), content = scroller.createDiv();
  dom.place(scroller, { left: 0, top: 0, width, height: 700 });
  dom.place(content, { left: 100, top: 0, width: contentRight - 100, height: 600 });
  const adapter = {
    kind: "editor", scroller, root, content: () => content, extent: () => content, scale: () => [1, 1], ref: () => 40, draftRef: () => 40,
    setDraft() {}, highlight() {}, focus() {}, request() {}, provisional() {}, anchors: items => new Map(items.map(item => [item.id, 40])), ...rest,
  };
  return { root, scroller, adapter };
}

export function openMargin({ host, plugin }, view, options = {}) {
  const { MarginRail } = host.core("margin.js"), { adapter } = placeMargin(host, { path: () => view.file.path, source: () => view, ...options });
  const rail = new MarginRail(plugin, adapter);
  host.cleanup.push(() => rail.destroy());
  rail.setHandedOff(false);
  rail.sync();
  rail.write(rail.read());
  return rail;
}

export function railScene(t, { topics = [], settings = {}, width = 1400, contentRight = 800, posted = null, file = { path: "a.md" } } = {}) {
  const host = commentsHost(t), { app, doc, win, dom, clock, editors } = host;
  const { ComposeDrafts } = host.core("drafts.js");
  const margin = host.core("margin.js");
  const state = { topics, path: "a.md", file, measures: 0 };
  const api = {
    getActor: () => "alice", getMembers: () => [{ id: "alice", label: "Alice" }], admins: () => [],
    comments: { query: () => state.topics, reactions: () => ({ like: 0, dislike: 0 }), canChangeRange: () => false, pendingUndo: () => null },
  };
  const plugin = {
    app,
    settings: { marginAutoFold: false, marginWidth: 280, showResolved: false, ...settings },
    rails: new Set(), hasBoard: () => true, composeDrafts: new ComposeDrafts(), drafts: new Map(), coldThreads: () => 0, changesOf: () => null,
    provider: () => api, passageMarkdown: () => "passage",
    run: action => Promise.resolve().then(action),
    posts: [], unsent: [], commentUnsent: capture => { plugin.unsent.push(capture.draft.text); },
    postCapture: (capture, text) => { plugin.posts.push({ capture, text }); return posted ? posted(capture, text) : Promise.resolve({ id: "new-thread" }); },
    railChanged() {},
  };
  const { root, scroller, adapter } = placeMargin(host, {
    width, contentRight, path: () => state.path, source: () => ({ file: state.file }),
    request() { state.measures++; }, provisional: (id, anchor) => { state.provisional = { id, anchor }; },
  });
  return { host, margin, doc, win, dom, clock, editors, plugin, api, state, scroller, root, adapter };
}
