"use strict";

const { validLogin } = require("../runtime/login");
const {
  validateFields, adminReceiptEnvelope, envelope, LEGACY_ROOT, RECHECK_FIELDS,
  ADMIN_KINDS, MAX_BYTES, has, plain, stable, isReviewDecision,
} = require("./core-constants");
const { storePath, recordPath, inStore, ROOT, PLACES, canonicalPath, spelledLike } = require("./store-layout");
const { rowId, mentionId, MAX_PARTS } = require("./activity-parts");
const { safePath, protectedPath, mentionSpans, resolveAssignments, splitFrontmatter } = require("./markdown");
const { voteFenceLine } = require("./mentions");
const { isAssigned } = require("./assignees");
const { documentAuthors, documentOwner, agentAuthored } = require("./document-metadata");
const { boardKindOf } = require("./properties");
const { notifyRound, mayResend } = require("./resend");
const { resolveAnchor, commentTopic, normalized } = require("./comment-anchor");
const { isPersonalTaskPath, parsePersonalTasks, MEMBER_FILE } = require("./task-note-format");
const { contentKeys } = require("./reveal");
const { parseTrailers, HOLD_MS, STALE_MS, GROUP_GAP_MS } = require("./editing");
const { diffKeys } = require("../ui/diff");
const { lineStarts, lineAt } = require("./excerpt");
let _docAst = null;
const compareIsoTime = (a, b) => (_docAst ||= require("../markdown/doc-ast")).compareIsoTime(a, b);

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const LAYOUT2_EVENTS = () => canonicalPath(`${ROOT}/${PLACES.events[1]}`);
const eventPatterns = new Map();
function eventPattern(prefix, monthly) {
  const key = `${monthly ? "m" : "f"}\0${prefix}`;
  let pat = eventPatterns.get(key);
  if (!pat) {
    const body = monthly ? `^${prefix}/\\d{4}-(?:0[1-9]|1[0-2])/[0-9a-f-]{36}\\.json$` : `^${prefix}/[0-9a-f-]{36}\\.json$`;
    eventPatterns.set(key, (pat = new RegExp(body)));
  }
  return pat;
}
const EVENT = {
  test: p => typeof p === "string" && (eventPattern(storePath(1, "events"), false).test(p) || eventPattern(LAYOUT2_EVENTS(), true).test(canonicalPath(p))),
};
const layout2Event = p => canonicalPath(p).startsWith(`${LAYOUT2_EVENTS()}/`);
const eventHome = (p, e) => (layout2Event(p) ? spelledLike(p, recordPath(2, "events", e.id, e.at)) : `${storePath(1, "events")}/${e.id}.json`);
const filedAsEvent = (p, e) => (layout2Event(p) ? p.slice(p.lastIndexOf("/") + 1) === `${e.id}.json` : p === eventHome(p, e));
const receiptHome = (p, e) => (layout2Event(p) ? spelledLike(p, recordPath(2, "admin", e.id, e.at)) : `${storePath(1, "admin")}/${e.id}.json`);
const BOARD = MEMBER_FILE("个人看板\\.md");
const DECISION_TAG = /(?:^|\s)#(?:decision|decision-needed|决策|待决策)(?![\w/-])/;
const MARKERS = /(?:^|\s)\^orbit-[A-Za-z0-9-]+(?=\s*$)|<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g;
const REGULAR = /^100(?:644|755)$/;
const CHUNK = 100, SIMILAR = 0.8;
const ASSISTED = /^Assisted-by:[ \t]*\S/mi;
const LINKS = /(!?\[\[)[^\]|\n]*(\|[^\]\n]*)?\]\]|\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(\s+"[^"\n]*")?\)/g;

const byTime = (a, b) => compareIsoTime(a.at, b.at) || String(a.id).localeCompare(String(b.id));
const limit = (v, fb) => (Number.isSafeInteger(v) && v >= 0 ? v : fb);
const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
const fatal = err => ["ENOENT", "EACCES", "ORBIT_GIT_DISPOSED"].includes(err?.code);
const mentionText = line => line.replace(MARKERS, " ").replace(/\s+/g, " ").trim();
const squash = keys => keys.join("").replace(/\s+/g, "");
const linkless = key => key.replace(LINKS, (m, open, alias, title) => (open ? `${open}${alias || ""}]]` : `](${title || ""})`));
const stripCode = line => line.replace(/(`+)[\s\S]*?\1/g, " ");
const roundLine = prefix => {
  const i = String(prefix || "").split("\n").findIndex(t => /^\s*(?:"orbit_notify_round"|'orbit_notify_round'|orbit_notify_round)\s*:/.test(t));
  return i < 0 ? 0 : i + 1;
};
const pushMap = (map, k, v) => {
  if (!map.has(k)) map.set(k, []);
  map.get(k).push(v);
};

function parseEvent(path, blob) {
  try {
    if (typeof blob?.text !== "string" || Buffer.byteLength(blob.text, "utf8") > MAX_BYTES) return null;
    const e = JSON.parse(blob.text), marked = plain(e) && has(e, "admin");
    envelope(e);
    if ((marked && !ADMIN_KINDS.includes(e.entity)) || !filedAsEvent(path, e)) return null;
    const creation = !e.parents.length;
    if (creation ? marked || e.patch.owner !== e.actor : has(e.patch, "owner")) return null;
    if (creation) validateFields(e.entity, e.patch, true);
    return e;
  } catch { return null; }
}

function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map();
  let hits = 0;
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    grams.set(g, (grams.get(g) || 0) + 1);
  }
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2), left = grams.get(g);
    if (left) {
      hits++;
      grams.set(g, left - 1);
    }
  }
  return (2 * hits) / (a.length + b.length - 2);
}

async function planBatch({ git, cursor }) {
  const head = await git.head();
  if (!head) return { action: "none", head: null };
  if (typeof cursor !== "string" || !cursor) return { action: "baseline", head };
  if (cursor === head) return { action: "none", head };
  if (!SHA.test(cursor) || !await git.exists(cursor)) return { action: "rewritten", head, cursor };
  if (await git.isAncestor(head, cursor)) return { action: "none", head };
  const base = await git.mergeBase(cursor, head);
  return base ? { action: "analyze", base, head } : { action: "rewritten", head, cursor };
}

async function analyzeBatch({
  git, actor, members = [], base, head, allowed, parseYaml, journal, locate = null,
  limits = { maxPaths: 2000, bulkFiles: 20 }, scope = null, commits: given = null, maintainers = [], final = false, takenAt = () => null, isAnnounced = () => false,
}) {
  if (!validLogin(actor) || !SHA.test(base || "") || !SHA.test(head || "")) throw new Error("Activity needs a reader login and base and head commits.");
  if (typeof allowed !== "function" || typeof parseYaml !== "function") throw new Error("Activity needs Identity's scope predicate and parseYaml.");
  const maxPaths = limit(limits?.maxPaths, 2000), bulkFiles = limit(limits?.bulkFiles, 20);
  const budget = Number.isFinite(limits?.budget) && limits.budget > 0 ? limits.budget : Infinity;
  const started = Date.now(), roster = Array.isArray(members) ? members : [];
  const only = scope && typeof scope.key === "string" && scope.key ? scope : null;
  const wantEvents = scope?.events !== false && !only, wantPages = scope?.pages !== false;
  const eventRoots = () => [...new Set([storePath(1, "events"), LAYOUT2_EVENTS(), spelledLike("Collaboration/x", LAYOUT2_EVENTS())])];
  const commits = Array.isArray(given) ? given : await git.log(base, head, { details: true });
  const changes = only?.renamed ? [{ status: "R", ...only.renamed }] : only ? await git.diff(base, head, only.paths) : await git.diff(base, head, !wantPages && wantEvents ? eventRoots() : []);
  const authorKey = a => (a?.login ? a.login : `email:${String(a?.email || "").toLowerCase()}`);
  const fromChange = a => !only || !only.sender || authorKey(a) === only.sender;
  const rows = new Map(), notices = new Map(), touched = new Map(), failed = new Map();
  const fails = (p, error, more = {}) => {
    if (fatal(error)) throw error;
    if (!failed.has(p)) failed.set(p, { path: p, error, ...more });
  };
  for (const c of commits) {
    for (const entry of c.paths || []) {
      for (const p of new Set([entry.path, entry.oldPath].filter(Boolean))) {
        pushMap(touched, p, {
          login: c.login || null, email: String(c.email || "").toLowerCase(), at: c.at || 0,
          deleted: entry.status === "D", assisted: ASSISTED.test(String(c.message || "")),
        });
      }
    }
  }
  const assistedBy = (who, a) => {
    const l = a?.login || null, e = String(a?.email || "").toLowerCase();
    return (who || []).some(x => x.assisted && (l ? x.login === l : Boolean(e) && x.email === e));
  };
  const soleAuthor = who => {
    const set = new Set(who.map(e => e.login || `email:${e.email}`));
    return set.size === 1 && !who.some(e => e.login === actor) ? { login: who[0].login, email: who[0].email } : null;
  };
  const headAt = commits.reduce((m, c) => Math.max(m, c.at || 0), 0) || Date.now();
  const touchers = ch => [...new Set([ch.path, ch.oldPath].filter(Boolean))].flatMap(p => touched.get(p) || []).sort((a, b) => a.at - b.at);
  const latestAt = (who, a = null) => {
    const e = String(a?.email || "").toLowerCase(), own = a ? who.filter(x => (a.login ? x.login === a.login : x.email === e)) : who;
    return (own.length ? own : who).reduce((m, x) => Math.max(m, x.at), 0) || headAt;
  };
  const notice = (reason, p, key) => {
    const id = rowId(actor, "notice", reason, p || "", key || "");
    if (!notices.has(id)) notices.set(id, { id, kind: "notice", reason, ...(p ? { path: p } : {}), at: latestAt(touched.get(p) || []) });
  };
  const add = fields => {
    const sender = fields.sender ?? "";
    if (sender === actor || rows.has(fields.id)) return;
    rows.set(fields.id, {
      path: "", line: 0, eventId: "", commentId: "", topicKind: "", topicId: "", decisionId: "",
      agent: false, request: false, count: 1, head, senders: sender ? [sender] : [], ...fields, sender,
    });
  };
  const permitted = p => { try { return allowed(p) === true; } catch { return false; } };
  const visible = p => typeof p === "string" && safePath(p) && !protectedPath(p) && !inStore(p) && permitted(p);
  const managed = p => isPersonalTaskPath(p) || BOARD.test(p);

  const leaf = p => p.split("/").at(-1), blobOf = ch => (ch.status === "D" ? ch.oldBlob : ch.newBlob) || "";
  const unseen = { A: { names: new Map(), blobs: new Set() }, D: { names: new Map(), blobs: new Set() } };
  for (const ch of changes) {
    if (!unseen[ch.status] || visible(ch.path)) continue;
    const u = unseen[ch.status], b = blobOf(ch);
    if (b) u.blobs.add(b);
    pushMap(u.names, leaf(ch.path), { path: ch.path, blob: b });
  }
  const movedUnseen = ch => {
    if (!(ch.status in unseen)) return false;
    const opp = unseen[ch.status === "D" ? "A" : "D"], b = blobOf(ch);
    if (b) return opp.blobs.has(b);
    const hits = opp.names.get(leaf(ch.path));
    return Boolean(hits && hits.some(h => !h.blob));
  };

  const eventFiles = [], pages = [], taskFiles = [];
  for (const ch of changes) {
    const who = touchers(ch);
    if (who.every(e => e.login === actor)) continue;
    if (ch.status === "A" && EVENT.test(ch.path) && REGULAR.test(ch.newMode || "100644")) {
      if (wantEvents && (!scope?.eventPaths || scope.eventPaths.includes(ch.path))) eventFiles.push({ change: ch, who });
      continue;
    }
    if (!wantPages) continue;
    if ([ch.path, ch.oldPath].some(p => p && isPersonalTaskPath(p))) {
      if (visible(ch.path) && !movedUnseen(ch) && (ch.status !== "R" || visible(ch.oldPath))) taskFiles.push({ change: ch, who });
      continue;
    }
    if (!visible(ch.path) || managed(ch.path) || movedUnseen(ch)) continue;
    if (ch.status === "R" && (!visible(ch.oldPath) || managed(ch.oldPath))) continue;
    pages.push({ change: ch, who });
  }
  let chain;
  const split = async () => {
    if (chain === undefined) chain = typeof git.ancestry === "function" ? await git.ancestry(base, head) : [...new Set([...commits.map(c => c.sha), head])];
    return chain.length > 1 ? { rows: [], notices: [], failed: [], tooLarge: { commits: [...chain] } } : null;
  };
  const overBudget = () => Date.now() - started > budget;
  if (eventFiles.length + pages.length + taskFiles.length > maxPaths) {
    const parts = await split();
    if (parts) return parts;
  }

  const batch = new Map(), authors = new Map(), eventWho = new Map(), records = new Map(), histories = new Map();
  const recordOf = (kind, id) => {
    const k = `${kind}/${id}`;
    if (!records.has(k)) {
      let f = null;
      try { f = journal?.get?.(kind, id) || null; } catch {}
      records.set(k, f);
    }
    return records.get(k);
  };
  const hiddenOf = (kind, id) => { try { return Boolean(id && journal?.hidden?.(kind, id)); } catch { return false; } };
  const historyOf = (kind, id) => {
    const k = `${kind}/${id}`;
    if (histories.has(k)) return histories.get(k);
    const all = new Map();
    for (const ev of recordOf(kind, id)?.history || []) if (ev?.id) all.set(ev.id, ev);
    for (const ev of batch.get(k) || []) all.set(ev.id, ev);
    const sorted = [...all.values()].sort(byTime);
    histories.set(k, sorted);
    return sorted;
  };
  const valuesOf = (kind, id) => {
    const rec = recordOf(kind, id);
    if (rec?.values) return { ...rec.values, ...(Array.isArray(rec.assignees) ? { assignees: rec.assignees } : {}), ...(Array.isArray(rec.waiting) ? { waiting: rec.waiting } : {}), ...(rec.source?.path ? { sourcePath: rec.source.path } : {}) };
    const root = historyOf(kind, id).find(e => !e.parents?.length);
    return root ? { ...root.patch, owner: root.patch.owner || root.actor } : null;
  };
  const senderOf = ev => {
    const by = authors.get(ev.id);
    return by && valuesOf(ev.entity, ev.entityId)?.owner === ev.actor ? by : ev.actor;
  };
  const agentOf = ev => assistedBy(eventWho.get(ev.id), { login: senderOf(ev) });
  const latest = (kind, id, field) => {
    let val;
    for (const ev of historyOf(kind, id)) if (has(ev.patch, field)) val = ev.patch[field];
    return val;
  };
  const ancestors = (ev, kind, id) => {
    const known = new Map(historyOf(kind, id).map(i => [i.id, i])), seen = new Set(), stack = [...ev.parents], found = [];
    while (stack.length) {
      const p = known.get(stack.pop());
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      found.push(p);
      stack.push(...(p.parents || []));
    }
    return found.sort(byTime);
  };
  const priorOf = (ev, kind, id) => {
    const found = ancestors(ev, kind, id), inside = new Set(found.map(i => i.id)), waiting = new Map(), children = new Map(), prior = {};
    for (const item of found) {
      const ps = (item.parents || []).filter(p => inside.has(p));
      waiting.set(item.id, ps.length);
      for (const p of ps) pushMap(children, p, item);
    }
    const ready = found.filter(i => !waiting.get(i.id));
    while (ready.length) {
      ready.sort(byTime);
      const item = ready.shift();
      Object.assign(prior, item.patch);
      for (const child of children.get(item.id) || []) {
        waiting.set(child.id, waiting.get(child.id) - 1);
        if (!waiting.get(child.id)) ready.push(child);
      }
    }
    return prior;
  };
  const hit = text => {
    let all = false;
    for (const s of mentionSpans(typeof text === "string" ? text : "", roster)) {
      if (s.login === actor) return "direct";
      if (s.all === true) all = true;
    }
    return all ? "all" : null;
  };
  const headTexts = new Map();
  const headText = async p => {
    if (!headTexts.has(p)) {
      const blob = (await git.blobs([`${head}:${p}`])).get(`${head}:${p}`);
      if (blob?.tooLarge) notice("file-too-large", p, String(blob.size));
      headTexts.set(p, typeof blob?.text === "string" ? blob.text : null);
    }
    return headTexts.get(p);
  };
  const frontmatter = raw => { try { const v = splitFrontmatter(raw, parseYaml).properties; return plain(v) ? v : {}; } catch { return {}; } };
  const ownsPage = fm => documentAuthors(fm).includes(actor) || documentOwner(fm) === actor;

  const loaded = [], paths = new Map();
  const eventFails = (ev, error) => fails(paths.get(ev.id), error, { eventId: ev.id, commentId: ev.entity === "comment" ? ev.entityId : "" });
  if (eventFiles.length) {
    const name = ch => ch.path.slice(ch.path.lastIndexOf("/") + 1);
    const specs = ch => [`${base}:${LEGACY_ROOT}/${name(ch)}`, ...(layout2Event(ch.path) ? [`${base}:${storePath(1, "events")}/${name(ch)}`] : [])];
    const mirrors = await git.blobs(eventFiles.flatMap(({ change }) => specs(change)), { check: true });
    const fresh = eventFiles.filter(({ change }) => specs(change).every(s => { const f = mirrors.get(s); return !f || f.missing; }));
    const bodies = fresh.length ? await git.blobs(fresh.map(({ change }) => `${head}:${change.path}`)) : new Map();
    const token = {};
    const packedOf = async (ev, key) => {
      try { const copy = await journal?.packedEvent?.(ev.id, key, token); return Boolean(copy) && stable(copy) === stable(ev); }
      catch (err) { eventFails(ev, err); return false; }
    };
    for (const { change } of fresh) {
      const ev = parseEvent(change.path, bodies.get(`${head}:${change.path}`));
      if (!ev) { notice("event-unreadable", change.path); continue; }
      const key = `${ev.entity}/${ev.entityId}`;
      paths.set(ev.id, change.path);
      pushMap(batch, key, ev);
      if (!await packedOf(ev, key)) {
        loaded.push(ev);
        eventWho.set(ev.id, touched.get(change.path) || []);
      }
    }
    const candidates = loaded.filter(e => e.parents.length && e.admin !== true && ADMIN_KINDS.includes(e.entity));
    if (candidates.length) {
      let receipts = new Map();
      try { receipts = await git.blobs(candidates.map(e => `${head}:${receiptHome(paths.get(e.id), e)}`)); }
      catch (err) { for (const e of candidates) eventFails(e, err); }
      for (const e of candidates) {
        const blob = receipts.get(`${head}:${receiptHome(paths.get(e.id), e)}`);
        if (typeof blob?.text !== "string") continue;
        try {
          const r = JSON.parse(blob.text);
          adminReceiptEnvelope(r);
          if (r.event === e.id && r.entity === e.entity && r.entityId === e.entityId && r.at === e.at && r.owner === e.actor) authors.set(e.id, r.admin);
        } catch {}
      }
    }
    if (loaded.length && typeof journal?.thaw === "function") {
      const users = new Map();
      for (const e of loaded) {
        const p = e.patch;
        for (const k of new Set([
          `${e.entity}/${e.entityId}`, ...(p.decisionId ? [`decision/${p.decisionId}`] : []), ...(p.documentId ? [`comment/${p.documentId}`] : []),
          ...(p.commentId ? [`comment/${p.commentId}`] : []), ...(p.parentId ? [`${e.entity === "task" ? "task" : "comment"}/${p.parentId}`] : []),
        ])) pushMap(users, k, e);
      }
      const cold = k => typeof journal.isCold !== "function" || journal.isCold(k.slice(0, k.indexOf("/")), k.slice(k.indexOf("/") + 1)) === true;
      const thaw = async keys => {
        try { await journal.thaw({ keys }); }
        catch (err) {
          if (keys.length > 1) for (const k of keys.filter(cold)) await thaw([k]);
          else if (err?.code === "ORBIT_PACK") for (const e of users.get(keys[0])) eventFails(e, err);
        }
      };
      const list = [...users.keys()];
      for (let at = 0; at < list.length; at += 1000) {
        const keys = list.slice(at, at + 1000);
        if (!scope?.eventPaths || keys.some(cold)) await thaw(keys);
      }
    }
    records.clear();
    histories.clear();
  }

  const topicContext = async (topic, values, id) => {
    if (topic.kind === "document") {
      const root = topic.id === id ? values : valuesOf("comment", topic.id), anchor = root?.anchor;
      if (!plain(anchor) || typeof anchor.path !== "string") return null;
      let location = null;
      try { location = locate ? await locate(topic.id) : null; } catch {}
      const p = typeof location?.path === "string" && location.path ? location.path : anchor.path;
      return visible(p) ? { path: p, location, readable: !managed(p) } : null;
    }
    const info = valuesOf(topic.kind, topic.id), p = typeof info?.sourcePath === "string" ? info.sourcePath : "";
    return p && (!permitted(p) || protectedPath(p)) ? null : { path: p, info };
  };
  const anchoredLine = async (ctx, anchor) => {
    const raw = await headText(ctx.path);
    if (raw === null) return 0;
    const text = normalized(raw), loc = ctx.location;
    let found = loc?.status === "attached" && loc.path === ctx.path && Number.isInteger(loc.from) && Number.isInteger(loc.to) && text.slice(loc.from, loc.to) === anchor.quote
      ? { from: loc.from, to: loc.to } : null;
    if (!found) try { const res = resolveAnchor(anchor, raw); if (res.status === "attached") found = res; } catch {}
    if (!found) return 0;
    const lines = text.split("\n"), first = text.slice(0, found.from).split("\n").length;
    const spanLen = text.slice(found.from, found.to).replace(/\n$/, "").split("\n").length;
    const wanted = range(first, first + Math.min(spanLen, 500)).filter(l => lines[l - 1]?.trim());
    return [...(await git.blame(head, ctx.path, wanted)).values()].some(a => a.login === actor) ? first : 0;
  };
  const threadOwner = (topic, values, id) => {
    if (topic.kind === "document") return topic.id === id ? values.owner : valuesOf("comment", topic.id)?.owner;
    let owner = values.owner, parent = values.parentId || "", guard = 0;
    while (parent && guard++ < 1000) {
      const next = valuesOf("comment", parent);
      if (!next) break;
      owner = next.owner;
      parent = next.parentId || "";
    }
    return owner;
  };
  let joinedAt = null;
  const joined = topic => {
    if (!joinedAt) {
      joinedAt = new Map();
      let list = [];
      try { list = journal?.list?.("comment") || []; } catch {}
      for (const r of list) {
        if (r?.values?.owner !== actor || r.values.deleted) continue;
        const own = commentTopic(r.values), k = `${own.kind}:${own.id}`, at = r.history?.[0]?.at || "";
        if (!joinedAt.has(k) || compareIsoTime(at, joinedAt.get(k)) < 0) joinedAt.set(k, at);
      }
    }
    return joinedAt.get(`${topic.kind}:${topic.id}`);
  };

  for (const ev of loaded.sort(byTime)) {
    if ((!final && failed.has(paths.get(ev.id))) || senderOf(ev) === actor) continue;
    try {
      if (ev.entity === "comment") {
        const id = ev.entityId, creation = !ev.parents.length, values = creation ? { ...ev.patch, owner: ev.actor } : valuesOf("comment", id);
        if (!values || ev.patch.deleted === true || latest("comment", id, "deleted") === true || hiddenOf("comment", id) || (!creation && !has(ev.patch, "text"))) continue;
        const topic = commentTopic(values);
        if (!topic.id || (topic.kind === "decision" && hiddenOf("decision", topic.id)) || (topic.kind === "document" && hiddenOf("comment", topic.id))) continue;
        const ctx = await topicContext(topic, values, id);
        if (!ctx) continue;
        const sender = senderOf(ev), group = topic.kind === "document" ? `thread:document:${ctx.path}:${sender}` : `thread:${topic.kind}:${topic.id}:${sender}`;
        const row = (key, reason, line = 0) => add({
          id: key, group, kind: "comment", reason, sender, path: ctx.path, line, eventId: ev.id, commentId: id,
          topicKind: topic.kind, topicId: topic.id, decisionId: topic.kind === "decision" ? topic.id : "", agent: agentOf(ev), at: Date.parse(ev.at),
        });
        const mention = hit(ev.patch.text);
        if (mention && (creation || !ancestors(ev, "comment", id).some(i => hit(i.patch.text)))) {
          row(rowId(actor, "comment-mention", id), mention === "all" ? "comment-mention-all" : "comment-mention");
          continue;
        }
        if (!creation) continue;
        const parentId = values.parentId || "", key = rowId(actor, "comment", ev.id);
        if (parentId && valuesOf("comment", parentId)?.owner === actor) {
          row(key, "replied-to-you");
          continue;
        }
        if (topic.kind === "document" && !parentId && topic.id === id && ctx.readable) {
          if (values.anchor?.kind === "range") {
            const line = await anchoredLine(ctx, values.anchor);
            if (line) {
              row(key, "commented-your-text", line);
              continue;
            }
          }
          if (["range", "document"].includes(values.anchor?.kind)) {
            const raw = await headText(ctx.path);
            if (raw !== null && ownsPage(frontmatter(raw))) {
              row(key, "commented-your-document");
              continue;
            }
          }
        }
        if (topic.kind === "task" && ctx.info && (ctx.info.owner === actor || isAssigned({ ...ctx.info, values: ctx.info }, actor))) {
          row(key, "commented-your-task");
          continue;
        }
        if (topic.kind === "decision" && ctx.info?.owner === actor) {
          row(key, "commented-your-decision");
          continue;
        }
        const first = joined(topic);
        if (threadOwner(topic, values, id) === actor || (first !== undefined && compareIsoTime(first, ev.at) < 0)) row(key, "replied-in-thread");
      } else if (ev.entity === "decision") {
        const id = ev.entityId, patch = ev.patch;
        if (hiddenOf("decision", id)) continue;
        const values = valuesOf("decision", id) || {};
        if (!values.owner || (ev.actor !== values.owner && ev.admin !== true)) continue;
        const sender = senderOf(ev), prior = priorOf(ev, "decision", id), after = f => (has(patch, f) ? patch[f] : prior[f]);
        const row = (reason, key) => add({
          id: key, group: `decision:${id}`, kind: "decision", reason, sender, eventId: ev.id,
          topicKind: "decision", topicId: id, decisionId: id, agent: agentOf(ev), at: Date.parse(ev.at),
        });
        if (has(patch, "status") || has(patch, "outcome")) {
          const status = after("status"), outcome = after("outcome");
          if (status === "closed" && (outcome || after("mode") === "multiple") && !(prior.status === "closed" && prior.outcome === outcome)) {
            const elig = Array.isArray(values.eligible) ? values.eligible : [];
            if (!elig.length || elig.includes(actor) || recordOf("ballot", `${id}--${actor}`)) row("decision-result", rowId(actor, "decision-result", id, ev.id));
            continue;
          }
        }
        if (!ev.parents.length || after("status") !== "open" || isReviewDecision({ title: after("title"), options: after("options") })) continue;
        if (!RECHECK_FIELDS.some(f => has(patch, f) && has(prior, f) && stable(patch[f]) !== stable(prior[f]))) continue;
        const elig = after("eligible");
        if (!Array.isArray(elig) || !elig.length || elig.includes(actor)) row("decision-edited", rowId(actor, "decision-edited", id, ev.id));
      } else if (ev.entity === "task") {
        const id = ev.entityId, patch = ev.patch;
        if (!has(patch, "status") || patch.status !== "done" || !ev.parents.length || hiddenOf("task", id)) continue;
        const values = valuesOf("task", id) || {};
        if (values.owner !== actor || values.archived === true || priorOf(ev, "task", id).status === "done") continue;
        add({
          id: rowId(actor, "task-completed", id, ev.id), group: `task-done:${id}`, kind: "task", reason: "completed-your-task",
          sender: senderOf(ev), path: typeof values.sourcePath === "string" ? values.sourcePath : "", eventId: ev.id,
          topicKind: "task", topicId: id, agent: agentOf(ev), at: Date.parse(ev.at),
        });
      }
    } catch (err) { eventFails(ev, err); }
  }

  const self = roster.find(m => String(m?.id || m?.login || "").toLowerCase() === actor) || {};
  const names = [actor, self.label, self.alias, ...(Array.isArray(self.aliases) ? self.aliases : [])]
    .filter(n => typeof n === "string" && n.trim()).map(n => n.trim().normalize("NFKC").toLowerCase());
  const parsePage = raw => {
    const read = parse => splitFrontmatter(raw, parse);
    let page;
    try { page = read(parseYaml); } catch { page = read(null); }
    const { properties, body, offset, prefix } = page;
    const lines = body.split("\n");
    return {
      properties: plain(properties) ? properties : {},
      body, offset, prefix, lines, keys: lines.map(mentionText),
      size: lines.length - (!body || body.endsWith("\n") ? 1 : 0),
    };
  };
  const mentionLines = body => {
    const result = new Map(), starts = lineStarts(body);
    for (const s of mentionSpans(body, roster)) {
      const direct = s.login === actor;
      if (!direct && s.all !== true) continue;
      const l = lineAt(starts, s.from), e = result.get(l) || { direct: 0, all: 0 };
      e[direct ? "direct" : "all"]++;
      result.set(l, e);
    }
    for (const e of result.values()) e.count = e.direct + e.all;
    return result;
  };
  const total = lines => [...lines.values()].reduce((s, e) => s + e.count, 0);
  const specsOf = ch => ({
    old: ch.status !== "A" && REGULAR.test(ch.oldMode || "100644") ? `${base}:${ch.oldPath || ch.path}` : null,
    next: ch.status !== "D" && REGULAR.test(ch.newMode || "100644") ? `${head}:${ch.path}` : null,
  });
  const versions = (ch, blobs) => {
    const spec = specsOf(ch), o = spec.old ? blobs.get(spec.old) : null, n = spec.next ? blobs.get(spec.next) : null;
    if (o?.tooLarge || n?.tooLarge) { notice("file-too-large", ch.path, ch.newBlob || ch.oldBlob || head); return null; }
    if ((spec.old && typeof o?.text !== "string") || (spec.next && typeof n?.text !== "string")) { fails(ch.path, new Error("Git has no text for this page.")); return null; }
    return { old: spec.old ? o.text : null, next: spec.next ? n.text : null };
  };

  const taskTexts = [], changedPages = new Set();
  const page = async ({ change, who }, blobs) => {
    const p = change.path, texts = versions(change, blobs);
    if (!texts) return;
    const before = texts.old !== null ? parsePage(texts.old) : null, after = texts.next !== null ? parsePage(texts.next) : null;
    const board = [before, after].map(i => i && boardKindOf(p, i.properties));
    if ((!before && !after) || board.some(Boolean)) {
      if (board.includes("personal-tasks")) taskTexts.push({ change, who, ...texts });
      return;
    }
    const readerTouched = who.some(e => e.login === actor), sole = soleAuthor(who);
    const agent = agentAuthored((after || before).properties), fileLine = (i, idx) => i.offset + idx + 1;
    const all = before && after ? diffKeys(before.keys, after.keys) : [{ a0: 0, a1: before ? before.lines.length : 0, b0: 0, b1: after ? after.lines.length : 0 }];
    const oldPlain = (before?.keys || []).map(linkless), newPlain = (after?.keys || []).map(linkless);
    const significant = all.filter(h => squash(oldPlain.slice(h.a0, h.a1)) !== squash(newPlain.slice(h.b0, h.b1)));
    if (significant.length) changedPages.add(p);
    const keysAt = (line, endLine = line) => { try { return texts.next !== null && line > 0 ? contentKeys(texts.next, line - 1, Math.max(line, endLine) - 1) : {}; } catch { return {}; } };
    const took = takenAt(p, head);
    const idOf = (key, nth, round) => {
      const id = mentionId(actor, p, key, nth, { round });
      return took && !isAnnounced(id, p, head) ? mentionId(actor, p, key, nth, { took, round }) : id;
    };
    const docRow = (kind, reason, author, { id, line = 0, endLine = 0, request = false, added = 0, removed = 0, keys = {}, since = "", parts }) => {
      if (!fromChange(author)) return;
      const sender = author?.login || "", at = only?.at || latestAt(who, author);
      const chInfo = kind === "edit" && sender && since ? { change: { path: p, base: since, head, editor: sender, at: new Date(at).toISOString() } } : {};
      add({
        id, group: `doc:${p}:${sender}${took ? `:${took.sha}` : ""}`, kind, reason, sender, path: p, line, agent: agent || assistedBy(who, author),
        request, at, ...(added ? { added } : {}), ...(removed ? { removed } : {}), ...(endLine > line ? { endLine } : {}),
        ...keys, ...(since ? { base: since } : {}), ...chInfo, ...(parts ? { parts } : {}),
      });
    };

    let wanted = 0, candidates = [], counted = new Map(), resend = null;
    if (after) {
      const oldLines = before ? mentionLines(before.body) : new Map(), newLines = mentionLines(after.body);
      wanted = total(newLines) - total(oldLines);
      const round = notifyRound(after.properties);
      if (before && newLines.size && round > notifyRound(before.properties)) {
        const line = roundLine(after.prefix), author = !line ? null : sole || (await git.blame(head, p, [line])).get(line) || null;
        if (author?.login && mayResend(author.login, before.properties, maintainers)) resend = { round, author };
      }
      if (newLines.size) {
        const addedSet = new Set(all.flatMap(h => range(h.b0, h.b1))), removedSet = new Set(all.flatMap(h => range(h.a0, h.a1))), moved = new Map();
        for (const i of removedSet) {
          const k = before.keys[i];
          if (k) moved.set(k, (moved.get(k) || 0) + 1);
        }
        for (const [j, entry] of [...newLines].sort((a, b) => a[0] - b[0])) {
          const k = after.keys[j], isNew = addedSet.has(j) && !(moved.get(k) > 0);
          if (!isNew) {
            if (addedSet.has(j)) moved.set(k, moved.get(k) - 1);
            if (!resend) {
              counted.set(k, (counted.get(k) || 0) + entry.count);
              continue;
            }
          }
          candidates.push({ j, key: k, entry, similar: false, isNew });
        }
        if (resend) wanted = total(newLines);
        else {
          const previous = before ? [...oldLines.keys()].filter(i => removedSet.has(i)).map(i => before.keys[i]) : [];
          const comparable = previous.length * candidates.length <= 250000;
          if (comparable) for (const item of candidates) item.similar = previous.some(k => dice(k, item.key) >= SIMILAR);
          wanted = Math.max(wanted, comparable && after.properties.orbit_notify_rewrites !== false ? candidates.filter(i => !i.similar).reduce((s, i) => s + i.entry.count, 0) : 0);
        }
      }
      if (wanted <= 0) candidates = [];
    }
    const edits = before ? significant : [], pageOwner = Boolean(before) && (ownsPage(before.properties) || Boolean(after && ownsPage(after.properties)));
    const removing = edits.some(h => range(h.a0, h.a1).some(i => before.keys[i]));
    const addedLines = after && (removing || pageOwner) ? edits.flatMap(h => range(h.b0, h.b1).filter(j => after.keys[j])) : [];
    const gained = Boolean(after) && resolveAssignments(after.properties.orbit_assignees, roster).includes(actor)
      && !(before && resolveAssignments(before.properties.orbit_assignees, roster).includes(actor));
    let assignment = [];
    if (gained) {
      const old = new Map(), lines = after.prefix.split("\n");
      for (const t of (before?.prefix || "").split("\n")) old.set(t.trim(), (old.get(t.trim()) || 0) + 1);
      const changed = lines.map((text, idx) => ({ text, line: idx + 1 })).filter(({ text }) => {
        const k = text.trim();
        if (!k || k === "---" || k === "...") return false;
        if (old.get(k) > 0) { old.set(k, old.get(k) - 1); return false; }
        return true;
      });
      const start = lines.findIndex(t => /^orbit_assignees\s*:/.test(t));
      let end = start;
      while (start >= 0 && end + 1 < lines.length && /^(?:\s|-)/.test(lines[end + 1])) end++;
      assignment = [
        ...changed.filter(({ line }) => start >= 0 && line - 1 >= start && line - 1 <= end),
        ...changed.filter(({ text }) => names.some(n => text.toLowerCase().includes(n))),
        ...changed,
      ];
    }
    const headLines = [...new Set([...candidates.filter(i => !resend || i.isNew).map(i => fileLine(after, i.j)), ...addedLines.map(j => fileLine(after, j)), ...assignment.map(i => i.line)])];
    const headAuthors = sole || !headLines.length ? new Map() : await git.blame(head, p, headLines);
    const authorAt = line => sole || headAuthors.get(line) || { login: null, email: "" };

    const picks = candidates.map(i => ({ ...i, line: fileLine(after, i.j), author: !i.isNew && resend ? resend.author : authorAt(fileLine(after, i.j)) }))
      .sort((a, b) => Number(a.similar) - Number(b.similar) || Number(a.author.login === actor) - Number(b.author.login === actor) || a.j - b.j);
    let remaining = wanted;
    const mentioned = new Map();
    for (const item of picks) {
      if (remaining <= 0) break;
      if (voteFenceLine(after.lines[item.j + 1])) continue;
      const req = DECISION_TAG.test(stripCode(after.lines[item.j]));
      for (let k = 0; k < item.entry.count && remaining > 0; k++, remaining--) {
        const occ = counted.get(item.key) || 0;
        counted.set(item.key, occ + 1);
        if (item.author.login === actor || !fromChange(item.author)) continue;
        const sender = item.author.login || "";
        const found = mentioned.get(sender) || { lines: [], request: false, direct: false };
        found.request ||= req;
        found.direct ||= item.entry.direct > 0;
        if (found.lines.length < MAX_PARTS) {
          const id = idOf(item.key, occ, !item.isNew && resend ? resend.round : 0);
          found.lines.push({ id, item });
        }
        mentioned.set(sender, found);
      }
    }
    for (const { lines, request, direct } of mentioned.values()) {
      lines.sort((a, b) => a.item.j - b.item.j);
      const unread = only?.mentionRead ? lines.filter(l => !only.mentionRead(l.id)) : lines;
      const selected = unread.length ? unread : lines, { id, item } = selected[0];
      docRow("mention", request ? "decision-request" : direct ? "mention" : "mention-all", item.author, {
        id, line: item.line, request, keys: keysAt(item.line), parts: only && selected.length > 1 ? selected.map(l => l.id) : null,
      });
    }
    if (edits.length) {
      const marks = new Map(), sizes = new Map();
      const mark = (author, field, line) => {
        const s = author?.login || "", e = marks.get(s) || { author, text: null, page: null };
        if (e[field] === null || line < e[field]) e[field] = line;
        marks.set(s, e);
      };
      const grow = (s, ls, rem) => {
        const e = sizes.get(s) || { lines: new Set(), removed: 0 };
        for (const l of ls) e.lines.add(l);
        e.removed += rem;
        sizes.set(s, e);
      };
      const replaced = [], deletions = [];
      for (const h of edits) {
        const gone = range(h.a0, h.a1).filter(i => before.keys[i]), fresh = after ? range(h.b0, h.b1).filter(j => after.keys[j]) : [];
        const writers = addedLines.length ? fresh.map(j => ({ line: fileLine(after, j), author: authorAt(fileLine(after, j)) })).filter(i => i.author.login !== actor && fromChange(i.author)) : [];
        for (const s of new Set(writers.map(i => i.author.login || ""))) grow(s, writers.filter(i => (i.author.login || "") === s).map(i => i.line), gone.length);
        if (pageOwner) for (const { line, author } of writers) mark(author, "page", line);
        if (!gone.length) continue;
        if (writers.length) replaced.push({ gone, writers });
        else if (!fresh.length && !readerTouched) deletions.push({ h, gone });
      }
      const baseLines = [...new Set([...replaced, ...deletions].flatMap(i => i.gone.map(idx => fileLine(before, idx))))];
      const baseAuthors = baseLines.length ? await git.blame(base, change.oldPath || p, baseLines) : new Map();
      const readerWrote = gone => gone.some(i => baseAuthors.get(fileLine(before, i))?.login === actor);
      for (const { gone, writers } of replaced) if (readerWrote(gone)) for (const { line, author } of writers) mark(author, "text", line);
      const removal = deletions.find(({ gone }) => readerWrote(gone));
      if (removal) {
        const others = who.filter(e => e.login !== actor), remover = [...others].reverse().find(e => e.deleted) || others.at(-1);
        if (remover) {
          mark({ login: remover.login, email: remover.email }, "text", after ? Math.min(fileLine(after, removal.h.b0), after.offset + after.size) : 0);
          grow(remover.login || "", [], removal.gone.length);
        }
      }
      for (const [sender, entry] of marks) {
        const line = entry.text ?? entry.page, written = sizes.get(sender)?.lines || new Set();
        let endLine = line;
        while (written.has(endLine + 1) || (written.has(endLine + 2) && !after?.keys[endLine + 1 - after.offset - 1])) endLine += written.has(endLine + 1) ? 1 : 2;
        docRow("edit", entry.text !== null ? "edited-your-text" : "edited-your-page", entry.author, {
          id: rowId(actor, "edit", p, sender, only ? only.key : head), line, endLine,
          added: written.size, removed: sizes.get(sender)?.removed || 0, keys: keysAt(line, endLine), since: base,
        });
      }
    }
    if (gained) {
      const pick = assignment.map(i => ({ line: i.line, author: authorAt(i.line) })).find(i => i.author.login !== actor);
      if (pick) docRow("assignment", "assigned-page", pick.author, { id: rowId(actor, "assignment", p, only ? only.key : head), line: pick.line });
    }
  };

  const runChunks = async (list, fn) => {
    for (let i = 0; i < list.length; i += CHUNK) {
      if (overBudget()) { const parts = await split(); if (parts) return parts; }
      const chunk = list.slice(i, i + CHUNK), blobs = await git.blobs(chunk.flatMap(({ change }) => Object.values(specsOf(change)).filter(Boolean)));
      for (const item of chunk) await fn(item, blobs);
    }
    return null;
  };
  const cutPages = await runChunks(pages, async (item, blobs) => {
    try { await page(item, blobs); } catch (err) { fails(item.change.path, err); }
  });
  if (cutPages) return cutPages;
  const cutTasks = await runChunks(taskFiles, (item, blobs) => {
    const texts = versions(item.change, blobs);
    if (texts) taskTexts.push({ ...item, ...texts });
  });
  if (cutTasks) return cutTasks;

  const blocks = text => {
    if (text === null) return [];
    try { return parsePersonalTasks(text)?.tasks || []; }
    catch { return null; }
  };
  const tasked = taskTexts.map(i => ({ ...i, before: blocks(i.old), after: blocks(i.next) }));
  const earlier = new Map(), earlierStatus = new Map();
  for (const { before } of tasked) {
    for (const t of before || []) {
      earlier.set(t.data.id, t.data.assignees);
      earlierStatus.set(t.data.id, t.data.status);
    }
  }
  for (const { change, who, next, before, after } of tasked) {
    if (!before || !after) continue;
    const assigned = after.filter(({ data }) => data.assignees.includes(actor) && !data.archived && !["done", "canceled"].includes(data.status) && !(earlier.get(data.id) || []).includes(actor));
    const completed = after.filter(({ data }) => data.owner === actor && !data.archived && data.status === "done" && earlierStatus.has(data.id) && earlierStatus.get(data.id) !== "done");
    const fresh = [...assigned.map(task => ({ task, done: false })), ...completed.map(task => ({ task, done: true }))];
    if (!fresh.length) continue;
    try {
      const starts = lineStarts(next), lineOf = off => lineAt(starts, off) + 1, sole = soleAuthor(who);
      const picks = fresh.map(({ task, done }) => {
        const meta = /^[^\r\n]*<!-- orbit-meta -->/m.exec(task.text);
        return { task, done, lines: [lineOf(task.start), ...(meta ? [lineOf(task.start + meta.index)] : []), lineOf(task.primaryStart)] };
      });
      const blamed = sole ? new Map() : await git.blame(head, change.path, picks.flatMap(p => p.lines));
      for (const { task, done, lines } of picks) {
        const order = done ? [lines.at(-1), ...lines.slice(0, -1)] : lines;
        const author = sole || order.map(l => blamed.get(l) || { login: null, email: "" }).find(i => i.login !== actor);
        if (!author || !fromChange(author)) continue;
        add({
          id: rowId(actor, done ? "task-completed" : "assigned-task", task.data.id, ...(done ? [only ? only.key : head] : [])),
          group: `${done ? "task-done" : "task"}:${task.data.id}`, kind: done ? "task" : "assignment",
          reason: done ? "completed-your-task" : "assigned-task", sender: author.login || "", path: change.path,
          line: lines[0], topicKind: "task", topicId: task.data.id, agent: assistedBy(who, author), at: only?.at || latestAt(who, author),
        });
      }
    } catch (err) { fails(change.path, err); }
  }

  const changedBy = new Map();
  for (const { change, who } of pages) {
    for (const e of who) {
      if (e.login === actor || !changedPages.has(change.path)) continue;
      const k = e.login || "";
      if (!changedBy.has(k)) changedBy.set(k, new Set());
      changedBy.get(k).add(change.path);
    }
  }
  for (const [sender, files] of changedBy) {
    if (only || files.size <= bulkFiles) continue;
    const own = [...rows.values()].filter(r => r.kind === "edit" && r.sender === sender);
    if (!own.length) continue;
    for (const r of own) rows.delete(r.id);
    add({
      id: rowId(actor, "summary", sender, head), group: `doc:*:${sender}`, kind: "summary", reason: "bulk-change",
      sender, path: own.map(r => r.path).sort()[0], agent: own.some(r => r.agent), request: own.some(r => r.request),
      at: Math.max(...own.map(r => r.at)), count: files.size,
    });
  }
  return { rows: [...rows.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)), notices: [...notices.values()], failed: [...failed.values()], tooLarge: null };
}

function groupChanges(commits, { now = Date.now(), arrived = () => now, bulk = () => false, relevant = () => true, seeds = [] } = {}) {
  const units = [], open = new Map(), byCommit = new Map(), seeded = new Map();
  for (const s of Array.isArray(seeds) ? seeds : []) {
    if (!s || typeof s.key !== "string" || !Array.isArray(s.paths) || !s.paths.length) continue;
    const unit = {
      type: "change", key: s.key, session: s.session || "", sender: s.sender, path: s.paths[0], paths: [...s.paths],
      first: "", last: "", base: s.base, at: s.at || 0, firstAt: s.firstAt || s.at || 0, index: -1, shas: [], seeded: true, pushed: false,
    };
    for (const p of unit.paths) pushMap(seeded, `${unit.sender}\0${p}`, unit);
  }
  const seedFor = (sender, p, session, at) => (seeded.get(`${sender}\0${p}`) || []).find(u => (session ? u.session === session : !u.session && at >= u.firstAt && at - u.at < GROUP_GAP_MS));
  const senderOf = c => (c.login ? c.login : `email:${String(c.email || "").toLowerCase()}`);
  const appendTo = (u, c, p) => {
    if (!u.paths.includes(p)) u.paths.push(p);
    u.path = p;
    u.last = c.sha;
    u.at = Math.max(u.at, c.at || 0);
    u.shas.push(c.sha);
    pushMap(byCommit, c.sha, u);
  };
  const close = (sender, p) => {
    const u = open.get(`${sender}\0${p}`);
    if (!u) return;
    u.closed = true;
    open.delete(`${sender}\0${p}`);
  };
  commits.forEach((c, index) => {
    const parent = (c.parents || [])[0] || "", sender = senderOf(c);
    if (bulk(c)) {
      const unit = { type: "bulk", key: `b:${c.sha}`, sender, commit: c, base: parent, at: c.at || 0, index, finished: true, shas: [c.sha] };
      units.push(unit);
      pushMap(byCommit, c.sha, unit);
      for (const e of c.paths || []) for (const p of [e.path, e.oldPath]) if (p) close(sender, p);
      return;
    }
    const sessions = new Map();
    for (const item of parseTrailers(c.message)) if (!sessions.has(item.path)) sessions.set(item.path, item.session);
    for (const e of c.paths || []) {
      const p = e.path, prev = e.oldPath && e.oldPath !== p ? e.oldPath : "";
      if (!p || !relevant(p, prev)) continue;
      const session = sessions.get(p) || (prev ? sessions.get(prev) : "") || "", key = `${sender}\0${prev || p}`;
      const seed = seedFor(sender, prev || p, session, c.at || 0);
      if (seed) {
        if (!seed.pushed) {
          seed.pushed = true;
          seed.first = c.sha;
          seed.index = index;
          units.push(seed);
        }
        appendTo(seed, c, p);
        if (prev) pushMap(seeded, `${sender}\0${p}`, seed);
        continue;
      }
      let unit = open.get(key);
      const at = c.at || 0;
      const continues = unit && (session ? unit.session === session : !unit.session && at - unit.at < GROUP_GAP_MS && unit.firstAt - at < GROUP_GAP_MS);
      if (!continues) {
        if (unit) close(sender, prev || p);
        unit = {
          type: "change", key: session ? `s:${session}` : `c:${c.sha}`, session, sender, path: p, paths: [p],
          first: c.sha, last: c.sha, base: parent, at, firstAt: at, index, shas: [],
        };
        units.push(unit);
      }
      if (prev) {
        open.delete(key);
        if (!unit.paths.includes(prev)) unit.paths.push(prev);
      }
      appendTo(unit, c, p);
      open.set(`${sender}\0${p}`, unit);
    }
  });
  for (const u of units) {
    if (u.type !== "change") continue;
    const age = now - (Number(arrived(u.last)) || now), hold = u.session ? HOLD_MS : Math.max(HOLD_MS, GROUP_GAP_MS);
    u.finished = Boolean(u.closed) || now - u.at >= STALE_MS || age >= hold;
    if (!u.finished && now - (Number(arrived(u.first)) || now) >= GROUP_GAP_MS) u.early = true;
    if (!u.firstAt) u.firstAt = commits[u.index]?.at || u.at;
    delete u.closed;
    delete u.pushed;
  }
  return { units, commits: byCommit };
}

function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const plainText = text => squash(splitFrontmatter(text).body.split("\n").map(mentionText).map(linkless));
  return plainText(a) === plainText(b);
}

module.exports = { planBatch, analyzeBatch, groupChanges, rowId, mentionText, diffKeys, sameText, mayResend, notifyRound };
