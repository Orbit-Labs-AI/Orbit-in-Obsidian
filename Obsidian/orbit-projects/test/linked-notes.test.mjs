import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { issue } from "./helpers/fake-github.mjs";
import { createMockApp } from "./helpers/mock-env.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";
import { cardUrl, projectModules, repo } from "./helpers/project-session.mjs";

const { createLinkIndex } = projectModules()("orbit-core/projects/smart-bind");
const path = "Docs/A.md";

test("GitHub aliases share a web origin, but Enterprise ports stay distinct", () => {
  const { webUrl, webBase } = projectModules()("orbit-core/projects/web-origin");
  assert.equal(webUrl("http://www.github.com/o/r")?.origin, webBase("https://api.github.com/"));
  assert.equal(webUrl("https://git.example.org:8443/o/r")?.origin, webBase("https://git.example.org:8443/api/v3"));
  assert.notEqual(webUrl("https://github.com:8443/o/r")?.origin, webBase("https://api.github.com"));
  assert.equal(webUrl("https://member@github.com/o/r"), null);
});

function holdFirstRead(app) {
  const index = createLinkIndex({ app });
  const gate = createGate(), hold = gate.faults.hold("read");
  app.vault.cachedRead = file => {
    const raw = app._files.get(file.path);
    return gate.perform({ op: "read" }, { whole: () => raw });
  };
  return { index, gate, hold };
}

test("a scan invalidated during a read cannot restore an old backlink or erase a newer one", async () => {
  const app = createMockApp({ files: { [path]: cardUrl } });
  const { index, gate, hold } = holdFirstRead(app);
  const first = index.notesFor("Docs", repo, 1);
  await hold.reached;
  const waiting = index.notesFor("Docs", repo, 2);
  app._files.set(path, cardUrl.replace(/1$/, "2"));
  index.forget(path);
  const current = await index.notesFor("Docs", repo, 2);
  hold.release();
  assert.equal((await first).length, 0);
  assert.equal((await waiting).length, 1);
  assert.equal(gate.log.length, 2);
  assert.equal(current.length, 1);
  assert.equal((await index.notesFor("Docs", repo, 2)).length, 1);
  assert.equal((await index.notesFor("Docs", repo, 1)).length, 0);
});

test("a clock correction lets a new linked note appear on the next scan", async () => {
  const clock = createClock(), app = createMockApp({ files: { [path]: cardUrl } });
  const index = createLinkIndex({ app, now: clock.now });
  assert.equal((await index.notesFor("Docs", repo, 1)).length, 1);
  app._files.set("Docs/B.md", cardUrl);
  clock.shiftWallClock(-3600_000);
  assert.equal((await index.notesFor("Docs", repo, 1)).length, 2);
});

test("a change to another file during a scan does not hide the item's linked notes", async () => {
  const app = createMockApp({ files: { [path]: cardUrl } });
  const { index, hold } = holdFirstRead(app);
  const notes = index.notesFor("Docs", repo, 1);
  await hold.reached;
  index.forget("Docs/Plan.canvas");
  hold.release();
  assert.deepEqual((await notes).map(row => row.path), [path]);
});

test("clearing the index stops a pending lookup instead of restarting it for a new session", async () => {
  const app = createMockApp({ files: { [path]: cardUrl } });
  const { index, gate, hold } = holdFirstRead(app);
  const notes = index.notesFor("Docs", repo, 1);
  await hold.reached;
  index.forget();
  hold.release();
  assert.equal((await notes).length, 0);
  assert.equal(gate.log.length, 1);
});

test("concurrent item panels share both the first read and the fresh read after a file stamp changes", async () => {
  const stat = { mtime: 1, size: 12 };
  const app = createMockApp({ files: { [path]: cardUrl }, fileStats: new Map([[path, stat]]) });
  const { index, gate, hold } = holdFirstRead(app);
  const first = index.notesFor("Docs", repo, 1);
  await hold.reached;
  const second = index.notesFor("Docs", repo, 1);
  stat.mtime++;
  app._files.set(path, cardUrl.replace(/1$/, "2"));
  hold.release();
  const results = await Promise.all([first, second]);
  assert.equal(gate.log.length, 2);
  assert.ok(results.every(rows => !rows.length));
  assert.equal((await index.notesFor("Docs", repo, 2)).length, 1);
  assert.equal(gate.log.length, 2);
});

test("an earlier panel lookup finishing late cannot replace the new linked notes", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  const gate = createGate(), hold = gate.faults.hold("notes");
  let path = "Old.md";
  h.plugin.notesFor = () => {
    const note = { path, title: path };
    return gate.perform({ op: "notes" }, { whole: () => [note] });
  };
  h.view.openItem(1);
  await h.settle();
  await hold.reached;
  path = "New.md";
  h.view.onChanged({ reason: "links", keys: [repo] });
  await h.settle();
  const shown = () => h.view.item.side.querySelector("[data-path]")?.dataset.path;
  assert.equal(shown(), "New.md");
  hold.release();
  await h.settle();
  assert.equal(shown(), "New.md");
});
