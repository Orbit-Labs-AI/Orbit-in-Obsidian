import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

class TFile {}
class TFolder {}

const history = loadOrbitModule("split-explorer/history.js", { obsidian: { TFile, TFolder, moment: { locale: () => "en" } } });
const { compareEntries, entriesNewerThan, insertSortedEntry, namedPaths, namesPath, parentIdsOf, sortEntries } = history;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const DEVICES = ["aaaaaa", "bbbbbb", "cccccc"];
const DEVICE_SKEW_MS = Object.freeze({ aaaaaa: 0, bbbbbb: -300000, cccccc: 180000 });
const HISTORY_START_MS = Date.UTC(2026, 10, 1, 9, 0);
const ENTRY_SPACING_MS = 1001;

function entryAt(index, { device, clock, refs = [], extra = {} }) {
  const time = new Date(HISTORY_START_MS + DEVICE_SKEW_MS[device] + index * ENTRY_SPACING_MS).toISOString();
  return { v: 1, id: `${index.toString(36)}-${device}-0`, time, sequence: index, clock, ...(refs.length ? { refs } : {}), device, type: "rules", changes: [], ...extra };
}

function randomHistory(random, count) {
  const entries = [];
  const clocks = new Map(DEVICES.map(device => [device, 0]));
  for (let index = 0; index < count; index++) {
    const device = DEVICES[Math.floor(random() * DEVICES.length)];
    clocks.set(device, clocks.get(device) + 1);
    const refs = [];
    for (let pick = 0; pick < 2 && entries.length; pick++) {
      if (random() < 0.6) refs.push(entries[Math.floor(random() * entries.length)].id);
    }
    const extra = entries.length && random() < 0.1 ? { undoes: entries[Math.floor(random() * entries.length)].id } : {};
    entries.push(entryAt(index, { device, clock: clocks.get(device), refs, extra }));
  }
  return entries;
}

function previousSort(entries) {
  const byId = new Map();
  for (const entry of entries) if (entry?.id) byId.set(entry.id, entry);
  if (byId.size <= 1) return [...byId.values()];
  let hasEdges = false;
  const parents = new Map();
  const childCount = new Map();
  for (const id of byId.keys()) childCount.set(id, 0);
  for (const entry of byId.values()) {
    const list = [];
    const seen = new Set();
    for (const ref of parentIdsOf(entry)) {
      if (byId.has(ref) && !seen.has(ref)) {
        seen.add(ref);
        list.push(ref);
        childCount.set(ref, childCount.get(ref) + 1);
        hasEdges = true;
      }
    }
    parents.set(entry.id, list);
  }
  if (!hasEdges) return [...byId.values()].sort((a, b) => compareEntries(b, a));
  const tips = [];
  for (const [id, count] of childCount) if (count === 0) tips.push(byId.get(id));
  const out = [];
  const emitted = new Set();
  tips.sort(compareEntries);
  while (tips.length) {
    const top = tips.pop();
    if (emitted.has(top.id)) continue;
    emitted.add(top.id);
    out.push(top);
    let added = false;
    for (const id of parents.get(top.id) ?? []) {
      const next = childCount.get(id) - 1;
      childCount.set(id, next);
      if (next === 0 && !emitted.has(id)) {
        tips.push(byId.get(id));
        added = true;
      }
    }
    if (added) tips.sort(compareEntries);
  }
  if (out.length < byId.size) out.push(...[...byId.values()].filter(entry => !emitted.has(entry.id)).sort((a, b) => compareEntries(b, a)));
  return out;
}

function countingTimes(entries) {
  const counter = { reads: 0 };
  const counted = entries.map(entry => {
    const copy = { ...entry };
    const time = copy.time;
    Object.defineProperty(copy, "time", { enumerable: true, get: () => { counter.reads++; return time; } });
    return copy;
  });
  return { counted, counter };
}

describe("split-explorer history order", () => {
  it("history order follows causal edges first, then time, the same as before for random histories", () => {
    const random = seededRandom(20261122);
    for (let round = 0; round < 40; round++) {
      const entries = randomHistory(random, 5 + Math.floor(random() * 120));
      const shuffled = [...entries].sort(() => random() - 0.5);
      assert.deepEqual(sortEntries(shuffled).map(entry => entry.id), previousSort(shuffled).map(entry => entry.id), `round ${round}`);
    }
  });

  it("a reference cycle still emits every entry once", () => {
    const a = entryAt(1, { device: "aaaaaa", clock: 1, refs: ["3-aaaaaa-0"] });
    const b = entryAt(2, { device: "aaaaaa", clock: 2, refs: [a.id] });
    const c = entryAt(3, { device: "aaaaaa", clock: 3, refs: [b.id] });
    const loose = entryAt(4, { device: "bbbbbb", clock: 1, refs: [c.id] });
    const sorted = sortEntries([a, b, c, loose, { ...b }]);
    assert.equal(sorted.length, 4);
    assert.deepEqual(new Set(sorted.map(entry => entry.id)), new Set([a.id, b.id, c.id, loose.id]));
    assert.equal(sorted[0].id, loose.id);
  });

  it("sorting a history with many concurrent branches takes a number of comparisons that grows like n log n", () => {
    const entries = [];
    const branches = 200;
    const depth = 10;
    for (let branch = 0; branch < branches; branch++) {
      let previous = null;
      for (let step = 0; step < depth; step++) {
        const index = branch * depth + step;
        const entry = entryAt(index, { device: DEVICES[branch % DEVICES.length], clock: index + 1, refs: previous ? [previous.id] : [] });
        entries.push(entry);
        previous = entry;
      }
    }
    const { counted, counter } = countingTimes(entries);
    const sorted = sortEntries(counted);
    assert.equal(sorted.length, branches * depth);
    const n = branches * depth;
    assert.ok(counter.reads < n * Math.log2(n) * 8, `${counter.reads} time reads for ${n} entries`);
  });

  it("entriesNewerThan reuses a history that sortEntries or insertSortedEntry returned instead of sorting it again", () => {
    const entries = randomHistory(seededRandom(7), 300);
    const { counted, counter } = countingTimes(entries);
    const sorted = sortEntries(counted);
    const target = sorted[150];
    counter.reads = 0;
    const newer = entriesNewerThan(sorted, target);
    assert.equal(counter.reads, 0);
    assert.deepEqual(newer.map(entry => entry.id), sorted.slice(0, 150).map(entry => entry.id));
    const head = entryAt(1000, { device: "aaaaaa", clock: 999, refs: [sorted[0].id] });
    const grown = insertSortedEntry(sorted, head);
    counter.reads = 0;
    assert.deepEqual(entriesNewerThan(grown, target).map(entry => entry.id), [head.id, ...sorted.slice(0, 150).map(entry => entry.id)]);
    assert.equal(counter.reads, 0);
    const copy = [...sorted];
    counter.reads = 0;
    assert.deepEqual(entriesNewerThan(copy, target).map(entry => entry.id), newer.map(entry => entry.id));
    assert.ok(counter.reads > 0, "a list this module did not sort is sorted first");
  });
});

describe("split-explorer recorded paths", () => {
  it("namesPath answers whether a path or a path below it was recorded without walking every recorded path", () => {
    const names = namedPaths([
      { type: "move", items: [{ path: "Projects/Plan/Spec.md" }], changes: [{ kind: "path", from: "Old/Draft.md", to: "Archive/Old/Draft.md" }] },
      { type: "snapshot", state: { properties: { "Notes/Week.md": { key: "workspace", value: "agent" }, "Gone.md": null } } },
    ]);
    namedPaths([{ type: "rename", from: "Inbox/Idea.md", to: "Ideas/Idea.md" }], names);
    let walks = 0;
    const iterate = names[Symbol.iterator].bind(names);
    names[Symbol.iterator] = () => { walks++; return iterate(); };
    names.forEach = () => { walks++; };
    const answers = ["projects", "Projects/plan", "Projects/Plan/Spec.md", "Archive", "archive/old/draft.md", "Notes", "Ideas", "Inbox",
      "Gone.md", "Project", "Projects/Plan/Spec", "Other"].map(path => namesPath(names, path));
    assert.deepEqual(answers, [true, true, true, true, true, true, true, true, false, false, false, false]);
    assert.equal(walks, 0);
  });
});
