import assert from "node:assert/strict";
import { test } from "node:test";
import { createDevice, identityWith, TEAM_FILES } from "./vault-device.mjs";

const original = "Work/初稿.md";
const destination = "Other/初稿.md";
const body = "第一行\r\n第二行\r\n";

async function open(t) {
  const identity = identityWith({ actor: "bob", enforce: true });
  const d = await createDevice({
    identity,
    files: { ...TEAM_FILES, [original]: body, "Work/slow.md": "slow", "Other/keep.md": "keep" },
  });
  t.after(() => d.dispose());
  function restrict() {
    identity.state.rules = { "other/": { owners: ["ann"], editors: [] } };
    d.app.workspace.trigger("orbit-access:changed");
  }
  return { d, restrict };
}

async function askRestore(d) {
  let confirm;
  d.obsidian.Setting.prototype.addButton = function (build) {
    let primary = false;
    build({
      setButtonText() { return this; },
      setCta() { primary = true; return this; },
      onClick(fn) { if (primary) confirm = fn; return this; },
    });
    return this;
  };
  await d.on(d.plugin.moveToFolder(d.items(original), d.item("Other")));
  const [entry] = await d.history();
  assert.equal(d.text(destination), body);
  await d.on(d.plugin.restore(entry));
  assert.equal(typeof confirm, "function");
  return confirm;
}

test("a member with unchanged rights can still restore their drop", async t => {
  const { d } = await open(t);
  const confirm = await askRestore(d);
  await d.on(confirm());
  await d.settle();
  assert.deepEqual([d.text(original), d.text(destination)], [body, null]);
});

test("Restore rechecks permission after the confirmation dialog was opened", async t => {
  const { d, restrict } = await open(t);
  const confirm = await askRestore(d);
  restrict();
  assert.equal(d.plugin.moveRefusal(d.items(destination), "Work")?.kind, "access");
  await d.on(confirm());
  await d.settle();
  assert.deepEqual([d.text(original), d.text(destination)], [null, body]);
  assert.equal((await d.history())[0].type, "drop");
});

test("a drop waiting for a previous move cannot write to a newly restricted folder", async t => {
  const { d, restrict } = await open(t);
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const fm = d.app.fileManager;
  const rename = fm.renameFile;
  fm.renameFile = async (file, path) => {
    if (file.path === "Work/slow.md") {
      started.resolve();
      await resume.promise;
    }
    return rename(file, path);
  };
  const first = d.plugin.moveToFolder(d.items("Work/slow.md"), d.item("Other"));
  await d.on(started.promise);
  try {
    assert.ok(d.plugin.dropOnFolderIcon(d.items(original), "Other", false), "the drop is allowed now");
    restrict();
    assert.equal(d.plugin.moveRefusal(d.items(original), "Other")?.kind, "access");
  } finally {
    resume.resolve();
  }
  await d.on(first);
  await d.settle();
  assert.deepEqual([d.text(original), d.text(destination)], [body, null]);
});

test("Restore does not move a different note created at the same path during confirmation", async t => {
  const { d } = await open(t);
  const confirm = await askRestore(d);
  const previous = d.item(destination);
  await d.on(d.app.vault.delete(previous));
  await d.on(d.app.vault.create(destination, "new content"));
  await d.settle();
  assert.ok(d.item(destination) !== previous, "a different note now occupies the old path");
  await d.on(confirm());
  await d.settle();
  assert.deepEqual([d.text(original), d.text(destination)], [null, "new content"]);
});
