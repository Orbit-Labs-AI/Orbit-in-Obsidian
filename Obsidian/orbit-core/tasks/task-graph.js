"use strict";

const TASK_GRAPH_MAX_INTERNED_STRINGS = 200000;
const internedIds = new Map();
let internGeneration = 0;

function internId(value) {
  if (value === undefined || value === null || value === "") return 0;
  const key = typeof value === "string" ? value : (typeof value === "object" || typeof value === "function") ? null : `\u0000${typeof value}:${String(value)}`;
  if (key === null) return -2;
  let id = internedIds.get(key);
  if (id === undefined) internedIds.set(key, (id = internedIds.size + 1));
  return id;
}

const conflicted = r => Boolean(r?.conflicts && Object.keys(r.conflicts).length);
const inline = r => Boolean(r?.source && !r.source.managed && !r.source.documentTask && !r.source.personal);
const list = v => (!Array.isArray(v) || !v.length ? [] : v.every(x => typeof x === "string" && x) ? v : v.filter(x => typeof x === "string" && x));

function relatedOf(record) {
  const a = list(record?.values?.related), b = list(record?.relatedIds);
  if (!a.length && !b.length) return [];
  const self = record?.id, seen = new Set(), out = [];
  for (const id of [...a, ...b]) if (id !== self && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}

function createSignature() {
  let codes = new Int32Array(1024), len = 0;
  const push = c => {
    if (len === codes.length) { const next = new Int32Array(codes.length * 2); next.set(codes); codes = next; }
    codes[len++] = c;
  };
  const pushIds = vals => { const ids = list(vals); push(ids.length); for (let i = 0; i < ids.length; i++) push(internId(ids[i])); };
  return {
    read(records) {
      len = 0; push(records.length);
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        if (!r || typeof r !== "object" || !r.id) { push(-1); continue; }
        push(internId(r.id)); push(internId(r.nativeKind));
        if (!r.values) { push(0); pushIds(r.relatedIds); continue; }
        push(1); push(internId(r.values.parentId)); pushIds(r.values.blockedBy); pushIds(r.values.related); pushIds(r.relatedIds);
      }
      return codes.subarray(0, len);
    },
  };
}

function sameArr(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function ancestorsFromGraph(graph, id) {
  let found = graph.ancestorsCache.get(id);
  if (found) return found;
  found = [];
  const seen = new Set([id]), map = graph.map;
  for (let p = map.get(id)?.values?.parentId; p && map.has(p) && !seen.has(p); p = map.get(p).values.parentId) { seen.add(p); found.push(p); }
  graph.ancestorsCache.set(id, found);
  return found;
}

function reachSet(adj, cache, start, skipSelf = false) {
  let seen = cache.get(start);
  if (seen) return seen;
  seen = new Set();
  const stack = [start];
  while (stack.length) {
    for (const next of adj.get(stack.pop()) || []) {
      if ((skipSelf && next === start) || seen.has(next)) continue;
      seen.add(next); stack.push(next);
    }
  }
  cache.set(start, seen);
  return seen;
}

function edgesIn(graph) {
  if (graph.edges) return graph.edges;
  const map = graph.map, edges = [], seen = new Set();
  const add = (kind, from, to) => {
    if (!from || !to || from === to || !map.has(from) || !map.has(to)) return;
    const key = kind === "related" ? `related:${from < to ? `${from}:${to}` : `${to}:${from}`}` : `${kind}:${from}:${to}`;
    if (seen.has(key)) return;
    seen.add(key); edges.push({ kind, from, to, key });
  };
  for (const r of map.values()) {
    add("parent", r.values.parentId, r.id);
    for (const b of graph.blockedByMap.get(r.id) || []) add("blocks", b, r.id);
    for (const rel of list(r.values.related)) add("related", r.id, rel);
  }
  for (const r of map.values()) for (const rel of list(r.relatedIds)) add("related", rel, r.id);
  return (graph.edges = edges);
}

function cyclesIn(graph) {
  if (graph.cycles) return graph.cycles;
  const index = new Map(), low = new Map(), onStack = new Set(), stack = [], comp = new Map();
  let counter = 0, group = 0;
  for (const root of graph.map.keys()) {
    if (index.has(root)) continue;
    const work = [[root, 0]];
    index.set(root, counter); low.set(root, counter++); stack.push(root); onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1], id = frame[0], next = graph.deps.get(id) || [];
      if (frame[1] < next.length) {
        const other = next[frame[1]++];
        if (!index.has(other)) { index.set(other, counter); low.set(other, counter++); stack.push(other); onStack.add(other); work.push([other, 0]); }
        else if (onStack.has(other)) low.set(id, Math.min(low.get(id), index.get(other)));
        continue;
      }
      work.pop();
      if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(id))); }
      if (low.get(id) === index.get(id)) {
        let nodeId;
        do { nodeId = stack.pop(); onStack.delete(nodeId); comp.set(nodeId, group); } while (nodeId !== id);
        group++;
      }
    }
  }
  const keys = new Set(), size = new Map();
  for (const g of comp.values()) size.set(g, (size.get(g) || 0) + 1);
  for (const e of edgesIn(graph)) {
    if (e.kind === "related") continue;
    const a = comp.get(e.from);
    if (a !== undefined && a === comp.get(e.to) && size.get(a) > 1) keys.add(e.key);
  }
  return (graph.cycles = keys);
}

function layeredIn(graph, ids, { width = 240, height = 96, gapX = 80, gapY = 24, grid = 8, heights = null } = {}) {
  const shown = new Set(ids), depth = new Map(), visiting = new Set(), predsById = new Map(), hasDirected = new Set();
  for (const id of ids) {
    const preds = (graph.deps.get(id) || []).filter(o => shown.has(o));
    if (preds.length) { hasDirected.add(id); for (const o of preds) hasDirected.add(o); }
    predsById.set(id, preds);
  }
  for (const start of ids) {
    if (depth.has(start)) continue;
    const work = [[start, 0]]; visiting.add(start);
    while (work.length) {
      const frame = work[work.length - 1], id = frame[0], preds = predsById.get(id) || [];
      if (frame[1] < preds.length) { const o = preds[frame[1]++]; if (!depth.has(o) && !visiting.has(o)) { visiting.add(o); work.push([o, 0]); } continue; }
      work.pop(); visiting.delete(id);
      let maxD = 0;
      for (const p of preds) { const d = depth.get(p); if (d !== undefined && d + 1 > maxD) maxD = d + 1; }
      depth.set(id, maxD);
    }
  }
  const relatedVisited = new Set();
  for (const start of ids) {
    if (hasDirected.has(start) || relatedVisited.has(start)) continue;
    const adj = graph.relatedAdj.get(start) || [];
    if (!adj.some(o => shown.has(o) && !hasDirected.has(o))) continue;
    relatedVisited.add(start);
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head], nextDepth = (depth.get(id) || 0) + 1;
      for (const o of graph.relatedAdj.get(id) || []) {
        if (shown.has(o) && !hasDirected.has(o) && !relatedVisited.has(o)) { relatedVisited.add(o); depth.set(o, nextDepth); queue.push(o); }
      }
    }
  }
  const heightOf = id => { const h = typeof heights === "function" ? heights(id) : heights instanceof Map ? heights.get(id) : heights?.[id]; return Number.isFinite(h) && h > 0 ? h : height; };
  const colY = new Map(), positions = new Map(), snap = v => Math.round(v / grid) * grid;
  for (const id of ids) {
    const col = depth.get(id) || 0, y = snap(colY.get(col) || 0);
    positions.set(id, { x: snap(col * (width + gapX)), y });
    colY.set(col, y + heightOf(id) + gapY);
  }
  return positions;
}

function createTaskGraph({ nonFormalKinds = [], inlineReason } = {}) {
  if (typeof inlineReason !== "string" || !inlineReason) throw new TypeError("createTaskGraph needs the suite's inlineReason text.");
  const nonFormalSet = new Set(nonFormalKinds);
  const REASONS = Object.freeze({
    self: "A task cannot be related to itself.", missing: "Task unavailable.",
    conflicted: "This task has unresolved conflicts. Resolve them first.", notTask: "Only formal tasks can be related.",
    inline: inlineReason, cycle: "This would close a cycle of subtasks and prerequisites.", family: "A task cannot wait for its own parent or subtask.",
  });
  const formal = r => Boolean(r?.values) && !nonFormalSet.has(r.nativeKind);
  const signature = createSignature(), graphCache = new WeakMap();

  function buildGraph(records) {
    const map = new Map(), nonFormalIds = new Set(), deps = new Map(), reverseDeps = new Map(), children = new Map(), blockedByMap = new Map(), relatedAdj = new Map();
    const pushAdj = (m, k, v) => { let l = m.get(k); if (!l) m.set(k, (l = [])); if (!l.includes(v)) l.push(v); };
    for (const r of records) { if (!r?.id) continue; if (formal(r)) map.set(r.id, r); else nonFormalIds.add(r.id); }
    for (const [id, r] of map) {
      const val = r.values || {}, parent = val.parentId, blockers = list(val.blockedBy), d = [];
      blockedByMap.set(id, blockers);
      if (parent && parent !== id && map.has(parent)) { d.push(parent); pushAdj(children, parent, id); }
      for (const o of blockers) if (o && o !== id && map.has(o)) d.push(o);
      deps.set(id, d);
      for (const dep of d) pushAdj(reverseDeps, dep, id);
      for (const rel of relatedOf(r)) if (map.has(rel)) { pushAdj(relatedAdj, id, rel); pushAdj(relatedAdj, rel, id); }
    }
    return { map, nonFormalIds, deps, reverseDeps, children, blockedByMap, relatedAdj, ancestorsCache: new Map(), descendantsCache: new Map(), reverseReachCache: new Map(), edges: null, cycles: null };
  }

  function graphOf(records) {
    if (!Array.isArray(records)) return buildGraph(Array.from(records ?? []));
    if (internedIds.size > TASK_GRAPH_MAX_INTERNED_STRINGS) { internedIds.clear(); internGeneration++; }
    const codes = signature.read(records), hit = graphCache.get(records);
    if (hit && hit.generation === internGeneration && sameArr(hit.elements, records) && sameArr(hit.codes, codes)) return hit.graph;
    const graph = buildGraph(records);
    graphCache.set(records, { graph, generation: internGeneration, elements: records.slice(), codes: codes.slice() });
    return graph;
  }

  function refusalIn(graph, kind, from, to) {
    if (from === to) return REASONS.self;
    const source = graph.map.get(from), target = graph.map.get(to);
    if (!source || !target) return (graph.nonFormalIds.has(from) || graph.nonFormalIds.has(to)) ? REASONS.notTask : REASONS.missing;
    if (conflicted(source) || conflicted(target)) return REASONS.conflicted;
    if (kind === "related") return "";
    if (kind === "parent") {
      if (target.values.parentId === from) return "";
      if (inline(target)) return REASONS.inline;
      if (reachSet(graph.reverseDeps, graph.reverseReachCache, to).has(from)) return REASONS.cycle;
      const above = new Set([from, ...ancestorsFromGraph(graph, from)]);
      const desc = reachSet(graph.children, graph.descendantsCache, to, true);
      for (const id of above) if ((graph.blockedByMap.get(id) || []).some(b => b === to || desc.has(b))) return REASONS.family;
      const hasAboveBlocker = id => (graph.blockedByMap.get(id) || []).some(b => above.has(b));
      if (!above.has(to) && hasAboveBlocker(to)) return REASONS.family;
      for (const id of desc) if (!above.has(id) && hasAboveBlocker(id)) return REASONS.family;
      return "";
    }
    if (kind === "blocks") {
      if ((graph.blockedByMap.get(to) || []).includes(from)) return "";
      if (inline(target)) return REASONS.inline;
      if (ancestorsFromGraph(graph, to).includes(from) || ancestorsFromGraph(graph, from).includes(to)) return REASONS.family;
      return reachSet(graph.reverseDeps, graph.reverseReachCache, to).has(from) ? REASONS.cycle : "";
    }
    return REASONS.missing;
  }

  const prepare = records => {
    const graph = graphOf(records);
    return Object.freeze({ refusal: (k, f, t) => refusalIn(graph, k, f, t), edges: () => edgesIn(graph).slice(), cycleKeys: () => new Set(cyclesIn(graph)), layered: (ids, opts) => layeredIn(graph, ids, opts) });
  };

  return {
    REASONS,
    edgesOf: records => edgesIn(graphOf(records)).slice(),
    refusal: (records, kind, from, to) => (from === to ? REASONS.self : refusalIn(graphOf(records), kind, from, to)),
    cycleKeys: records => new Set(cyclesIn(graphOf(records))),
    layered: (records, ids, opts) => layeredIn(graphOf(records), ids, opts),
    relatedOf,
    prepare,
  };
}

module.exports = { createTaskGraph, relatedOf, TASK_GRAPH_MAX_INTERNED_STRINGS };
