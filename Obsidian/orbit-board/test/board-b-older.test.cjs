"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { ticks } = require("./helpers/board-b-dom.cjs");

const LOAD_DEADLINE_MS = 15000;

async function decisionsFixture(t, { cold = 1, thaw } = {}) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.identityApi.refresh ||= async () => {};
  const calls = { thaw: 0, specs: [] };
  let count = cold;
  f.setCold = next => { count = next; };
  f.identityApi.coldTopics = spec => ({ topics: Array.from({ length: spec?.kind === "decision" || spec?.kind === "thread" ? count : 0 }, (_, index) => ({ kind: spec.kind, id: `${spec.kind}-old-${index}`, taskId: "", records: [["comment", "c"]] })) });
  f.identityApi.thaw = spec => { calls.thaw += 1; calls.specs.push(spec); return thaw(calls.thaw, spec); };
  f.state.decisions = [f.makeRecord("decision", "d1", { title: "Pick a name", status: "closed", owner: "alice", options: [{ id: "a", label: "A" }], outcome: "a" })];
  f.bumpRevision();
  return { f, calls };
}

const olderRow = f => f.view.board.querySelector(".orbit-board-older");
const pressed = node => node.getAttribute("aria-disabled") === "true" || node.classList.contains("is-pressed");
const busyMarks = node => ["aria-busy"].filter(name => node.getAttribute(name) === "true").concat(["is-loading", "is-busy"].filter(name => node.classList.contains(name)));

for (const [tab, name] of [["decisions", "decisions"], ["posts", "discussions"]]) {
  test(`The older ${name} row ends its busy state when loading the packed items fails`, async t => {
    const { f, calls } = await decisionsFixture(t, { thaw: async () => { throw new Error("The pack could not be read."); } });
    f.view.selectTab(tab, "");
    const row = olderRow(f);
    assert.ok(row, "the row shows");
    row.click();
    await ticks();
    assert.ok(calls.thaw >= 1);
    const now = olderRow(f);
    assert.deepEqual(busyMarks(now), []);
    assert.equal(pressed(now), false);
    assert.doesNotMatch(now.textContent, /Loading/);
    assert.match(f.view.statusText.textContent, /could not be read|could not be completed/i);
  });
}

test("A busy older row stays busy across a redraw that replaces it, and the copy on screen ends with the load", async t => {
  let release = null;
  const { f } = await decisionsFixture(t, { thaw: () => new Promise(resolve => { release = resolve; }) });
  f.view.selectTab("decisions", "");
  const first = olderRow(f);
  first.click();
  assert.equal(pressed(first), true, "the pressed row refuses a second press at once");
  f.setCold(2);
  f.bumpRevision();
  const second = olderRow(f);
  assert.equal(pressed(second), true, "a row drawn while the load runs shows it");
  f.setCold(0);
  release();
  await ticks();
  for (const node of [first, second]) assert.equal(pressed(node), false);
});

test("An older row whose load never answers is released at the deadline and can be pressed again", async t => {
  const { f, calls } = await decisionsFixture(t, { thaw: () => new Promise(() => {}) });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  f.view.selectTab("decisions", "");
  olderRow(f).click();
  olderRow(f).click();
  assert.equal(calls.thaw, 1, "a second press while loading does nothing");
  t.mock.timers.tick(LOAD_DEADLINE_MS);
  await ticks();
  const row = olderRow(f);
  assert.equal(pressed(row), false);
  row.click();
  assert.equal(calls.thaw, 2);
});

test("A linked decision that never loads turns into an error with Retry at the deadline", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  let thaws = 0;
  f.identityApi.isCold = (kind, id) => kind === "decision" && id === "d-cold";
  f.identityApi.thaw = () => { thaws += 1; return new Promise(() => {}); };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const modal = new f.decisionsModule.DecisionSummaryModal(f.plugin, "d-cold");
  modal.open();
  assert.match(modal.banner.textContent, /Loading decision/);
  t.mock.timers.tick(LOAD_DEADLINE_MS);
  await ticks();
  modal.update();
  assert.match(modal.banner.textContent, /Could not load this decision/);
  const retry = modal.footerStart.querySelectorAll("button").find(node => /Retry/.test(node.textContent));
  assert.ok(retry, "Retry shows");
  retry.click();
  modal.update();
  assert.equal(thaws, 2);
  modal.close();
});

test("A packed decision opened by its ID warms through the journal's batch instead of a second thaw", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const calls = { thaw: 0, warming: [], get: [] };
  let release = null;
  const batch = new Promise(resolve => { release = resolve; });
  const originalGet = f.identityApi.get;
  f.identityApi.isCold = (kind, id) => kind === "decision" && id === "d-cold";
  f.identityApi.thaw = async () => { calls.thaw += 1; };
  f.identityApi.get = (kind, id) => { calls.get.push(`${kind}/${id}`); return originalGet(kind, id); };
  f.identityApi.warming = keys => { calls.warming.push(...keys); return batch; };
  const modal = new f.decisionsModule.DecisionSummaryModal(f.plugin, "d-cold");
  modal.open();
  assert.deepEqual(calls.warming, ["decision/d-cold"]);
  assert.ok(calls.get.includes("decision/d-cold"), "the get() miss queues the key");
  assert.equal(calls.thaw, 0);
  f.state.decisions.push(f.makeRecord("decision", "d-cold", { title: "Settled long ago", status: "closed", owner: "alice", options: [] }));
  release();
  await ticks();
  f.bumpRevision();
  modal.update();
  assert.match(modal.heading.textContent, /Settled long ago/);
  modal.close();
});

test("A failed load of a packed record is kept until Retry: drawing again does not read the pack again", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  let thaws = 0;
  f.identityApi.isCold = (kind, id) => kind === "decision" && id === "d-cold";
  f.identityApi.thaw = async () => { thaws += 1; throw new Error("The pack could not be read."); };
  const { coldRecord } = f.decisionsModule;
  for (let i = 0; i < 4; i += 1) { coldRecord(f.plugin, "decision", "d-cold"); await ticks(1); }
  assert.equal(thaws, 1);
  assert.match(coldRecord(f.plugin, "decision", "d-cold").error, /could not be read/i);
});

test("Opening a linked decision explicitly tries a failed load again", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  let thaws = 0;
  f.identityApi.isCold = (kind, id) => kind === "decision" && id === "d-cold";
  f.identityApi.thaw = async () => { thaws += 1; if (thaws === 1) throw new Error("The pack could not be read."); };
  const { coldRecord, warmRecord } = f.decisionsModule;
  await coldRecord(f.plugin, "decision", "d-cold").promise.catch(() => {});
  await warmRecord(f.plugin, "decision", "d-cold");
  assert.equal(thaws, 2);
});

test("Cold-record state belongs to one Identity: a reloaded Identity starts its own loads", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const { coldRecord } = f.decisionsModule;
  const first = f.identityApi;
  first.isCold = () => true;
  first.thaw = async () => { throw new Error("The pack could not be read."); };
  await coldRecord(f.plugin, "decision", "d-cold").promise.catch(() => {});
  let thaws = 0;
  const second = { ...first, isCold: () => true, thaw: async () => { thaws += 1; } };
  f.app.plugins.plugins["orbit-identity"].api = second;
  const state = coldRecord(f.plugin, "decision", "d-cold");
  assert.equal(state.error, "");
  assert.equal(thaws, 1);
});
