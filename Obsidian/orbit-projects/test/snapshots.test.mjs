import test from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { obsidianState } from "./helpers/mock-env.mjs";
import { answer, projectSession, repo, turn } from "./helpers/project-session.mjs";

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

test("snapshots keep whole patches up to the UTF-8 byte limit per pull request without trimming the open diff", async t => {
  const h = await projectSession(t);
  const { createProjectsStore, MAX_PATCH_BYTES } = h.load("orbit-core/projects/engine");
  const store = createProjectsStore({ app: h.app });
  t.after(() => store.dispose());
  store.setAccount("alice@github.com");
  const first = "文".repeat(Math.floor(MAX_PATCH_BYTES / 3));
  const last = "a".repeat(MAX_PATCH_BYTES - Buffer.byteLength(first));
  const large = "示".repeat(100000);
  store.putDetail(repo, 1, { files: [{ patch: first }, { patch: last }, { path: "extra", patch: "x" }] });
  store.putDetail(repo, 2, { files: [{ patch: "📝" }, { path: "large", additions: 1, patch: large }] });
  await store.flush();
  const part = store.rp(repo);
  const saved = JSON.parse(h.app._configFiles.get(part.file)).details;
  assert.ok(saved[1].files[0].patch === first);
  assert.equal(saved[1].files[1].patch, last);
  assert.equal(saved[1].files[2].patchDropped, true);
  assert.equal(saved[2].files[0].patch, "📝");
  assert.equal("patch" in saved[2].files[1], false);
  assert.deepEqual(saved[2].files[1], { path: "large", additions: 1, patchDropped: true });
  assert.ok(part.details.get(2).files[1].patch === large);
});

for (const op of ["mkdir", "write"]) {
  test("a failed snapshot " + op + " is reported once and retried on the next flush without a new edit", async t => {
    const h = await projectSession(t, () => answer([]));
    const adapter = h.app.vault.adapter, original = adapter[op];
    const gate = createGate(), warnings = [];
    const before = obsidianState.notices.length;
    h.plugin.logger.warn = (event, data) => warnings.push({ event, ...data });
    gate.faults.fail(op, { code: "EIO" });
    adapter[op] = (...args) => gate.perform({ op, path: args[0], write: true }, { whole: () => original(...args) });
    await h.data.loadList({ repo });
    await h.data.flush();
    gate.faults.assertUsed();
    assert.equal(h.app._configFiles.size, 0);
    assert.deepEqual(warnings, [{ event: "projects.cache-failed", code: "EIO" }]);
    assert.equal(obsidianState.notices.length, before + 1);
    await h.data.flush();
    await h.data.flush();
    assert.equal(gate.log.length, 2);
    assert.equal(JSON.parse([...h.app._configFiles.values()][0]).repo, repo);
  });
}

test("closing while a snapshot is being written retries that partition if the write fails", async t => {
  const h = await projectSession(t, () => answer([]));
  const adapter = h.app.vault.adapter, write = adapter.write;
  const gate = createGate(), hold = gate.faults.hold("write");
  gate.faults.fail("write");
  adapter.write = (...args) => gate.perform({ op: "write", path: args[0], write: true }, { whole: () => write(...args) });
  await h.data.loadList({ repo });
  const saving = h.data.flush();
  await hold.reached;
  const closing = h.data.dispose();
  hold.release();
  await Promise.all([saving, closing]);
  assert.equal(gate.log.length, 2);
  assert.equal(h.app._configFiles.size, 1);
});

test("a retiring account's snapshot retry cannot overwrite the new account's offline rows", async t => {
  const h = await projectSession(t, ({ actor }) => answer([{ number: 1, title: actor }]));
  const adapter = h.app.vault.adapter, write = adapter.write;
  const gate = createGate(), hold = gate.faults.hold("write");
  gate.faults.fail("write");
  adapter.write = (...args) => gate.perform({ op: "write", path: args[0], write: true }, { whole: () => write(...args), turn: false });
  await h.data.loadList({ repo });
  const saving = h.data.flush();
  await hold.reached;
  await h.switchTo("bob");
  const replacement = h.data.loadList({ repo }).then(() => h.data.flush());
  await turn();
  hold.release();
  await Promise.all([saving, replacement]);
  await h.data.dispose();
  assert.equal(JSON.parse([...h.app._configFiles.values()][0]).entities[1].title, "bob");
});

test("a full disk is reported once until a save works again, and a removed snapshot folder is made again", async t => {
  let title = "First";
  const h = await projectSession(t, () => answer([{ number: 1, title }]));
  const adapter = h.app.vault.adapter, write = adapter.write, warnings = [];
  let folder = false, full = false;
  h.plugin.logger.warn = (event, data) => warnings.push(data.code);
  adapter.mkdir = async () => { folder = true; };
  adapter.write = async (...args) => {
    if (full || !folder) throw Object.assign(new Error("synthetic"), { code: full ? "ENOSPC" : "ENOENT" });
    return write(...args);
  };
  const save = async next => {
    title = next;
    await h.data.loadList({ repo }, { fresh: true });
    await h.data.flush();
    return JSON.parse([...h.app._configFiles.values()][0]).entities[1].title;
  };
  assert.equal(await save("Second"), "Second");
  full = true;
  assert.equal(await save("Third"), "Second");
  assert.equal(await save("Fourth"), "Second");
  assert.deepEqual(warnings, ["ENOSPC"]);
  full = false;
  assert.equal(await save("Fifth"), "Fifth");
  folder = false;
  h.app._configFiles.clear();
  await assert.rejects(save("Sixth"), SyntaxError);
  assert.equal(await save("Sixth"), "Sixth");
  assert.deepEqual(warnings, ["ENOSPC", "ENOENT"]);
});
