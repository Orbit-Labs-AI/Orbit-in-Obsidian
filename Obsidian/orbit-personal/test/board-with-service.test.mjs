import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const SERVICE = "orbit-personal/plugins/orbit-personal", BOARD = "orbit-personal/plugins/orbit-board", SETTINGS = ".obsidian/plugins/orbit-personal/data.json";
const button = (root, label) => [...root.querySelectorAll("button")].find(node => node.textContent === label);

async function vault(t, { files = {}, order = [SERVICE, BOARD] } = {}) {
  const host = createObsidian({ files: { [SETTINGS]: "{\"language\":\"en\",\"guide\":\"dismissed\"}", ...files } }), { app, clock, dom } = host, wait = promise => clock.until(promise);
  t.after(() => wait(host.dispose()));
  await wait(host.start(order));
  await clock.advance(5000);
  const plugin = id => app.plugins.plugins[id];
  const openBoard = async () => {
    await wait(plugin("orbit-board").api.openBoard());
    await clock.advance(300);
    return app.workspace.getLeavesOfType("orbit-board")[0].view;
  };
  const events = [], trigger = app.workspace.trigger.bind(app.workspace);
  app.workspace.trigger = (name, ...given) => { events.push(name); return trigger(name, ...given); };
  return { host, app, clock, dom, wait, plugin, openBoard, events, service: () => plugin("orbit-personal").api, text: path => host.disk.text(path) };
}

describe("Obsidian quits right after Save was pressed in Board", () => {
  it("and waits for the task, also while a note is still being read before", async t => {
    const { host, app, clock, dom, wait, openBoard, service } = await vault(t), task = await wait(service().workspace.createTask({ title: "Trip" })), view = await openBoard();
    view.openTaskPane(task.id);
    dom.type(" to Rome", view.detailEl.querySelector(".ob-t-in"));
    await wait(host.vault.create("New.md", "- [ ] One\n"));
    const { cachedRead } = host.vault;
    host.vault.cachedRead = async file => { await new Promise(resolve => clock.globals().setTimeout(resolve, 700)); return cachedRead.call(host.vault, file); };
    dom.click(button(view.detailEl, "Save"));
    const waits = [];
    app.workspace.trigger("quit", { addPromise: promise => waits.push(promise) });
    let atEnd = "";
    void Promise.all(waits).then(() => { atEnd = service().workspace.get(task.id).values.title; });
    await clock.advance(2500);
    assert.equal(atEnd, "Trip to Rome");
  });
});

