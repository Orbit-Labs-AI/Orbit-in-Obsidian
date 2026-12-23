import { test } from "node:test";
import assert from "node:assert/strict";

import { createIdentityFake } from "../../orbit-testkit/fakes/providers.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const PATH = "a.md", ANCHOR = { kind: "range", path: PATH }, WORDS = "Good point ";
const topicOf = id => {
  const history = [{ at: "2026-11-20T10:00:00Z" }], values = { owner: "bob", text: "First words" };
  return {
    kind: "document", id, resolved: false, source: { status: "attached", line: 1 },
    comments: [{ id, values, heads: ["h"], conflicts: {}, history }], record: { id, values: { ...values, anchor: ANCHOR }, history },
  };
};

async function margin(t, topics = []) {
  const host = createObsidian(), { app, dom, clock } = host, { source } = host.sandbox();
  source("orbit-core/ui/kit-styles-runtime.js").ensureKitStyles = () => null;
  source("orbit-core/comments/edition.js").useEdition(source("orbit-comments/src/team-adapter.js").TEAM_ADAPTER);
  const { MarginRail } = source("orbit-core/comments/margin.js"), { ComposeDrafts } = source("orbit-core/comments/drafts.js");
  const root = dom.document.body.createDiv(), scroller = root.createDiv(), content = scroller.createDiv();
  dom.place(scroller, { left: 0, top: 0, width: 1400, height: 700 });
  dom.place(content, { left: 100, top: 0, width: 700, height: 600 });
  const comments = { query: () => topics, canWrite: () => true, reactions: () => ({ like: 0, dislike: 0 }), canChangeRange: () => false, pendingUndo: () => null };
  const api = { ...createIdentityFake({ actor: "alice" }), admins: () => [], errors: () => [], get: () => null, list: kind => (kind === "comment" ? topics.flatMap(topic => topic.comments) : []), comments };
  app.plugins.plugins["orbit-identity"] = { api, settings: {} };
  const rail = new MarginRail({
    app, settings: { marginAutoFold: false, marginWidth: 280 }, rails: new Set(), composeDrafts: new ComposeDrafts(), drafts: new Map(), provider: () => api,
    hasBoard: () => true, coldThreads: () => 0, changesOf: () => null, passageMarkdown: () => "passage", run: async action => action(), railChanged() {},
  }, {
    kind: "editor", scroller, root, path: () => PATH, source: () => ({ file: { path: PATH } }), content: () => content, extent: () => content, scale: () => [1, 1],
    ref: () => 40, draftRef: () => 40, anchors: items => new Map(items.map(item => [item.id, 40])), setDraft() {}, highlight() {}, focus() {}, request() {}, provisional() {},
  });
  t.after(() => { rail.destroy(); return host.dispose(); });
  rail.sync();
  rail.write(rail.read());
  await clock.advance(0);
  return { rail, dom, clock };
}

test("Escape that closes the candidates of an input method keeps a new comment open, and the next Escape closes it", async t => {
  const { rail, dom } = await margin(t);
  rail.compose({ actor: "alice", file: { path: PATH }, anchor: ANCHOR }, {});
  const { input } = rail.draft.editor;
  dom.type(WORDS, input);
  dom.compose(["n", "ni", "nih"], "", { key: "Escape" });
  assert.ok(rail.draft, "the comment is still being written");
  assert.equal(input.value, WORDS);
  dom.press("Escape");
  assert.ok(!rail.draft);
});

test("Escape that closes the candidates of an input method in a reply keeps the thread unfolded", async t => {
  const { rail, dom, clock } = await margin(t, [topicOf("t1")]), card = rail.cards.get("t1");
  rail.activate("t1");
  card.discussion.compose();
  await clock.advance(0);
  const input = card.thread.querySelector("textarea");
  dom.type(WORDS, input);
  dom.compose(["n", "ni", "nih"], "", { key: "Escape" });
  assert.deepEqual([card.expanded, input.value], [true, WORDS]);
  assert.ok(dom.document.activeElement === input, "the reply keeps the focus");
});
