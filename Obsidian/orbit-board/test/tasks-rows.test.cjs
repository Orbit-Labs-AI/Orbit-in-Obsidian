"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture, fire } = require("./helpers/board-test-env.cjs");

async function rowsFixture(t) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  return { f, rows: f.rowsModule, list: f.view.contentEl.appendChild(f.doc.createElement("div")) };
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
  const { rows, list } = await rowsFixture(t);
  const row = rows.itemRow(list, { className: "orbit-board-mention  is-nested\tis-open " });
  for (const name of ["orbit-board-mention", "is-nested", "is-open"]) assert.ok(row.classList.contains(name), name);
});

test("Arrow keys in a panel's rows move focus without reading layout", async t => {
  const { f, rows, list } = await rowsFixture(t);
  const first = rows.itemRow(list, { onOpen: () => {} }), second = rows.itemRow(list, { onOpen: () => {} });
  first.focus();
  const { layoutReads } = f.dom.counts;
  fire(first, "keydown", { key: "ArrowDown" });
  assert.ok(f.doc.activeElement === second);
  assert.equal(f.dom.counts.layoutReads, layoutReads);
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
  assert.ok(entry.tailEl === tailNode, "an unchanged tail keeps its node");
  assert.ok(state.olderHost === olderHost, "an unchanged Load older row keeps its node");
});
