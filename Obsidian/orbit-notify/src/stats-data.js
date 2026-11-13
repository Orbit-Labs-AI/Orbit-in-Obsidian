"use strict";
// Orbit Notify: the data of the statistics dashboard in the team activity tab (round Feature 13, 0.1.0-dev.7). It turns
// Git's history and Identity's records into daily numbers per member and for the whole repository, by the definitions
// of the dashboard's contract; stats.js holds the shared maths (words, line deltas, keywords, days, score, levels).
//   - Day records, one per local day (a commit belongs to the day of its author time): one streaming `git log -p -U0`
//     of exactly the day index's commits per chunk of at most seven days (git-history.js dayIndex and patchLog), and
//     the files added in those days (addedFiles). Per member: commits, commits by hour, attachments added, and per page
//     the words that changes added and removed by who wrote them (typed: an `Orbit-Editing:` trailer names the page,
//     the member typed it in the editor; assisted: an `Assisted-by:` trailer, an agent made the commit; other changes,
//     neither, are small up to SMALL_EDIT_WORDS added and removed in one commit for one page, else bulk), whether the
//     page was created or deleted, the day's keywords and the `@` mentions in the added text, by page, target and
//     who wrote them.
//     Changes that only touch properties count no words, and a file whose exact bytes were added or deleted shortly
//     before (a move Git did not pair, a page a device put back after a sync, a copy) counts as nothing (copiesOf).
//     Day records are cached on this device (`<config>/plugins/orbit-notify/stats-cache/days-v1.json`, never in Git,
//     at most 400 days); a day is computed again when Git's count of its commits or its newest commit changed.
//   - Facts from Identity's records (never cached): one per comment thread, reply, resolution, mention in a comment,
//     decision, vote, close, review request, verdict, task, assignment and completion, each with who receives it.
//   - buildStats: the dashboard's result for a range: daily and total metrics per member and in all, the previous
//     period, the activity scores (stats.js scoreOf over the period's days, with the table SCORE below and its daily
//     caps), folders, keywords, hours, the relationship graph, notifications received, the heatmap, project facts and
//     coverage.
// The pure parts load in plain Node (no `obsidian` import); the Stats class holds the plugin methods (mixed into the
// plugin like bulletin.js's Bulletin). Note text read from Git serves the counts and the cache's term lists only: it
// is never logged, sent or stored anywhere else. Diagnostics hold counts and timings.
const { lineDelta, termCounts, topTerms, mergeTerms, dayKey, dayStart, addDays, dayRange, weekdayOf, emptyMetrics, addMetrics, scoreOf, dayScoreOf,
  linkWeight } = require("../../orbit-collab-core/stats");
const { parseTrailers } = require("../../orbit-collab-core/editing");
const { mentionSpans, hiddenPath, protectedPath, archivedPath } = require("../../orbit-collab-core/markdown");
const { mentionText } = require("../../orbit-collab-core/activity");
const { inStore, LEGACY_ROOT, ROOT } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath, MEMBER_FILE } = require("../../orbit-collab-core/personal-tasks");
const { agentFolderOf, spellAs, rootNames } = require("../../orbit-collab-core/vault-paths");
const { personColor } = require("../../orbit-collab-core/person-style");
const { reviewPagePath } = require("../../orbit-collab-core/notifications");
const { reviewRequester } = require("../../orbit-collab-core/review-state");
const { decisionState, validLogin } = require("../../orbit-collab-core/core");

// The metrics of the dashboard, in the contract's order, and Collab's activity score: one table drives the code, the
// explanation members see and the documentation.
const METRICS = Object.freeze(["pages", "created", "deleted", "words", "removed", "agentPages", "agentWords", "agentRemoved", "bulkPages", "bulkWords", "bulkRemoved", "commits",
  "files", "comments", "resolved", "decisionsStarted", "votes", "decisionsClosed", "decisions", "reviewRequests", "reviews", "tasksCreated", "tasksDone", "assigned", "mentions",
  "mentioned", "notices", "activeDays"]);
const SCORE = Object.freeze({ curve: "sqrt", week: 7, dimensions: Object.freeze([
  Object.freeze({ id: "writing", weight: 30, reference: 5000, dailyCap: 3000, terms: [["words", 1]] }),
  Object.freeze({ id: "agent", weight: 10, reference: 30000, dailyCap: 10000, terms: [["agentWords", 1], ["bulkWords", 1]] }),
  Object.freeze({ id: "discussion", weight: 15, reference: 10, terms: [["comments", 1], ["resolved", 0.5], ["mentions", 0.25]] }),
  Object.freeze({ id: "decisions", weight: 15, reference: 6, terms: [["votes", 1], ["reviews", 1.5], ["decisionsStarted", 1.5], ["decisionsClosed", 0.5], ["reviewRequests", 0.5]] }),
  Object.freeze({ id: "tasks", weight: 15, reference: 8, terms: [["tasksDone", 1], ["tasksCreated", 0.5], ["assigned", 0.25]] }),
  Object.freeze({ id: "rhythm", weight: 15, reference: 5, terms: [["activeDays", 1]] }),
]) });
// The relationship graph's kinds of links between two members and their weights (link weight = Σ count × weight):
// A writes @B (mention), A replies in a thread B started (reply), A gives a verdict on a page B sent for review or asks B
// for a review (review), A assigns B a task (assign), A votes in a decision B started (vote), both wrote member-written
// changes in one page on one day (coedit, at most COEDIT_MAX a day per pair).
const LINK_WEIGHTS = Object.freeze({ mention: 1, reply: 2, review: 3, assign: 2, vote: 1, coedit: 1 });
// What a member did (an active day has one of these); `mentioned` and `notices` are what others did to them.
const ACTIVE = METRICS.filter(id => !["mentioned", "notices", "activeDays"].includes(id));
// The kinds of notifications received, for `notices`.
const NOTICE_KINDS = Object.freeze(["mention", "assignment", "review", "vote", "reply", "verdict"]);

// Who wrote a change of one page in one commit: typed (the commit's `Orbit-Editing:` trailer names the page), assisted
// (the message has an `Assisted-by:` trailer), or other: small when it adds and removes at most SMALL_EDIT_WORDS words,
// bulk otherwise (a paste, an import, a program's output). A page entry of a day record is [typedAdded, typedRemoved,
// smallAdded, smallRemoved, bulkAdded, bulkRemoved, assistedAdded, assistedRemoved, flags]. Flags: 1 created, 2
// deleted, 4 only property changes that day, and the kinds of change that touched the page's body that day: 8 typed,
// 16 small, 32 bulk, 64 assisted (a body change can change no words, a ticked task box).
const SMALL_EDIT_WORDS = 200;
const CREATED = 1, DELETED = 2, PROPERTIES = 4, TYPED = 8, SMALL = 16, BULK = 32, ASSISTED = 64, BODY = TYPED | SMALL | BULK | ASSISTED, FLAGS = 8;
const ASSISTED_BY = /^Assisted-by:[ \t]*\S/mi;
// A hunk that starts within the first PROPERTY_LINES lines and only holds YAML property lines (`key: value`,
// `  - item`, indented continuations, `---`) is a property change. TEXT_MAX caps the added text of one change that
// keywords and mentions read; per series and day TERMS_DAY terms are kept, a period's cloud shows TERMS_RANGE.
const PROPERTY_LINES = 40, TEXT_MAX = 262144, TERMS_DAY = 40, TERMS_RANGE = 60, FOLDERS_MAX = 12, COEDIT_MAX = 5;
const YAML = /^(?:---|\.\.\.|[\p{L}\p{N}_"'][^:]{0,80}:(?:[ \t].*)?|[ \t]+-(?:[ \t].*)?|[ \t]+\S.*)$/u;
// Link destinations as activity.js sameText leaves them out: a wiki link keeps its alias, a Markdown link its text and
// title, so a rewritten target (a moved page) is no change of the body.
const LINK_TARGETS = /(!?\[\[)[^\]|\n]*(\|[^\]\n]*)?\]\]|\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(\s+"[^"\n]*")?\)/g;
const BOARD_PAGE = MEMBER_FILE("个人看板\\.md");
// Files that Orbit keeps by itself outside its store are no one's attachments (bulletin.js ORBIT_FILES).
const ORBIT_FILES = new Set(["orbit-member-folder.json"]);
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const num = value => (Number.isFinite(value) ? value : 0);
const memberIds = members => [...new Set((members || []).map(member => String((typeof member === "string" ? member : member?.id) || "").toLowerCase()).filter(validLogin))];

// ---- Day records ----------------------------------------------------------------------------------------------------
// Pages counted: Markdown files outside the store, hidden, protected, private and archived paths, and outside a
// member's Orbit-managed task and board pages. Agent folders are counted; Orbit's scan scope is not applied.
function skipPage(path, app = null) {
  return typeof path !== "string" || !path || hiddenPath(path) || protectedPath(path) || archivedPath(path, app) || inStore(path) || isPersonalTaskPath(path) || BOARD_PAGE.test(path);
}
function skipFile(path, app = null) {
  return typeof path !== "string" || !path || hiddenPath(path) || protectedPath(path) || archivedPath(path, app) || inStore(path) || ORBIT_FILES.has(path.split("/").at(-1));
}
function propertyHunk(hunk) {
  if (!(hunk.start <= PROPERTY_LINES) || !(hunk.oldStart <= PROPERTY_LINES)) return false;
  let any = false;
  for (const line of [...hunk.removed, ...hunk.added]) { if (!line.trim()) continue; if (!YAML.test(line)) return false; any = true; }
  return any;
}
// The lines of a hunk that starts at line 1 with a front matter block, without that block.
function bodyLines(lines, start) {
  if (!(start <= 1) || !lines.length || lines[0].replace(/^\uFEFF/, "").trim() !== "---") return lines;
  for (let index = 1; index < lines.length && index < 400; index++) if (/^(?:---|\.\.\.)\s*$/.test(lines[index])) return lines.slice(index + 1);
  return [];
}
const bodyKey = lines => lines.map(line => mentionText(line).replace(LINK_TARGETS, (_, open, alias, title) => (open ? `${open}${alias || ""}]]` : `](${title || ""})`))).join("").replace(/\s+/g, "");
// What one file change of patchLog changed: { added, removed } words (property hunks and a new or deleted page's front
// matter count none), whether the body changed (`body`), whether a property hunk did (`property`), and the added text
// for keywords and mentions (at most TEXT_MAX characters).
function fileChange(file) {
  let added = 0, removed = 0, body = false, property = false, text = "";
  for (const hunk of file?.hunks || []) {
    if (propertyHunk(hunk)) { property = true; continue; }
    const before = bodyLines(hunk.removed, hunk.oldStart), after = bodyLines(hunk.added, hunk.start);
    if (!before.length && !after.length) continue;
    if (bodyKey(before) !== bodyKey(after)) body = true;
    const delta = lineDelta(before, after);
    added += delta.added; removed += delta.removed;
    if (delta.text && text.length < TEXT_MAX) text += `${delta.text}\n`;
  }
  return { added, removed, body, property, text: text.slice(0, TEXT_MAX) };
}
// The class of a change by its commit's trailers and its size: TYPED, ASSISTED, SMALL or BULK.
const classOf = (typed, assisted, change) => (typed ? TYPED : assisted ? ASSISTED : change.added <= SMALL_EDIT_WORDS && change.removed <= SMALL_EDIT_WORDS ? SMALL : BULK);

// Moves, restores and copies that Git did not pair. A file added with bytes that were added or deleted at any path in
// the LOOKBACK_MS before (or that are deleted later the same day) arrived from somewhere: a move that Orbit Sync committed
// in two halves, a page another device put back after a sync, a copy. A file deleted while its bytes are added the same
// day left for somewhere. Neither is writing: they count no words, no creation, no deletion and no attachment.
// `commits` are git-history.js changes(), oldest first (every addition and deletion with blob IDs); the answer is a test
// ({ status, path }, commit) for patchLog's file changes and addedFiles' paths. Empty files and the store are no evidence.
const LOOKBACK_MS = 7 * 86400000;
const EMPTY_BLOBS = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
function copiesOf(commits, { lookback = LOOKBACK_MS } = {}) {
  const events = new Map(), own = new Map();
  let order = 0;
  for (const commit of commits || []) for (const change of commit.changes || []) {
    const blob = change.status === "A" ? change.newBlob : change.status === "D" ? change.oldBlob : "";
    if (!blob || EMPTY_BLOBS.has(blob) || !change.path || inStore(change.path)) continue;
    const event = { at: commit.at || 0, status: change.status, order: order++, blob };
    if (!events.has(blob)) events.set(blob, []);
    events.get(blob).push(event);
    own.set(`${commit.sha}\u0000${change.status}\u0000${change.path}`, event);
  }
  return (change, commit) => {
    const self = (change?.status === "A" || change?.status === "D") ? own.get(`${commit?.sha}\u0000${change.status}\u0000${change.path}`) : null;
    if (!self) return false;
    const list = events.get(self.blob), day = dayKey(self.at);
    if (change.status === "D") return list.some(event => event.status === "A" && dayKey(event.at) === day);
    return list.some(event => event !== self && ((event.order < self.order && self.at - event.at <= lookback) || (event.status === "D" && event.order > self.order && dayKey(event.at) === day)));
  };
}

// Builds day records from patchLog's commits (in any order) and addedFiles' commits. `skip(path)` leaves a page out,
// `skipFile(path)` an attachment; `moved(file, commit)` (copiesOf) leaves out the two halves of an unpaired move;
// `members` (the roster: id, label, aliases) resolves `@` mentions; `days` (a Set of day keys) keeps only those days;
// `pace` (async) is awaited between files so a long commit never holds the caller's thread.
function dayBuilder({ skip = path => skipPage(path), skipFile: skipAttachment = path => skipFile(path), moved = null, members = [], locale = "zh", days = null, pace = null } = {}) {
  const roster = new Set(memberIds(members)), records = new Map();
  const recordOf = day => { let record = records.get(day); if (!record) records.set(day, record = new Map()); return record; };
  const seriesOf = (day, id) => {
    const record = recordOf(day);
    let series = record.get(id);
    // mentions: "<path>\u0000<target>" → [typed, small, rest] (rest: bulk and assisted changes).
    if (!series) record.set(id, series = { commits: 0, hours: new Array(24).fill(0), files: 0, pages: new Map(), props: new Set(), terms: new Map(), mentions: new Map() });
    return series;
  };
  const dayOf = at => { if (!Number.isFinite(at) || at <= 0) return ""; const day = dayKey(at); return !days || days.has(day) ? day : ""; };
  // One change of one page: its words by class, its flags, its keywords and mentions.
  const change = (series, file, typed, assisted) => {
    const measured = fileChange(file), { added, removed, body, property, text } = measured;
    const created = file.status === "A", deleted = file.status === "D";
    // A rename, a rewritten link or a mode change leaves nothing to count.
    if (!added && !removed && !body && !created && !deleted && !property) return;
    const kind = classOf(typed, assisted, measured);
    let entry = series.pages.get(file.path);
    if (!entry) series.pages.set(file.path, entry = new Array(FLAGS + 1).fill(0));
    const slot = kind === TYPED ? 0 : kind === SMALL ? 2 : kind === BULK ? 4 : 6;
    entry[slot] += added; entry[slot + 1] += removed;
    if (created) entry[FLAGS] |= CREATED | kind;
    if (deleted) entry[FLAGS] |= DELETED;
    else if (body) entry[FLAGS] |= kind;
    if (property) series.props.add(file.path);
    if (!text) return;
    termCounts(text, { locale, into: series.terms });
    const column = kind === TYPED ? 0 : kind === SMALL ? 1 : 2;
    for (const span of mentionSpans(text, members)) {
      const target = span.all ? "all" : roster.has(span.login) ? span.login : "";
      if (!target) continue;
      const key = `${file.path}\u0000${target}`;
      let counts = series.mentions.get(key);
      if (!counts) series.mentions.set(key, counts = [0, 0, 0]);
      counts[column]++;
    }
  };
  return {
    async add(commit) {
      const day = dayOf(commit?.at);
      if (!day) return;
      const series = seriesOf(day, commit.login || "");
      series.commits++; series.hours[new Date(commit.at).getHours()]++;
      const message = String(commit.message || ""), typed = new Set(parseTrailers(message).map(item => item.path)), assisted = ASSISTED_BY.test(message);
      for (const file of commit.files || []) {
        if (!file?.path || skip(file.path) || moved?.(file, commit)) continue;
        change(series, file, typed.has(file.path) || Boolean(file.oldPath && typed.has(file.oldPath)), assisted);
        if (pace) await pace();
      }
    },
    addFiles(commits) {
      for (const commit of commits || []) {
        const day = dayOf(commit?.at);
        if (!day) continue;
        const count = (commit.paths || []).filter(path => !skipAttachment(path) && !moved?.({ status: "A", path }, commit)).length;
        if (count) seriesOf(day, commit.login || "").files += count;
      }
    },
    days() { return [...records.keys()].sort(); },
    // The record of a day in the cache's shape (key and commits are the day index's, set by the caller).
    record(day) {
      const out = { day, key: "", commits: 0, series: {} };
      for (const [id, series] of records.get(day) || []) {
        const pages = {};
        for (const [path, entry] of series.pages) pages[path] = !(entry[FLAGS] & (BODY | CREATED | DELETED)) && series.props.has(path) ? [...entry.slice(0, FLAGS), entry[FLAGS] | PROPERTIES] : entry;
        const mentions = [...series.mentions].map(([key, counts]) => { const at = key.lastIndexOf("\u0000"); return [key.slice(0, at), key.slice(at + 1), ...counts]; });
        out.series[id] = { commits: series.commits, hours: series.hours, files: series.files, pages, terms: topTerms(series.terms, TERMS_DAY), mentions };
      }
      return out;
    },
  };
}
// Day records of a list of commits: { [day]: record }. `index` (a Map of day → { key, commits }) fills in the keys.
async function dayRecords(commits, { skip, skipFile: skipAttachment, moved = null, members = [], locale = "zh", files = [], index = null, days = null } = {}) {
  const builder = dayBuilder({ skip, skipFile: skipAttachment, moved, members, locale, days });
  for (const commit of commits || []) await builder.add(commit);
  builder.addFiles(files);
  const out = {};
  for (const day of builder.days()) out[day] = { ...builder.record(day), ...(index?.get(day) || {}) };
  return out;
}
// The day index's keys: Map(day → { key: "<commit count>:<newest sha>", commits, shas }) from dayIndex (newest first).
function dayKeys(entries) {
  const out = new Map();
  for (const entry of entries || []) {
    const day = dayKey(entry.at), found = out.get(day);
    if (found) { found.commits++; found.shas.push(entry.sha); } else out.set(day, { key: "", commits: 1, shas: [entry.sha] });
  }
  for (const value of out.values()) value.key = `${value.commits}:${value.shas[0]}`;
  return out;
}

// ---- Facts from Identity's records ------------------------------------------------------------------------------------
// One fact per event, { type, login, at, to, id }: `to` names who receives it. Read as the records are now (as
// team-feed.js recordEvents reads them): deleted, conflicted and archived records give nothing, and an admin's event in
// the owner's name names the admin. Unlike the feed every reply counts, one vote counts per member and decision (the
// newest), every verdict a reviewer gave counts (each round's verdict is in the ballot's history), and a comment's `@`
// mentions are facts of their own (`n` mentions written, `named` the members it names, `all` for @all).
// Options: reviewPath(values) is the page a review decision reviews ("" for other decisions); review(path) that page's
// review ({ reviewers }, or null: then the decision's eligible members are its reviewers); ended(decision) when a vote
// ended by its deadline without being closed (ms, 0 otherwise); members the roster; now the latest time counted;
// topic(id) (optional) whether a document thread counts (its page may not be private or archived).
function recordFacts({ comments = [], decisions = [], ballots = [], tasks = [] } = {}, { reviewPath = () => "", review = () => null, ended = () => 0, members = [], now = Date.now(), topic = () => true } = {}) {
  const facts = [], roster = memberIds(members);
  const when = value => { const at = typeof value === "number" ? value : Date.parse(value || ""); return Number.isFinite(at) && at > 0 && at <= now ? at : 0; };
  const latest = (history, test) => { let found = null; for (const event of history || []) if (test(event?.patch || {}) && (!found || String(event.at) > String(found.at))) found = event; return found; };
  const who = event => event?.by || event?.actor || "";
  const clean = record => Boolean(record) && !record.archived && !Object.keys(record.conflicts || {}).length;
  const others = (list, self) => [...new Set((list || []).filter(login => validLogin(login) && login !== self))];
  const push = (type, login, at, to, id, extra = {}) => { if (at && validLogin(login)) facts.push({ type, login, at, to, id, ...extra }); };
  // Comments: threads, replies (to the thread's starter), resolutions and mentions.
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
      for (const span of mentionSpans(values.text, members)) { if (span.all) all = true; else if (roster.includes(span.login) && span.login !== login) named.add(span.login); }
      const to = others(all ? roster : [...named], login);
      if (to.length) push("mention", login, at, to, record.id, { n: named.size + (all ? 1 : 0), named: [...named], all });
    }
    const resolved = !reply && values.resolved ? latest(record.history, patch => patch.resolved === true) : null;
    if (resolved) push("resolved", who(resolved), when(resolved.at), [], record.id);
  }
  // Decisions: started (to the eligible voters but the starter, once it is no draft), closed, and review requests (to
  // the reviewers) when the member who opened the review decision asked for the review (review-state.js rules).
  const decisionsById = new Map((decisions || []).filter(Boolean).map(record => [record.id, record]));
  const ballotOf = (decision, login) => (ballots || []).find(ballot => ballot?.id === `${decision.id}--${login}`) || null;
  const eligible = values => (Array.isArray(values.eligible) && values.eligible.length ? values.eligible : roster);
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
    push("decision", starterLogin, at, values.status === "draft" ? [] : others(eligible(values), starterLogin), decision.id);
    const close = values.status === "closed" ? latest(decision.history, patch => patch.status === "closed") : null;
    const closedAt = close ? when(close.at) : when(num(ended(decision)));
    if (closedAt) push("closed", close ? who(close) : owner, closedAt, [], decision.id);
  }
  // Ballots: a vote (to the decision's starter); on a review decision each verdict (to the member who asked).
  for (const ballot of ballots || []) {
    const values = ballot?.values || {}, decision = decisionsById.get(values.decisionId);
    if (!clean(ballot) || !clean(decision) || values.withdrawn || !Array.isArray(values.choices) || !values.choices.length) continue;
    const page = reviewPath(decision.values || {}), owner = decision.values?.owner || who(decision.history?.[0]);
    const voter = event => who(event) || String(ballot.id || "").slice(String(decision.id).length + 2);
    if (page) {
      const requester = reviewRequester(reviewersOf(decision, page), decision, ballotOf(decision, owner));
      for (const event of ballot.history || []) {
        const choice = Array.isArray(event?.patch?.choices) ? event.patch.choices[0] : "";
        if (choice !== "approve" && choice !== "revise") continue;
        const login = voter(event);
        push(choice === "approve" ? "approved" : "changes", login, when(event.at), others([requester], login), decision.id);
      }
      continue;
    }
    const event = latest(ballot.history, patch => Array.isArray(patch.choices) || patch.withdrawn === false), login = voter(event);
    push("vote", login, when(event?.at), others([owner], login), decision.id);
  }
  // Tasks: created (to its assignee when that is someone else), each later assignment to someone else, completed (the
  // latest event that set done, while the task is done). A member task page's task has no history: its creation and,
  // when done, its last update.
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

// ---- The result -------------------------------------------------------------------------------------------------------
// Folder of a page: its first two path segments (one for a page at depth 1, "" at the vault root).
const folderOf = path => { const parts = String(path || "").split("/").slice(0, -1); return parts.slice(0, 2).join("/"); };
const pairKey = (a, b) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
const mean = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
const memo = fn => { const seen = new Map(); return path => { if (!seen.has(path)) { let value = false; try { value = Boolean(fn?.(path)); } catch { value = false; } seen.set(path, value); } return seen.get(path); }; };
const memoPath = fn => { const seen = new Map(); return path => { if (!seen.has(path)) { let value = path; try { const found = fn?.(path); if (typeof found === "string" && found) value = found; } catch { value = path; } seen.set(path, value); } return seen.get(path); }; };

// The dashboard's result (contract section 5). `records`: { [day]: day record }; `facts`: recordFacts' list;
// `attachments` (optional): [{ login, at, count }] files added outside the records; `roster`: [{ id, label, hue }];
// `range`: { days, to } (to: the last day, today by default); `marks`: agentPage(path) (properties now say
// `origin: agent`, or an agent folder), kept(path) (a page Orbit keeps by itself now) and place(path) (optional: where
// the page lives now, so a page renamed within a period counts once and sits in its current folder); `project`: the
// project facts read now ({ build, pages, tasks: { total, open, done, canceled, byStatus, overdue }, reviews:
// { waiting }, decisions: { open }, release }); `head`: Git's HEAD; `tz`: the device's offset from UTC in minutes (east
// positive); `note`: a line for coverage.note.
function buildStats({ records = {}, facts = [], attachments = [], roster = [], range = {}, now = Date.now(), marks = {}, project = null, head = "", tz = 0, note = "" } = {}) {
  const span = Math.max(1, Math.min(400, Math.trunc(Number(range?.days)) || 30));
  const to = typeof range?.to === "string" && DAY_KEY.test(range.to) ? range.to : dayKey(now);
  const from = addDays(to, -(span - 1)), previousTo = addDays(from, -1), previousFrom = addDays(from, -span);
  const rangeDays = dayRange(from, to), previousDays = dayRange(previousFrom, previousTo), known = day => Boolean(records?.[day]?.series);
  const rosterList = (roster || []).filter(item => validLogin(item?.id)), rosterIds = rosterList.map(item => item.id), inRoster = new Set(rosterIds);
  const agentPage = memo(marks?.agentPage), kept = memo(marks?.kept), placeOf = memoPath(marks?.place);
  const factsByDay = new Map(), filesByDay = new Map();
  for (const fact of facts || []) { if (!Number.isFinite(fact?.at)) continue; const day = dayKey(fact.at); if (!factsByDay.has(day)) factsByDay.set(day, []); factsByDay.get(day).push(fact); }
  for (const item of attachments || []) { if (!Number.isFinite(item?.at)) continue; const day = dayKey(item.at); if (!filesByDay.has(day)) filesByDay.set(day, []); filesByDay.get(day).push(item); }
  const measured = new Map(), measure = day => { if (!measured.has(day)) measured.set(day, measureDay(day)); return measured.get(day); };
  // Everything one day holds, per series.
  function measureDay(day) {
    const record = known(day) ? records[day] : null, out = { day, series: new Map(), pages: new Map(), agentPages: new Map(), bulkPages: new Map(), folders: new Map(), links: new Map(), notices: new Map(), hours: new Map(), terms: new Map() };
    const metricsOf = id => { let value = out.series.get(id); if (!value) out.series.set(id, value = emptyMetrics(METRICS)); return value; };
    const setOf = (map, id) => { let value = map.get(id); if (!value) map.set(id, value = new Set()); return value; };
    const link = (a, b, kind, count = 1) => {
      if (!validLogin(a) || !validLogin(b) || a === b) return;
      const key = pairKey(a, b), kinds = out.links.get(key) || {};
      kinds[kind] = (kinds[kind] || 0) + count; out.links.set(key, kinds);
    };
    const notice = (id, kind, count = 1) => {
      if (!validLogin(id)) return;
      metricsOf(id).notices += count;
      let kinds = out.notices.get(id);
      if (!kinds) out.notices.set(id, kinds = Object.fromEntries(NOTICE_KINDS.map(name => [name, 0])));
      kinds[kind] += count;
    };
    const editors = new Map();
    for (const [id, data] of Object.entries(record?.series || {})) {
      const metrics = metricsOf(id);
      metrics.commits += num(data?.commits); metrics.files += num(data?.files);
      if (Array.isArray(data?.hours)) out.hours.set(id, data.hours.slice(0, 24).map(num));
      if (Array.isArray(data?.terms) && data.terms.length) out.terms.set(id, data.terms);
      for (const [recorded, entry] of Object.entries(data?.pages || {})) {
        const path = placeOf(recorded);
        if (!Array.isArray(entry) || entry.length !== FLAGS + 1 || kept(path)) continue;
        const [typedAdded, typedRemoved, smallAdded, smallRemoved, bulkAdded, bulkRemoved, assistedAdded, assistedRemoved, flags] = entry.map(num), agent = agentPage(path);
        // Member-written: typed changes, and small changes of pages that are no agent pages. Agent-written: assisted
        // changes, and every other change (small or bulk) of agent pages. Bulk-written: bulk changes of other pages.
        const words = typedAdded + (agent ? 0 : smallAdded), removed = typedRemoved + (agent ? 0 : smallRemoved);
        const agentWords = assistedAdded + (agent ? smallAdded + bulkAdded : 0), agentRemoved = assistedRemoved + (agent ? smallRemoved + bulkRemoved : 0);
        const bulkWords = agent ? 0 : bulkAdded, bulkGone = agent ? 0 : bulkRemoved;
        metrics.words += words; metrics.removed += removed; metrics.agentWords += agentWords; metrics.agentRemoved += agentRemoved; metrics.bulkWords += bulkWords; metrics.bulkRemoved += bulkGone;
        if (flags & CREATED) metrics.created++;
        if (flags & DELETED) metrics.deleted++;
        const member = Boolean(flags & TYPED) || (!agent && Boolean(flags & SMALL)), byAgent = Boolean(flags & ASSISTED) || (agent && Boolean(flags & (SMALL | BULK))), bulk = !agent && Boolean(flags & BULK);
        if (member || byAgent || bulk) setOf(out.pages, id).add(path);
        if (byAgent) setOf(out.agentPages, id).add(path);
        if (bulk) setOf(out.bulkPages, id).add(path);
        if (member && validLogin(id)) setOf(editors, path).add(id);
        if (member || byAgent || bulk || flags & (CREATED | DELETED)) {
          const folders = out.folders.get(id) || new Map(), place = folderOf(path), item = folders.get(place) || { pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 };
          item.pages.add(path); item.words += words; item.agentWords += agentWords; item.bulkWords += bulkWords; item.changes++;
          folders.set(place, item); out.folders.set(id, folders);
        }
      }
      // `@` mentions in added page text, [path, target, typed, small, rest]: the member wrote the typed ones and the
      // small ones on pages that are no agent pages (their `mentions`); every one reaches its target (@all every roster
      // member but the writer) and links the two, whoever or whatever wrote it.
      for (const entry of Array.isArray(data?.mentions) ? data.mentions : []) {
        if (!Array.isArray(entry) || entry.length < 5 || typeof entry[0] !== "string" || typeof entry[1] !== "string") continue;
        const path = placeOf(entry[0]), target = entry[1], typed = num(entry[2]), small = num(entry[3]), every = typed + small + num(entry[4]);
        if (!every || target === id || kept(path)) continue;
        metrics.mentions += typed + (agentPage(path) ? 0 : small);
        const reached = target === "all" ? rosterIds.filter(other => other !== id) : [target];
        for (const other of reached) { metricsOf(other).mentioned += every; notice(other, "mention", every); }
        if (target !== "all") link(id, target, "mention", every);
      }
    }
    for (const item of filesByDay.get(day) || []) metricsOf(item.login || "").files += num(item.count) || 1;
    // Two members who both wrote in one page on one day are linked (at most COEDIT_MAX times a day per pair).
    const together = new Map();
    for (const ids of editors.values()) {
      const list = [...ids].sort();
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) { const key = pairKey(list[a], list[b]); together.set(key, Math.min(COEDIT_MAX, (together.get(key) || 0) + 1)); }
    }
    for (const [key, count] of together) { const [a, b] = key.split("\u0000"); link(a, b, "coedit", count); }
    for (const fact of factsByDay.get(day) || []) {
      const metrics = metricsOf(fact.login), recipients = Array.isArray(fact.to) ? fact.to : [];
      switch (fact.type) {
        case "thread": metrics.comments++; break;
        case "reply": metrics.comments++; for (const other of recipients) { notice(other, "reply"); link(fact.login, other, "reply"); } break;
        case "resolved": metrics.resolved++; break;
        case "mention":
          metrics.mentions += num(fact.n) || recipients.length;
          for (const other of recipients) { metricsOf(other).mentioned++; notice(other, "mention"); }
          for (const other of Array.isArray(fact.named) ? fact.named : recipients) link(fact.login, other, "mention");
          break;
        case "decision": metrics.decisionsStarted++; for (const other of recipients) notice(other, "vote"); break;
        case "vote": metrics.votes++; for (const other of recipients) link(fact.login, other, "vote"); break;
        case "closed": metrics.decisionsClosed++; break;
        case "review": metrics.reviewRequests++; for (const other of recipients) { notice(other, "review"); link(fact.login, other, "review"); } break;
        case "approved": case "changes": metrics.reviews++; for (const other of recipients) { notice(other, "verdict"); link(fact.login, other, "review"); } break;
        case "task": metrics.tasksCreated++; if (recipients.length) metrics.assigned++; for (const other of recipients) { notice(other, "assignment"); link(fact.login, other, "assign"); } break;
        case "assigned": metrics.assigned++; for (const other of recipients) { notice(other, "assignment"); link(fact.login, other, "assign"); } break;
        case "completed": metrics.tasksDone++; break;
        default: break;
      }
    }
    for (const [id, metrics] of out.series) {
      metrics.pages = out.pages.get(id)?.size || 0; metrics.agentPages = out.agentPages.get(id)?.size || 0; metrics.bulkPages = out.bulkPages.get(id)?.size || 0;
      metrics.decisions = metrics.decisionsStarted + metrics.votes + metrics.decisionsClosed;
      metrics.activeDays = ACTIVE.some(key => metrics[key] > 0) ? 1 : 0;
    }
    // The whole repository: sums, with pages distinct across members and a day active when anyone was.
    const total = emptyMetrics(METRICS), pages = new Set(), agentPages = new Set(), bulkPages = new Set();
    for (const metrics of out.series.values()) addMetrics(total, metrics);
    for (const [map, target] of [[out.pages, pages], [out.agentPages, agentPages], [out.bulkPages, bulkPages]]) for (const set of map.values()) for (const path of set) target.add(path);
    total.pages = pages.size; total.agentPages = agentPages.size; total.bulkPages = bulkPages.size; total.activeDays = [...out.series.values()].some(metrics => metrics.activeDays) ? 1 : 0;
    out.total = total; out.allPages = pages; out.allAgentPages = agentPages; out.allBulkPages = bulkPages;
    return out;
  }
  // A period's totals: sums of its days, pages distinct over the period, active days counted.
  const totalsOf = days => {
    const series = new Map(), pages = new Map(), agentPages = new Map(), bulkPages = new Map(), total = emptyMetrics(METRICS), allPages = new Set(), allAgentPages = new Set(), allBulkPages = new Set();
    for (const day of days) {
      const data = measure(day);
      for (const [id, metrics] of data.series) { if (!series.has(id)) series.set(id, emptyMetrics(METRICS)); addMetrics(series.get(id), metrics); }
      for (const [map, target] of [[data.pages, pages], [data.agentPages, agentPages], [data.bulkPages, bulkPages]]) for (const [id, set] of map) { if (!target.has(id)) target.set(id, new Set()); for (const path of set) target.get(id).add(path); }
      addMetrics(total, data.total);
      for (const [set, target] of [[data.allPages, allPages], [data.allAgentPages, allAgentPages], [data.allBulkPages, allBulkPages]]) for (const path of set) target.add(path);
    }
    for (const [id, metrics] of series) { metrics.pages = pages.get(id)?.size || 0; metrics.agentPages = agentPages.get(id)?.size || 0; metrics.bulkPages = bulkPages.get(id)?.size || 0; }
    total.pages = allPages.size; total.agentPages = allAgentPages.size; total.bulkPages = allBulkPages.size;
    return { total, series };
  };
  const current = totalsOf(rangeDays);
  const metricsOf = (data, id) => data.series.get(id) || emptyMetrics(METRICS);
  // A series' metrics of each of the given days, for scoreOf.
  const daysOf = (list, id) => list.map(day => metricsOf(measure(day), id));
  // The series: the roster, then everyone else seen in the range, each group by score.
  const ids = new Set(rosterIds);
  for (const [id, metrics] of current.series) if (METRICS.some(key => metrics[key] > 0)) ids.add(id);
  const scores = new Map([...ids].map(id => [id, scoreOf(daysOf(rangeDays, id), SCORE)]));
  const labelOf = id => rosterList.find(item => item.id === id)?.label || id;
  const order = (a, b) => scores.get(b).score - scores.get(a).score || labelOf(a).localeCompare(labelOf(b));
  const seriesIds = [...rosterIds.filter(id => ids.has(id)).sort(order), ...[...ids].filter(id => !inRoster.has(id)).sort(order)];
  const series = seriesIds.map(id => ({ id, label: labelOf(id), hue: inRoster.has(id) ? num(rosterList.find(item => item.id === id)?.hue) : personColor(id, rosterList), roster: inRoster.has(id) }));
  const bySeries = fill => Object.fromEntries(seriesIds.map(id => [id, fill(id)]));
  const averaged = list => Math.round(mean(list));
  const rosterOrAll = rosterIds.length ? rosterIds : seriesIds.filter(id => id !== "");
  // Days, totals and the period before.
  const days = rangeDays.map(day => { const data = measure(day); return { day, total: data.total, series: bySeries(id => metricsOf(data, id)) }; });
  const totals = { total: current.total, series: bySeries(id => current.series.get(id) || emptyMetrics(METRICS)) };
  // The period before, and its scores, only when every one of its days is known.
  let previous = null, previousScores = null;
  if (previousDays.every(known)) {
    const before = totalsOf(previousDays), scored = bySeries(id => scoreOf(daysOf(previousDays, id), SCORE).score);
    previous = { total: before.total, series: bySeries(id => before.series.get(id) || emptyMetrics(METRICS)) };
    previousScores = { total: averaged(rosterOrAll.map(id => scored[id] ?? 0)), series: scored };
  }
  // Scores: the period's, each day's (dayScoreOf) and the rolling seven days' that end on each day.
  const dailyOf = id => rangeDays.map(day => dayScoreOf(metricsOf(measure(day), id), SCORE));
  const rollingOf = id => rangeDays.map(day => scoreOf(daysOf(dayRange(addDays(day, -6), day), id), SCORE).score);
  const daily = bySeries(dailyOf), rolling = bySeries(rollingOf), column = (map, index) => rosterOrAll.map(id => (map[id] || dailyOf(id))[index]);
  const scoreBlock = { table: SCORE, total: averaged(rosterOrAll.map(id => (scores.get(id) || scoreOf(daysOf(rangeDays, id), SCORE)).score)), series: Object.fromEntries(seriesIds.map(id => [id, scores.get(id)])), own: null,
    previous: previousScores,
    daily: { total: rangeDays.map((_, index) => averaged(column(daily, index))), series: daily },
    rolling: { total: rangeDays.map((_, index) => averaged(rosterOrAll.map(id => (rolling[id] || rollingOf(id))[index]))), series: rolling } };
  // Folders, keywords, hours, links and notifications of the range.
  const folderTotals = new Map(), folderSeries = new Map();
  const addFolder = (map, place, item) => { const found = map.get(place) || { pages: new Set(), words: 0, agentWords: 0, bulkWords: 0, changes: 0 }; for (const path of item.pages) found.pages.add(path); found.words += item.words; found.agentWords += item.agentWords; found.bulkWords += item.bulkWords; found.changes += item.changes; map.set(place, found); };
  const termsTotal = [], termsSeries = new Map(), keywordDays = {}, hoursTotal = Array.from({ length: 7 }, () => new Array(24).fill(0)), hoursSeries = new Map(), linkKinds = new Map(), notices = new Map();
  for (const day of rangeDays) {
    const data = measure(day), weekday = weekdayOf(day);
    for (const [id, folders] of data.folders) { if (!folderSeries.has(id)) folderSeries.set(id, new Map()); for (const [place, item] of folders) { addFolder(folderSeries.get(id), place, item); addFolder(folderTotals, place, item); } }
    if (data.terms.size) {
      const lists = [...data.terms.values()];
      termsTotal.push(...lists);
      for (const [id, list] of data.terms) { if (!termsSeries.has(id)) termsSeries.set(id, []); termsSeries.get(id).push(list); }
      keywordDays[day] = { total: mergeTerms(lists, TERMS_DAY), series: Object.fromEntries(data.terms) };
    }
    for (const [id, hours] of data.hours) {
      if (!hoursSeries.has(id)) hoursSeries.set(id, Array.from({ length: 7 }, () => new Array(24).fill(0)));
      hours.forEach((count, hour) => { hoursTotal[weekday][hour] += count; hoursSeries.get(id)[weekday][hour] += count; });
    }
    for (const [key, kinds] of data.links) { const found = linkKinds.get(key) || {}; for (const [kind, count] of Object.entries(kinds)) found[kind] = (found[kind] || 0) + count; linkKinds.set(key, found); }
    for (const [id, kinds] of data.notices) { const found = notices.get(id) || Object.fromEntries(NOTICE_KINDS.map(name => [name, 0])); for (const name of NOTICE_KINDS) found[name] += kinds[name]; notices.set(id, found); }
  }
  const topFolders = map => [...map].map(([path, item]) => ({ path, pages: item.pages.size, words: item.words, agentWords: item.agentWords, bulkWords: item.bulkWords, changes: item.changes }))
    .sort((a, b) => b.changes - a.changes || b.pages - a.pages || (b.words + b.agentWords + b.bulkWords) - (a.words + a.agentWords + a.bulkWords) || a.path.localeCompare(b.path)).slice(0, FOLDERS_MAX);
  const links = [...linkKinds].map(([key, kinds]) => { const [a, b] = key.split("\u0000"); return { a, b, weight: linkWeight(kinds, LINK_WEIGHTS), kinds }; }).sort((x, y) => y.weight - x.weight || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  // The heatmap: every known day up to 371 days back.
  const firstKnown = Object.keys(records || {}).filter(day => DAY_KEY.test(day) && known(day)).sort()[0] || "";
  const heatFrom = addDays(to, -370), heat = [];
  for (const day of dayRange(firstKnown && firstKnown > heatFrom ? firstKnown : heatFrom, to)) {
    if (!known(day)) continue;
    const data = measure(day), scored = {};
    for (const [id, metrics] of data.series) scored[id] = dayScoreOf(metrics, SCORE);
    heat.push({ day, total: averaged((rosterIds.length ? rosterIds : Object.keys(scored).filter(id => id !== "")).map(id => scored[id] || 0)), series: scored });
  }
  // Project facts: what Identity says now, and the range's commits, contributors and task flow.
  const taskInfo = project?.tasks || {}, done = num(taskInfo.done), canceled = num(taskInfo.canceled), taskTotal = num(taskInfo.total);
  const projectBlock = { build: String(project?.build || ""), pages: num(project?.pages), commits: current.total.commits, contributors: seriesIds.filter(id => totals.series[id].activeDays > 0).length,
    tasks: { total: taskTotal, open: num(taskInfo.open), done, canceled, byStatus: { ...(taskInfo.byStatus || {}) }, created: current.total.tasksCreated, completed: current.total.tasksDone,
      overdue: num(taskInfo.overdue), rate: taskTotal - canceled > 0 ? done / (taskTotal - canceled) : 0 },
    reviews: { waiting: num(project?.reviews?.waiting) }, decisions: { open: num(project?.decisions?.open) }, release: project?.release && typeof project.release === "object" ? { title: String(project.release.title || ""), at: project.release.at || "" } : null };
  return { version: 1, generatedAt: now, tz, head: String(head || ""),
    range: { days: span, from, to, previousFrom, previousTo }, series, metrics: [...METRICS], days, totals, previous, scores: scoreBlock,
    folders: { total: topFolders(folderTotals), series: bySeries(id => topFolders(folderSeries.get(id) || new Map())) },
    keywords: { total: mergeTerms(termsTotal, TERMS_RANGE), series: bySeries(id => mergeTerms(termsSeries.get(id) || [], TERMS_RANGE)), days: keywordDays },
    hours: { total: hoursTotal, series: bySeries(id => hoursSeries.get(id) || Array.from({ length: 7 }, () => new Array(24).fill(0))) },
    links, notices: { series: bySeries(id => notices.get(id) || Object.fromEntries(NOTICE_KINDS.map(name => [name, 0]))) }, heat, project: projectBlock,
    coverage: { from: firstKnown, missing: rangeDays.filter(day => !known(day)), estimated: [], note: String(note || "") } };
}

// One member's entries of a result, with the totals (the bridge's `series`), and without keyword lists (`keywords: false`).
function statsView(result, { series = null, keywords = true } = {}) {
  let out = result;
  if (typeof series === "string") {
    const pick = map => (map && Object.hasOwn(map, series) ? { [series]: map[series] } : {});
    out = { ...out, series: out.series.filter(item => item.id === series), days: out.days.map(day => ({ ...day, series: pick(day.series) })),
      totals: { ...out.totals, series: pick(out.totals.series) }, previous: out.previous ? { ...out.previous, series: pick(out.previous.series) } : null,
      scores: { ...out.scores, series: pick(out.scores.series), previous: out.scores.previous ? { ...out.scores.previous, series: pick(out.scores.previous.series) } : null,
        daily: { ...out.scores.daily, series: pick(out.scores.daily.series) }, rolling: { ...out.scores.rolling, series: pick(out.scores.rolling.series) } },
      folders: { ...out.folders, series: pick(out.folders.series) },
      keywords: { ...out.keywords, series: pick(out.keywords.series), days: Object.fromEntries(Object.entries(out.keywords.days).map(([day, item]) => [day, { ...item, series: pick(item.series) }])) },
      hours: { ...out.hours, series: pick(out.hours.series) }, links: out.links.filter(item => item.a === series || item.b === series),
      notices: { series: pick(out.notices.series) }, heat: out.heat.map(item => ({ ...item, series: pick(item.series) })) };
  }
  if (keywords === false) out = { ...out, keywords: { total: [], series: {}, days: {} } };
  return out;
}

// ---- The plugin's methods ------------------------------------------------------------------------------------------------
// The device-local cache keeps at most CACHE_DAYS days; days are computed in chunks of at most CHUNK_DAYS, newest first;
// the backfill goes BACK_DAYS back (53 weeks of heatmap); Git's window is widened by MARGIN_MS on each side, since Git
// selects by committer time and days go by author time.
const CACHE_VERSION = 1, CACHE_DAYS = 400, CHUNK_DAYS = 7, BACK_DAYS = 371, MARGIN_MS = 86400000, SAVE_MS = 10000, SLICE_MS = 30;
const RANGES = [7, 30, 90, 365];
const STATS_FIELDS = ["operation", "days", "refresh", "series", "keywords"];
// A cached day record as read back: its shape, not its numbers, is checked.
function validRecord(day, value) {
  if (!DAY_KEY.test(day) || !value || typeof value !== "object" || value.day !== day || typeof value.key !== "string" || !value.series || typeof value.series !== "object" || Array.isArray(value.series)) return false;
  return Object.values(value.series).every(item => item && typeof item === "object" && Array.isArray(item.hours) && item.pages && typeof item.pages === "object" && Array.isArray(item.terms)
    && Array.isArray(item.mentions) && item.mentions.every(entry => Array.isArray(entry) && entry.length === 5) && Object.values(item.pages).every(entry => Array.isArray(entry) && entry.length === FLAGS + 1));
}
const deviceOffset = () => -new Date().getTimezoneOffset();
const unloading = () => Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });

class Stats {
  // The dashboard's result for the last `days` days (7, 30, 90 or 365), with the period before (for 7, 30 and 90 days)
  // and the heatmap of every known day. Days that the cache lacks or that changed in Git are computed first, newest
  // first, in chunks of at most seven days; `refresh` computes the range's days again even when Git's keys match.
  // `onProgress({ phase, done, total, day })` follows the chunks. A second call for the same range while one runs
  // joins it; only one chunk is computed at a time (with statsBackfill too). Throws only without an identity or Git.
  statsData({ days = 30, refresh = false, onProgress } = {}) {
    if (!RANGES.includes(days)) return Promise.reject(new Error("days must be 7, 30, 90 or 365."));
    const key = `${days}:${refresh ? 1 : 0}`, pending = (this.statsPending ||= new Map());
    if (pending.has(key)) return pending.get(key);
    const run = this.computeStats(days, { refresh: refresh === true, onProgress }).finally(() => { if (pending.get(key) === run) pending.delete(key); });
    pending.set(key, run);
    return run;
  }
  // Fills the cache back to 371 days (or to the repository's first commit), newest first. Safe to call again: a
  // backfill that runs is joined, and a finished one computes only what changed. Resolves with { days, computed }.
  statsBackfill({ onProgress } = {}) {
    return (this.statsBackfillRun ||= (async () => {
      const { git, head } = await this.statsReady();
      await this.loadStatsCache();
      const today = dayKey(Date.now()), first = addDays(today, -(BACK_DAYS - 1));
      const index = await this.statsIndex(git, head, first, today);
      const wanted = dayRange(first, today).reverse(), stale = wanted.filter(day => !this.statsFresh(day, index));
      const computed = await this.statsDays(stale, { git, head, index, onProgress, phase: "backfill" });
      await this.saveStatsCache();
      return { days: wanted.filter(day => this.statsCache.days.has(day)).length, computed };
    })().finally(() => { this.statsBackfillRun = null; }));
  }
  // Drops what the statistics hold in memory and stops a computation between chunks (the plugin's unload; its Git
  // reader goes too, which ends a running read).
  dropStats() { this.statsGeneration = (this.statsGeneration || 0) + 1; this.statsCache = null; this.statsLoad = null; this.statsPending?.clear(); this.statsBackfillRun = null; clearTimeout(this.statsSaveTimer); this.statsSaveTimer = null; }
  // An identity and a Git repository with commits, or the errors of bulletinData.
  async statsReady() {
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.sameIdentity(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    const git = await this.gitReader(), head = await git.head();
    if (!head) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    return { api, actor, git, head };
  }
  async computeStats(days, { refresh = false, onProgress } = {}) {
    const { api, git, head } = await this.statsReady(), span = this.logger?.span?.("notify.stats"), started = Date.now(), notes = [];
    await this.loadStatsCache();
    const now = Date.now(), today = dayKey(now), from = addDays(today, -(days - 1));
    // The range, then the period before it (for a year, the six days that the first week's rolling score needs).
    const first = days >= 365 ? addDays(today, -(BACK_DAYS - 1)) : addDays(from, -days), index = await this.statsIndex(git, head, first, today);
    const range = dayRange(from, today).reverse(), before = dayRange(first, addDays(from, -1)).reverse();
    const stale = [...range.filter(day => refresh || !this.statsFresh(day, index)), ...before.filter(day => !this.statsFresh(day, index))];
    let computed = 0;
    try { computed = await this.statsDays(stale, { git, head, index, onProgress, phase: "days", force: refresh ? new Set(range) : null }); }
    catch (error) { if (error?.code === "ORBIT_STATS_STOPPED" || error?.code === "ORBIT_GIT_DISPOSED") throw error; notes.push("Some days could not be read from Git."); this.logger?.warn?.("notify.stats-days", { error: error?.name || "Error" }); }
    void this.saveStatsCache();
    // Identity's records, the roster, the marks and the project: a source that fails leaves its part empty.
    const members = (() => { try { return api?.getMembers?.() || []; } catch { return []; } })();
    const roster = members.filter(member => validLogin(member?.id)).map(member => ({ id: member.id, label: typeof member.label === "string" && member.label.trim() ? member.label.trim() : member.id, hue: personColor(member.id, members) }));
    let facts = [];
    try { facts = this.statsFacts(api, members, now); } catch (error) { notes.push("Comments, decisions and tasks could not be read."); this.logger?.warn?.("notify.stats-facts", { error: error?.name || "Error" }); }
    const marks = this.statsMarks(api);
    let project = null;
    try { project = await this.statsProject(api, marks, now); } catch (error) { notes.push("Project facts could not be read."); this.logger?.warn?.("notify.stats-project", { error: error?.name || "Error" }); }
    const records = Object.fromEntries(this.statsCache.days);
    const result = buildStats({ records, facts, roster, range: { days, to: today }, now, marks, project, head, tz: this.statsCache.tz, note: notes.join(" ") });
    span?.end?.({ days, computed, stale: stale.length, cached: this.statsCache.days.size, facts: facts.length, series: result.series.length, ms: Date.now() - started });
    return result;
  }
  // Git's keys of the days from `first` to `last`: Map(day → { key, commits, shas }), every day present ("0:" for none).
  // The day index of one HEAD is asked once: a later call for the same or a shorter window reuses it.
  async statsIndex(git, head, first, last) {
    const since = dayStart(first) - MARGIN_MS, until = dayStart(addDays(last, 1)) + MARGIN_MS, kept = this.statsIndexMemo;
    const entries = kept && kept.head === head && kept.since <= since && kept.until >= until ? kept.entries.filter(entry => entry.at >= since - MARGIN_MS)
      : await git.dayIndex({ since, until, head });
    if (!(kept && kept.head === head && kept.since <= since && kept.until >= until)) this.statsIndexMemo = { head, since, until, entries };
    const keys = dayKeys(entries), out = new Map();
    for (const day of dayRange(first, last)) out.set(day, keys.get(day) || { key: "0:", commits: 0, shas: [] });
    // Days before the first commit that touched Markdown, when nothing came before the window: no Git read needed.
    const oldest = entries.length ? dayKey(entries.at(-1).at) : last;
    const before = oldest > first && !(await git.commitBefore(head, dayStart(first)).catch(() => "unknown"));
    out.history = before ? oldest : first;
    return out;
  }
  statsFresh(day, index) { const cached = this.statsCache?.days.get(day); return Boolean(cached && cached.key === index.get(day)?.key); }
  // Computes the given days (newest first) in chunks of at most CHUNK_DAYS consecutive days, one chunk at a time in
  // the whole plugin; the files added in all of them are read once. A day that another computation finished meanwhile
  // is skipped. Returns how many days it computed.
  async statsDays(days, { git, head, index, onProgress, phase, force = null }) {
    const generation = this.statsGeneration || 0, chunks = [], history = index.history || "", real = days.filter(day => day >= history);
    const added = real.length ? await git.addedFiles({ since: dayStart(real.at(-1)) - MARGIN_MS, until: dayStart(addDays(real[0], 1)) + MARGIN_MS, head, exclude: [ROOT, LEGACY_ROOT] }) : [];
    // Additions and deletions from LOOKBACK_MS before the oldest day on, for the moves that Git did not pair.
    const moved = real.length ? copiesOf(await git.changes(await git.commitBefore(head, Math.max(0, dayStart(real.at(-1)) - LOOKBACK_MS - MARGIN_MS)), head)) : null;
    for (const day of days) {
      const last = chunks.at(-1);
      if (last && last.length < CHUNK_DAYS && addDays(last.at(-1), -1) === day) last.push(day); else chunks.push([day]);
    }
    let done = 0, computed = 0;
    for (const chunk of chunks) {
      const count = await this.statsLocked(async () => {
        if (generation !== (this.statsGeneration || 0) || !this.active) throw unloading();
        const wanted = chunk.filter(day => force?.has(day) || !this.statsFresh(day, index));
        if (wanted.length) await this.statsChunk(wanted, { git, head, index, added, moved });
        return wanted.length;
      });
      done += chunk.length; computed += count;
      if (count) this.scheduleStatsSave();
      onProgress?.({ phase, done, total: days.length, day: chunk.at(-1) });
    }
    return computed;
  }
  statsLocked(task) {
    const run = (this.statsLock || Promise.resolve()).then(task);
    this.statsLock = run.catch(() => {});
    return run;
  }
  // One chunk: the patches of exactly its days' commits (the day index's, by author time) and its days' added files
  // into day records in the cache.
  async statsChunk(chunk, { git, head, index, added = [], moved = null }) {
    const history = index.history || "", members = (() => { try { return this.provider()?.getMembers?.() || []; } catch { return []; } })();
    let slice = Date.now();
    const pace = async () => { if (Date.now() - slice >= SLICE_MS) { await new Promise(resolve => setTimeout(resolve, 0)); slice = Date.now(); } };
    const builder = dayBuilder({ skip: path => skipPage(path, this.app), skipFile: path => skipFile(path, this.app), moved, members, locale: "zh", days: new Set(chunk.filter(day => day >= history)), pace });
    const shas = chunk.flatMap(day => index.get(day)?.shas || []);
    if (shas.length) await git.patchLog({ commits: shas, head }, commit => builder.add(commit));
    builder.addFiles(added);
    for (const day of chunk) this.statsCache.days.set(day, { ...builder.record(day), key: index.get(day)?.key || "0:", commits: index.get(day)?.commits || 0 });
  }
  // ---- The cache ----
  statsCacheFile() {
    try {
      const fs = require("node:fs"), paths = require("node:path"), base = this.app.vault.adapter?.getBasePath?.();
      if (typeof base !== "string" || !base || !fs.existsSync(base)) return "";
      const home = paths.join(base, ...String(this.app.vault.configDir || ".obsidian").split("/"), "plugins", "orbit-notify");
      return fs.existsSync(home) ? paths.join(home, "stats-cache", "days-v1.json") : "";
    } catch { return ""; }
  }
  // Reads the cache once per session (callers at the same time share the read): { version: 1, tz, days }. Another
  // version or time zone (the device moved) starts empty; an unreadable file counts as empty and is written again.
  loadStatsCache() {
    const tz = deviceOffset();
    if (this.statsCache?.tz === tz && this.statsLoad) return this.statsLoad;
    const cache = this.statsCache = { tz, days: new Map(), dirty: false };
    return (this.statsLoad = (async () => {
      const file = this.statsCacheFile();
      if (!file) return cache;
      try {
        const value = JSON.parse(await require("node:fs").promises.readFile(file, "utf8"));
        if (value?.version === CACHE_VERSION && value.tz === tz && value.days && typeof value.days === "object") {
          for (const [day, record] of Object.entries(value.days)) if (validRecord(day, record) && !cache.days.has(day)) cache.days.set(day, record);
        } else cache.dirty = true;
      } catch (error) { if (error?.code !== "ENOENT") { cache.dirty = true; this.logger?.warn?.("notify.stats-cache-ignored", { error: error?.code || error?.name || "Error" }); } }
      return cache;
    })());
  }
  scheduleStatsSave() {
    if (this.statsSaveTimer || !this.statsCache) return;
    this.statsCache.dirty = true;
    this.statsSaveTimer = setTimeout(() => { this.statsSaveTimer = null; void this.saveStatsCache(); }, SAVE_MS);
  }
  // Writes the whole cache through a temporary file and one rename, so a reader never sees half a file; keeps the
  // newest CACHE_DAYS days. A failure is reported once and the next computation writes again.
  async saveStatsCache() {
    const cache = this.statsCache, file = this.statsCacheFile();
    clearTimeout(this.statsSaveTimer); this.statsSaveTimer = null;
    if (!cache || !file || !cache.dirty) return;
    const days = [...cache.days.keys()].sort(), oldest = addDays(dayKey(Date.now()), -(CACHE_DAYS - 1));
    for (const day of days) if (day < oldest) cache.days.delete(day);
    try {
      const fs = require("node:fs"), paths = require("node:path");
      const text = JSON.stringify({ version: CACHE_VERSION, tz: cache.tz, days: Object.fromEntries([...cache.days].sort((a, b) => (a[0] < b[0] ? -1 : 1))) });
      await fs.promises.mkdir(paths.dirname(file), { recursive: true });
      await fs.promises.writeFile(`${file}.tmp`, text, "utf8");
      await fs.promises.rename(`${file}.tmp`, file);
      cache.dirty = false; this.statsCacheFailure = "";
    } catch (error) {
      const code = error?.code || error?.name || "Error";
      if (code !== this.statsCacheFailure) { this.statsCacheFailure = code; this.logger?.warn?.("notify.stats-cache-write-failed", { error: code }); }
    }
  }
  // ---- Identity's side ----
  // Facts from Identity's records, read as bulletinRecords reads them.
  statsFacts(api, members, now = Date.now()) {
    if (typeof api?.list !== "function") throw new Error("Identity's records are unavailable.");
    const list = kind => api.list(kind) || [];
    const comments = list("comment"), decisions = list("decision"), ballots = list("ballot"), tasks = list("task");
    const team = (() => { try { return api.team?.() || null; } catch { return null; } })(), byDecision = new Map();
    for (const ballot of ballots) { const id = ballot.values?.decisionId || String(ballot.id).split("--")[0]; if (!byDecision.has(id)) byDecision.set(id, []); byDecision.get(id).push(ballot); }
    const roots = new Map(comments.map(record => [record.id, record]));
    // A document thread counts unless its page is now in a private, archived, hidden or store place.
    const topic = id => {
      let path = "";
      try { path = api.comments?.location?.(id)?.path || ""; } catch { path = ""; }
      if (!path) path = roots.get(id)?.values?.anchor?.path || "";
      if (path) { try { const moved = api.moves?.resolve?.(path); if (typeof moved === "string" && moved) path = moved; } catch { /* The path as stored. */ } }
      return !path || !(hiddenPath(path) || protectedPath(path) || archivedPath(path, this.app) || inStore(path));
    };
    const review = path => {
      try {
        const page = /\.md$/i.test(path) ? path : `${path}.md`;
        let found = api.reviews?.get?.(page) || null;
        if (!found) { const moved = api.moves?.resolve?.(page); if (typeof moved === "string" && moved) found = api.reviews?.get?.(moved) || null; }
        return found;
      } catch { return null; }
    };
    const ended = decision => {
      try { const state = decisionState(decision, byDecision.get(decision.id) || [], { team, now }); return state?.phase === "ended" ? Date.parse(state.deadline || "") || 0 : 0; }
      catch { return 0; }
    };
    return recordFacts({ comments, decisions, ballots, tasks }, { reviewPath: reviewPagePath, review, ended, members, now, topic });
  }
  // agentPage(path): its properties say `origin: agent` now (a page that moved is looked up where it lives), or it is in
  // an agent folder; kept(path): Orbit keeps it by itself now (`orbit_kind` personal-tasks or personal-board);
  // place(path): where the page lives now (Identity's moves), with an agent folder spelled as this vault spells it.
  statsMarks(api) {
    const vault = this.app.vault, cache = this.app.metadataCache, fronts = new Map(), names = rootNames(this.app);
    const front = path => {
      if (!fronts.has(path)) {
        let value = null;
        try {
          let file = vault.getAbstractFileByPath(path);
          if (!file) { const moved = api?.moves?.resolve?.(path); if (typeof moved === "string" && moved) file = vault.getAbstractFileByPath(moved); }
          value = file ? cache.getFileCache(file)?.frontmatter || null : null;
        } catch { value = null; }
        fronts.set(path, value);
      }
      return fronts.get(path);
    };
    const place = path => {
      let found = null;
      try { found = vault.getAbstractFileByPath(path) ? path : api?.moves?.resolve?.(path) || null; } catch { found = null; }
      return spellAs(typeof found === "string" && found ? found : path, names);
    };
    return { agentPage: path => agentFolderOf(path) !== null || front(path)?.origin === "agent", kept: path => ["personal-tasks", "personal-board"].includes(front(path)?.orbit_kind), place };
  }
  // What the project looks like now: the suite build, the Markdown pages, the tasks by status (overdue: a due day
  // before today on an open task), the pages waiting for review, the open votes and the newest verified release.
  async statsProject(api, marks, now = Date.now()) {
    const list = kind => { try { return api?.list?.(kind) || []; } catch { return []; } };
    const clean = record => record && !record.archived && !record.values?.archived && !Object.keys(record.conflicts || {}).length;
    const tasks = list("task").filter(clean), byStatus = {}, today = dayKey(now);
    for (const task of tasks) { const status = typeof task.values?.status === "string" && task.values.status ? task.values.status : "todo"; byStatus[status] = (byStatus[status] || 0) + 1; }
    const done = byStatus.done || 0, canceled = byStatus.canceled || 0;
    const overdue = tasks.filter(task => !["done", "canceled"].includes(task.values?.status) && /^\d{4}-\d\d-\d\d/.test(String(task.values?.due || "")) && String(task.values.due).slice(0, 10) < today).length;
    let waiting = 0;
    try { waiting = (api?.reviews?.list?.() || []).filter(item => item?.state === "pending" || item?.state === "revised").length; } catch { waiting = 0; }
    const team = (() => { try { return api?.team?.() || null; } catch { return null; } })(), ballots = list("ballot");
    const open = list("decision").filter(decision => clean(decision) && decision.values?.status === "open" && !reviewPagePath(decision.values)).filter(decision => {
      try { return decisionState(decision, ballots.filter(ballot => ballot.values?.decisionId === decision.id || String(ballot.id).startsWith(`${decision.id}--`)), { team, now })?.phase === "voting"; }
      catch { return true; }
    }).length;
    let release = null;
    try {
      for (const record of await this.releases()) { const at = Date.parse(record.at); if (Number.isFinite(at) && (!release || at > release.time)) release = { title: record.title, at: record.at, time: at }; }
    } catch { release = null; }
    let pages = 0;
    try { pages = this.app.vault.getMarkdownFiles().filter(file => !skipPage(file.path, this.app) && !marks.kept(file.path)).length; } catch { pages = 0; }
    return { build: typeof api?.build === "string" ? api.build : "", pages, tasks: { total: tasks.length, open: tasks.length - done - canceled, done, canceled, byStatus, overdue },
      reviews: { waiting }, decisions: { open }, release: release ? { title: release.title, at: release.at } : null };
  }
  // The bridge's `notify.stats`: { operation, days (7, 30, 90 or 365; 30 by default), refresh, series (a login: only
  // that member's entries, with the totals), keywords (false drops the keyword lists) }.
  async statsRequest(input) {
    const unknown = Object.keys(input).filter(key => !STATS_FIELDS.includes(key));
    if (unknown.length) throw new Error(`Unknown notify.stats fields: ${unknown.join(", ")}.`);
    const days = input.days === undefined ? 30 : input.days;
    if (!RANGES.includes(days)) throw new Error("days must be 7, 30, 90 or 365.");
    if (input.refresh !== undefined && typeof input.refresh !== "boolean") throw new Error("refresh must be true or false.");
    if (input.keywords !== undefined && typeof input.keywords !== "boolean") throw new Error("keywords must be true or false.");
    if (input.series !== undefined && (typeof input.series !== "string" || (input.series !== "" && !validLogin(input.series)))) throw new Error("series must be a member's login.");
    const result = await this.statsData({ days, refresh: input.refresh === true });
    return statsView(result, { series: input.series === undefined ? null : input.series, keywords: input.keywords !== false });
  }
}

module.exports = { METRICS, SCORE, LINK_WEIGHTS, NOTICE_KINDS, SMALL_EDIT_WORDS, CREATED, DELETED, PROPERTIES, TYPED, SMALL, BULK, ASSISTED, LOOKBACK_MS, skipPage, skipFile, propertyHunk, fileChange,
  copiesOf, dayBuilder, dayRecords, dayKeys, recordFacts,
  buildStats, statsView, Stats };
