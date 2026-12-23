"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const PAGE = "Notes/week.md", RAW = "Ask @bob about the room\n";

for (const [name, typed] of [["marks the place in the page of the mention", ""], ["links the mention all the same when its page cannot take the mark, and says why", "More, not saved yet"]]) {
  test(`Link to task ${name}`, async t => {
    const f = await realServiceFixture({ notes: { [PAGE]: RAW } }), { Modal } = f.host, show = Modal.prototype.open, { workspace } = f.app, { getLeavesOfType } = workspace, lists = [];
    t.after(async () => { workspace.getLeavesOfType = getLeavesOfType; await f.cleanup(); });
    const { id } = await f.createTask({ title: "Room", assignees: ["alice"] }), mention = f.plugin.snapshot().tasks.find(({ nativeKind }) => nativeKind === "mention");
    if (typed) workspace.getLeavesOfType = type => (type === "markdown" ? [{ view: { file: { path: PAGE }, editor: { getValue: () => RAW + typed } } }] : getLeavesOfType.call(workspace, type));
    Modal.prototype.open = function open() { lists.push(this); return show.call(this); };
    try { await f.plugin.linkMention(mention); } finally { Modal.prototype.open = show; }
    await lists[0].options.onApply(id);
    assert.deepEqual(f.stored(id).values.mentions, [mention.id]);
    const said = (f.notices || f.host.Notice.messages).join("\n");
    if (typed) {
      assert.equal(f.memory.texts.get(PAGE), RAW);
      assert.match(said, /The source was not pinned \(.*unsaved or newer text.*\)\. If its text changes, the task may lose its link to it\./);
    } else {
      assert.match(f.memory.texts.get(PAGE), /^Ask @bob about the room \^orbit-[0-9a-f-]{36}\n$/);
      assert.equal(said, "");
    }
  });
}
