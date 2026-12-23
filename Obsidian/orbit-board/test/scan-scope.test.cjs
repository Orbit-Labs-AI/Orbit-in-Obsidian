"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

async function scopeDialog(t, language = "en") {
  const f = await realServiceFixture({ language });
  t.after(() => f.cleanup());
  const scope = await f.service.configure({ watchedFolders: ["Notes"], excludedFolders: ["Notes/Old"] });
  const dialog = new f.modalsModule.ScopeModal(f.plugin);
  dialog.open();
  const { place } = f.moduleOf("orbit-collab-core/store-layout.js");
  const [include, exclude] = [...dialog.contentEl.querySelectorAll("textarea")];
  const read = () => JSON.parse(f.disk.text(place("scope")));
  const pull = () => f.pull(place("scope"), JSON.stringify({ ...scope, excludedFolders: ["Notes/Clients"], other: 42, maxFiles: 2750 }));
  const submit = async () => { fire(dialog.contentEl.querySelector("form"), "submit"); await f.settle(); };
  return { f, dialog, include, exclude, pull, read, submit };
}

test("Clearing Include selects the whole vault without reverting another member's exclusions or other settings", async t => {
  const { f, dialog, include, pull, read, submit } = await scopeDialog(t);
  await pull();
  await f.service.loadScope();
  include.value = "";
  await submit();
  assert.ok(dialog.disposed);
  assert.deepEqual(read().watchedFolders, [""]);
  assert.deepEqual(read().excludedFolders, ["Notes/Clients"]);
  assert.equal(read().other, 42);
  assert.equal(read().maxFiles, 2750);
});

for (const [language, conflict] of [["en", /changed elsewhere/], ["zh-CN", /扫描范围已被修改/]]) {
  test(`A conflicting exclusion at the write boundary keeps both lists and explains the refusal in ${language}`, async t => {
    const { f, dialog, exclude, pull, read, submit } = await scopeDialog(t, language);
    exclude.value = "Notes/Written";
    const process = f.app.vault.process.bind(f.app.vault);
    f.app.vault.process = async (file, edit) => { await pull(); return process(file, edit); };
    await submit();
    assert.ok(!dialog.disposed);
    assert.match(dialog.banner.textContent, conflict);
    assert.equal(exclude.value, "Notes/Written");
    assert.deepEqual(read().excludedFolders, ["Notes/Clients"]);
  });
}
