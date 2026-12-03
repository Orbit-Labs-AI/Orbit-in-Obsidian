"use strict";

const {
  lineDelta, hiddenLines, visibleKey, termCounts, dayTerms, pathKey, dayKey,
} = require("../../orbit-collab-core/stats");
const { parseTrailers } = require("../../orbit-collab-core/editing");
const {
  mentionSpans, hiddenPath, protectedPath, archivedPath, splitFrontmatter, digest,
} = require("../../orbit-collab-core/markdown");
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
  curve: "sqrt",
  week: 7,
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

const SMALL_EDIT_WORDS = 200;
const CREATED = 1;
const DELETED = 2;
const PROPERTIES = 4;
const TYPED = 8;
const SMALL = 16;
const BULK = 32;
const ASSISTED = 64;
const AGENT_PAGE = 128;
const AGENT_KNOWN = 256;
const BODY = TYPED | SMALL | BULK | ASSISTED;
const FLAGS = 8;
const ASSISTED_BY = /^Assisted-by:[ \t]*\S/mi;

const pageName = path => String(path).split("/").pop().replace(/\.md$/i, "");

const PROPERTY_LINES = 40;
const PLAIN_LINES = 10;
const TEXT_MAX = 65536;
const TERMS_DAY = 500;
const TERMS_RANGE = 60;
const YAML = /^(?:---|\.\.\.|[\p{L}\p{N}_"'][^:]{0,80}:(?:[ \t].*)?|[ \t]+-(?:[ \t].*)?|[ \t]+\S.*)$/u;
const PLAIN_KEY = /^[A-Za-z0-9_][\w.-]*:(?:[ \t].*)?$/;
const ROUND = /^orbit_review_round:[ \t]*["']?(\d{1,4})["']?[ \t]*$/;
const ORIGIN_AGENT = /^[ \t]*(?:origin:[ \t]*["']?agent["']?|Author:[ \t]*\[(?:[^\]]*,)?[ \t]*["']?agent["']?[ \t]*(?:,[^\]]*)?\]|-[ \t]+["']?agent["']?)[ \t]*(?:#.*)?$/i;
const BOARD_PAGE = MEMBER_FILE("个人看板\\.md");
const ORBIT_FILES = new Set(["orbit-member-folder.json"]);
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const num = value => (Number.isFinite(value) ? value : 0);
const memberIds = members => [...new Set((members || []).map(member => String((typeof member === "string" ? member : member?.id) || "").toLowerCase()).filter(validLogin))];

const MENTION_KEYS_PER_SERIES_DAY = 500;
const MENTION_KEY_PREFIX = "#";
const MENTION_KEY_HEX_CHARS = 16;
const MENTION_BROADCAST_KEY = "all";

const mentionKeyOf = name => `${MENTION_KEY_PREFIX}${digest(name).slice(0, MENTION_KEY_HEX_CHARS)}`;
const isMentionKey = value => typeof value === "string" && value.length === MENTION_KEY_PREFIX.length + MENTION_KEY_HEX_CHARS && value.startsWith(MENTION_KEY_PREFIX);

function mentionKeys(text) {
  return mentionTokens(text).map(mention => (mention.all ? MENTION_BROADCAST_KEY : mentionKeyOf(mention.key)));
}

const DRAWING = /\.excalidraw\.md$/i;
function skipPage(path, app = null) {
  return typeof path !== "string" || !path || DRAWING.test(path) || hiddenPath(path) || protectedPath(path) || archivedPath(path, app) || inStore(path) || isPersonalTaskPath(path) || BOARD_PAGE.test(path);
}
function skipFile(path, app = null) {
  return typeof path !== "string" || !path || hiddenPath(path) || protectedPath(path) || archivedPath(path, app) || inStore(path) || ORBIT_FILES.has(path.split("/").at(-1));
}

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
  const origin = agentAuthored(parsed.properties || {}) ? "agent" : typeof rawOrigin === "string" ? rawOrigin.trim().toLowerCase() : "";
  return { end, origin };
}

function frontMatterEnd(text) {
  const parsed = splitFrontmatter(text, null);
  return !parsed.hasFrontmatter ? 0 : parsed.prefix.endsWith("\n") ? parsed.offset : parsed.offset + 1;
}

const plainProperty = hunk => hunk.start <= PLAIN_LINES && hunk.oldStart <= PLAIN_LINES && [...hunk.removed, ...hunk.added].every(line => !line.trim() || PLAIN_KEY.test(line));

function insideFrontMatter(hunk, file, ends) {
  const needNew = hunk.added.length > 0;
  const needOld = hunk.removed.length > 0;
  const rawNew = needNew ? ends?.get(file.newBlob) : 0;
  const rawOld = needOld ? ends?.get(file.oldBlob) : 0;
  const endNew = rawNew && typeof rawNew === "object" ? rawNew.end : rawNew;
  const endOld = rawOld && typeof rawOld === "object" ? rawOld.end : rawOld;
  if (!Number.isInteger(endNew) || !Number.isInteger(endOld)) return plainProperty(hunk);
  const lies = (start, count, end) => count === 0 || (end > 0 && start >= 1 && start + count - 1 <= end);
  return lies(hunk.start, hunk.added.length, endNew) && lies(hunk.oldStart, hunk.removed.length, endOld);
}

function bodyLines(lines, start) {
  if (!(start <= 1) || !lines.length || lines[0].replace(/^\uFEFF/, "").trim() !== "---") return lines;
  const parsed = splitFrontmatter(lines.join("\n"), null);
  if (!parsed.hasFrontmatter) return [];
  return parsed.body ? parsed.body.split("\n") : [];
}

const bodyKey = lines => hiddenLines(lines).map(visibleKey).join("");

function fileChange(file, property = plainProperty) {
  let added = 0, removed = 0, body = false, changed = false, text = "";
  for (const hunk of file?.hunks || []) {
    if (propertyShape(hunk) && property(hunk)) { changed = true; continue; }
    const before = bodyLines(hunk.removed, hunk.oldStart);
    const after = bodyLines(hunk.added, hunk.start);
    if (!before.length && !after.length) continue;
    if (bodyKey(before) !== bodyKey(after)) body = true;
    const delta = lineDelta(before, after, { handles: true });
    added += delta.added;
    removed += delta.removed;
    if (delta.text && text.length < TEXT_MAX) text += `${delta.text}\n`;
  }
  return { added, removed, body, property: changed, text: text.slice(0, TEXT_MAX) };
}

const classOf = (typed, assisted, change) => (
  assisted
    ? ASSISTED
    : typed
      ? TYPED
      : change.added <= SMALL_EDIT_WORDS && change.removed <= SMALL_EDIT_WORDS
        ? SMALL
        : BULK
);

function hunkHasAgentOrigin(file) {
  if (!file) return false;
  const checkRemoved = file.status === "D";
  for (const hunk of file.hunks || []) {
    if (checkRemoved) {
      if (hunk.oldStart <= PROPERTY_LINES && hunk.removed.some(line => ORIGIN_AGENT.test(line))) return true;
    } else if (hunk.start <= PROPERTY_LINES && hunk.added.some(line => ORIGIN_AGENT.test(line))) {
      return true;
    }
  }
  return false;
}

const DAY_MS = 86400000;
const LOOKBACK_MS = 7 * DAY_MS;
const EMPTY_BLOBS = new Set([
  "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391",
  "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
]);

function copiesOf(commits, { lookback = LOOKBACK_MS } = {}) {
  const events = new Map(), own = new Map();
  let order = 0;
  for (const commit of commits || []) {
    for (const change of commit.changes || []) {
      const blob = change.status === "A" ? change.newBlob : change.status === "D" ? change.oldBlob : "";
      if (!blob || EMPTY_BLOBS.has(blob) || !change.path || inStore(change.path)) continue;
      const at = commit.at || 0;
      const event = {
        at, day: dayKey(at), status: change.status, order: order++,
        blob, path: change.path, who: commit.login || String(commit.email || "").toLowerCase(), passing: false,
      };
      if (!events.has(blob)) events.set(blob, []);
      events.get(blob).push(event);
      own.set(`${commit.sha}\u0000${change.status}\u0000${change.path}`, event);
    }
  }
  const reverseSpan = Math.min(lookback, DAY_MS);
  for (const list of events.values()) {
    for (const added of list) {
      if (added.status !== "A" || added.passing) continue;
      const gone = list.find(event => (
        event.status === "D" && !event.passing && event.order > added.order && event.path === added.path
        && event.who === added.who && (event.day === added.day || (event.at >= added.at && event.at - added.at <= reverseSpan))
      ));
      if (gone) added.passing = gone.passing = true;
    }
  }
  return (change, commit) => {
    const self = (change?.status === "A" || change?.status === "D") ? own.get(`${commit?.sha}\u0000${change.status}\u0000${change.path}`) : null;
    if (!self) return "";
    if (self.passing) return "move";
    const list = events.get(self.blob).filter(event => event !== self && !event.passing);
    if (change.status === "D") {
      return list.some(event => (
        event.status === "A" && (
          (event.order > self.order && event.at - self.at <= lookback)
          || (event.order < self.order && event.path !== self.path && (event.day === self.day || self.at - event.at <= reverseSpan))
        )
      )) ? "move" : "";
    }
    const earlier = event => event.order < self.order && self.at - event.at <= lookback;
    if (list.some(event => (
      event.status === "D" && (
        earlier(event)
        || (event.order > self.order && event.path !== self.path && (event.day === self.day || event.at - self.at <= reverseSpan))
      )
    ))) return "move";
    return list.some(event => event.status === "A" && earlier(event)) ? "copy" : "";
  };
}

function dayBuilder({
  skip = path => skipPage(path), skipFile: skipAttachment = path => skipFile(path),
  moved = null, locale = "zh", days = null, pace = null, frontMatter = null, subject = null,
} = {}) {
  const records = new Map(), rounds = new Map(), renames = new Map();
  const blobMoves = new Map(), pending = [];
  const recordOf = day => { let record = records.get(day); if (!record) records.set(day, record = new Map()); return record; };
  const seriesOf = (day, id) => {
    const record = recordOf(day);
    let series = record.get(id);
    if (!series) record.set(id, series = { commits: 0, hours: new Array(24).fill(0), files: 0, pages: new Map(), props: new Set(), terms: new Map(), mentions: new Map() });
    return series;
  };
  const dayOf = at => { if (!Number.isFinite(at) || at <= 0) return ""; const day = dayKey(at); return !days || days.has(day) ? day : ""; };
  const entryOf = (series, path) => { let entry = series.pages.get(path); if (!entry) series.pages.set(path, entry = new Array(FLAGS + 1).fill(0)); return entry; };
  const noteRename = (day, oldPath, newPath) => {
    if (!oldPath || !newPath || oldPath === newPath) return;
    let map = renames.get(day);
    if (!map) renames.set(day, map = new Map());
    map.set(oldPath, newPath);
  };
  const noteBlobMove = (day, blob, status, path) => {
    if (!blob || EMPTY_BLOBS.has(blob)) return;
    let perDay = blobMoves.get(day);
    if (!perDay) blobMoves.set(day, perDay = new Map());
    let slot = perDay.get(blob);
    if (!slot) perDay.set(blob, slot = { del: [], add: [] });
    if (status === "D") slot.del.push(path);
    else if (status === "A") slot.add.push(path);
  };
  const applyCopy = (job, agentSnapshot) => {
    const entry = entryOf(job.series, job.path);
    entry[FLAGS] |= CREATED | AGENT_KNOWN | (agentSnapshot ? AGENT_PAGE : 0);
  };
  const apply = ({ series, path, status, typed, assisted, agentSnapshot }, measured) => {
    const { added, removed, body, property, text } = measured, created = status === "A", deleted = status === "D";
    if (!added && !removed && !body && !created && !deleted && !property) return;
    const rawKind = classOf(typed, assisted, measured);
    const effectiveAgent = Boolean(agentSnapshot);
    const kind = effectiveAgent && rawKind !== TYPED ? ASSISTED : rawKind;
    const entry = entryOf(series, path);
    const slot = kind === TYPED ? 0 : kind === SMALL ? 2 : kind === BULK ? 4 : 6;
    entry[slot] += added;
    entry[slot + 1] += removed;
    entry[FLAGS] |= AGENT_KNOWN | (effectiveAgent ? AGENT_PAGE : 0);
    if (created) entry[FLAGS] |= CREATED | kind;
    if (deleted) entry[FLAGS] |= DELETED;
    else if (body) entry[FLAGS] |= kind;
    if (property) series.props.add(path);
    if (!text) return;
    if (kind !== BULK && !effectiveAgent && (!subject || subject(path))) {
      let terms = series.terms.get(path);
      if (!terms) series.terms.set(path, terms = new Map());
      termCounts(text, { locale, into: terms, handles: true });
    }
    const column = kind === TYPED ? 0 : kind === SMALL ? 1 : 2;
    for (const mention of mentionKeys(text)) {
      const key = `${path}\u0000${mention}`;
      let counts = series.mentions.get(key);
      if (!counts) {
        if (series.mentions.size >= MENTION_KEYS_PER_SERIES_DAY) continue;
        series.mentions.set(key, counts = [0, 0, 0]);
      }
      counts[column]++;
    }
  };
  const noteRounds = (day, path, at, file) => {
    for (const hunk of file.hunks || []) {
      for (const line of hunk.added) {
        const match = ROUND.exec(line);
        if (!match) continue;
        if (!rounds.has(day)) rounds.set(day, []);
        rounds.get(day).push([path, at, Number(match[1])]);
      }
    }
  };
  return {
    async add(commit) {
      const day = dayOf(commit?.at);
      if (!day) return;
      const counted = (commit.files || []).filter(file => file?.path && !skip(file.path));
      if (!counted.length) return;
      const series = seriesOf(day, commit.login || "");
      series.commits++;
      series.hours[new Date(commit.at).getHours()]++;
      const message = String(commit.message || "");
      const typed = new Set(parseTrailers(message).map(item => item.path));
      const assisted = ASSISTED_BY.test(message);
      for (const file of counted) {
        if (pace) await pace();
        noteRounds(day, file.path, commit.at, file);
        if (file.status === "R" && file.oldPath) noteRename(day, file.oldPath, file.path);
        const copy = moved?.(file, commit) || "";
        if (copy === "move") {
          noteBlobMove(day, file.status === "D" ? file.oldBlob : file.newBlob, file.status, file.path);
          continue;
        }
        const blob = file.status === "D" ? (file.oldBlob || "") : (file.newBlob || "");
        const job = {
          series, path: file.path, status: file.status,
          typed: typed.has(file.path) || Boolean(file.oldPath && typed.has(file.oldPath)),
          assisted, copy: copy === "copy", blob, newBlob: file.newBlob || "", oldBlob: file.oldBlob || "",
          explicitAgent: file.origin === "agent", fallbackAgent: hunkHasAgentOrigin(file),
        };
        const candidates = job.copy ? [] : (file.hunks || []).filter(propertyShape);
        if (frontMatter && (candidates.length || (blob && agentFolderOf(file.path) === null))) {
          const sure = job.copy
            ? { added: 0, removed: 0, body: false, property: false, text: "" }
            : candidates.length
              ? fileChange({ hunks: file.hunks.filter(hunk => !candidates.includes(hunk)) }, () => false)
              : fileChange(file);
          pending.push({ ...job, sure, candidates });
        } else {
          const agentSnapshot = agentFolderOf(file.path) !== null || job.explicitAgent || job.fallbackAgent;
          if (job.copy) applyCopy(job, agentSnapshot);
          else apply({ ...job, agentSnapshot }, fileChange(file));
        }
      }
    },
    async settle() {
      if (!pending.length) return;
      const wanted = new Set();
      for (const job of pending) {
        if (job.blob) wanted.add(job.blob);
        for (const hunk of job.candidates) {
          if (hunk.added.length && job.newBlob) wanted.add(job.newBlob);
          if (hunk.removed.length && job.oldBlob) wanted.add(job.oldBlob);
        }
      }
      let ends = new Map();
      try { ends = wanted.size ? (await frontMatter([...wanted])) || new Map() : new Map(); } catch { ends = new Map(); }
      for (const job of pending.splice(0)) {
        const rawInfo = job.blob ? ends.get(job.blob) : undefined;
        const originAgent = Boolean(rawInfo && typeof rawInfo === "object" && rawInfo.origin === "agent");
        const agentSnapshot = agentFolderOf(job.path) !== null || job.explicitAgent || originAgent || (rawInfo == null && job.fallbackAgent);
        if (job.copy) {
          applyCopy(job, agentSnapshot);
        } else if (job.candidates.length) {
          const property = job.candidates.filter(hunk => insideFrontMatter(hunk, job, ends));
          const rest = fileChange({ hunks: job.candidates.filter(hunk => !property.includes(hunk)) }, () => false);
          apply({ ...job, agentSnapshot }, {
            added: job.sure.added + rest.added,
            removed: job.sure.removed + rest.removed,
            body: job.sure.body || rest.body,
            property: property.length > 0,
            text: `${job.sure.text}${rest.text}`.slice(0, TEXT_MAX),
          });
        } else {
          apply({ ...job, agentSnapshot }, job.sure);
        }
        if (pace) await pace();
      }
    },
    addFiles(commits) {
      for (const commit of commits || []) {
        const day = dayOf(commit?.at);
        if (!day) continue;
        const count = (commit.paths || []).filter(path => !skipAttachment(path) && moved?.({ status: "A", path }, commit) !== "move").length;
        if (count) seriesOf(day, commit.login || "").files += count;
      }
    },
    days() { return [...new Set([...records.keys(), ...rounds.keys()])].sort(); },
    record(day) {
      const dayRenameMap = new Map(renames.get(day) || []);
      for (const slot of blobMoves.get(day)?.values() || []) {
        if (slot.del.length === 1 && slot.add.length === 1 && slot.del[0] !== slot.add[0]) {
          dayRenameMap.set(slot.del[0], slot.add[0]);
        }
      }
      const canonical = path => {
        let cur = path;
        const seen = new Set();
        while (dayRenameMap.has(cur) && !seen.has(cur)) {
          seen.add(cur);
          cur = dayRenameMap.get(cur);
        }
        return cur;
      };
      const out = { day, key: "", commits: 0, series: {} };
      for (const [id, series] of records.get(day) || []) {
        const pages = {};
        for (const [path, entry] of series.pages) {
          pages[path] = !(entry[FLAGS] & (BODY | CREATED | DELETED)) && series.props.has(path)
            ? [...entry.slice(0, FLAGS), entry[FLAGS] | PROPERTIES]
            : entry;
        }
        const mentions = [...series.mentions].map(([key, counts]) => {
          const at = key.lastIndexOf("\u0000");
          return [key.slice(0, at), key.slice(at + 1), ...counts];
        });
        const mergedTerms = new Map();
        for (const [recordedPath, counts] of series.terms) {
          const target = canonical(recordedPath);
          if (subject && !subject(target)) continue;
          let into = mergedTerms.get(target);
          if (!into) mergedTerms.set(target, into = new Map());
          for (const [term, count] of counts) into.set(term, (into.get(term) || 0) + count);
        }
        out.series[id] = {
          commits: series.commits,
          hours: series.hours,
          files: series.files,
          pages,
          terms: dayTerms(mergedTerms, { locale, max: TERMS_DAY, nameOf: pageName, keyOf: p => pathKey(canonical(p)) }),
          mentions,
        };
      }
      if (rounds.has(day)) out.rounds = rounds.get(day);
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
    if (found) { found.commits++; found.shas.push(entry.sha); }
    else out.set(day, { key: "", commits: 1, shas: [entry.sha] });
  }
  for (const value of out.values()) value.key = `${value.commits}:${value.shas[0]}`;
  return out;
}

function recordFacts({ comments = [], decisions = [], ballots = [], tasks = [] } = {}, { reviewPath = () => "", review = () => null, roundOf = () => 0, ended = () => 0, members = [], now = Date.now(), topic = () => true } = {}) {
  const facts = [], roster = memberIds(members);
  const when = value => { const at = typeof value === "number" ? value : Date.parse(value || ""); return Number.isFinite(at) && at > 0 && at <= now ? at : 0; };
  const latest = (history, test) => { let found = null; for (const event of history || []) if (test(event?.patch || {}) && (!found || String(event.at) > String(found.at))) found = event; return found; };
  const who = event => event?.by || event?.actor || "";
  const clean = record => Boolean(record) && !record.archived && !Object.keys(record.conflicts || {}).length;
  const others = (list, self) => [...new Set((list || []).filter(login => validLogin(login) && login !== self))];
  const push = (type, login, at, to, id, extra = {}) => { if (at && validLogin(login)) facts.push({ type, login, at, to, id, ...extra }); };
  const byId = new Map((comments || []).filter(Boolean).map(record => [record.id, record]));
  const starter = record => {
    let current = record;
    const values = record.values || {};
    if (values.documentId && values.documentId !== record.id) current = byId.get(values.documentId) || null;
    else for (let hop = 0; current?.values?.parentId && hop < 50; hop++) current = byId.get(current.values.parentId) || null;
    return current ? who(current.history?.[0]) || current.values?.owner || "" : "";
  };
  for (const record of comments || []) {
    const values = record?.values || {};
    if (!clean(record) || values.deleted) continue;
    const kind = values.documentId ? "document" : values.taskId ? "task" : values.decisionId ? "decision" : "";
    if (!kind || (kind === "document" && !topic(values.documentId))) continue;
    const created = record.history?.[0], at = when(created?.at), login = who(created) || values.owner || "";
    const reply = Boolean(values.parentId) || (kind === "document" && record.id !== values.documentId);
    if (reply) push("reply", login, at, others([starter(record)], login), record.id);
    else push("thread", login, at, [], record.id);
    if (typeof values.text === "string" && values.text.includes("@")) {
      const named = new Set(); let all = false;
      for (const span of mentionSpans(values.text, members)) {
        if (span.all) all = true;
        else if (roster.includes(span.login) && span.login !== login) named.add(span.login);
      }
      const to = others(all ? roster : [...named], login);
      if (to.length) push("mention", login, at, to, record.id, { n: named.size + (all ? 1 : 0), named: [...named], all });
    }
    const resolved = !reply && values.resolved ? latest(record.history, patch => patch.resolved === true) : null;
    if (resolved) push("resolved", who(resolved), when(resolved.at), [], record.id);
  }
  const decisionsById = new Map((decisions || []).filter(Boolean).map(record => [record.id, record]));
  const ballotsById = new Map();
  for (const ballot of ballots || []) if (ballot && !ballotsById.has(ballot.id)) ballotsById.set(ballot.id, ballot);
  const ballotOf = (decision, login) => ballotsById.get(`${decision.id}--${login}`) || null;
  const eligible = values => (Array.isArray(values.eligible) && values.eligible.length ? values.eligible : roster);
  const replayedRound = (decision, at) => roundAt(decision, (ballots || []).filter(item => item?.values?.decisionId === decision.id), at);
  const reviewersOf = (decision, page) => { const info = review(page); return info && Array.isArray(info.reviewers) ? info : { reviewers: Array.isArray(decision.values?.eligible) ? decision.values.eligible : [] }; };
  for (const decision of decisions || []) {
    if (!clean(decision)) continue;
    const values = decision.values || {}, created = decision.history?.[0], at = when(created?.at), starterLogin = who(created), owner = values.owner || starterLogin;
    const page = reviewPath(values);
    if (page) {
      const info = reviewersOf(decision, page), own = ballotOf(decision, owner), voted = Date.parse(own?.history?.[0]?.at || ""), opened = Date.parse(created?.at || "");
      if (!info.reviewers.includes(owner) || !Number.isFinite(voted) || voted - opened > 60000) push("review", owner, at, others(info.reviewers, owner), decision.id);
      continue;
    }
    const opened = created?.patch?.status === "draft" ? (decision.history || []).slice(1).find(event => typeof event?.patch?.status === "string" && event.patch.status !== "draft") || null : created;
    if (opened) { const starter = who(opened) || starterLogin; push("decision", starter, when(opened.at), others(eligible(values), starter), decision.id); }
    const close = values.status === "closed" ? latest(decision.history, patch => patch.status === "closed") : null;
    const closedAt = close ? when(close.at) : when(num(ended(decision)));
    if (closedAt) push("closed", close ? who(close) : owner, closedAt, [], decision.id);
  }
  for (const ballot of ballots || []) {
    const values = ballot?.values || {}, decision = decisionsById.get(values.decisionId);
    if (!clean(ballot) || !clean(decision) || values.withdrawn || !Array.isArray(values.choices) || !values.choices.length) continue;
    const page = reviewPath(decision.values || {}), owner = decision.values?.owner || who(decision.history?.[0]);
    const voter = event => who(event) || String(ballot.id || "").slice(String(decision.id).length + 2);
    if (page) {
      const requester = reviewRequester(reviewersOf(decision, page), decision, ballotOf(decision, owner)), verdicts = [];
      for (const event of ballot.history || []) {
        const choice = Array.isArray(event?.patch?.choices) ? event.patch.choices[0] : "", at = when(event?.at);
        if ((choice === "approve" || choice === "revise") && at) verdicts.push({ event, choice, at, round: num(roundOf(page, at)) || replayedRound(decision, at) });
      }
      verdicts.sort((a, b) => a.at - b.at);
      const known = verdicts.every(item => item.round > 0), kept = new Map();
      let round = 0, previous = null;
      for (const item of verdicts) {
        round = known ? item.round : !previous ? 1 : previous.choice === "approve" || item.choice === "revise" ? round + 1 : round;
        kept.set(round, item); previous = item;
      }
      for (const { event, choice, at } of kept.values()) { const login = voter(event); push(choice === "approve" ? "approved" : "changes", login, at, others([requester], login), decision.id); }
      continue;
    }
    const event = latest(ballot.history, patch => Array.isArray(patch.choices) || patch.withdrawn === false), login = voter(event);
    push("vote", login, when(event?.at), others([owner], login), decision.id);
  }
  const assignees = patch => {
    if (!patch || typeof patch !== "object") return null;
    if (Array.isArray(patch.assignees)) return patch.assignees.filter(validLogin);
    if (typeof patch.assignee === "string") return patch.assignee && validLogin(patch.assignee) ? [patch.assignee] : [];
    return null;
  };
  for (const task of tasks || []) {
    const values = task?.values || {};
    if (!task || values.archived || Object.keys(task.conflicts || {}).length) continue;
    const history = Array.isArray(task.history) ? task.history : [];
    if (history.length) {
      const created = history[0], creator = who(created);
      let current = assignees(created?.patch) || [];
      push("task", creator, when(created?.at), others(current, creator), task.id);
      for (const event of history.slice(1)) {
        const next = assignees(event?.patch);
        if (!next) continue;
        const by = who(event), fresh = others(next.filter(login => !current.includes(login)), by);
        current = next;
        if (fresh.length) push("assigned", by, when(event.at), fresh, task.id);
      }
      const done = values.status === "done" ? latest(history, patch => patch.status === "done") : null;
      if (done) push("completed", who(done), when(done.at), [], task.id);
    } else {
      push("task", values.createdBy || "", when(values.createdAt), others(assignees(values) || [], values.createdBy), task.id);
      if (values.status === "done") push("completed", values.updatedBy || "", when(values.updatedAt), [], task.id);
    }
  }
  return facts.sort((a, b) => a.at - b.at || a.type.localeCompare(b.type) || String(a.id).localeCompare(String(b.id)));
}

module.exports = {
  METRICS, SCORE, LINK_WEIGHTS, ACTIVE, NOTICE_KINDS, SMALL_EDIT_WORDS,
  CREATED, DELETED, TYPED, SMALL, BULK, ASSISTED, AGENT_PAGE, AGENT_KNOWN, FLAGS,
  TERMS_DAY, TERMS_RANGE, DAY_KEY, LOOKBACK_MS, MENTION_KEYS_PER_SERIES_DAY, MENTION_BROADCAST_KEY, num,
  skipPage, skipFile, frontMatterInfo, frontMatterEnd, mentionKeys, mentionKeyOf, isMentionKey,
  classOf, copiesOf, dayBuilder, dayRecords, dayKeys, recordFacts,
};
