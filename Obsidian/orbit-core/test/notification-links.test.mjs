import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const links = require("../collab/notification-links.js");

function appWith({ files = [], statuses = {}, location = null, throwing = false } = {}) {
  const lifecycle = { version: 1, status: path => { if (throwing) throw new Error("boom"); return statuses[path] || { state: "unknown" }; }, history: () => [] };
  return {
    vault: { getAbstractFileByPath: path => (files.includes(path) ? { path } : null) },
    plugins: { plugins: { "orbit-identity": { api: { documentLifecycle: lifecycle, comments: { location: () => location } } } } },
  };
}

describe("a task and the page it goes with", () => {
  const task = Object.freeze({ id: "t1", values: Object.freeze({ title: "Prepare it", archived: false }) });
  const withFate = (fate, more = {}) => ({ plugins: { plugins: { "orbit-identity": { api: { references: { recordState: (kind, id) => (kind === "task" && id === "t1" ? fate : null), ...more } } } } } });

  it("counts as archived with who archived the page and when, is gone when it was deleted, and is untouched otherwise", () => {
    const shown = links.taskWithPage(withFate({ state: "archived", at: "2026-12-20T08:00:00.000Z", actor: "bob" }), task);
    assert.deepEqual(shown, { id: "t1", values: { title: "Prepare it", archived: true }, lifecycle: { state: "archived", at: "2026-12-20T08:00:00.000Z", by: "bob" } });
    assert.equal(links.taskWithPage(withFate({ state: "deleted" }), task), null);
    for (const app of [withFate({ state: "kept" }), withFate(null), {}]) assert.equal(links.taskWithPage(app, task), task);
  });

  it("leaves a list without the deleted ones, and the list itself when no page took a task with it", () => {
    const list = [task, { id: "t2", values: {} }];
    assert.deepEqual(links.tasksWithPages(withFate({ state: "deleted" }), list).map(item => item.id), ["t2"]);
    assert.deepEqual(links.tasksWithPages(withFate({ state: "archived" }), list).map(item => item.values.archived === true), [true, false]);
    assert.ok(links.tasksWithPages(withFate(null), list) === list);
  });

  it("is untouched while Orbit has not read what became of its pages", () => {
    const app = withFate({ state: "deleted" }, { ready: () => false });
    assert.deepEqual([links.fateUnread(app), links.taskWithPage(app, task)], [true, task]);
    assert.equal(links.fateUnread({}), false);
  });
});

describe("deleted pages and their threads", () => {
  it("a thread whose page moved to a page that exists is not deleted, even when the comment service says deleted", () => {
    const app = appWith({ files: ["New/a.md"], statuses: { "Old/a.md": { state: "moved", path: "New/a.md" } }, location: { status: "deleted", path: "Old/a.md", at: 1000, by: "bob" } });
    assert.equal(links.deletedThread(app, "thread-1"), null);
  });

  it("a thread whose page is gone stays deleted, from the lifecycle or from the comment service alone", () => {
    const known = appWith({ statuses: { "Old/b.md": { state: "deleted", at: 2000, by: "bob" } }, location: { status: "deleted", path: "Old/b.md", at: 1000, by: "bob" } });
    assert.deepEqual(links.deletedThread(known, "thread-2"), { path: "Old/b.md", at: 2000, by: "bob", commit: "" });
    const unknown = appWith({ location: { status: "deleted", path: "Old/c.md", at: 3000, by: "carol" } });
    assert.deepEqual(links.deletedThread(unknown, "thread-3"), { path: "Old/c.md", at: 3000, by: "carol", commit: "" });
  });

  it("a page that exists is never deleted, and the helpers never throw", () => {
    assert.equal(links.deletedDocument(appWith({ files: ["A.md"], statuses: { "A.md": { state: "deleted", at: 1 } } }), "A.md"), null);
    assert.equal(links.deletedDocument(appWith({ throwing: true }), "A.md"), null);
    assert.equal(links.deletedThread(appWith({ throwing: true, location: { status: "deleted", path: "X.md", at: 5 } }), "thread-4")?.path, "X.md");
    assert.deepEqual(links.documentEvents(appWith({ throwing: true }), "A.md"), []);
  });
});
