"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { notePolicy } = require("../src/access-guard");

const block = (...lines) => `---\n${lines.join("\n")}\n---\n\nText\n`;
const HERS = ["Author: [alice]", "Owner: alice"];
const facts = text => { const read = notePolicy(text); return read && [read.owner, read.permission, ...read.editors]; };

test("who is in charge of a page is told whatever else stands among its properties", () => {
  const others = {
    "a comment behind a value": ["tags: [plan] # for the board"], "a comment line": ["# Project", "  # and more"], "a property that appears twice": ["tags: [plan]", "tags: [plan]"],
    "a name in quotes": ['"@source": web'], "a name that YAML does not allow": ["@source: web"], "a value over several lines": ["meta:", "  Owner: bob", "  list: [1,", "    2]"],
    "a text block": ["summary: |", "  Owner: bob", "  # not a comment"], "a line longer than Orbit edits": [`detail: ${"x".repeat(5000)}`], "a link with a colon": ["related: [[Plan: B]]", "at: 12:30"],
  };
  for (const [name, lines] of Object.entries(others)) {
    assert.deepEqual([facts(block(...HERS, ...lines)), facts(block(...lines, ...HERS))], [["alice", "team"], ["alice", "team"]], name);
  }
});

test("the owner and the old permission properties are read with comments, quotes and spaces, as Obsidian reads them", () => {
  for (const line of ["Owner: alice # it's hers", "Owner : alice", "Owner:\talice", '"Owner": alice', "'Owner': \"alice\" # since May", "Owner: '@Alice'", "Owner: alice\nOwner: alice"]) {
    assert.deepEqual(facts(block("Author: [bob]", line)), ["alice", "team"], line);
  }
  assert.deepEqual(facts(block("Owner: alice", "orbit_permission: participants # for now", "orbit_editors: # two of us", "  - bob # until Friday", "  # and", "  - 'carol'")), ["alice", "participants", "bob", "carol"]);
  assert.deepEqual(facts(block("orbit_author: alice # wrote it")), ["alice", "team"]);
  for (const above of ["", "# an older page\n"]) assert.deepEqual(facts(`---\n${above}{ "custom": { "Owner": "bob" }, "orbit_author": "alice",\n  "orbit_permission": "owner" }\n---\nText\n`), ["alice", "owner"], above);
  for (const lines of [["Author: [alice]"], ["Author: *all", "orbit_author: alice"], ["Owner: # nobody yet"], ["Owner: 王小明"]]) assert.deepEqual(facts(block(...lines)), ["", "team"], lines.join());
});

test("an owner whom the properties name in two ways or through YAML of its own is not guessed, and what restricts the page still does", () => {
  for (const lines of [["Owner: alice", "Owner: bob"], ["login: &name alice", "Owner: *name"], ["Owner:", "  alice"], ["Owner: [alice"], ["orbit_author: !!str alice"], [`Owner: ${"a".repeat(5000)}`]]) {
    assert.deepEqual(facts(block(...lines, "orbit_permission: participants", "orbit_editors: [carol]")), [null, "participants", "carol"], lines.join());
  }
  assert.deepEqual(facts(block("Owner: alice", "orbit_permission: team", "orbit_permission: owner", "orbit_editors: *all")), ["alice", "owner"]);
});

test("properties whose lines cannot be told apart, or that never end, answer nothing", () => {
  for (const lines of [["? Owner", ": alice"], ["  Owner: alice"], ["&here Owner: alice"], ["!!str Owner: alice"], ["Owner alice"], ["{Owner: alice}"], ["- Owner: alice"], ["Owner: alice", ...Array.from({ length: 2000 }, (_, i) => `k${i}: 1`)]]) {
    assert.equal(notePolicy(block(...lines)), null, lines[0]);
  }
  assert.equal(notePolicy("---\nOwner: alice\n\nText\n"), null);
  const none = {};
  assert.ok(notePolicy("Text\n", none) === none && notePolicy("", none) === none && notePolicy(null, none) === null);
});

test("a property line of a million characters is answered at once", () => {
  const started = process.cpuUsage(), long = "a,".repeat(500000);
  assert.deepEqual([facts(block(...HERS, `other: [${long}]`)), facts(block("Owner: alice", `orbit_editors: [${long}]`)), notePolicy(block(`k${" ".repeat(1000000)}x`))], [["alice", "team"], ["alice", "team"], null]);
  assert.ok(process.cpuUsage(started).user < 1000000);
});
