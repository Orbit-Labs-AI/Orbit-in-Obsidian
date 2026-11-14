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

function conflicted(record) {
  const c = record?.conflicts;
  if (!c) return false;
  for (const key in c) if (Object.prototype.hasOwnProperty.call(c, key)) return true;
  return false;
}
const formal = record => Boolean(record?.values) && !MENTIONS.includes(record.nativeKind);
// An inline to-do takes its parent from the note; a task patch cannot set it.
const inline = record => Boolean(record?.source && !record.source.managed && !record.source.documentTask && !record.source.personal);
const list = value => {
  if (!Array.isArray(value) || !value.length) return [];
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== "string" || !value[i]) return value.filter(id => typeof id === "string" && id);
  }
  return value;
};

function mixId(h, s) {
  if (typeof s !== "string" || !s.length) return (Math.imul(h ^ 17, 16777619)) >>> 0;
  const n = s.length;
  const sig = (n << 24) ^ s.charCodeAt(0) ^ (s.charCodeAt(n - 1) << 8) ^ (s.charCodeAt(n >> 1) << 16)
    ^ (s.charCodeAt(n >> 2) << 4) ^ (s.charCodeAt((n * 3) >> 2) << 12);
  return Math.imul(h ^ sig, 16777619) >>> 0;
}

function mixArr(h, arr) {
  if (!Array.isArray(arr) || !arr.length) return (Math.imul(h ^ 31, 16777619)) >>> 0;
  h = Math.imul(h ^ arr.length, 16777619);
  for (let i = 0; i < arr.length; i++) h = mixId(h, arr[i]);
  return h >>> 0;
}

function depStamp(records) {
  let h = (2166136261 ^ records.length) >>> 0;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!r || !r.id) { h = Math.imul(h ^ 7, 16777619) >>> 0; continue; }
    h = mixId(h, r.id);
    const v = r.values;
    const kind = r.nativeKind;
    if (!v || kind === "mention" || kind === "request") {
      h = Math.imul(h ^ 13, 16777619) >>> 0;
      continue;
    }
    if (v.parentId) h = mixId(h, v.parentId);
    const b = v.blockedBy;
    if (Array.isArray(b) && b.length) h = mixArr(h, b);
  }
  return h >>> 0;
}

function relatedStamp(map) {
  let h = (2166136261 ^ map.size) >>> 0;
  for (const record of map.values()) {
    const rel = record.values?.related;
    if (Array.isArray(rel) && rel.length) h = mixArr(mixId(h, record.id), rel);
    const relIds = record.relatedIds;
    if (Array.isArray(relIds) && relIds.length) h = mixArr(mixId(h, record.id), relIds);
  }
  return h >>> 0;
}

const graphCache = new WeakMap();

function graphOf(records) {
  if (!Array.isArray(records)) return buildGraph(records || []);
  const stamp = depStamp(records);
  const hit = graphCache.get(records);
  if (hit && hit.len === records.length && hit.stamp === stamp) return hit;
  const built = buildGraph(records);
  built.len = records.length;
  built.stamp = stamp;
  graphCache.set(records, built);
  return built;
}

function buildGraph(records) {
  const map = new Map();
  const nonFormalIds = new Set();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record?.id) continue;
    if (formal(record)) map.set(record.id, record);
    else nonFormalIds.add(record.id);
  }
  const deps = new Map();
  const reverseDeps = new Map();
  const children = new Map();
  const blockedByMap = new Map();
  for (const [id, record] of map) {
    const value = record.values || {};
    const parent = value.parentId;
    const blockers = list(value.blockedBy);
    blockedByMap.set(id, blockers);
    const d = [];
    if (parent && parent !== id && map.has(parent)) {
      d.push(parent);
      let ch = children.get(parent);
      if (!ch) { ch = []; children.set(parent, ch); }
      ch.push(id);
    }
    for (let i = 0; i < blockers.length; i++) {
      const other = blockers[i];
      if (other && other !== id && map.has(other)) d.push(other);
    }
    deps.set(id, d);
    for (let i = 0; i < d.length; i++) {
      const dep = d[i];
      let rev = reverseDeps.get(dep);
      if (!rev) { rev = []; reverseDeps.set(dep, rev); }
      rev.push(id);
    }
  }
  return {
    map,
    nonFormalIds,
    deps,
    reverseDeps,
    children,
    blockedByMap,
    ancestorsCache: new Map(),
    descendantsCache: new Map(),
    reverseReachCache: new Map(),
    edges: null,
    cycles: null,
    len: 0,
    stamp: 0,
  };
}

// A task's ancestors through parentId, nearest first.
function ancestorsFromGraph(graph, id) {
  let found = graph.ancestorsCache.get(id);
  if (found) return found;
  found = [];
  const seen = new Set([id]), map = graph.map;
  for (let parent = map.get(id)?.values?.parentId; parent && map.has(parent) && !seen.has(parent); parent = map.get(parent).values.parentId) {
    seen.add(parent);
    found.push(parent);
  }
  graph.ancestorsCache.set(id, found);
  return found;
}

// A task's subtasks at any depth.
function descendantsFromGraph(graph, id) {
  let found = graph.descendantsCache.get(id);
  if (found) return found;
  found = new Set();
  const pending = [id], children = graph.children;
  while (pending.length) {
    const kids = children.get(pending.pop());
    if (!kids) continue;
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i];
      if (child !== id && !found.has(child)) {
        found.add(child);
        pending.push(child);
      }
    }
  }
  graph.descendantsCache.set(id, found);
  return found;
}

// Set of nodes `start` from which `goal` is reachable through `dependsOn` (excluding `goal` unless on a cycle).
function nodesReachingGoal(graph, goal) {
  let seen = graph.reverseReachCache.get(goal);
  if (seen) return seen;
  seen = new Set();
  const pending = [goal], reverseDeps = graph.reverseDeps;
  while (pending.length) {
    const prevs = reverseDeps.get(pending.pop());
    if (!prevs) continue;
    for (let i = 0; i < prevs.length; i++) {
      const prev = prevs[i];
      if (!seen.has(prev)) {
        seen.add(prev);
        pending.push(prev);
      }
    }
  }
  graph.reverseReachCache.set(goal, seen);
  return seen;
}

// The tasks a record is related to, both directions.
function relatedOf(record) {
  const a = list(record?.values?.related), b = list(record?.relatedIds);
  if (!a.length && !b.length) return [];
  const self = record?.id, seen = new Set(), out = [];
  for (let i = 0; i < a.length; i++) { const id = a[i]; if (id !== self && !seen.has(id)) { seen.add(id); out.push(id); } }
  for (let i = 0; i < b.length; i++) { const id = b[i]; if (id !== self && !seen.has(id)) { seen.add(id); out.push(id); } }
  return out;
}

function computeEdges(graph) {
  const relStamp = relatedStamp(graph.map);
  if (graph.edges && graph.edgesRelStamp === relStamp) return graph.edges;
  const map = graph.map, edges = [], seen = new Set();
  const add = (kind, from, to) => {
    if (!from || !to || from === to || !map.has(from) || !map.has(to)) return;
    const key = kind === "related" ? `related:${from < to ? `${from}:${to}` : `${to}:${from}`}` : `${kind}:${from}:${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ kind, from, to, key });
  };
  for (const record of map.values()) {
    add("parent", record.values.parentId, record.id);
    const blockers = graph.blockedByMap.get(record.id) || [];
    for (let i = 0; i < blockers.length; i++) add("blocks", blockers[i], record.id);
    const rel = list(record.values.related);
    for (let i = 0; i < rel.length; i++) add("related", record.id, rel[i]);
  }
  // Edges stored on a task that is not among the records still show from the side that is.
  for (const record of map.values()) {
    const relIds = list(record.relatedIds);
    for (let i = 0; i < relIds.length; i++) add("related", relIds[i], record.id);
  }
  graph.edges = edges;
  graph.edgesRelStamp = relStamp;
  graph.cycles = null;
  return edges;
}

// Every edge between the given records: { kind, from, to, key }. A related pair is listed once.
function edgesOf(records) {
  return computeEdges(graphOf(records)).slice();
}

// Why the edge `kind` from `from` to `to` cannot be added, or "" when it can: `parent` makes `to` a subtask of `from`,
// `blocks` makes `to` wait for `from`, `related` relates the two. Permissions are the caller's (they need the actor).
function refusal(records, kind, from, to) {
  if (from === to) return REASONS.self;
  const graph = graphOf(records), map = graph.map, source = map.get(from), target = map.get(to);
  if (!source || !target) return (graph.nonFormalIds.has(from) || graph.nonFormalIds.has(to)) ? REASONS.notTask : REASONS.missing;
  if (conflicted(source) || conflicted(target)) return REASONS.conflicted;
  if (kind === "related") return "";
  if (kind === "parent") {
    if (target.values.parentId === from) return "";
    if (inline(target)) return REASONS.inline;
    // The subtask then depends on the parent: a path back from the parent to the subtask closes a cycle.
    if (nodesReachingGoal(graph, to).has(from)) return REASONS.cycle;
    const anc = ancestorsFromGraph(graph, from), desc = descendantsFromGraph(graph, to);
    const above = new Set([from, ...anc]);
    for (const id of above) {
      const bl = graph.blockedByMap.get(id);
      if (bl) for (let i = 0; i < bl.length; i++) if (bl[i] === to || desc.has(bl[i])) return REASONS.family;
    }
    const checkBelow = id => {
      const bl = graph.blockedByMap.get(id);
      if (bl) for (let i = 0; i < bl.length; i++) if (above.has(bl[i])) return true;
      return false;
    };
    if (!above.has(to) && checkBelow(to)) return REASONS.family;
    for (const id of desc) if (!above.has(id) && checkBelow(id)) return REASONS.family;
    return "";
  }
  if (kind === "blocks") {
    const targetBlockers = graph.blockedByMap.get(to) || [];
    if (targetBlockers.includes(from)) return "";
    if (inline(target)) return REASONS.inline;
    if (ancestorsFromGraph(graph, to).includes(from) || ancestorsFromGraph(graph, from).includes(to)) return REASONS.family;
    if (nodesReachingGoal(graph, to).has(from)) return REASONS.cycle;
    return "";
  }
  return REASONS.missing;
}

// The keys of parent and blocks edges that lie on a cycle (strongly connected components of the dependency graph,
// found without recursion), for drawing them as an error.
function cycleKeys(records) {
  const graph = graphOf(records);
  if (graph.cycles) return new Set(graph.cycles);
  const map = graph.map, deps = graph.deps, index = new Map(), low = new Map(), onStack = new Set(), stack = [], component = new Map();
  let counter = 0, group = 0;
  for (const root of map.keys()) {
    if (index.has(root)) continue;
    const work = [[root, 0]];
    index.set(root, counter); low.set(root, counter); counter++; stack.push(root); onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1], id = frame[0], next = deps.get(id) || [];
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
  const edges = computeEdges(graph);
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    if (edge.kind === "related") continue;
    const a = component.get(edge.from), b = component.get(edge.to);
    if (a !== undefined && a === b && size.get(a) > 1) keys.add(edge.key);
  }
  graph.cycles = keys;
  return new Set(keys);
}

// Automatic positions for tasks that have none: columns by depth (roots on the left; a subtask or a waiting task one
// column right of its parent and its prerequisites), rows in the given order within a column. A cycle is cut at the
// edge that would revisit a task. `ids` is the order of the visible tasks; returns Map id → { x, y }.
function layered(records, ids, { width = 240, height = 96, gapX = 80, gapY = 24, grid = 8, heights = null } = {}) {
  const graph = graphOf(records), map = graph.map, deps = graph.deps, shown = new Set(ids), depth = new Map(), visiting = new Set();
  const predsById = new Map();
  const hasDirected = new Set();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i], raw = deps.get(id);
    if (!raw || !raw.length) { predsById.set(id, []); continue; }
    const preds = [];
    for (let j = 0; j < raw.length; j++) {
      const other = raw[j];
      if (shown.has(other)) { preds.push(other); hasDirected.add(id); hasDirected.add(other); }
    }
    predsById.set(id, preds);
  }
  for (let s = 0; s < ids.length; s++) {
    const start = ids[s];
    if (depth.has(start)) continue;
    const work = [[start, 0]];
    visiting.add(start);
    while (work.length) {
      const frame = work[work.length - 1], id = frame[0], preds = predsById.get(id) || [];
      if (frame[1] < preds.length) {
        const other = preds[frame[1]++];
        if (!depth.has(other) && !visiting.has(other)) { visiting.add(other); work.push([other, 0]); }
        continue;
      }
      work.pop(); visiting.delete(id);
      let maxDepth = 0;
      for (let j = 0; j < preds.length; j++) {
        const d = depth.get(preds[j]);
        if (d !== undefined && d + 1 > maxDepth) maxDepth = d + 1;
      }
      depth.set(id, maxDepth);
    }
  }
  // Spread pure `related`-only components (no parent/blocks edges among `ids`) across columns by BFS depth so they do
  // not all pile up at x = 0.
  const relatedVisited = new Set();
  for (let s = 0; s < ids.length; s++) {
    const start = ids[s];
    if (hasDirected.has(start) || relatedVisited.has(start)) continue;
    const neighbors = relatedOf(map.get(start)).filter(other => shown.has(other) && !hasDirected.has(other));
    if (!neighbors.length) continue;
    relatedVisited.add(start);
    const queue = [start];
    let qHead = 0;
    while (qHead < queue.length) {
      const id = queue[qHead++], nextDepth = (depth.get(id) || 0) + 1;
      const peers = relatedOf(map.get(id));
      for (let j = 0; j < peers.length; j++) {
        const other = peers[j];
        if (shown.has(other) && !hasDirected.has(other) && !relatedVisited.has(other)) {
          relatedVisited.add(other);
          depth.set(other, nextDepth);
          queue.push(other);
        }
      }
    }
  }
  const heightOf = id => {
    const h = typeof heights === "function" ? heights(id) : heights instanceof Map ? heights.get(id) : heights?.[id];
    return Number.isFinite(h) && h > 0 ? h : height;
  };
  const colY = new Map(), positions = new Map(), snap = value => Math.round(value / grid) * grid;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i], column = depth.get(id) || 0, y = snap(colY.get(column) || 0);
    positions.set(id, { x: snap(column * (width + gapX)), y });
    colY.set(column, y + heightOf(id) + gapY);
  }
  return positions;
}

module.exports = {
  REASONS,
  edgesOf,
  refusal,
  cycleKeys,
  layered,
  relatedOf,
  ancestors: (records, id) => [...ancestorsFromGraph(graphOf(records), id)],
  descendants: (records, id) => new Set(descendantsFromGraph(graphOf(records), id)),
};
