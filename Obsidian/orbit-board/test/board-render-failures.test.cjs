"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { settle } = require("./helpers/tasks-fixture.cjs");

const PREVIEW_NOTE = "Preview unavailable. Open the source to read this content.";

async function failingFixture(t, options) {
  const f = await createBoardFixture(options);
  t.after(() => f.cleanup());
  f.logged = [];
  f.plugin.logger = {
    warn: (event, data) => f.logged.push([event, data.error]), error: (event, error) => f.logged.push([event, error.message]),
    info() {}, span: () => ({ end() {} }), dispose: async () => {},
  };
  return f;
}

function refuses(target, name) {
  const original = target[name];
  target[name] = () => { throw new TypeError(`${name} failed`); };
  return () => { target[name] = original; };
}

test("A text that cannot be rendered shows a note in its own place, whether rendering throws, rejects or the cleaning of its HTML fails", async t => {
  const failures = {
    throws: () => { throw new TypeError("a post-processor failed"); },
    rejects: async () => { throw new TypeError("a post-processor failed"); },
    uncleaned: async (_app, _text, el) => {
      const image = el.ownerDocument.createElement("img");
      image.getAttribute = () => { throw new TypeError("a post-processor failed"); };
      el.appendChild(image);
    },
  };
  const f = await failingFixture(t);
  f.host.MarkdownRenderer.render = (app, text, el) => failures[text] ? failures[text](app, text, el) : void (el.textContent = text);
  delete f.app.plugins.plugins["orbit-board"];
  const targets = [...Object.keys(failures), "fine"].map(text => f.uiModule.renderMarkdown(f.plugin, f.doc.body, text, "", null));
  await settle(f);
  assert.deepEqual(targets.map(target => target.textContent), [PREVIEW_NOTE, PREVIEW_NOTE, PREVIEW_NOTE, "fine"]);
  assert.ok(!targets[2].querySelector("img"), "HTML that was not cleaned never stays");
  assert.deepEqual(f.logged, [["board.markdown-failed", "a post-processor failed"]], "one record for one cause");
});

test("Task details draw every other part when one part fails, say that something is missing, and draw it once the cause is gone", async t => {
  const f = await failingFixture(t);
  f.state.tasks = [
    f.makeRecord("task", "t1", { title: "Write the brief", description: "Ten lines.", status: "todo", owner: "alice", assignee: "alice" }),
    f.makeRecord("task", "t2", { title: "Collect sources", status: "todo", owner: "alice", parentId: "t1" }),
  ];
  f.bumpRevision();
  const restore = refuses(f.identityApi, "renderPerson");
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, "t1");
  modal.open();
  await settle(f);
  assert.match(modal.summary.textContent, /Ten lines\./);
  assert.match(modal.subtasks.textContent, /Collect sources/);
  assert.ok(modal.footerEnd.querySelector("button"), "the footer's buttons are there");
  assert.equal(modal.side.querySelectorAll("dt").some(node => node.dataset.field === "due"), false, "the properties stop at the failing person");
  assert.match(modal.banner.textContent, /Part of this task could not be shown/);
  assert.deepEqual([...new Set(f.logged.map(([event]) => event))], ["board.details-failed"]);
  restore();
  modal.update();
  assert.ok(modal.side.querySelectorAll("dt").some(node => node.dataset.field === "due"), "the same data draws the missing part now");
  assert.doesNotMatch(modal.banner.textContent, /could not be shown/);
  modal.close();
});

test("A notice whose row fails to draw leaves no half-drawn row behind, however often the message board redraws", async t => {
  const f = await failingFixture(t);
  const record = { schema: 1, id: "n1", at: new Date().toISOString(), by: "bob", authors: ["bob"], to: ["alice"], title: "Hello", body: "Please read.", paths: ["Notes/plan.md"] };
  const item = { id: "n1", kind: "notice", row: "row-n1", mine: false, everyone: false, agent: false, read: false, record };
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => null, notices: () => ({ actor: "alice", items: [item] }), postNotice: async () => ({}), markRead: async () => ({ updated: 1 }) } };
  const rows = () => f.view.board.querySelectorAll(".orbit-board-notice").length;
  const restore = refuses(f.app.vault, "getAbstractFileByPath");
  f.view.mode = "notices";
  for (let round = 0; round < 3; round++) f.view.refreshSafely(true);
  assert.match(f.view.statusText.textContent, /Unable to render shared records/);
  assert.equal(rows(), 0);
  restore();
  f.view.refreshSafely(true);
  assert.equal(rows(), 1);
  assert.equal(f.view.statusText.textContent, "");
});
