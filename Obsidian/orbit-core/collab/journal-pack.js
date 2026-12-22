"use strict";

const { newId, isUuid } = require("../runtime/ids");
const { compareIsoTime: cmpTime } = require("../markdown/doc-ast");
const { assertPhysicalPath, statMtimeMs: mtimeOf } = require("../storage/vault-paths");
const { gitIgnores } = require("../node/git-ignores");
const { recordName, place } = require("./store-layout");
const C = require("./core-constants");
const T = require("./decisions-tally");
const P = require("./pack");

const { ensure, validLogin, stable, inBatches, keyOf, splitKey, namesOf, byId } = C;
const { pushMap } = P;
const STAGED_TMP = /^(?:event|receipt|flag)-[0-9a-f-]{36}\.json\.tmp$/;

function topicMap({ records, hidden, hiddenBy }) {
  const topics = new Map(), topicOf = new Map(), children = new Map(), comments = [];
  const add = (name, key) => {
    if (!topics.has(name)) { const cut = name.indexOf(":"); topics.set(name, { kind: name.slice(0, cut), id: name.slice(cut + 1), keys: [] }); }
    topics.get(name).keys.push(key); topicOf.set(key, name);
  };
  for (const [k, r] of records) {
    if (r.kind === "decision") add(`decision:${r.id}`, k);
    else if (r.kind === "comment") { comments.push(r); if (r.values.parentId) pushMap(children, r.values.parentId, r); }
  }
  for (const [k, r] of records) if (r.kind === "ballot") { const d = r.values.decisionId || r.id.slice(0, 36); if (topics.has(`decision:${d}`)) add(`decision:${d}`, k); }
  for (const r of comments) {
    const { decisionId, documentId, parentId, taskId } = r.values, k = `comment/${r.id}`;
    if (decisionId) { if (topics.has(`decision:${decisionId}`)) add(`decision:${decisionId}`, k); }
    else if (documentId) { const root = records.get(`comment/${documentId}`); if (root && root.values.documentId === root.id && !root.values.parentId) add(`thread:${documentId}`, k); }
    else if (!parentId && taskId) {
      for (const q = [r]; q.length;) {
        const cur = q.shift();
        add(`thread:${r.id}`, `comment/${cur.id}`);
        for (const ch of children.get(cur.id) || []) if (!topicOf.has(`comment/${ch.id}`) && !ch.values.decisionId && !ch.values.documentId) q.push(ch);
      }
    }
  }
  for (const [k, r] of records) { const n = r.kind === "reaction" && topicOf.get(`comment/${r.values.commentId}`); if (n) add(n, k); }
  for (const k of hidden.keys()) {
    const id = hiddenBy?.get(k);
    if (!id) continue;
    const n = `hidden:${id}`;
    if (!topics.has(n)) topics.set(n, { kind: "hidden", id, keys: [] });
    topics.get(n).keys.push(k);
  }
  return topics;
}

function retirement(state, now, settle, { force = false } = {}) {
  const { team, records, hidden, receipts, heldRefs, legacy, roots, packedEvents, packedTopics, coldTopicInfo } = state, settled = [];
  for (const [name, topic] of topicMap(state)) {
    if (topic.keys.some(k => heldRefs.has(k))) continue;
    const recs = topic.keys.map(k => records.get(k) || hidden.get(k)), events = recs.flatMap(r => r.history);
    if (events.some(e => legacy.has(e.id))) continue;
    const last = events.reduce((lat, e) => (cmpTime(e.at, lat) > 0 ? e.at : lat), "");
    let since = last, threshold = settle.topics, entry;
    if (topic.kind === "hidden") {
      const r = receipts.get(topic.id);
      if (!r) continue;
      since = r.at; threshold = settle.hidden; entry = { kind: "hidden", id: topic.id, last, records: [] };
    } else {
      if (recs.some(r => Object.keys(r.conflicts).length)) continue;
      const headRec = records.get(`${topic.kind === "decision" ? "decision" : "comment"}/${topic.id}`), head = headRec.values;
      if (topic.kind === "thread" && head.taskId) continue;
      let ended = "";
      if (topic.kind === "decision") {
        const st = T.decisionState(headRec, recs.filter(r => r.kind === "ballot"), { team, now });
        if (st.phase !== "draft" && st.phase !== "closed") {
          if (st.phase !== "ended" || st.waiting) continue;
          ended = st.decidedBy === "tiebreak" && cmpTime(headRec.tiebreak.at, st.deadline) > 0 ? headRec.tiebreak.at : st.deadline;
        }
        if (head.status === "draft") threshold = Math.max(settle.topics, 30 * C.DAY);
      } else if (head.resolved !== true && head.deleted !== true) continue;
      if (ended && cmpTime(ended, since) > 0) since = ended;
      entry = topic.kind === "decision"
        ? { kind: "decision", id: topic.id, last, records: [], status: head.status, ...(C.isReviewDecision(head) ? { review: true } : {}) }
        : { kind: "thread", id: topic.id, last, records: [], path: head.documentId ? head.anchor?.path || "" : "", taskId: head.taskId || "" };
    }
    if (!last || Date.parse(since) > now - threshold) continue;
    const loose = events.filter(e => roots.has(e.id)).sort(byId);
    if (loose.length) settled.push({ name, since, threshold, entry, loose });
  }
  settled.sort((a, b) => cmpTime(a.since, b.since) || a.name.localeCompare(b.name));
  const monthNow = new Date(now).toISOString().slice(0, 7), count = settled.reduce((s, t) => s + t.loose.length, 0);
  if (!settled.length || (!force && count < 20 && !settled.some(t => t.since.slice(0, 7) < monthNow || Date.parse(t.since) <= now - t.threshold - 7 * C.DAY))) return null;
  const packed = [], fresh = [];
  for (const t of settled) {
    const own = new Map();
    for (const ev of t.loose) {
      const copy = packedEvents.get(ev.id);
      if (copy && namesOf(packedTopics.get(ev.id)).includes(t.name)) { ensure(stable(copy) === stable(ev), P.DISAGREE); packed.push(copy); continue; }
      pushMap(own, keyOf(ev), ev);
    }
    if (own.size) fresh.push({ ...t, own });
  }
  const packs = [], size = v => Buffer.byteLength(JSON.stringify(v), "utf8") + 1;
  const BODY = C.MAX_PACK_BYTES - 4096, IDX = C.MAX_INDEX_BYTES - 4096;
  let pack = null;
  const open = () => { pack = { entries: new Map(), listed: new Set(), events: [], tB: 0, eB: 0 }; packs.push(pack); };
  const room = (n, eB, tB) => Boolean(pack) && pack.events.length + n <= C.MAX_PACK_EVENTS && pack.tB + tB + pack.eB + eB <= BODY && pack.tB + tB <= IDX;
  for (const t of fresh) {
    const base = size(t.entry);
    for (const [k, evs] of t.own) {
      const pair = splitKey(k), bs = evs.map(size), cost = () => (pack?.listed.has(k) ? 0 : size(pair)) + (pack?.entries.has(t.name) ? 0 : base);
      if (!room(evs.length, bs.reduce((s, v) => s + v, 0), cost())) open();
      for (let s = 0; s < evs.length;) {
        let e = s, used = 0;
        while (e < evs.length && room(e - s + 1, used + bs[e], cost())) used += bs[e++];
        if (e === s) { ensure(pack.events.length, "History pack is too large."); open(); continue; }
        if (!pack.entries.has(t.name)) { pack.entries.set(t.name, { ...t.entry, records: [] }); pack.tB += base; }
        if (!pack.listed.has(k)) { pack.entries.get(t.name).records.push(pair); pack.listed.add(k); pack.tB += size(pair); }
        pack.events.push(...evs.slice(s, e)); pack.eB += used; s = e;
      }
    }
  }
  const holders = new Set(settled.filter(t => coldTopicInfo.has(t.name)).flatMap(t => [...coldTopicInfo.get(t.name).packs]));
  return { topics: settled.length, packed, holders, packs: packs.map(i => ({ topics: [...i.entries.values()], events: i.events.sort(byId) })) };
}

class JournalPack {
  constructor({ adapter, limits, checkIgnore, state, inTurn, load, actor, assertActor, stat, readFile, isTorn, publish, remove, looseCopies, packedWith, wake }) {
    Object.assign(this, { adapter, limits, checkIgnore, state, inTurn, load, actor, assertActor, stat, readFile, isTorn, publish, remove, looseCopies, packedWith, wake, notes: [] });
    this.checkIgnore ??= paths => gitIgnores(this._base(), paths);
  }

  _base() { return this.adapter.getBasePath?.(); }
  capacity() {
    const { stats: { active, hidden, loose, packs }, coldTopicInfo, warm } = this.state(), limit = this.limits.activeEvents;
    let coldTopics = 0;
    for (const n of coldTopicInfo.keys()) if (!warm.has(n)) coldTopics++;
    return {
      active, limit, hidden, loose, packs, coldTopics,
      settleDays: P.settleTimes(active, limit).days,
      warning: active >= limit ? "full" : active >= limit * 0.6 ? "near" : loose > 100000 ? "files" : "",
    };
  }
  plan(now, options) {
    const state = this.state();
    return retirement(state, now, P.settleTimes(state.stats.active, this.limits.activeEvents), options);
  }
  async writePack({ topics, events }, actor) {
    const id = newId(), at = new Date().toISOString();
    const bTxt = `${JSON.stringify({ schema: C.VERSION, id, actor, at, topics, events })}\n`;
    const iTxt = `${JSON.stringify({ schema: C.VERSION, id, actor, at, topics, count: events.length, bytes: P.textBytes(bTxt) })}\n`;
    ensure(P.textBytes(bTxt) <= C.MAX_PACK_BYTES && P.textBytes(iTxt) <= C.MAX_INDEX_BYTES, "History pack is too large.");
    P.packBody(JSON.parse(bTxt), bTxt, `${id}.json`, P.packIndex(JSON.parse(iTxt), `${id}.index.json`));
    const bP = `${C.PACKS_OF()}/${id}.json`, iP = `${C.PACKS_OF()}/${id}.index.json`, beside = typeof this.adapter.rename === "function";
    const pair = [[bP, bTxt], [iP, iTxt]].map(([path, text]) => ({ path, text, ...(beside ? { temporary: `${path}.tmp` } : {}) }));
    await this.publish({ files: pair, right: () => this.assertActor(actor) });
    const bB = await this.adapter.read(bP), iB = await this.adapter.read(iP);
    const body = P.packBody(JSON.parse(bB), bB, `${id}.json`, P.packIndex(JSON.parse(iB), `${id}.index.json`));
    ensure(body.events.length === events.length && body.events.every((e, i) => stable(e) === stable(events[i])), "The written history pack differs from its events; nothing was removed.");
    return { id, events: body.events, files: [bP, iP] };
  }
  async writeBack(keys) {
    const written = (await this.publish(await this.looseCopies(keys))).length;
    if (written) await this.load();
    return written;
  }
  async heal() {
    const state = this.state(), { records, loose, packedEvents } = state, keys = new Set();
    for (const [k, { history }] of records) {
      const own = history.filter(e => loose.has(e.id));
      if (!own.length || own.length === history.length) continue;
      const ids = new Set(own.map(e => e.id));
      if (!own.some(e => !e.parents.length) || own.some(e => e.parents.some(p => !ids.has(p)))) keys.add(k);
    }
    for (const t of topicMap(state).values()) if (t.kind !== "hidden") {
      let fresh = false, packedOnly = false;
      for (const k of t.keys) for (const ev of records.get(k).history) { if (!loose.has(ev.id)) packedOnly = true; else if (!packedEvents.has(ev.id)) fresh = true; }
      if (fresh && packedOnly) for (const k of t.keys) keys.add(k);
    }
    return keys.size ? this.writeBack(this.packedWith(keys)) : 0;
  }
  async repair() {
    const { coldTopicInfo, receipts, purged, recordTopics } = this.state(), keys = new Set();
    const restored = [...coldTopicInfo].filter(([, i]) => i.kind === "hidden" && !receipts.has(i.id)), gone = new Set(restored.map(([n]) => n));
    for (const [, i] of restored) for (const k of i.records) if (!purged.has(k) && !namesOf(recordTopics.get(k)).some(n => !gone.has(n))) keys.add(k);
    if (!keys.size) return 0;
    try { await this.wake(keys); } catch { return 0; }
    return this.writeBack(keys);
  }
  async sharesPacks(ids) {
    const shared = await this.checkIgnore([...ids].flatMap(id => [`${C.PACKS_OF()}/${id}.json`, `${C.PACKS_OF()}/${id}.index.json`])) === false;
    this.notes = shared ? [] : [{ path: `${C.PACKS_OF()}/`, message: C.PACKS_IGNORED() }];
    return shared;
  }
  async dropTorn() {
    const { heldFiles, packs } = this.state();
    const torn = new Map(heldFiles.filter(f => f.kind === "invalid" && !f.key).map(f => [recordName("events", f.path).slice(0, -5), f.path]).filter(([id]) => isUuid(id)));
    const holders = new Map();
    let dropped = 0;
    for (const [pack, { index, derived }] of torn.size ? packs : []) {
      let events = C.NONE;
      try {
        const text = await this.readFile(`${C.PACKS_OF()}/${pack}.json`, C.MAX_PACK_BYTES + 1, C.PACK_MISSING);
        if ([...torn.keys()].some(id => text.includes(id))) ({ events } = P.packBody(JSON.parse(text), text, `${pack}.json`, derived ? null : index || null));
      } catch {}
      for (const ev of events) if (torn.get(ev.id) === C.eventPath(ev)) holders.set(torn.get(ev.id), pack);
    }
    if (!holders.size || !await this.sharesPacks(new Set(holders.values()))) return 0;
    for (const p of holders.keys()) {
      if (!await this.isTorn(p).catch(() => false)) continue;
      await this.remove(p);
      dropped++;
    }
    return dropped;
  }
  compact({ now = Date.now(), force = false } = {}) {
    return this.inTurn(async () => {
      const summary = { packs: [], topics: 0, events: 0, removed: 0, repaired: 0, healed: 0, temporary: 0 };
      try { await this.load(); } catch { return { ...summary, reason: "diagnostics" }; }
      if (this.state().incomplete) return { ...summary, reason: "diagnostics" };
      const actor = this.actor(), base = this._base();
      if (!validLogin(actor)) return { ...summary, reason: "identity" };
      if (typeof this.adapter.remove !== "function") return { ...summary, reason: "unsupported" };
      const touched = [];
      try {
        for (const [folder, pat] of [[place("staging"), STAGED_TMP], [C.PACKS_OF(), P.PACK_TMP]]) {
          if (!await this.adapter.exists(folder)) continue;
          for (const p of (await this.adapter.list(folder)).files) {
            if (!pat.test(p.slice(folder.length + 1))) continue;
            const m = mtimeOf(await this.stat(p));
            if (!Number.isFinite(m) || !(now - m > C.DAY)) continue;
            assertPhysicalPath(base, p);
            await this.remove(p);
            summary.temporary++;
          }
        }
        summary.healed = await this.heal();
        summary.repaired = await this.repair();
        const dropped = await this.dropTorn();
        summary.temporary += dropped;
        if (dropped) await this.load();
        const plan = this.plan(now, { force });
        if (!plan) return summary.repaired || summary.healed || summary.temporary ? summary : { ...summary, reason: "not-ready" };
        const written = [];
        for (const pack of plan.packs) written.push(await this.writePack(pack, actor));
        for (const pack of written) {
          summary.packs.push(pack.id);
          summary.events += pack.events.length;
          touched.push(...pack.files);
        }
        if (!await this.sharesPacks([...summary.packs, ...plan.holders])) return { ...summary, reason: "ignored" };
        const { roots } = this.state(), ordered = C.retireOrder([...written.flatMap(p => p.events), ...plan.packed]);
        const byEntity = new Map();
        for (const ev of ordered) {
          const k = `${ev.entity}/${ev.entityId}`;
          let chain = byEntity.get(k);
          if (!chain) byEntity.set(k, (chain = []));
          chain.push(ev);
        }
        const retireOne = async ev => {
          const p = roots.get(ev.id) || C.eventPath(ev);
          assertPhysicalPath(base, p);
          let body;
          try { body = await this.adapter.read(p); }
          catch (err) {
            if (!await this.adapter.exists(p)) return;
            throw err;
          }
          ensure(stable(JSON.parse(body)) === stable(ev), P.DISAGREE);
          await this.remove(p);
          touched.push(p);
          summary.removed++;
        };
        await inBatches([...byEntity.values()], C.READ_BATCH, async chain => {
          for (const ev of chain) await retireOne(ev);
        });
        summary.topics = plan.topics;
        return summary;
      } finally {
        if (touched.length || summary.healed || summary.repaired) {
          const fast = touched.length && !summary.healed && !summary.repaired ? { paths: touched, trustListing: true } : null;
          try { await this.load(fast); } catch {}
        }
      }
    });
  }
}

module.exports = { JournalPack };
