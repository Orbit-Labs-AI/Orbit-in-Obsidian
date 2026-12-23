import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { reviewRoots } = createRequire(import.meta.url)("../collab/history-paths.js");

test("a review groups threads by their root's current page and looks up each stored path once", () => {
  const p = "Notes/New.md", old = "Notes/Old.md", calls = [];
  const api = { moves: { resolve(path) { calls.push(path); return path === old ? p : path; } } };
  const root = (id, path) => ({ id, values: { documentId: id, anchor: { path } } });
  const records = [root("first", old), root("second", old), root("other", "Other.md"), { id: "reply", values: { documentId: "first" } }];
  assert.deepEqual([...reviewRoots(api, records, p).keys()], ["first", "second"]);
  assert.deepEqual(calls, [old, "Other.md"]);
  assert.deepEqual([...reviewRoots(null, records, old).keys()], ["first", "second"]);
});

test("a review leaves out the threads of the page that had its name before", () => {
  const plan = "Notes/Plan.md", aside = "Notes/Last year's plan.md", at = hour => `2026-12-20T0${hour}:00:00.000Z`, moved = Date.parse(at(2));
  const root = (id, hour) => ({ id, values: { documentId: id, anchor: { path: plan } }, history: [{ at: at(hour), patch: { anchor: { path: plan } } }] });
  const api = { moves: { resolve: path => path }, documentLifecycle: { status: (path, { since }) => (since < moved ? { state: "moved", path: aside } : { state: "live", path }) } }, records = [root("before", 1), root("after", 3)];
  assert.deepEqual([plan, aside].map(page => [...reviewRoots(api, records, page).keys()]), [["after"], ["before"]]);
});
