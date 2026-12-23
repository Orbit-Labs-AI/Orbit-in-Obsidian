"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { openPane } = require("./helpers/note-pane.cjs");
const { page } = require("./helpers/page-host.cjs");

const path = "Notes/Plan.md";
const original = page({ Author: ["alice"], Owner: "alice" }, "Plan");

async function editors(t, initial = original) {
  const h = await openPane(t, { path, disk: initial });
  const { one, clock } = h, two = await h.open();
  async function mirrored(text, event = "input", source = one) {
    source.change(text, event);
    h.disk.outside.write(path, text);
    await clock.advance(15);
    (source === one ? two : one).change(text);
    for (const pane of [one, two]) Object.assign(pane.view, { dirty: false, lastSavedData: text });
  }
  return { ...h, two, mirrored };
}

test("typing in either of two panes credits one contribution and undo in the other restores the original properties", async t => {
  const { one, two, mirrored, clock, load } = await editors(t);
  const changed = original.replace("Plan", "Plan A");
  await mirrored(changed);
  await mirrored(changed.replace("Plan A", "Plan AB"), "input", two);
  await clock.advance(1500);
  const front = load("orbit-core/collab/properties.js").parse(one.getValue()).frontmatter;
  assert.deepEqual(front.Author, ["alice", "bob"]);
  assert.notEqual(front.updated, "2026-12-01");
  two.change(one.getValue(), "set", 0);
  await mirrored(one.getValue().replace("Plan AB", "Plan"), "undo", two);
  await clock.advance(1500);
  assert.equal(one.getValue(), original);
});

test("undo near the top of a short note takes the whole added property block back, outside the editor filter", async t => {
  const { one, mirrored, clock, disk, writes } = await editors(t, "Plan\n");
  await mirrored("Plan A\n");
  await clock.advance(1500);
  assert.match(one.getValue(), /^---/);
  await mirrored(one.getValue().replace("Plan A", "Plan"), "undo");
  await clock.advance(1500);
  assert.equal(one.getValue(), "Plan\n");
  assert.equal(disk.text(path), "Plan\n");
  assert.deepEqual(writes(), [path, path]);
});

test("a pane behind a pull never adds properties to either version", async t => {
  const { one, mirrored, clock, disk, writes, issues } = await editors(t, "Plan\n");
  clock.setTimeout(() => disk.outside.write(path, "Plan from Git\n"), 1500);
  await mirrored("Plan A\n");
  await clock.advance(1500);
  assert.equal(one.getValue(), "Plan A\n");
  assert.equal(disk.text(path), "Plan from Git\n");
  assert.deepEqual(writes(), []);
  assert.match(issues.contributors, /changed/);
});

test("a pull between saving the edit and the property write cannot receive the member's name", async t => {
  const { app, mirrored, clock, disk, writes, issues } = await editors(t, "Plan\n");
  const process = app.vault.process.bind(app.vault);
  app.vault.process = (file, change) => {
    disk.outside.write(path, "Plan from Git\n");
    return process(file, change);
  };
  await mirrored("Plan A\n");
  await clock.advance(1500);
  assert.equal(disk.text(path), "Plan from Git\n");
  assert.deepEqual(writes(), []);
  assert.match(issues.contributors, /changed/);
});

test("a property refresh keeps the episode but a pulled body in both panes ends it", async t => {
  const { extension, one, two, file, mirrored } = await editors(t);
  const changed = original.replace("Plan", "Plan B");
  await mirrored(changed);
  const refreshed = changed.replace("Owner: alice", "Owner: carol");
  for (const pane of [one, two]) pane.change(refreshed, "set", 4);
  assert.equal(extension.attribution.episodes.get(file)?.ended, false);
  for (const pane of [two, one]) pane.change(refreshed.replace("Plan B", "Plan from Git"), "set", 0);
  assert.equal(extension.attribution.episodes.get(file)?.ended, true);
});

test("typing that Obsidian has not saved yet reaches the file together with its author", async t => {
  const h = await openPane(t, { path, disk: "Plan\n" });
  h.type("A");
  await h.clock.advance(1499);
  assert.equal(h.disk.text(path), "Plan\n");
  await h.clock.advance(1);
  assert.deepEqual(h.properties(path).Author, ["bob"]);
  assert.match(h.disk.text(path), /Plan\nA$/);
});

test("text typed before an account switch is never credited to the new account", async t => {
  const { state, mirrored, clock, disk, writes } = await editors(t, "Plan\n");
  await mirrored("Plan A\n");
  state.actor = "carol";
  await clock.advance(1500);
  assert.equal(disk.text(path), "Plan A\n");
  assert.deepEqual(writes(), []);
});

test("one undo after Orbit has added the member takes back what the member typed, and then the member's name goes too", async t => {
  const h = await openPane(t, { path, disk: original });
  h.type("typed by bob");
  await h.clock.advance(3000);
  assert.deepEqual(h.properties(path).Author, ["alice", "bob"]);
  h.undo();
  assert.equal(h.text(), h.disk.text(path).replace("typed by bob", ""), "the text goes, the properties stay");
  await h.clock.advance(3000);
  assert.deepEqual([h.disk.text(path), h.text()], [original, original]);
});

test("typing in a page whose closing dashes have a blank behind them credits the member in the properties that are there, not in a second block above them", async t => {
  const h = await openPane(t, { path, disk: original.replace("\n---\n\nPlan", "\n--- \n\nPlan") });
  h.type("typed by bob");
  await h.clock.advance(1600);
  assert.deepEqual(h.issues, {});
  const { Author, Owner, updated } = h.properties(path), text = h.disk.text(path);
  assert.deepEqual([Author, Owner, updated, text.match(/^---/gm).length], [["alice", "bob"], "alice", "2026-12-10", 2]);
  assert.ok(text.endsWith("---\n\nPlan\ntyped by bob"), JSON.stringify(text));
});

for (const [name, disk, eol] of [["a byte order mark", "\uFEFFPlan\n", "\n"], ["a byte order mark and CRLF line ends", "\uFEFFPlan\r\n计划\r\n", "\r\n"]]) {
  test(`a note without properties that another program wrote with ${name} gets its author, and the mark does not end up inside it`, async t => {
    const h = await openPane(t, { path, disk });
    h.type("typed by bob");
    await h.clock.advance(1600);
    assert.deepEqual(h.issues, {});
    const { Author, updated } = h.properties(path), text = h.disk.text(path);
    assert.deepEqual([Author, updated, text.includes("\uFEFF")], [["bob"], "2026-12-10", false]);
    assert.ok(text.endsWith(`---${eol}${disk.slice(1)}typed by bob`), JSON.stringify(text));
    h.undo();
    await h.clock.advance(1600);
    assert.equal(h.text(), disk.slice(1).replace(/\r/g, ""));
    if (eol === "\n") assert.equal(h.disk.text(path), disk, "byte for byte, as Obsidian keeps no CRLF without Orbit Sync");
  });
}
