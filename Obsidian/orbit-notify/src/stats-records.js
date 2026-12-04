"use strict";
const { lineDelta, hiddenLines, visibleKey, termCounts, dayTerms, pathKey, dayKey } = require("../../orbit-collab-core/stats");
const { parseTrailers } = require("../../orbit-collab-core/editing");
const { mentionSpans, hiddenPath, protectedPath, archivedPath, splitFrontmatter, digest } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath, MEMBER_FILE } = require("../../orbit-collab-core/personal-tasks");
const { agentFolderOf } = require("../../orbit-collab-core/vault-paths");
const { reviewRequester, roundAt } = require("../../orbit-collab-core/review-state");
const { agentAuthored } = require("../../orbit-collab-core/document-metadata");
const { mentionTokens } = require("../../orbit-core/collab/mentions");
const { validLogin } = require("../../orbit-core/runtime/login");

const METRICS = Object.freeze([
  "pages", "created", "deleted", "words", "removed", "agentPages", "agentWords", "agentRemoved",
  "bulkPages", "bulkWords", "bulkRemoved", "commits", "files", "comments", "resolved",
  "decisionsStarted", "votes", "decisionsClosed", "decisions", "reviewRequests", "reviews",
  "tasksCreated", "tasksDone", "assigned", "mentions", "mentioned", "notices", "activeDays",
]);
const deepFreeze = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
};
const SCORE = deepFreeze({
  curve: "sqrt", week: 7,
  dimensions: [
    { id: "writing", weight: 30, reference: 5000, dailyCap: 3000, terms: [["words", 1]] },
    { id: "agent", weight: 10, reference: 30000, dailyCap: 10000, terms: [["agentWords", 1]] },
    { id: "discussion", weight: 15, reference: 10, dailyCap: 8, terms: [["comments", 1], ["resolved", 0.5], ["mentions", 0.25]] },
    { id: "decisions", weight: 15, reference: 12, dailyCap: 6, terms: [["votes", 1], ["reviews", 1.5], ["decisionsStarted", 1.5], ["decisionsClosed", 0.5], ["reviewRequests", 0.5]] },
    { id: "tasks", weight: 15, reference: 8, dailyCap: 10, terms: [["tasksDone", 1], ["tasksCreated", 0.5], ["assigned", 0.25]] },
    { id: "rhythm", weight: 15, reference: 5, terms: [["activeDays", 1]] },
  ],
});
const LINK_WEIGHTS = deepFreeze({ mention: 1, reply: 2, review: 3, assign: 2, vote: 1, coedit: 1 });
const ACTIVE = METRICS.filter(id => !["mentioned", "notices", "activeDays"].includes(id));
const NOTICE_KINDS = Object.freeze(["mention", "assignment", "review", "vote", "reply", "verdict"]);
const SMALL_EDIT_WORDS = 200, CREATED = 1, DELETED = 2, PROPERTIES = 4, TYPED = 8, SMALL = 16, BULK = 32, ASSISTED = 64, AGENT_PAGE = 128, AGENT_KNOWN = 256;
const BODY = TYPED | SMALL | BULK | ASSISTED, FLAGS = 8, DAY_MS = 86400000, LOOKBACK_MS = 7 * DAY_MS;
const PROPERTY_LINES = 40, PLAIN_LINES = 10, TEXT_MAX = 65536, TERMS_DAY = 500, TERMS_RANGE = 60;
const MENTION_KEYS_PER_SERIES_DAY = 500, MENTION_BROADCAST_KEY = "all";
const ASSISTED_BY = /^Assisted-by:[ \t]*\S/mi;
const YAML = /^(?:---|\.\.\.|[\p{L}\p{N}_"'][^:]{0,80}:(?:[ \t].*)?|[ \t]+-(?:[ \t].*)?|[ \t]+\S.*)$/u;
const PLAIN_KEY = /^[A-Za-z0-9_][\w.-]*:(?:[ \t].*)?$/;
const ORIGIN_AGENT = /^[ \t]*(?:origin:[ \t]*["']?agent["']?|Author:[ \t]*\[(?:[^\]]*,)?[ \t]*["']?agent["']?[ \t]*(?:,[^\]]*)?\])[ \t]*(?:#.*)?$/i;
const AUTHOR_KEY = /^[ \t]*Author:[ \t]*(?:#.*)?$/i;
const AGENT_ITEM = /^[ \t]+-[ \t]+["']?agent["']?[ \t]*(?:#.*)?$/i;
const LIST_ITEM = /^[ \t]+-[ \t]/;
const BOARD_PAGE = MEMBER_FILE("个人看板\\.md");
const ORBIT_FILES = new Set(["orbit-member-folder.json"]);
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const EMPTY_BLOBS = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);

const num = value => (Number.isFinite(value) ? value : 0);
const pageName = path => String(path).split("/").pop().replace(/\.md$/i, "");
const memberIds = members => [...new Set((members || []).map(member => String((typeof member === "string" ? member : member?.id) || "").toLowerCase()).filter(validLogin))];
const mentionKeyOf = name => `#${digest(name).slice(0, 16)}`;
const isMentionKey = value => typeof value === "string" && value.length === 17 && value[0] === "#";
const mentionKeys = text => mentionTokens(text).map(m => (m.all ? MENTION_BROADCAST_KEY : mentionKeyOf(m.key)));
const skipPage = (path, app = null) => typeof path !== "string" || !path || /\.excalidraw\.md$/i.test(path) || hiddenPath(path) || protectedPath(path) || archivedPath(path, app) || inStore(path) || isPersonalTaskPath(path) || BOARD_PAGE.test(path);
const skipFile = (path, app = null) => typeof path !== "string" || !path || hiddenPath(path) || protectedPath(path) || archivedPath(path, app) || inStore(path) || ORBIT_FILES.has(path.split("/").at(-1));
const mapGet = (map, key, create) => { let value = map.get(key); if (value === undefined) map.set(key, value = create()); return value; };

function propertyShape(hunk) {
  if (!(hunk.start <= PROPERTY_LINES) || !(hunk.oldStart <= PROPERTY_LINES)) return false;
  let any = false;
  for (const line of [...hunk.removed, ...hunk.added]) {
    if (!line.trim()) continue;
    if (!YAML.test(line)) return false;
    any = true;
  }
  return any;
}
function frontMatterInfo(text) {
  const parsed = splitFrontmatter(text);
  const end = !parsed.hasFrontmatter ? 0 : parsed.prefix.endsWith("\n") ? parsed.offset : parsed.offset + 1;
  const rawOrigin = parsed.properties?.origin;
  return { end, origin: agentAuthored(parsed.properties || {}) ? "agent" : typeof rawOrigin === "string" ? rawOrigin.trim().toLowerCase() : "" };
}
function frontMatterEnd(text) {
  const parsed = splitFrontmatter(text, null);
  return !parsed.hasFrontmatter ? 0 : parsed.prefix.endsWith("\n") ? parsed.offset : parsed.offset + 1;
}
const plainProperty = hunk => hunk.start <= PLAIN_LINES && hunk.oldStart <= PLAIN_LINES && [...hunk.removed, ...hunk.added].every(line => !line.trim() || PLAIN_KEY.test(line));
function insideFrontMatter(hunk, file, ends) {
  const endOf = (need, blob) => { if (!need) return 0; const raw = ends?.get(blob); return raw && typeof raw === "object" ? raw.end : raw; };
  const endNew = endOf(hunk.added.length > 0, file.newBlob), endOld = endOf(hunk.removed.length > 0, file.oldBlob);
  if (!Number.isInteger(endNew) || !Number.isInteger(endOld)) return plainProperty(hunk);
  const lies = (start, count, end) => count === 0 || (end > 0 && start >= 1 && start + count - 1 <= end);
  return lies(hunk.start, hunk.added.length, endNew) && lies(hunk.oldStart, hunk.removed.length, endOld);
}
function bodyLines(lines, start) {
  if (!(start <= 1) || !lines.length || lines[0].replace(/^\uFEFF/, "").trim() !== "---") return lines;
  const parsed = splitFrontmatter(lines.join("\n"), null);
  return parsed.hasFrontmatter && parsed.body ? parsed.body.split("\n") : [];
}
const bodyKey = lines => hiddenLines(lines).map(visibleKey).join("");
function fileChange(file, property = plainProperty) {
  let added = 0, removed = 0, body = false, changed = false, text = "";
  for (const hunk of file?.hunks || []) {
    if (propertyShape(hunk) && property(hunk)) { changed = true; continue; }
    const before = bodyLines(hunk.removed, hunk.oldStart), after = bodyLines(hunk.added, hunk.start);
    if (!before.length && !after.length) continue;
    if (bodyKey(before) !== bodyKey(after)) body = true;
    const delta = lineDelta(before, after, { handles: true });
    added += delta.added; removed += delta.removed;
    if (delta.text && text.length < TEXT_MAX) text += `${delta.text}\n`;
  }
  return { added, removed, body, property: changed, text: text.slice(0, TEXT_MAX) };
}
const classOf = (typed, assisted, change) => (assisted ? ASSISTED : typed ? TYPED : change.added <= SMALL_EDIT_WORDS && change.removed <= SMALL_EDIT_WORDS ? SMALL : BULK);
function hunkHasAgentOrigin(file) {
  const del = file?.status === "D";
  for (const hunk of file?.hunks || []) {
    if ((del ? hunk.oldStart : hunk.start) > PROPERTY_LINES) continue;
    let inAuthor = false;
    for (const line of del ? hunk.removed : hunk.added) {
      if (ORIGIN_AGENT.test(line)) return true;
      if (AUTHOR_KEY.test(line)) { inAuthor = true; continue; }
      if (inAuthor && AGENT_ITEM.test(line)) return true;
      if (inAuthor && !LIST_ITEM.test(line)) inAuthor = false;
    }
  }
  return false;
}
function copiesOf(commits, { lookback = LOOKBACK_MS } = {}) {
  const events = new Map(), own = new Map(), reverseSpan = Math.min(lookback, DAY_MS);
  let order = 0;
  for (const commit of commits || []) {
    for (const change of commit.changes || []) {
      const blob = change.status === "A" ? change.newBlob : change.status === "D" ? change.oldBlob : "";
      if (!blob || EMPTY_BLOBS.has(blob) || !change.path || inStore(change.path)) continue;
      const at = commit.at || 0;
      const event = { at, day: dayKey(at), status: change.status, order: order++, blob, path: change.path, who: commit.login || String(commit.email || "").toLowerCase(), passing: false };
      mapGet(events, blob, () => []).push(event);
      own.set(`${commit.sha}\u0000${change.status}\u0000${change.path}`, event);
    }
  }
  for (const list of events.values()) {
    for (const added of list) {
      if (added.status !== "A" || added.passing) continue;
      const gone = list.find(e => e.status === "D" && !e.passing && e.order > added.order && e.path === added.path && e.who === added.who && (e.day === added.day || (e.at >= added.at && e.at - added.at <= reverseSpan)));
      if (gone) added.passing = gone.passing = true;
    }
  }
  return (change, commit) => {
    const self = (change?.status === "A" || change?.status === "D") ? own.get(`${commit?.sha}\u0000${change.status}\u0000${change.path}`) : null;
    if (!self) return "";
    if (self.passing) return "move";
    const list = events.get(self.blob).filter(e => e !== self && !e.passing);
    const revMatch = (e, a, b) => e.path !== self.path && (e.day === self.day || a - b <= reverseSpan);
    if (change.status === "D") {
      return list.some(e => e.status === "A" && ((e.order > self.order && e.at - self.at <= lookback) || (e.order < self.order && revMatch(e, self.at, e.at)))) ? "move" : "";
    }
    const earlier = e => e.order < self.order && self.at - e.at <= lookback;
    if (list.some(e => e.status === "D" && (earlier(e) || (e.order > self.order && revMatch(e, e.at, self.at))))) return "move";
    return list.some(e => e.status === "A" && earlier(e)) ? "copy" : "";
  };
}
function dayBuilder({ skip = path => skipPage(path), skipFile: skipAttachment = path => skipFile(path), moved = null, locale = "zh", days = null, pace = null, frontMatter = null, subject = null } = {}) {
  const records = new Map(), renames = new Map(), blobMoves = new Map(), pending = [];
  const seriesOf = (day, id) => mapGet(mapGet(records, day, () => new Map()), id, () => ({ commits: 0, hours: new Array(24).fill(0), files: 0, pages: new Map(), props: new Set(), terms: new Map(), mentions: new Map() }));
  const dayOf = at => { if (!Number.isFinite(at) || at <= 0) return ""; const day = dayKey(at); return !days || days.has(day) ? day : ""; };
  const entryOf = (series, path) => mapGet(series.pages, path, () => new Array(FLAGS + 1).fill(0));
  const applyCopy = (job, agent) => { entryOf(job.series, job.path)[FLAGS] |= CREATED | AGENT_KNOWN | (agent ? AGENT_PAGE : 0); };
  const apply = ({ series, path, status, typed, assisted, agentSnapshot }, measured) => {
    const { added, removed, body, property, text } = measured, created = status === "A", deleted = status === "D";
    if (!added && !removed && !body && !created && !deleted && !property) return;
    const raw = classOf(typed, assisted, measured), isAgent = Boolean(agentSnapshot), kind = isAgent && raw !== TYPED ? ASSISTED : raw;
    const entry = entryOf(series, path), slot = kind === TYPED ? 0 : kind === SMALL ? 2 : kind === BULK ? 4 : 6;
    entry[slot] += added; entry[slot + 1] += removed;
    entry[FLAGS] |= AGENT_KNOWN | (isAgent ? AGENT_PAGE : 0) | (created ? CREATED | kind : 0) | (deleted ? DELETED : body ? kind : 0);
    if (property) series.props.add(path);
    if (!text) return;
    if (kind !== BULK && !isAgent && (!subject || subject(path))) termCounts(text, { locale, into: mapGet(series.terms, path, () => new Map()), handles: true });
    const col = kind === TYPED ? 0 : kind === SMALL ? 1 : 2;
    for (const mention of mentionKeys(text)) {
      const key = `${path}\u0000${mention}`;
      let counts = series.mentions.get(key);
      if (!counts) { if (series.mentions.size >= MENTION_KEYS_PER_SERIES_DAY) continue; series.mentions.set(key, counts = [0, 0, 0]); }
      counts[col]++;
    }
  };
  return {
    async add(commit) {
      const day = dayOf(commit?.at);
      const counted = day ? (commit.files || []).filter(f => f?.path && !skip(f.path)) : [];
      if (!counted.length) return;
      const series = seriesOf(day, commit.login || ""), msg = String(commit.message || "");
      series.commits++; series.hours[new Date(commit.at).getHours()]++;
      const typed = new Set(parseTrailers(msg).map(i => i.path)), assisted = ASSISTED_BY.test(msg);
      for (const file of counted) {
        if (pace) await pace();
        if (file.status === "R" && file.oldPath && file.oldPath !== file.path) mapGet(renames, day, () => new Map()).set(file.oldPath, file.path);
        const copy = moved?.(file, commit) || "";
        if (copy === "move") {
          const blob = file.status === "D" ? file.oldBlob : file.newBlob;
          if (blob && !EMPTY_BLOBS.has(blob)) mapGet(mapGet(blobMoves, day, () => new Map()), blob, () => ({ del: [], add: [] }))[file.status === "D" ? "del" : "add"].push(file.path);
          continue;
        }
        const blob = file.status === "D" ? (file.oldBlob || "") : (file.newBlob || "");
        const job = { series, path: file.path, status: file.status, typed: typed.has(file.path) || Boolean(file.oldPath && typed.has(file.oldPath)), assisted, copy: copy === "copy", blob, newBlob: file.newBlob || "", oldBlob: file.oldBlob || "", explicitAgent: file.origin === "agent", fallbackAgent: hunkHasAgentOrigin(file) };
        const candidates = job.copy ? [] : (file.hunks || []).filter(propertyShape);
        if (frontMatter && (candidates.length || (blob && agentFolderOf(file.path) === null))) {
          const sure = job.copy ? { added: 0, removed: 0, body: false, property: false, text: "" } : candidates.length ? fileChange({ hunks: file.hunks.filter(h => !candidates.includes(h)) }, () => false) : fileChange(file);
          pending.push({ ...job, sure, candidates });
        } else {
          const agentSnapshot = agentFolderOf(file.path) !== null || job.explicitAgent || job.fallbackAgent;
          if (job.copy) applyCopy(job, agentSnapshot); else apply({ ...job, agentSnapshot }, fileChange(file));
        }
      }
    },
    async settle() {
      if (!pending.length) return;
      const wanted = new Set();
      for (const job of pending) {
        if (job.blob) wanted.add(job.blob);
        for (const h of job.candidates) { if (h.added.length && job.newBlob) wanted.add(job.newBlob); if (h.removed.length && job.oldBlob) wanted.add(job.oldBlob); }
      }
      let ends = new Map();
      try { ends = wanted.size ? (await frontMatter([...wanted])) || new Map() : new Map(); } catch { ends = new Map(); }
      for (const job of pending.splice(0)) {
        const raw = job.blob ? ends.get(job.blob) : undefined;
        const agentSnapshot = agentFolderOf(job.path) !== null || job.explicitAgent || Boolean(raw && typeof raw === "object" && raw.origin === "agent") || (raw == null && job.fallbackAgent);
        if (job.copy) applyCopy(job, agentSnapshot);
        else if (job.candidates.length) {
          const prop = job.candidates.filter(h => insideFrontMatter(h, job, ends));
          const rest = fileChange({ hunks: job.candidates.filter(h => !prop.includes(h)) }, () => false);
          apply({ ...job, agentSnapshot }, { added: job.sure.added + rest.added, removed: job.sure.removed + rest.removed, body: job.sure.body || rest.body, property: prop.length > 0, text: `${job.sure.text}${rest.text}`.slice(0, TEXT_MAX) });
        } else apply({ ...job, agentSnapshot }, job.sure);
        if (pace) await pace();
      }
    },
    addFiles(commits) {
      for (const commit of commits || []) {
        const day = dayOf(commit?.at);
        if (!day) continue;
        const count = (commit.paths || []).filter(p => !skipAttachment(p) && moved?.({ status: "A", path: p }, commit) !== "move").length;
        if (count) seriesOf(day, commit.login || "").files += count;
      }
    },
    days() { return [...records.keys()].sort(); },
    record(day) {
      const renameMap = new Map(renames.get(day) || []);
      for (const slot of blobMoves.get(day)?.values() || []) if (slot.del.length === 1 && slot.add.length === 1 && slot.del[0] !== slot.add[0]) renameMap.set(slot.del[0], slot.add[0]);
      const canonical = path => { let cur = path; const seen = new Set(); while (renameMap.has(cur) && !seen.has(cur)) { seen.add(cur); cur = renameMap.get(cur); } return cur; };
      const out = { day, key: "", commits: 0, series: {} };
      for (const [id, series] of records.get(day) || []) {
        const pages = {}, mergedTerms = new Map();
        for (const [p, e] of series.pages) pages[p] = !(e[FLAGS] & (BODY | CREATED | DELETED)) && series.props.has(p) ? [...e.slice(0, FLAGS), e[FLAGS] | PROPERTIES] : e;
        for (const [p, counts] of series.terms) {
          const target = canonical(p);
          if (subject && !subject(target)) continue;
          const into = mapGet(mergedTerms, target, () => new Map());
          for (const [term, c] of counts) into.set(term, (into.get(term) || 0) + c);
        }
        out.series[id] = {
          commits: series.commits, hours: series.hours, files: series.files, pages,
          terms: dayTerms(mergedTerms, { locale, max: TERMS_DAY, nameOf: pageName, keyOf: p => pathKey(canonical(p)) }),
          mentions: [...series.mentions].map(([k, c]) => { const at = k.lastIndexOf("\u0000"); return [k.slice(0, at), k.slice(at + 1), ...c]; }),
        };
      }
      return out;
    },
  };
}
async function dayRecords(commits, { skip, skipFile: skipAttachment, moved = null, locale = "zh", files = [], index = null, days = null, frontMatter = null, subject = null } = {}) {
  const builder = dayBuilder({ skip, skipFile: skipAttachment, moved, locale, days, frontMatter, subject });
  for (const commit of commits || []) await builder.add(commit);
  await builder.settle();
  builder.addFiles(files);
  const out = {};
  for (const day of builder.days()) out[day] = { ...builder.record(day), ...index?.get(day) };
  return out;
}
function dayKeys(entries) {
  const out = new Map();
  for (const entry of entries || []) {
    const day = dayKey(entry.at), found = out.get(day);
    if (found) { found.commits++; found.shas.push(entry.sha); } else out.set(day, { key: "", commits: 1, shas: [entry.sha] });
  }
  for (const value of out.values()) value.key = `${value.commits}:${value.shas[0]}`;
  return out;
}
function recordFacts({ comments = [], decisions = [], ballots = [], tasks = [] } = {}, { reviewPath = () => "", review = () => null, roundOf = () => 0, ended = () => 0, members = [], now = Date.now(), topic = () => true } = {}) {
  const facts = [], roster = memberIds(members);
  const when = val => { const at = typeof val === "number" ? val : Date.parse(val || ""); return Number.isFinite(at) && at > 0 && at <= now ? at : 0; };
  const latest = (history, test) => { let found = null; for (const e of history || []) if (test(e?.patch || {}) && (!found || String(e.at) > String(found.at))) found = e; return found; };
  const who = e => e?.by || e?.actor || "";
  const clean = rec => Boolean(rec) && !rec.archived && !Object.keys(rec.conflicts || {}).length;
  const others = (list, self) => [...new Set((list || []).filter(login => validLogin(login) && login !== self))];
  const push = (type, login, at, to, id, extra = {}) => { if (at && validLogin(login)) facts.push({ type, login, at, to, id, ...extra }); };
  const byId = new Map((comments || []).filter(Boolean).map(r => [r.id, r]));
  const starter = rec => {
    let cur = rec;
    if (rec.values?.documentId && rec.values.documentId !== rec.id) cur = byId.get(rec.values.documentId) || null;
    else for (let hop = 0; cur?.values?.parentId && hop < 50; hop++) cur = byId.get(cur.values.parentId) || null;
    return cur ? who(cur.history?.[0]) || cur.values?.owner || "" : "";
  };
  for (const rec of comments || []) {
    const v = rec?.values || {}, kind = v.documentId ? "document" : v.taskId ? "task" : v.decisionId ? "decision" : "";
    if (!clean(rec) || v.deleted || !kind || (kind === "document" && !topic(v.documentId))) continue;
    const created = rec.history?.[0], at = when(created?.at), login = who(created) || v.owner || "", reply = Boolean(v.parentId) || (kind === "document" && rec.id !== v.documentId);
    push(reply ? "reply" : "thread", login, at, reply ? others([starter(rec)], login) : [], rec.id);
    if (typeof v.text === "string" && v.text.includes("@")) {
      const named = new Set(); let all = false;
      for (const span of mentionSpans(v.text, members)) { if (span.all) all = true; else if (roster.includes(span.login) && span.login !== login) named.add(span.login); }
      const to = others(all ? roster : [...named], login);
      if (to.length) push("mention", login, at, to, rec.id, { n: named.size + (all ? 1 : 0), named: [...named], all });
    }
    const resolved = !reply && v.resolved ? latest(rec.history, p => p.resolved === true) : null;
    if (resolved) push("resolved", who(resolved), when(resolved.at), [], rec.id);
  }
  const decisionsById = new Map((decisions || []).filter(Boolean).map(r => [r.id, r]));
  const ballotsById = new Map(), ballotsByDecision = new Map();
  for (const b of ballots || []) {
    if (!b) continue;
    if (!ballotsById.has(b.id)) ballotsById.set(b.id, b);
    const decId = b.values?.decisionId;
    if (decId) mapGet(ballotsByDecision, decId, () => []).push(b);
  }
  const ballotOf = (dec, login) => ballotsById.get(`${dec.id}--${login}`) || null;
  const eligible = v => (Array.isArray(v.eligible) && v.eligible.length ? v.eligible : roster);
  const replayedRound = (dec, at) => roundAt(dec, ballotsByDecision.get(dec.id) || [], at);
  const reviewersOf = (dec, page) => { const info = review(page); return info && Array.isArray(info.reviewers) ? info : { reviewers: Array.isArray(dec.values?.eligible) ? dec.values.eligible : [] }; };
  for (const dec of decisions || []) {
    if (!clean(dec)) continue;
    const v = dec.values || {}, created = dec.history?.[0], at = when(created?.at), starterLogin = who(created), owner = v.owner || starterLogin, page = reviewPath(v);
    if (page) {
      const info = reviewersOf(dec, page), own = ballotOf(dec, owner), voted = Date.parse(own?.history?.[0]?.at || ""), opened = Date.parse(created?.at || "");
      if (!info.reviewers.includes(owner) || !Number.isFinite(voted) || voted - opened > 60000) push("review", owner, at, others(info.reviewers, owner), dec.id);
      continue;
    }
    const opened = created?.patch?.status === "draft" ? (dec.history || []).slice(1).find(e => typeof e?.patch?.status === "string" && e.patch.status !== "draft") || null : created;
    if (opened) { const s = who(opened) || starterLogin; push("decision", s, when(opened.at), others(eligible(v), s), dec.id); }
    const close = v.status === "closed" ? latest(dec.history, p => p.status === "closed") : null;
    push("closed", close ? who(close) : owner, close ? when(close.at) : when(num(ended(dec))), [], dec.id);
  }
  for (const b of ballots || []) {
    const v = b?.values || {}, dec = decisionsById.get(v.decisionId);
    if (!clean(b) || !clean(dec) || v.withdrawn || !Array.isArray(v.choices) || !v.choices.length) continue;
    const page = reviewPath(dec.values || {}), owner = dec.values?.owner || who(dec.history?.[0]);
    const voter = e => who(e) || String(b.id || "").slice(String(dec.id).length + 2);
    if (page) {
      const requester = reviewRequester(reviewersOf(dec, page), dec, ballotOf(dec, owner)), verdicts = [];
      for (const e of b.history || []) {
        const choice = Array.isArray(e?.patch?.choices) ? e.patch.choices[0] : "", at = when(e?.at);
        if ((choice === "approve" || choice === "revise") && at) verdicts.push({ event: e, choice, at, round: num(roundOf(page, at)) || replayedRound(dec, at) });
      }
      verdicts.sort((x, y) => x.at - y.at);
      const known = verdicts.every(item => item.round > 0), kept = new Map();
      let round = 0, prev = null;
      for (const item of verdicts) { round = known ? item.round : !prev ? 1 : prev.choice === "approve" || item.choice === "revise" ? round + 1 : round; kept.set(round, item); prev = item; }
      for (const { event, choice, at } of kept.values()) { const login = voter(event); push(choice === "approve" ? "approved" : "changes", login, at, others([requester], login), dec.id); }
      continue;
    }
    const event = latest(b.history, p => Array.isArray(p.choices) || p.withdrawn === false);
    push("vote", voter(event), when(event?.at), others([owner], voter(event)), dec.id);
  }
  const assignees = p => (!p || typeof p !== "object" ? null : Array.isArray(p.assignees) ? p.assignees.filter(validLogin) : typeof p.assignee === "string" ? (p.assignee && validLogin(p.assignee) ? [p.assignee] : []) : null);
  for (const task of tasks || []) {
    const v = task?.values || {};
    if (!clean(task) || v.archived) continue;
    const history = Array.isArray(task.history) ? task.history : [];
    if (history.length) {
      const created = history[0], creator = who(created);
      let current = assignees(created?.patch) || [];
      push("task", creator, when(created?.at), others(current, creator), task.id);
      for (const e of history.slice(1)) {
        const next = assignees(e?.patch);
        if (!next) continue;
        const by = who(e), fresh = others(next.filter(l => !current.includes(l)), by);
        current = next;
        if (fresh.length) push("assigned", by, when(e.at), fresh, task.id);
      }
      const done = v.status === "done" ? latest(history, p => p.status === "done") : null;
      if (done) push("completed", who(done), when(done.at), [], task.id);
    } else {
      push("task", v.createdBy || "", when(v.createdAt), others(assignees(v) || [], v.createdBy), task.id);
      if (v.status === "done") push("completed", v.updatedBy || "", when(v.updatedAt), [], task.id);
    }
  }
  return facts.sort((a, b) => a.at - b.at || a.type.localeCompare(b.type) || String(a.id).localeCompare(String(b.id)));
}
module.exports = {
  METRICS, SCORE, LINK_WEIGHTS, ACTIVE, NOTICE_KINDS, SMALL_EDIT_WORDS,
  CREATED, DELETED, TYPED, SMALL, BULK, ASSISTED, AGENT_PAGE, AGENT_KNOWN, FLAGS,
  TERMS_DAY, TERMS_RANGE, DAY_KEY, LOOKBACK_MS, MENTION_BROADCAST_KEY, num,
  skipPage, skipFile, frontMatterInfo, frontMatterEnd, mentionKeys, mentionKeyOf, isMentionKey,
  classOf, copiesOf, dayBuilder, dayRecords, dayKeys, recordFacts,
};
