import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

import { boardApp, deferred, settle } from "./helpers/board-view.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { day } = require("../plugins/orbit-board/src/ui.js");

let board = null;
const start = async options => (board = await boardApp(options));
afterEach(() => { board?.dispose(); board = null; });

const groups = view => [...view.board.querySelectorAll(".orbit-ui-group")].map(node => node.dataset.key);
const rows = view => [...view.board.querySelectorAll(".ob-row,.ob-card")].map(node => node.querySelector(".ob-title,.ob-card-t").textContent);

const order = workspace => workspace.list().map(task => [task.values.title, task.values.rank]).sort((a, b) => a[1] - b[1]).map(([title]) => title);
const drop = (view, box, clientY) => {
  const event = Object.assign(board.env.event("drop", { bubbles: true }), { clientY, dataTransfer: { getData: () => board.plugin.dragged } });
  box.dispatchEvent(event);
};

describe("Board's lists while tasks change", () => {
  it("a group that loses its last task goes away and the rest stays, in the list and in the board layout", async () => {
    const { workspace, openView } = await start(), view = await openView();
    const first = await workspace.createTask({ title: "Order seeds", status: "todo", project: "A" });
    await workspace.createTask({ title: "Water the plants", status: "in-progress", project: "B" });
    await board.draw();
    assert.deepEqual(groups(view), ["todo", "in-progress"]);
    await workspace.updateTask(first.id, { status: "in-review" });
    await board.draw();
    assert.equal(view.banner.hidden, true, view.banner.textContent);
    assert.deepEqual(groups(view), ["in-progress", "in-review"]);
    view.setLayout("board");
    view.setOpt("groupBy", "project", "tasks");
    view.renderData();
    await workspace.updateTask(first.id, { project: "C" });
    await board.draw();
    assert.equal(view.banner.hidden, true, view.banner.textContent);
    assert.deepEqual([...view.board.querySelectorAll(".ob-lane")].map(node => node.dataset.group), ["B", "C", ""]);
    assert.deepEqual(rows(view), ["Water the plants", "Order seeds"]);
  });
});

describe("Dates in Board", () => {
  it("move on at midnight, although no task changed", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 1, 23, 50) });
    const { workspace, openView, env } = await start(), view = await openView();
    await workspace.createTask({ title: "Order seeds", due: "2026-12-01" });
    await workspace.createTask({ title: "Water the plants", due: "2026-12-02" });
    view.setFilter("due", ["today"], "tasks");
    await board.draw();
    assert.deepEqual(rows(view), ["Order seeds"]);
    assert.match(view.board.textContent, /Today/);
    t.mock.timers.setTime(new Date(2026, 11, 2, 7, 0).getTime());
    env.win.dispatchEvent(env.event("focus"));
    assert.deepEqual(rows(view), ["Water the plants"]);
    assert.match(view.board.textContent, /Today/);
  });

  it("tomorrow is the next calendar day also when a day is 25 hours long", t => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/Berlin";
    t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
    t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 9, 25, 0, 30) });
    assert.deepEqual([day(0), day(1), day(-1)], ["2026-10-25", "2026-10-26", "2026-10-24"]);
  });
});
