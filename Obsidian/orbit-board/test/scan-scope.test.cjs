"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { place } = require("../../orbit-collab-core/store-layout");
const { realServiceFixture } = require("./helpers/real-service.cjs");

async function scopeDialog(t) {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  const scope = await f.service.configure({ watchedFolders: ["Notes"], excludedFolders: ["Notes/Old"] });
  const dialog = new f.modalsModule.ScopeModal(f.plugin);
  dialog.open();
  const [include, exclude] = dialog.contentEl.querySelectorAll("textarea");
  const read = () => JSON.parse(f.memory.texts.get(place("scope")));
  const pull = () => f.memory.put(place("scope"), JSON.stringify({ ...scope, excludedFolders: ["Notes/Clients"], other: 42 }));
  const submit = async () => { dialog.contentEl.querySelector("form").emit("submit"); await f.settle(); };
  return { f, dialog, include, exclude, pull, read, submit };
}

test("Clearing Include selects the whole vault without reverting another member's exclusions or other settings", async t => {
  const { f, dialog, include, pull, read, submit } = await scopeDialog(t);
  pull();
  await f.service.loadScope();
  include.value = "";
  await submit();
  assert.ok(dialog.disposed);
  assert.deepEqual(read().watchedFolders, [""]);
  assert.deepEqual(read().excludedFolders, ["Notes/Clients"]);
  assert.equal(read().other, 42);
});

test("A conflicting exclusion arriving at the write boundary leaves both the saved list and the dialog intact", async t => {
  const { f, dialog, exclude, pull, read, submit } = await scopeDialog(t);
  exclude.value = "Notes/Written";
  const process = f.app.vault.process;
  f.app.vault.process = (file, edit) => { pull(); return process(file, edit); };
  await submit();
  assert.ok(!dialog.disposed);
  assert.match(dialog.banner.textContent, /changed elsewhere/);
  assert.equal(exclude.value, "Notes/Written");
  assert.deepEqual(read().excludedFolders, ["Notes/Clients"]);
});
