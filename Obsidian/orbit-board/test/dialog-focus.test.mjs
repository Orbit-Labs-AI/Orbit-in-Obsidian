import { test } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

async function board(t) {
  const host = createObsidian();
  t.after(() => host.dispose());
  await host.start(["orbit-board"]);
  const { source } = host.sandbox();
  source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  return { source, plugin: host.app.plugins.plugins["orbit-board"], user: host.dom.user, focused: () => host.dom.document.activeElement };
}

test("New notice opens with the cursor in its text: what is typed at once is the notice, and no space changes who gets it", async t => {
  const { source, plugin, user } = await board(t), { NoticeModal } = source("orbit-board/src/notice-dialog.js");
  const dialog = new NoticeModal(plugin, { postNotice: async () => {} });
  dialog.open();
  await user.type("Lunch at noon today");
  assert.equal(dialog.body.value, "Lunch at noon today");
  assert.deepEqual([...dialog.recipients()], ["*"]);
});

test("a Board dialog that asks for no control opens with its first one in focus, each time", async t => {
  const { source, plugin, focused } = await board(t), { BoardModal } = source("orbit-board/src/modals.js");
  class Plain extends BoardModal {
    draw() { this.mount("Plain"); for (const name of ["first", "second"]) this.contentEl.createEl("input", { attr: { name } }); }
  }
  const dialog = new Plain(plugin);
  for (const _ of ["first time", "again"]) {
    dialog.open();
    assert.equal(focused().getAttribute("name"), "first");
    dialog.close();
  }
});
