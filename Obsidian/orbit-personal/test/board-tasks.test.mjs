import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { boardApp } from "./helpers/board-view.mjs";

let board = null;
const start = async options => (board = await boardApp(options));
afterEach(() => { board?.dispose(); board = null; });

const groups = view => [...view.board.querySelectorAll(".orbit-ui-group")].map(node => node.dataset.key);
const rows = view => [...view.board.querySelectorAll(".ob-row,.ob-card")].map(node => node.querySelector(".ob-title,.ob-card-t").textContent);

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
