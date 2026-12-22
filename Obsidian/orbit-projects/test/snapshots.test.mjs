import test from "node:test";
import assert from "node:assert/strict";
import { projectSession } from "./helpers/project-session.mjs";

test("long repository names keep separate snapshots and only their own legacy rows", async t => {
  const h = await projectSession(t);
  const { createProjectsStore } = h.load("orbit-core/projects/engine");
  const open = () => {
    const store = createProjectsStore({ app: h.app });
    store.setAccount("alice@github.com");
    t.after(() => store.dispose());
    return store;
  };
  const prefix = "o".repeat(39) + "/" + "x".repeat(99);
  const a = prefix + "a", b = prefix + "b";
  const first = open();
  first.putEntities(a, [{ number: 1, title: "First" }]);
  await first.flush();
  const files = h.app._configFiles;
  const [[file, saved]] = files;
  const legacy = file.replace(/repo-[^.]+\.[^.]+\./, "repo-" + prefix.replace("/", ".").slice(0, 120) + ".");
  files.delete(file);
  files.set(legacy, saved);
  const next = open();
  assert.equal((await next.ready(a.toUpperCase())).entities.get(1)?.title, "First");
  assert.equal((await next.ready(b)).entities.size, 0);
  next.putEntities(a, [{ number: 1, title: "New first" }]);
  next.putEntities(b, [{ number: 1, title: "Second" }]);
  await next.flush();
  const fresh = open();
  assert.equal((await fresh.ready(a)).entities.get(1)?.title, "New first");
  assert.equal((await fresh.ready(b)).entities.get(1)?.title, "Second");
  files.set(fresh.rp(b).file, saved);
  assert.equal((await open().ready(b)).entities.size, 0);
});
