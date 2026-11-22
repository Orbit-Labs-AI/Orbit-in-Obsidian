"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { tasksFixture } = require("./helpers/tasks-fixture.cjs");

const ROWS_SOURCE = path.resolve(__dirname, "../src/rows.js");

async function rowsFixture(t) {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const rows = loadLocal(ROWS_SOURCE, f.host);
  return { f, rows };
}

function panelSpec(key, items, extra = {}) {
  return {
    key, title: key, count: items.length, pageKey: `test:${key}`, iconKey: "file", icon: "file",
    items, rowKey: item => item.id, rowSig: item => JSON.stringify(item),
    renderRow: (body, item) => { const node = body.ownerDocument.createElement("div"); node.className = "orbit-board-row"; node.dataset.rowId = item.id; body.appendChild(node); return node; },
    ...extra,
  };
}

test("A row accepts class names separated by any whitespace", async t => {
  const { f, rows } = await rowsFixture(t);
  const create = f.doc.createElement;
  f.doc.createElement = tag => {
    const node = create(tag);
    const add = node.classList.add;
    node.classList.add = (...names) => {
      if (names.some(name => !name)) throw new Error("The token provided must not be empty.");
      return add(...names);
    };
    return node;
  };
  const list = f.doc.body.appendChild(create("div"));
  const row = rows.itemRow(list, { className: "orbit-board-mention  is-nested\tis-open " });
  for (const name of ["orbit-board-mention", "is-nested", "is-open"]) assert.ok(row.classList.contains(name), name);
});

test("Arrow keys in a panel's rows move focus without reading layout", async t => {
  const { f, rows } = await rowsFixture(t);
  const prototype = Object.getPrototypeOf(f.doc.body);
  let reads = 0;
  prototype.getClientRects = () => { reads += 1; return [{}]; };
  t.after(() => { delete prototype.getClientRects; });
  const list = f.doc.body.appendChild(f.doc.createElement("div"));
  const first = rows.itemRow(list, { onOpen: () => {} }), second = rows.itemRow(list, { onOpen: () => {} });
  first.focus();
  first.emit("keydown", { key: "ArrowDown", target: first });
  assert.equal(f.doc.activeElement, second);
  assert.equal(reads, 0);
});

test("An unchanged group tail and Load older row keep their nodes across redraws", async t => {
  const { f, rows } = await rowsFixture(t);
  const tail = body => { const node = body.ownerDocument.createElement("p"); node.className = "tail"; body.appendChild(node); return node; };
  const older = { sig: "older:1", render: host => { host.textContent = "Show older"; } };
  const draw = () => rows.syncPanelGroups(f.view, { mode: "test", cols: "1fr", groups: [panelSpec("a", [{ id: "1" }, { id: "2" }], { tail, tailSig: "tail:1" })], older });
  const state = draw();
  const entry = state.groups.get("a");
  if (!entry.builtOnce) entry.handle.header.querySelector(".orbit-ui-group-toggle").click();
  const tailNode = entry.tailEl, olderHost = state.olderHost;
  assert.ok(tailNode && olderHost);
  draw();
  assert.equal(entry.tailEl, tailNode, "an unchanged tail keeps its node");
  assert.equal(state.olderHost, olderHost, "an unchanged Load older row keeps its node");
});
