"use strict";

const CATEGORIES = Object.freeze(["tasks", "chain", "decisions", "reviews", "comments", "mentions", "notifications", "reminders", "attachments", "background"]);
const DOCUMENT_STATES = Object.freeze(["live", "archived", "deleted", "missing"]);
const RECORD_STATES = Object.freeze(["active", "archived", "hidden"]);
const CHOICES = Object.freeze(["keep", "archive", "delete"]);
const WRITTEN = Object.freeze(["person", "derived"]);
const MAX_RECORDS = 500000;

const keyOf = (kind, id) => kind + ":" + id;
const pathKey = path => typeof path === "string" ? path.normalize("NFC") : "";
const within = (path, folder) => path === folder || path.startsWith(folder + "/");

function add(map, key, value) {
  const set = map.get(key);
  if (set) set.add(value); else map.set(key, new Set([value]));
}

function uniqueKeys(list, normalize) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    const key = normalize(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function documentNode(doc) {
  const key = pathKey(doc?.path);
  if (!key) return null;
  return Object.freeze({
    key, path: doc.path, state: DOCUMENT_STATES.includes(doc.state) ? doc.state : "missing",
    attachment: doc.attachment === true, title: typeof doc.title === "string" ? doc.title : "",
    owner: typeof doc.owner === "string" ? doc.owner : "", managed: doc.managed === true,
  });
}

function recordNode(record) {
  if (!record || typeof record.kind !== "string" || !record.kind || typeof record.id !== "string" || !record.id) return null;
  const key = keyOf(record.kind, record.id);
  const home = record.home && pathKey(record.home.path) ? Object.freeze({ key: pathKey(record.home.path), path: record.home.path, subject: record.home.subject !== false }) : null;
  const refs = uniqueKeys(record.refs, pathKey).filter(ref => !home || ref !== home.key || !home.subject);
  const chain = uniqueKeys(record.chain, item => typeof item === "string" ? item : item && item.kind && item.id ? keyOf(item.kind, item.id) : "").filter(item => item !== key);
  const of = typeof record.of === "string" ? record.of : record.of && record.of.kind && record.of.id ? keyOf(record.of.kind, record.of.id) : "";
  return Object.freeze({
    key, kind: record.kind, id: record.id,
    category: CATEGORIES.includes(record.category) ? record.category : "background",
    title: typeof record.title === "string" ? record.title : "",
    owner: typeof record.owner === "string" ? record.owner : "",
    people: Object.freeze(uniqueKeys(record.people, item => typeof item === "string" ? item : "")),
    state: RECORD_STATES.includes(record.state) ? record.state : "active",
    status: typeof record.status === "string" ? record.status : "",
    written: WRITTEN.includes(record.written) ? record.written : "person",
    home, refs: Object.freeze(refs), chain: Object.freeze(chain), of: of && of !== key ? of : "",
    pinned: record.pinned === true,
    may: Object.freeze({
      keep: record.may?.keep !== false, archive: record.may?.archive !== false, delete: record.may?.delete === true,
      rescue: record.may?.rescue === true,
    }),
    incharge: typeof record.incharge === "string" ? record.incharge : "",
    detail: record.detail && typeof record.detail === "object" ? Object.freeze({ ...record.detail }) : null,
  });
}

function buildGraph({ documents = [], records = [], links = [], uses = [] } = {}) {
  const docs = new Map();
  for (const doc of documents) {
    const node = documentNode(doc);
    if (node) docs.set(node.key, node);
  }
  const nodes = new Map();
  for (const record of records) {
    if (nodes.size >= MAX_RECORDS) break;
    const node = recordNode(record);
    if (node && !nodes.has(node.key)) nodes.set(node.key, node);
  }
  const pointersTo = new Map(), homesOf = new Map(), downstream = new Map(), upstream = new Map(), dependents = new Map();
  for (const node of nodes.values()) {
    if (node.home) add(homesOf, node.home.key, node.key);
    for (const ref of pointersOf(node)) add(pointersTo, ref, node.key);
    for (const next of node.chain) {
      add(downstream, node.key, next);
      add(upstream, next, node.key);
    }
    if (node.of) add(dependents, node.of, node.key);
  }
  const linksIn = new Map(), linksOut = new Map();
  for (const link of links) {
    const from = pathKey(link?.from), to = pathKey(link?.to);
    if (!from || !to || from === to) continue;
    add(linksIn, to, from);
    add(linksOut, from, to);
  }
  const usersOf = new Map(), usesOf = new Map();
  for (const use of uses) {
    const from = pathKey(use?.from), to = pathKey(use?.to);
    if (!from || !to || from === to) continue;
    add(usersOf, to, from);
    add(usesOf, from, to);
  }
  return Object.freeze({ docs, nodes, pointersTo, homesOf, downstream, upstream, dependents, linksIn, linksOut, usersOf, usesOf });
}

function pointersOf(node) {
  return node.home && node.home.subject ? [node.home.key, ...node.refs] : node.refs;
}

function expandPaths(graph, paths) {
  const wanted = uniqueKeys(paths, pathKey);
  const out = new Set();
  for (const target of wanted) {
    if (graph.docs.has(target)) { out.add(target); continue; }
    for (const key of graph.docs.keys()) if (within(key, target)) out.add(key);
  }
  return out;
}

function evaluate(graph, { removed = new Set(), pins = new Set(), archived = new Set() } = {}) {
  const docLive = key => !removed.has(key) && graph.docs.get(key)?.state === "live";
  const live = new Map(), dead = new Map(), free = new Set();
  const linked = key => [...(graph.downstream.get(key) || []), ...(graph.upstream.get(key) || [])].filter(next => graph.nodes.has(next) && !graph.nodes.get(next).of);
  for (const node of graph.nodes.values()) {
    if (node.state !== "active" || archived.has(node.key)) { dead.set(node.key, "inactive"); continue; }
    if (node.home && !docLive(node.home.key)) { dead.set(node.key, "home"); continue; }
    if (node.of) continue;
    if (node.pinned || pins.has(node.key)) { live.set(node.key, "pinned"); continue; }
    const pointers = pointersOf(node);
    if (pointers.length) { if (pointers.some(docLive)) live.set(node.key, "document"); else dead.set(node.key, "documents"); continue; }
    if (!linked(node.key).length) { live.set(node.key, "independent"); continue; }
    free.add(node.key);
  }
  const done = new Set();
  for (const start of free) {
    if (done.has(start)) continue;
    const family = [], anchors = new Set(), queue = [start];
    done.add(start);
    while (queue.length) {
      const key = queue.pop();
      family.push(key);
      for (const next of linked(key)) {
        if (free.has(next)) { if (!done.has(next)) { done.add(next); queue.push(next); } }
        else anchors.add(next);
      }
    }
    const reason = !anchors.size ? "independent" : [...anchors].some(key => live.has(key)) ? "downstream" : "";
    for (const key of family) if (reason) live.set(key, reason); else dead.set(key, "chain");
  }
  const owners = [...graph.nodes.values()].filter(node => !node.of).map(node => node.key);
  const seen = new Set();
  for (let at = 0; at < owners.length; at++) {
    const owner = owners[at];
    for (const child of graph.dependents.get(owner) || []) {
      if (seen.has(child)) continue;
      seen.add(child);
      owners.push(child);
      if (dead.has(child)) continue;
      if (live.has(owner)) live.set(child, "owner"); else dead.set(child, "owner");
    }
  }
  for (const node of graph.nodes.values()) if (!live.has(node.key) && !dead.has(node.key)) dead.set(node.key, "owner");
  return { live, dead, docLive, livePointers: node => pointersOf(node).filter(docLive).length };
}

function attachmentUsers(graph, key, docLive) {
  let count = 0;
  for (const user of graph.usersOf.get(key) || []) if (docLive(user)) count++;
  return count;
}

function followers(graph, key, collected) {
  const out = [];
  for (const next of [...(graph.downstream.get(key) || []), ...(graph.upstream.get(key) || [])]) if (collected.has(next) && !out.includes(next)) out.push(next);
  return out;
}

function choiceMap(choices) {
  return choices instanceof Map ? choices : new Map(Object.entries(choices || {}));
}

function plan(graph, { action = "archive", paths = [], choices = new Map(), facts = {} } = {}) {
  const removed = expandPaths(graph, paths);
  const explicit = choiceMap(choices);
  const pinsBefore = new Set(facts.kept || []), archivedBefore = new Set(facts.archived || []);
  const before = evaluate(graph, { pins: pinsBefore, archived: archivedBefore });
  const baseline = evaluate(graph, { removed, pins: pinsBefore, archived: archivedBefore });
  const lost = new Set();
  for (const key of before.live.keys()) if (!baseline.live.has(key)) lost.add(key);
  const pins = new Set(pinsBefore), archivedNow = new Set(archivedBefore);
  for (const key of lost) {
    const node = graph.nodes.get(key), reason = baseline.dead.get(key) || "owner", value = explicit.get(key);
    if (reason === "owner" || (reason === "home" && !node.may.rescue)) continue;
    if (value === "keep" && node.may.keep) pins.add(key);
    else if ((value === "archive" || value === "delete") && allowed(node, value)) archivedNow.add(key);
    else if (!node.may.archive) pins.add(key);
  }
  const after = evaluate(graph, { removed, pins, archived: archivedNow });
  const items = [], shared = [];
  for (const key of lost) {
    const node = graph.nodes.get(key);
    const reason = baseline.dead.get(key) || "owner";
    const locked = !node.may.archive && reason !== "home" && reason !== "owner";
    items.push(Object.freeze({
      key, kind: node.kind, id: node.id, category: categoryOf(node, reason), reason, of: node.of,
      before: before.livePointers(node), after: baseline.livePointers(node),
      via: reason === "chain" || reason === "documents" ? followers(graph, key, lost) : [],
      documents: pointersOf(node).filter(ref => removed.has(ref)).map(ref => graph.docs.get(ref)?.path || ref),
      choice: chosen(node, reason, explicit.get(key), after.live.has(key)),
      kept: after.live.has(key), fixed: locked || !choosable(node, reason), locked, incharge: locked ? node.incharge || node.owner : "",
    }));
  }
  for (const key of before.live.keys()) {
    if (lost.has(key)) continue;
    const node = graph.nodes.get(key);
    const touched = pointersOf(node).filter(ref => removed.has(ref) && before.docLive(ref));
    if (!touched.length || !baseline.livePointers(node)) continue;
    shared.push(Object.freeze({ key, kind: node.kind, id: node.id, category: node.category, before: before.livePointers(node), after: baseline.livePointers(node), documents: touched.map(ref => graph.docs.get(ref)?.path || ref) }));
  }
  const attachments = { collected: [], shared: [] };
  const touchedAttachments = new Set();
  for (const doc of removed) for (const target of graph.usesOf.get(doc) || []) touchedAttachments.add(target);
  for (const key of touchedAttachments) {
    const node = graph.docs.get(key);
    if (!node || node.state !== "live" || removed.has(key)) continue;
    const usersBefore = attachmentUsers(graph, key, before.docLive), usersAfter = attachmentUsers(graph, key, baseline.docLive);
    if (!usersBefore) continue;
    const users = [...(graph.usersOf.get(key) || [])].filter(user => removed.has(user)).map(user => graph.docs.get(user)?.path || user);
    if (usersAfter) attachments.shared.push(Object.freeze({ key, path: node.path, before: usersBefore, after: usersAfter, users }));
    else attachments.collected.push(Object.freeze({ key, path: node.path, before: usersBefore, after: 0, users, choice: attachmentChoice(explicit, key, action) }));
  }
  const links = [];
  for (const doc of removed) for (const from of graph.linksIn.get(doc) || []) {
    if (removed.has(from) || !before.docLive(from)) continue;
    links.push(Object.freeze({ from: graph.docs.get(from)?.path || from, to: graph.docs.get(doc)?.path || doc }));
  }
  const documents = [...removed].map(key => graph.docs.get(key)).filter(Boolean).map(node => Object.freeze({ path: node.path, state: node.state }));
  return summarize({ action, documents, items, shared, attachments, links });
}

function chosen(node, reason, value, keptNow) {
  if (reason === "owner") return keptNow ? "keep" : "archive";
  if (reason === "home" && !node.may.rescue) return "archive";
  if (CHOICES.includes(value) && allowed(node, value)) return value;
  if (keptNow || !node.may.archive) return "keep";
  return "archive";
}

function allowed(node, choice) {
  if (choice === "keep") return node.may.keep || node.may.rescue;
  if (choice === "delete") return node.may.delete;
  return node.may.archive;
}

function choosable(node, reason) {
  if (reason === "owner") return false;
  if (reason === "home") return node.may.rescue;
  return node.may.keep || node.may.delete;
}

function categoryOf(node, reason) {
  if (reason === "chain") return "chain";
  return node.category;
}

function attachmentChoice(explicit, key, action) {
  const value = explicit.get("attachment:" + key);
  if (value === "keep" || value === "archive" || (value === "delete" && action === "delete")) return value;
  return "archive";
}

function summarize(result) {
  const counts = {};
  for (const category of CATEGORIES) counts[category] = { items: 0, keep: 0, archive: 0, delete: 0 };
  for (const item of result.items) {
    if (item.of) continue;
    const entry = counts[item.category];
    entry.items++;
    entry[item.choice]++;
  }
  for (const item of result.attachments.collected) {
    counts.attachments.items++;
    counts.attachments[item.choice]++;
  }
  const affected = result.items.length > 0 || result.attachments.collected.length > 0;
  return Object.freeze({ ...result, counts, affected });
}

function stronglyConnected(graph, keys) {
  const index = new Map(), low = new Map(), stack = [], onStack = new Set(), out = [];
  let counter = 0;
  for (const root of keys) {
    if (index.has(root)) continue;
    const work = [[root, 0]];
    index.set(root, counter); low.set(root, counter); counter++;
    stack.push(root); onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1];
      const [node] = frame;
      const next = [...(graph.downstream.get(node) || [])].filter(item => keys.has(item));
      if (frame[1] < next.length) {
        const child = next[frame[1]++];
        if (!index.has(child)) {
          index.set(child, counter); low.set(child, counter); counter++;
          stack.push(child); onStack.add(child);
          work.push([child, 0]);
        } else if (onStack.has(child)) low.set(node, Math.min(low.get(node), index.get(child)));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent), low.get(node)));
      }
      if (low.get(node) === index.get(node)) {
        const component = [];
        let item;
        do { item = stack.pop(); onStack.delete(item); component.push(item); } while (item !== node);
        if (component.length > 1 || (graph.downstream.get(node) || new Set()).has(node)) out.push(component.sort());
      }
    }
  }
  return out;
}

function scan(graph, { facts = {} } = {}) {
  const state = evaluate(graph, { pins: new Set(facts.kept || []), archived: new Set(facts.archived || []) });
  const findings = [];
  for (const node of graph.nodes.values()) {
    if (node.state !== "active") continue;
    for (const ref of pointersOf(node).concat(node.home && !node.home.subject ? [node.home.key] : [])) {
      const doc = graph.docs.get(ref);
      if (!doc || doc.state === "missing") findings.push(Object.freeze({ type: "dangling", key: node.key, kind: node.kind, id: node.id, path: doc?.path || ref, written: node.written }));
    }
    if (node.of && !graph.nodes.has(node.of)) findings.push(Object.freeze({ type: "orphan", key: node.key, kind: node.kind, id: node.id, owner: node.of, written: node.written }));
    else if (node.of && graph.nodes.get(node.of).state !== "active" && node.written === "derived") findings.push(Object.freeze({ type: "orphan", key: node.key, kind: node.kind, id: node.id, owner: node.of, written: node.written }));
    for (const next of node.chain) if (!graph.nodes.has(next)) findings.push(Object.freeze({ type: "dangling-record", key: node.key, kind: node.kind, id: node.id, target: next, written: node.written }));
  }
  const dependentOnChain = new Set();
  for (const node of graph.nodes.values()) if (node.state === "active" && !node.of && !pointersOf(node).length && node.chain.length && !state.live.has(node.key)) dependentOnChain.add(node.key);
  for (const component of stronglyConnected(graph, dependentOnChain)) findings.push(Object.freeze({ type: "cycle", keys: Object.freeze(component) }));
  for (const [key, reason] of state.dead) {
    const node = graph.nodes.get(key);
    if (!node || node.state !== "active" || reason === "inactive" || reason === "owner" || reason === "home") continue;
    const refs = pointersOf(node);
    if (refs.length && refs.every(ref => !graph.docs.has(ref) || graph.docs.get(ref).state === "missing")) continue;
    findings.push(Object.freeze({ type: "leak", key, kind: node.kind, id: node.id, reason, written: node.written, owner: node.owner || node.incharge }));
  }
  for (const doc of graph.docs.values()) {
    if (!doc.attachment || doc.state !== "live" || doc.managed) continue;
    if (!attachmentUsers(graph, doc.key, state.docLive)) findings.push(Object.freeze({ type: "orphan-attachment", path: doc.path, users: [...(graph.usersOf.get(doc.key) || [])].map(user => graph.docs.get(user)?.path || user) }));
  }
  return findings;
}

function linkState(graph, path) {
  const node = graph.docs.get(pathKey(path));
  return node ? node.state : "missing";
}

module.exports = { CATEGORIES, DOCUMENT_STATES, RECORD_STATES, CHOICES, keyOf, pathKey, buildGraph, evaluate, plan, scan, stronglyConnected, expandPaths, pointersOf, linkState };
