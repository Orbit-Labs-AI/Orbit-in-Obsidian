"use strict";

const { stampAfter } = require("../orbit-core/collab/core-constants");
const { live, isLater } = require("./lifecycle-records");
const { keyOf: ik, isAt, isRow, shapeOf, evidenceFor, isTaken, sameDocument, holds, returning } = require("./lifecycle-steps");
const { STEP_UNDO } = require("./lifecycle-items");
const { _: { A, nfc, byIso, push, add } } = require("./reference-providers");

const promotedKey = (i, bySource) => {
  if (i.step !== "promote" || !i.done || i.choice !== "keep") return "";
  const id = i.ref || bySource?.(i.id);
  return id ? "task:" + id : "";
};

function stampFor({ documents, items = [], restores = [] }, known) {
  const placesOf = o => o.documents.flatMap(({ path, to }) => (to ? [nfc(path), nfc(to)] : [nfc(path)])), places = placesOf({ documents }), keys = new Set(items.filter(i => !isRow(i)).map(ik));
  const isNear = o => restores.includes(o.id) || o.items.some(i => keys.has(ik(i))) || placesOf(o).some(at => places.some(place => isAt(at, place) || isAt(place, at)));
  return stampAfter(...known.filter(isNear).map(o => o.at));
}

function returnedIn(op, named, isBack) {
  const { roots, below } = shapeOf(op), back = new Set();
  for (const root of roots) {
    const place = nfc(root.path), pages = below.get(place) || [], hasLeft = isTaken(op, place);
    for (const page of pages) if (named.has(place) || named.has(nfc(page.path)) || (hasLeft && isBack(page, op))) back.add(nfc(page.path));
    if (named.has(place) || (hasLeft && pages.every(page => back.has(nfc(page.path))) && isBack(root, op))) back.add(place);
  }
  return back;
}

function restoreProgress(valid) {
  const recorded = new Map(), revived = new Map(), filesBack = new Map(), returns = new Map();
  for (const o of valid) if (o.action === "restore" && live(o)) {
    for (const d of o.documents) push(returns, nfc(d.to || d.path), o);
    for (const id of o.restores) {
      for (const d of o.documents) add(recorded, id, nfc(d.path));
      for (const i of o.items) if (i.done || !STEP_UNDO[i.step]) add(revived, id, ik(i));
      for (const a of o.attachments) if (a.done) add(filesBack, id, a.to);
    }
  }
  return { recorded, revived, filesBack, returns };
}

function openRestores(valid, { revived, filesBack, backOf, byI, pageNow }) {
  const pending = new Map(), byId = new Map(valid.map(o => [o.id, o]));
  for (const o of valid) if (o.action === "restore" && o.state === "partial") for (const id of o.restores) {
    const source = byId.get(id), isTakenAgain = key => (byI.get(key) || []).some(e => isLater(e.op, o) && e.item.choice !== "keep");
    const items = o.items.filter(i => i.choice === "restore" && !i.done && STEP_UNDO[i.step] && !revived.get(id)?.has(ik(i)) && !isTakenAgain(ik(i)));
    const files = o.attachments.filter(a => !a.done && a.to && !filesBack.get(id)?.has(a.to));
    if (!source || !(items.length || files.length)) continue;
    const here = o.documents.filter(d => {
      const now = pageNow(d, o), same = now && sameDocument(evidenceFor(source, d.path), now);
      return Boolean(now) && (same ?? !valid.some(x => x.action !== "restore" && isLater(x, o) && holds(x, now.path, p => backOf.get(x.id).has(p))));
    });
    const part = here.length === o.documents.length ? source : returning(source, here), theirs = new Set([...part.items.map(ik), ...part.attachments.map(a => a.to)]);
    const keys = new Set(items.map(ik).filter(k => theirs.has(k))), linked = new Set(files.map(a => a.to).filter(k => theirs.has(k)));
    if (!keys.size && !linked.size) continue;
    if (!pending.has(id)) pending.set(id, new Map());
    pending.get(id).set(o.id, { documents: here, keys, linked });
  }
  return pending;
}

const unfinished = (o, f) => o.state === "partial" && (o.action === "restore" ? o.restores.some(id => f.pending.get(id)?.has(o.id)) : !f.reverted.has(o.id));

function resolveFacts(list, { docLive = () => false, pageNow = d => (docLive(d.to || d.path) ? { path: d.to || d.path } : null), docBack = d => docLive(d.path), bySource, device = "" } = {}) {
  const valid = A(list).filter(o => o && (live(o) || (o.state === "planned" && o.device === device)));
  const progress = restoreProgress(valid), { recorded, revived } = progress;
  const reverted = new Set(), returned = new Map(), byI = new Map(), tombstones = new Map(), tracked = new Map(), backOf = new Map();
  for (const o of valid) if (o.action !== "restore") {
    const ds = recorded.get(o.id) || new Set(), back = returnedIn(o, ds, docBack), hm = o.documents.filter(d => back.has(nfc(d.path)));
    backOf.set(o.id, back);
    if (hm.length === o.documents.length) { reverted.add(o.id); continue; }
    for (const d of o.documents) for (const at of d.to ? [d.path, d.to] : [d.path]) push(tracked, nfc(at), { op: o, entry: d });
    if (hm.length) returned.set(o.id, hm.map(d => d.path));
    const bk = revived.get(o.id);
    for (const i of o.items) if (i.choice !== "left" && i.choice !== "restore" && (i.done || o.state !== "partial") && !bk?.has(ik(i))) {
      push(byI, ik(i), { op: o, item: i });
      const task = promotedKey(i, bySource);
      if (task) push(byI, task, { op: o, item: i });
    }
    for (const d of o.documents) {
      const k = nfc(d.path);
      if (docLive(d.path) || ds.has(k)) continue;
      const pv = tombstones.get(k);
      if (!pv || byIso(o, { at: pv.at, id: pv.op }) > 0) tombstones.set(k, { action: o.action, op: o.id, at: o.at, actor: o.actor, to: d.to });
    }
  }
  const kept = new Set(), archived = new Set(), states = new Map();
  for (const [k, es] of byI) {
    const ids = new Set(es.map(e => e.op.id)), sup = new Set();
    for (const { op } of es) for (const id of op.supersedes) if (ids.has(id) && id !== op.id) sup.add(id);
    const hs = es.filter(e => !sup.has(e.op.id)), kp = hs.filter(e => e.item.choice === "keep");
    const go = hs.filter(e => e.item.choice === "archive" || e.item.choice === "delete"), dc = kp.length ? kp : go;
    if (!dc.length) continue;
    const top = dc.reduce((a, b) => (byIso(a.op, b.op) > 0 ? a : b));
    const st0 = kp.length ? "kept" : go.some(e => e.item.choice === "delete") ? "deleted" : "archived";
    if (st0 === "kept") kept.add(k); else if (go.some(e => e.item.step === "fact")) archived.add(k);
    states.set(k, { state: st0, ops: dc.map(e => e.op.id).sort(), at: top.op.at, actor: top.op.actor, concurrent: hs.length > 1 });
  }
  return { kept, archived, states, tombstones, reverted, returned, tracked, ...progress, pending: openRestores(valid, { ...progress, backOf, byI, pageNow }) };
}

module.exports = { promotedKey, resolveFacts, stampFor, unfinished };
