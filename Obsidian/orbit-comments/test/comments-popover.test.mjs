import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsHost } from "./helpers-host.mjs";

function popoverScene(t, { root = null, postCapture = null } = {}) {
  const threads = [];
  const discussionModule = { renderDiscussion: (slot, options) => { threads.push(options.topicId); return Object.assign(() => {}, { open() {} }); } };
  const host = commentsHost(t, { overrides: { "./discussion": discussionModule } });
  const { doc, app, clock, editors } = host;
  const { CommentPopover } = host.core("popover.js");
  const { ComposeDrafts } = host.core("drafts.js");
  const records = new Map(root ? [[root.id, root]] : []);
  const api = {
    get: (kind, id) => records.get(id) || null,
    comments: { location: () => ({ status: "attached", path: "a.md" }), displayQuote: () => new Promise(() => {}), canChangeRange: () => false },
  };
  const plugin = new host.obsidian.Component();
  plugin.load();
  host.cleanup.push(() => plugin.unload());
  Object.assign(plugin, {
    app, drafts: new Map(), composeDrafts: new ComposeDrafts(), reattaching: null,
    requireProvider: () => api, provider: () => api, passageMarkdown: anchor => anchor?.quote || "",
    track: cleanup => cleanup, flashComment() {}, run: action => Promise.resolve().then(action), startRangeChange() {},
    postCapture: postCapture || (async () => ({ id: "t-new" })),
  });
  const anchorEl = doc.createElement("span"); doc.body.appendChild(anchorEl);
  return { popover: new CommentPopover(plugin), plugin, doc, app, records, host, clock, editors, threads, anchorEl };
}

const rootOf = (id, quote) => ({ id, heads: ["h"], conflicts: {}, values: { documentId: id, owner: "alice", anchor: { kind: "range", path: "a.md", quote, from: 0, to: quote.length } } });

test("A thread popover shows the stored passage at once while the current passage loads", async t => {
  const scene = popoverScene(t, { root: rootOf("t1", "the stored words") });
  const current = scene.popover.thread("t1", { anchor: scene.anchorEl });
  await scene.clock.settle();
  const quote = current.content.querySelector(".orbit-comments-popover-quote");
  assert.ok(quote.textContent.includes("the stored words"));
  assert.equal(quote.textContent.includes("The commented text was changed or removed."), false);
  scene.popover.close();
});

test("The popover is a kit floating overlay that Close removes together with its anchor probe", t => {
  const scene = popoverScene(t, { root: rootOf("t1", "words") });
  scene.popover.thread("t1", { anchor: scene.anchorEl });
  const overlay = scene.doc.body.querySelector(".orbit-comments-popover");
  assert.ok(overlay?.classList.contains("orbit-ui-overlay"));
  assert.equal(scene.doc.body.querySelectorAll(".orbit-comments-popover-anchor").length, 1);
  const close = overlay.querySelector('button[data-action="close"]');
  close.click();
  assert.equal(scene.doc.body.querySelectorAll(".orbit-comments-popover").length, 0);
  assert.equal(scene.doc.body.querySelectorAll(".orbit-comments-popover-anchor").length, 0);
  assert.ok(scene.popover.current === null);
});

test("Sending from the popover shows the comment at once and opens its thread once the journal holds it", async t => {
  let release;
  const scene = popoverScene(t, { postCapture: () => new Promise(resolve => { release = resolve; }) });
  const capture = { anchor: { kind: "range", path: "a.md", from: 1, to: 4, quote: "abc" }, api: null, actor: "alice" };
  const current = scene.popover.compose(capture, scene.anchorEl);
  const editor = scene.editors.at(-1);
  editor.type("Posted from a narrow pane");
  const send = current.content.querySelector('button[data-action="send"]');
  send.click();
  assert.equal(editor.el.hidden, true);
  const sent = current.content.querySelector(".orbit-comments-sent");
  assert.equal(sent.hidden, false);
  assert.equal(sent.classList.contains("is-pending"), true);
  await scene.clock.settle();
  release({ id: "t-new" });
  await scene.clock.settle();
  assert.ok(scene.popover.current === current);
  assert.equal(scene.plugin.composeDrafts.size, 0);
  scene.records.set("t-new", rootOf("t-new", "abc"));
  scene.app.workspace.trigger("orbit-comments:changed");
  assert.equal(scene.popover.topicId, "t-new");
  assert.deepEqual(scene.threads, ["t-new"]);
  scene.popover.close();
});

test("The popover belongs to Orbit Comments: closing the plugin's overlays at unload removes it with its anchor probe, and another plugin's close leaves it open", t => {
  const scene = popoverScene(t, { root: rootOf("t1", "words") });
  scene.popover.thread("t1", { anchor: scene.anchorEl });
  const { closeOverlays } = scene.host.box.source("orbit-core/ui/floating.js");
  assert.equal(closeOverlays({ id: "another-plugin" }), 0);
  assert.equal(scene.doc.body.querySelectorAll(".orbit-comments-popover").length, 1);
  assert.equal(closeOverlays(scene.plugin), 1);
  assert.equal(scene.doc.body.querySelectorAll(".orbit-comments-popover").length, 0);
  assert.equal(scene.doc.body.querySelectorAll(".orbit-comments-popover-anchor").length, 0);
  assert.ok(scene.popover.current === null);
});
