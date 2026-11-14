"use strict";
// Relations between tasks as a graph (Orbit Collab 0.1.0-dev.5): the edges Board's whiteboard draws, the checks a new
// edge must pass before it is written, the edges that already lie on a cycle, and an automatic layered layout. Pure:
// records in, plain values out; nothing here reads the vault, imports Obsidian or translates.
//
// Edges: `parent` runs from a parent to its subtask (the subtask stores `parentId`), `blocks` from a prerequisite to the
// task that waits for it (the waiting task stores `blockedBy`), `related` between two tasks (stored once, on either side,
// in `related`; `relatedIds` on a record is the union of both directions). The checks apply to the edge being added,
// never to the whole graph: the previous build and merges of two valid edits can already hold cycles, so every walk
// carries a visited set and every function tolerates them.

const MENTIONS = ["mention", "request"];
// Refusal reasons; Board shows them through its translation catalog.
const REASONS = Object.freeze({
  self: "A task cannot be related to itself.",
  missing: "Task unavailable.",
  conflicted: "This task has unresolved conflicts. Resolve them first.",
  notTask: "Only formal tasks can be related.",
  inline: "This to-do takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.",
  cycle: "This would close a cycle of subtasks and prerequisites.",
  family: "A task cannot wait for its own parent or subtask.",
});

const conflicted = record => Object.keys(record?.conflicts || {}).length > 0;
const formal = record => Boolean(record?.values) && !MENTIONS.includes(record.nativeKind);
// An inline to-do takes its parent from the note; a task patch cannot set it.
const inline = record => Boolean(record?.source && !record.source.managed && !record.source.documentTask && !record.source.personal);
const list = value => Array.isArray(value) ? value.filter(id => typeof id === "string" && id) : [];

function byId(records) {
  const map = new Map();
  for (const record of records || []) if (record?.id && formal(record)) map.set(record.id, record);
  return map;
}
// What a task depends on: its parent and its prerequisites (the graph whose cycles the checks refuse).
function dependsOn(map, id) {
  const value = map.get(id)?.values || {};
  return [value.parentId, ...list(value.blockedBy)].filter(other => other && other !== id && map.has(other));
}
// Whether `goal` is reachable from `start` through `next(id)`.
function reaches(next, start, goal) {
  const seen = new Set([start]), pending = [start];
  while (pending.length) {
    const id = pending.pop();
    for (const other of next(id)) {
      if (other === goal) return true;
      if (!seen.has(other)) { seen.add(other); pending.push(other); }
    }
  }
  return false;
}
// A task's ancestors through parentId, nearest first.
function ancestors(map, id) {
  const found = [], seen = new Set([id]);
  for (let parent = map.get(id)?.values?.parentId; parent && map.has(parent) && !seen.has(parent); parent = map.get(parent).values.parentId) {
    seen.add(parent); found.push(parent);
  }
  return found;
}
// A task's subtasks at any depth.
function descendants(map, id) {
  const children = new Map();
  for (const record of map.values()) {
    const parent = record.values.parentId;
    if (parent && parent !== record.id) { if (!children.has(parent)) children.set(parent, []); children.get(parent).push(record.id); }
  }
  const found = new Set(), pending = [id];
  while (pending.length) for (const child of children.get(pending.pop()) || []) if (child !== id && !found.has(child)) { found.add(child); pending.push(child); }
  return found;
}
// The tasks a record is related to, both directions.
function relatedOf(record) {
  return [...new Set([...list(record?.values?.related), ...list(record?.relatedIds)])].filter(id => id !== record?.id);
}

// Every edge between the given records: { kind, from, to, key }. A related pair is listed once.
function edgesOf(records) {
  const map = byId(records), edges = [], seen = new Set();
  const add = (kind, from, to) => {
    if (!from || !to || from === to || !map.has(from) || !map.has(to)) return;
    const key = kind === "related" ? `related:${[from, to].sort().join(":")}` : `${kind}:${from}:${to}`;
    if (seen.has(key)) return;
    seen.add(key); edges.push({ kind, from, to, key });
  };
  for (const record of map.values()) {
    add("parent", record.values.parentId, record.id);
    for (const blocker of list(record.values.blockedBy)) add("blocks", blocker, record.id);
    for (const other of list(record.values.related)) add("related", record.id, other);
  }
  // Edges stored on a task that is not among the records still show from the side that is.
  for (const record of map.values()) for (const other of list(record.relatedIds)) add("related", other, record.id);
  return edges;
}

// Why the edge `kind` from `from` to `to` cannot be added, or "" when it can: `parent` makes `to` a subtask of `from`,
// `blocks` makes `to` wait for `from`, `related` relates the two. Permissions are the caller's (they need the actor).
function refusal(records, kind, from, to) {
  const map = byId(records), source = map.get(from), target = map.get(to);
  if (from === to) return REASONS.self;
  if (!source || !target) return (records || []).some(record => [from, to].includes(record?.id) && !formal(record)) ? REASONS.notTask : REASONS.missing;
  if (conflicted(source) || conflicted(target)) return REASONS.conflicted;
  if (kind === "related") return "";
  if (kind === "parent") {
    if (target.values.parentId === from) return "";
    if (inline(target)) return REASONS.inline;
    // The subtask then depends on the parent: a path back from the parent to the subtask closes a cycle.
    if (reaches(id => dependsOn(map, id), from, to)) return REASONS.cycle;
    const above = new Set([from, ...ancestors(map, from)]), below = new Set([to, ...descendants(map, to)]);
    for (const id of [...above, ...below]) {
      const own = above.has(id) ? below : above;
      if (list(map.get(id)?.values?.blockedBy).some(other => own.has(other))) return REASONS.family;
    }
    return "";
  }
  if (kind === "blocks") {
    if (list(target.values.blockedBy).includes(from)) return "";
    if (inline(target)) return REASONS.inline;
    if (ancestors(map, to).includes(from) || ancestors(map, from).includes(to)) return REASONS.family;
    if (reaches(id => dependsOn(map, id), from, to)) return REASONS.cycle;
    return "";
  }
  return REASONS.missing;
}

// The keys of parent and blocks edges that lie on a cycle (strongly connected components of the dependency graph,
// found without recursion), for drawing them as an error.
function cycleKeys(records) {
  const map = byId(records), index = new Map(), low = new Map(), onStack = new Set(), stack = [], component = new Map();
  let counter = 0, group = 0;
  for (const root of map.keys()) {
    if (index.has(root)) continue;
    const work = [[root, 0]];
    index.set(root, counter); low.set(root, counter); counter++; stack.push(root); onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1], [id] = frame, next = dependsOn(map, id);
      if (frame[1] < next.length) {
        const other = next[frame[1]++];
        if (!index.has(other)) { index.set(other, counter); low.set(other, counter); counter++; stack.push(other); onStack.add(other); work.push([other, 0]); }
        else if (onStack.has(other)) low.set(id, Math.min(low.get(id), index.get(other)));
        continue;
      }
      work.pop();
      if (work.length) { const parent = work[work.length - 1][0]; low.set(parent, Math.min(low.get(parent), low.get(id))); }
      if (low.get(id) === index.get(id)) {
        let member;
        do { member = stack.pop(); onStack.delete(member); component.set(member, group); } while (member !== id);
        group++;
      }
    }
  }
  const keys = new Set(), size = new Map();
  for (const value of component.values()) size.set(value, (size.get(value) || 0) + 1);
  for (const edge of edgesOf(records)) {
    if (edge.kind === "related") continue;
    const a = component.get(edge.from), b = component.get(edge.to);
    if (a !== undefined && a === b && size.get(a) > 1) keys.add(edge.key);
  }
  return keys;
}

// Automatic positions for tasks that have none: columns by depth (roots on the left; a subtask or a waiting task one
// column right of its parent and its prerequisites), rows in the given order within a column. A cycle is cut at the
// edge that would revisit a task. `ids` is the order of the visible tasks; returns Map id → { x, y }.
function layered(records, ids, { width = 240, height = 96, gapX = 80, gapY = 24, grid = 8, heights = null } = {}) {
  const map = byId(records), shown = new Set(ids), depth = new Map(), visiting = new Set();
  const before = id => dependsOn(map, id).filter(other => shown.has(other));
  const hasDirected = new Set();
  for (const id of ids) {
    for (const other of before(id)) { hasDirected.add(id); hasDirected.add(other); }
  }
  for (const start of ids) {
    if (depth.has(start)) continue;
    const work = [[start, 0]];
    visiting.add(start);
    while (work.length) {
      const frame = work[work.length - 1], [id] = frame, preds = before(id);
      if (frame[1] < preds.length) {
        const other = preds[frame[1]++];
        if (!depth.has(other) && !visiting.has(other)) { visiting.add(other); work.push([other, 0]); }
        continue;
      }
      work.pop(); visiting.delete(id);
      depth.set(id, Math.max(0, ...preds.filter(other => depth.has(other)).map(other => depth.get(other) + 1)));
    }
  }
  // Spread pure `related`-only components (no parent/blocks edges among `ids`) across columns by BFS depth so they do
  // not all pile up at x = 0.
  const relatedVisited = new Set();
  for (const start of ids) {
    if (hasDirected.has(start) || relatedVisited.has(start)) continue;
    const neighbors = relatedOf(map.get(start)).filter(other => shown.has(other) && !hasDirected.has(other));
    if (!neighbors.length) continue;
    relatedVisited.add(start);
    const queue = [start];
    while (queue.length) {
      const id = queue.shift(), nextDepth = (depth.get(id) || 0) + 1;
      for (const other of relatedOf(map.get(id)).filter(peer => shown.has(peer) && !hasDirected.has(peer) && !relatedVisited.has(peer))) {
        relatedVisited.add(other);
        depth.set(other, nextDepth);
        queue.push(other);
      }
    }
  }
  const heightOf = id => {
    const h = typeof heights === "function" ? heights(id) : heights instanceof Map ? heights.get(id) : heights?.[id];
    return Number.isFinite(h) && h > 0 ? h : height;
  };
  const colY = new Map(), positions = new Map(), snap = value => Math.round(value / grid) * grid;
  for (const id of ids) {
    const column = depth.get(id) || 0, y = snap(colY.get(column) || 0);
    positions.set(id, { x: snap(column * (width + gapX)), y });
    colY.set(column, y + heightOf(id) + gapY);
  }
  return positions;
}

module.exports = { REASONS, edgesOf, refusal, cycleKeys, layered, relatedOf, ancestors: (records, id) => ancestors(byId(records), id), descendants: (records, id) => descendants(byId(records), id) };
