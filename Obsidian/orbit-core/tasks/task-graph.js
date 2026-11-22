"use strict";

const TASK_GRAPH_MAX_INTERNED_STRINGS = 200000;
const ABSENT_ID = 0;
const MISSING_RECORD = -1;
const OPAQUE_ID = -2;

const internedIds = new Map();
let internGeneration = 0;

function internId(value) {
  if (value === undefined || value === null || value === "") return ABSENT_ID;
  const key = typeof value === "string" ? value : typeof value === "object" || typeof value === "function" ? null : `\u0000${typeof value}:${String(value)}`;
  if (key === null) return OPAQUE_ID;
  let id = internedIds.get(key);
  if (id === undefined) {
    id = internedIds.size + 1;
    internedIds.set(key, id);
  }
  return id;
}

function conflicted(record) {
  const c = record?.conflicts;
  if (!c) return false;
  for (const key in c) if (Object.prototype.hasOwnProperty.call(c, key)) return true;
  return false;
}

const inline = record => Boolean(record?.source && !record.source.managed && !record.source.documentTask && !record.source.personal);

const list = value => {
  if (!Array.isArray(value) || !value.length) return [];
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== "string" || !value[i]) return value.filter(id => typeof id === "string" && id);
  }
  return value;
};

function relatedOf(record) {
  const a = list(record?.values?.related), b = list(record?.relatedIds);
  if (!a.length && !b.length) return [];
  const self = record?.id, seen = new Set(), out = [];
  for (let i = 0; i < a.length; i++) { const id = a[i]; if (id !== self && !seen.has(id)) { seen.add(id); out.push(id); } }
  for (let i = 0; i < b.length; i++) { const id = b[i]; if (id !== self && !seen.has(id)) { seen.add(id); out.push(id); } }
  return out;
}

function createSignature() {
  let codes = new Int32Array(1024), length = 0;
  const push = code => {
    if (length === codes.length) {
      const grown = new Int32Array(codes.length * 2);
      grown.set(codes);
      codes = grown;
    }
    codes[length++] = code;
  };
  const pushIds = values => {
    const ids = list(values);
    push(ids.length);
    for (let i = 0; i < ids.length; i++) push(internId(ids[i]));
  };
  return {
    read(records) {
      length = 0;
      push(records.length);
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        if (!record || typeof record !== "object" || !record.id) { push(MISSING_RECORD); continue; }
        push(internId(record.id));
        push(internId(record.nativeKind));
        const values = record.values;
        if (!values) { push(ABSENT_ID); pushIds(record.relatedIds); continue; }
        push(1);
        push(internId(values.parentId));
        pushIds(values.blockedBy);
        pushIds(values.related);
        pushIds(record.relatedIds);
      }
      return codes.subarray(0, length);
    },
  };
}

function sameCodes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameElements(kept, records) {
  if (kept.length !== records.length) return false;
  for (let i = 0; i < kept.length; i++) if (kept[i] !== records[i]) return false;
  return true;
}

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

function dependentsOf(graph, goal) {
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

function edgesIn(graph) {
  if (graph.edges) return graph.edges;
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
  for (const record of map.values()) {
    const relIds = list(record.relatedIds);
    for (let i = 0; i < relIds.length; i++) add("related", relIds[i], record.id);
  }
  graph.edges = edges;
  return edges;
}

function cyclesIn(graph) {
  if (graph.cycles) return graph.cycles;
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
        let nodeId;
        do { nodeId = stack.pop(); onStack.delete(nodeId); component.set(nodeId, group); } while (nodeId !== id);
        group++;
      }
    }
  }
  const keys = new Set(), size = new Map();
  for (const value of component.values()) size.set(value, (size.get(value) || 0) + 1);
  const edges = edgesIn(graph);
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    if (edge.kind === "related") continue;
    const a = component.get(edge.from), b = component.get(edge.to);
    if (a !== undefined && a === b && size.get(a) > 1) keys.add(edge.key);
  }
  graph.cycles = keys;
  return keys;
}

function layeredIn(graph, ids, { width = 240, height = 96, gapX = 80, gapY = 24, grid = 8, heights = null } = {}) {
  const map = graph.map, deps = graph.deps, shown = new Set(ids), depth = new Map(), visiting = new Set();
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

function createTaskGraph({ nonFormalKinds = [], inlineReason } = {}) {
  if (typeof inlineReason !== "string" || !inlineReason) throw new TypeError("createTaskGraph needs the suite's inlineReason text.");
  const nonFormalSet = new Set(nonFormalKinds);
  const REASONS = Object.freeze({
    self: "A task cannot be related to itself.",
    missing: "Task unavailable.",
    conflicted: "This task has unresolved conflicts. Resolve them first.",
    notTask: "Only formal tasks can be related.",
    inline: inlineReason,
    cycle: "This would close a cycle of subtasks and prerequisites.",
    family: "A task cannot wait for its own parent or subtask.",
  });

  const formal = record => Boolean(record?.values) && !nonFormalSet.has(record.nativeKind);
  const signature = createSignature();
  const graphCache = new WeakMap();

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
    };
  }

  function graphOf(records) {
    if (!Array.isArray(records)) return buildGraph(Array.from(records ?? []));
    if (internedIds.size > TASK_GRAPH_MAX_INTERNED_STRINGS) {
      internedIds.clear();
      internGeneration++;
    }
    const codes = signature.read(records);
    const hit = graphCache.get(records);
    if (hit && hit.generation === internGeneration && sameElements(hit.elements, records) && sameCodes(hit.codes, codes)) return hit.graph;
    const graph = buildGraph(records);
    graphCache.set(records, { graph, generation: internGeneration, elements: records.slice(), codes: codes.slice() });
    return graph;
  }

  function refusalIn(graph, kind, from, to) {
    if (from === to) return REASONS.self;
    const map = graph.map, source = map.get(from), target = map.get(to);
    if (!source || !target) return (graph.nonFormalIds.has(from) || graph.nonFormalIds.has(to)) ? REASONS.notTask : REASONS.missing;
    if (conflicted(source) || conflicted(target)) return REASONS.conflicted;
    if (kind === "related") return "";
    if (kind === "parent") {
      if (target.values.parentId === from) return "";
      if (inline(target)) return REASONS.inline;
      if (dependentsOf(graph, to).has(from)) return REASONS.cycle;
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
      if (dependentsOf(graph, to).has(from)) return REASONS.cycle;
      return "";
    }
    return REASONS.missing;
  }

  function prepare(records) {
    const graph = graphOf(records);
    return Object.freeze({
      refusal: (kind, from, to) => refusalIn(graph, kind, from, to),
      edges: () => edgesIn(graph).slice(),
      cycleKeys: () => new Set(cyclesIn(graph)),
      layered: (ids, options) => layeredIn(graph, ids, options),
    });
  }

  return {
    REASONS,
    edgesOf: records => edgesIn(graphOf(records)).slice(),
    refusal: (records, kind, from, to) => (from === to ? REASONS.self : refusalIn(graphOf(records), kind, from, to)),
    cycleKeys: records => new Set(cyclesIn(graphOf(records))),
    layered: (records, ids, options) => layeredIn(graphOf(records), ids, options),
    relatedOf,
    prepare,
  };
}

module.exports = { createTaskGraph, relatedOf, TASK_GRAPH_MAX_INTERNED_STRINGS };
