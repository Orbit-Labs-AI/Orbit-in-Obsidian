"use strict";

// Commit-time edit rules, the pure part (Orbit Collab 0.1.0-dev.6). orbit-collab-core/access.js decides whether a member
// may change a path; this file decides what the engine never judges (files Orbit itself manages), what a note's own
// policy says in the committed version, and which changes to a note the member may not edit are still published because
// a writer of the suite wrote them on the member's behalf. No Obsidian imports and no Git: engine-access.js applies these
// rules to a commit, and the offline tests run them directly.
//
// The one rule of this file: a change to a note the member may not edit is published only when every difference between
// the committed text and the member's text is one of the exempt kinds below, each recognized as the exact bytes a named
// writer of the suite produces for an action the member may take. A change with an exempt part and any other part is
// held as a whole. A rule here can be wrong in two ways. Too narrow, it holds a change that could have gone out: the
// member's text stays on the device, listed in the sync status, and goes out by itself once the rules allow it (or the
// member discards it), so nothing is lost. Too wide, it publishes a change the rules refuse. Each rule is therefore as
// narrow as the bytes its writer produces, and everything the device cannot verify (an unknown decision, an unknown
// member list, an unknown review requester) is held.
const props = require("../../orbit-collab-core/properties");
const { diffKeys } = require("../../orbit-collab-core/diff");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { documentOwner, documentLogins } = require("../../orbit-collab-core/document-metadata");
const reviewStateMod = require("../../orbit-collab-core/review-state");
const { reviewState, waitsFor, bannerLine, withBanner, MOVES, VERDICTS } = reviewStateMod;
const canStepFallback = (info, to, actor, asked) => {
  if (info.state === "approved" && to === "pending") {
    return info.reviewers.includes(actor) || info.authors.includes(actor) || (!info.authors.length && Boolean(asked) && asked === actor);
  }
  return VERDICTS.includes(to) ? info.reviewers.includes(actor) : waitsFor(info, actor, asked);
};
const canStep = (info, to, actor, asked) => (typeof reviewStateMod.canStepReview === "function"
  ? reviewStateMod.canStepReview(info, to, actor, { requester: asked })
  : canStepFallback(info, to, actor, asked));
const { mayResend } = require("../../orbit-collab-core/activity");
// Shared reader of fences, comments and front matter (`orbit-core/collab/placement` layout), so a block is exempt only where
// Decisions itself would put one.
const { layout } = require("../../orbit-core/collab/placement");

// ---- Files the rules never judge ----

// The attachment index that TeamHub's `teamhub.py attachments` rebuilds (any spelling of the attachments folder).
const ATTACHMENT_INDEX = /^attachments\/清单\.json$/i;
// Why Orbit manages `path` itself ("store" or "index"), or "" for a path the rules judge. The collaboration store holds
// the journal (votes, comments, tasks, decisions), account and device state, conflict records and every other record;
// the attachment index is generated. Holding either would stop the suite's own writes. Member Board pages are not here:
// they are judged by boardPage with the team's member root and the committed page's kind (engine-access.js).
function managedPath(path) {
  if (typeof path !== "string" || !path) return "";
  if (inStore(path)) return "store";
  if (ATTACHMENT_INDEX.test(path)) return "index";
  return "";
}
// A member's Board page exactly where the suite puts it (member-folders.js folderPaths, personal-tasks.js): a file
// `任务与待办.md`, `个人看板.md` or `已完成任务 <YYYY> Q<n>.md` directly in a folder "<alias> (@<login>)" directly under the
// team's member root (Identity's team setting `memberRoot`). → { login, folder, page } or null (`folder` is the folder's
// name). The name alone never counts: a folder named like a member folder anywhere else is judged like any other folder,
// and the engine also requires the folder to be the one folderPaths gives that member (memberFolderOk).
const LOGIN_TAIL = / \(@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\)$/i;
function boardPage(path, memberRoot) {
  if (typeof path !== "string" || typeof memberRoot !== "string" || !memberRoot) return null;
  const root = memberRoot.replace(/\/+$/, "");
  if (path.length <= root.length + 1 || path.slice(0, root.length).toLowerCase() !== root.toLowerCase() || path[root.length] !== "/") return null;
  const rest = path.slice(root.length + 1).split("/");
  if (rest.length !== 2) return null;
  const login = LOGIN_TAIL.exec(rest[0])?.[1], page = rest[1];
  if (!login || !(page === "任务与待办.md" || page === "个人看板.md" || /^已完成任务 \d{4} Q[1-4]\.md$/.test(page))) return null;
  return { login: login.toLowerCase(), folder: rest[0], page };
}
// Whether a Board page's folder is a real member folder: the folder that member-folders.js folderPaths names for a member
// of the team, "<label> (@<login>)" with the member's own label (compared as member-folders.js compares paths: NFKC,
// without regard to case). `members`: Identity's roster ([{ id, label }]).
const folderKey = value => String(value).normalize("NFKC").toLowerCase();
function memberFolderOk(board, members) {
  if (!board || !Array.isArray(members)) return false;
  const member = members.find(item => item && item.id === board.login);
  return Boolean(member && typeof member.label === "string" && member.label) && folderKey(board.folder) === folderKey(`${member.label} (@${member.id})`);
}
// The team's member root as Identity reads it (member-folders.js layoutOf, the same check of a safe folder path): the
// shared `memberRoot` setting, else 团队/成员与分工. The engine passes the maintainers' committed shared settings, so a
// member's own setting cannot move the root.
const DEFAULT_MEMBER_ROOT = "团队/成员与分工";
function memberRootOf(settings) {
  const value = settings && typeof settings === "object" ? settings.memberRoot : undefined;
  const safe = typeof value === "string" && value.length > 0 && value.length <= 512 && !/[\\:*?"<>|\u0000-\u001f]/.test(value)
    && value.split("/").every(part => part && part === part.trim() && part !== "." && part !== ".." && !part.startsWith("."));
  return safe ? value : DEFAULT_MEMBER_ROOT;
}
// The `orbit_kind` that the committed version of a Board page must carry for its edit to count as Board data:
// personal-tasks for the task list and its period pages, personal-board for the board page (member-folders.js writes
// both, personal-tasks.js keeps them).
const boardKind = page => (page === "个人看板.md" ? "personal-board" : "personal-tasks");

// ---- Text ----

const MAX_TEXT = 2 * 1048576, MAX_LINE = 4096;
const decoder = new TextDecoder("utf-8", { fatal: true });
// A file's text with LF line breaks and no byte-order mark, or null for a file that is not text (a NUL byte, invalid
// UTF-8) or larger than 2 MiB: such a change is never exempt. Line endings and the mark are not content, so a change
// that only converts them is no difference here (Git's own filters treat them the same way on Windows).
function textOf(value) {
  if (value === null || value === undefined) return null;
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
  if (bytes.length > MAX_TEXT || bytes.includes(0)) return null;
  let text;
  try { text = decoder.decode(bytes); } catch { return null; }
  return text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}
// properties.parse, only for a front matter block whose lines are all shorter than MAX_LINE: the reader's key pattern
// takes time quadratic in a long line, and members' pulled notes reach it on a maintainer's device. A longer line makes
// the block "refused", which compares it as raw text.
function parsed(text) {
  const span = props.span(text);
  if (span && span.lines.some(line => line.length > MAX_LINE)) return { span, entries: [], frontmatter: {}, refused: "long" };
  return props.parse(text);
}

// ---- Front matter ----

const LEGACY_PEOPLE = ["orbit_author", "author", "authors"];
// A note's front matter as canonical values (properties.js: legacy keys folded, values canonical), so formatting, key
// order and the normalization Orbit's writer applies on every write are never a difference. { has, values: Map(key →
// JSON text), raw, body, fm }: `body` starts after the closing `---` line and its line break, so a front matter block
// added to a note without one leaves the body as it was. A block this reader refuses (a repeated key, a comment, a line
// that is no key, a line too long) is compared as raw text: any difference there is a refused change.
function frontOf(text) {
  const span = props.span(text);
  if (!span) return { has: false, values: new Map(), raw: "", body: text, fm: {}, lines: 0 };
  const end = span.to + (text[span.to] === "\n" ? 1 : 0), raw = text.slice(0, end), body = text.slice(end), lines = raw.split("\n").length - 1;
  const read = parsed(text);
  if (read.refused) return { has: true, refused: true, values: new Map(), raw, body, fm: {}, lines };
  const fm = props.normalizeValues(props.migrate(read.frontmatter).frontmatter).frontmatter;
  // `Author: []` and no Author say the same here: the canonical writer drops an empty Author on notes in the Agent
  // section (properties.migrate), so a review step there must not look like a change of contributors. Not when a legacy
  // attribution key is present, where the presence of Author decides who owns the note (document-metadata.js).
  if (Array.isArray(fm.Author) && !fm.Author.length && !LEGACY_PEOPLE.some(key => Object.hasOwn(read.frontmatter, key))) delete fm.Author;
  const values = new Map(Object.entries(fm).map(([key, value]) => [key, JSON.stringify(value)]));
  // A value this reader cannot read stays as written: its lines are its value.
  for (const entry of read.entries) if (!entry.known) values.set(entry.key, `raw:${entry.lines.join("\n")}`);
  return { has: true, values, raw, body, fm, lines };
}
const sameValues = (x, y) => x.size === y.size && [...x].every(([key, value]) => y.get(key) === value);
// The committed note's own policy ({ owner, permission, editors, assignees }, as Identity's api.access reads it from
// the metadata cache), or null without readable front matter. The engine passes HEAD's text, never the member's: a
// member who adds themselves to `orbit_editors` in their own copy grants themselves nothing.
function notePolicy(text) {
  const value = textOf(text);
  if (value === null) return null;
  const read = parsed(value);
  if (!read.span || read.refused) return null;
  const fm = read.frontmatter;
  return { owner: documentOwner(fm) || "", permission: typeof fm.orbit_permission === "string" && fm.orbit_permission ? fm.orbit_permission : "team",
    editors: documentLogins(fm.orbit_editors), assignees: documentLogins(fm.orbit_assignees) };
}
// The `orbit_kind` of a note's committed front matter, or "".
function noteKind(text) {
  const value = textOf(text);
  if (value === null) return "";
  const read = parsed(value);
  return !read.span || read.refused || typeof read.frontmatter.orbit_kind !== "string" ? "" : read.frontmatter.orbit_kind;
}

const rawBytes = value => (Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8"));
const sameRaw = (a, b) => a !== null && a !== undefined && b !== null && b !== undefined && rawBytes(a).equals(rawBytes(b));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const valueOf = text => (text === undefined || text.startsWith("raw:") ? undefined : JSON.parse(text));
// The one front matter key that a writer of the suite changes alone on a note the member may not edit:
//   orbit_notify_round   Orbit Notify's 再次发送提及 (orbit-notify/src/plugin.js resendMentions) raises it by exactly one
//                        through processFrontMatter, only when the actor passes activity.mayResend on the committed note.
// No other key qualifies. Identity's Author and `updated` contribution follows typed edits in an editor, which is
// read-only on such a note, and is held with the edit anyway; nothing in the suite writes orbit_notify_senders or
// orbit_notify_rewrites; review keys move only as a whole review step (reviewMove below).
function keyExempt(key, before, after, { actor = "", frontmatter = null, maintainers = [] } = {}) {
  if (key !== "orbit_notify_round") return false;
  const now = valueOf(after), was = valueOf(before), round = Number.isSafeInteger(was) && was > 0 ? was : 0;
  if (!(Number.isSafeInteger(now) && now === round + 1)) return false;
  return mayResend(actor, frontmatter && typeof frontmatter === "object" ? frontmatter : {}, maintainers);
}

// ---- A review step, as the review service writes it ----

// Whether `after` is exactly what Orbit's review service (orbit-collab-core/review.js step and ensureDecision) writes
// into `before` for a move the actor may make. A step patches the front matter through the canonical writer
// (properties.plan) and puts the banner (review-state.js bannerLine for the new state, the reviewers, the actor) on the
// first body line (withBanner); the move must be in MOVES for the page's state, a verdict (approved, changes-requested)
// by one of the page's reviewers, reopening an approved page (approved -> pending) by a reviewer, an author, or (without
// one) the requester, and a reported revision only by an author or, on a page without a member author, by the member who
// asked for the review (`requester`, review-state.js reviewRequester, which the engine reads from the journal; a string,
// or a function of the page's review state). Who may move is review-state.js canStepReview / waitsFor for the page's
// state, and a reviewer may also approve a page waiting for its authors or reopen an approved one (MOVES).
// A page's review decision changes only as review.js decisionFor changes it: where the page has none, or its decision
// is deleted or archived (replaceable), to the page's own review decision (pageDecision), by a verdict or by
// review.request (ensureDecision), the latter by an author or (when unauthored or a reviewer) by the new decision's owner.
// `path` is the page's vault path. → the state moved to, "request", or "".
function reviewMove(before, after, { actor, requester = "", decisionOf = null, path = "" }) {
  if (!actor) return "";
  const old = parsed(before), next = parsed(after);
  if (!old.span || old.refused || !next.span || next.refused) return "";
  const info = reviewState(old.frontmatter);
  if (!info) return "";
  const ask = id => { try { return typeof id === "string" && UUID.test(id) ? decisionOf?.(id) || null : null; } catch { return null; } };
  const newDecision = id => replaceable(info.decisionId, ask) && pageDecision(ask(id), path);
  const nextDecision = next.frontmatter.orbit_review_decision, target = frontOf(after);
  const same = text => { const made = frontOf(text); return !made.refused && sameValues(made.values, target.values) && made.body === target.body; };
  let asked = "";
  try { asked = typeof requester === "function" ? String(requester(info) || "") : String(requester || ""); } catch { asked = ""; }
  for (const to of MOVES[info.state] || []) {
    if (!canStep(info, to, actor, asked)) continue;
    const patch = { orbit_review: to, ...(to === "revised" || to === "pending" ? { orbit_review_round: info.round + 1 } : {}), status: to === "approved" ? undefined : "review" };
    if (VERDICTS.includes(to) && nextDecision !== (info.decisionId || undefined)) { if (!newDecision(nextDecision)) continue; patch.orbit_review_decision = nextDecision; }
    const planned = props.plan(before, { patch });
    if (planned.refused) continue;
    if (same(withBanner(planned.text, bannerLine(to, info.reviewers, actor)))) return to;
  }
  // review.request: only orbit_review_decision changes, to the page's new review decision.
  if (nextDecision !== (info.decisionId || undefined) && newDecision(nextDecision) && (info.authors.includes(actor) || ((!info.authors.length || info.reviewers.includes(actor)) && ask(nextDecision)?.owner === actor))) {
    const planned = props.plan(before, { patch: { orbit_review_decision: nextDecision } });
    if (!planned.refused && same(planned.text)) return "request";
  }
  return "";
}

// The page's own review decision, as review.js decisionFor creates it: a live decision whose rationale links the page
// (`审阅 [[<path without .md>|<title>]]`) and whose options are the review's two (review-state.js OPTIONS: approve,
// revise). `decision`: decisionOf's answer.
function pageDecision(decision, path) {
  if (!decision || decision.exists !== true || decision.deleted || decision.archived || typeof path !== "string" || !path) return false;
  const link = path.replace(/\.md$/i, "");
  return typeof decision.rationale === "string" && decision.rationale.startsWith(`审阅 [[${link}|`) && Array.isArray(decision.options) && decision.options.join(",") === "approve,revise";
}
// Whether the review service may give a page a new decision: it has none, or its decision is unknown to the journal,
// deleted or archived. A journal that cannot tell (`ask` gives null) keeps the decision.
function replaceable(id, ask) {
  if (!id) return true;
  const decision = ask(id);
  return Boolean(decision) && (decision.exists !== true || decision.deleted === true || decision.archived === true);
}

// ---- Body: decision blocks, as Orbit Decisions writes them ----

// A decision block exactly as Orbit Decisions writes it (blocks.js decisionBlock: the fence, `{"id":"<uuid>"}` from
// JSON.stringify, the closing fence), optionally under the @ line that decision.create puts above it (agent.js
// mentionLine: "@所有人", or "@alice @bob"). Votes and comments themselves live in the collaboration store and write
// nothing into the note.
const FENCE = "```orbit-decision", CLOSE = "```", DECISION_ID = /^\{"id":"([0-9a-f-]{36})"\}$/;
const MENTION = /^(?:@所有人|@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?(?: @[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)*)$/;
// The decision blocks among `lines` ({ id, mention }: the block's ID and its @ line or "") and the count of other lines
// that are not blank.
function decisionScan(lines) {
  const blocks = [];
  let other = 0;
  for (let index = 0; index < lines.length;) {
    const mention = lines[index].length <= 2000 && MENTION.test(lines[index]) && lines[index + 1] === FENCE ? lines[index] : "";
    const at = mention ? index + 1 : index, id = DECISION_ID.exec(lines[at + 1] || "")?.[1];
    if (lines[at] === FENCE && id && UUID.test(id) && lines[at + 2] === CLOSE) { blocks.push({ id, mention }); index = at + 3; continue; }
    if (lines[index].trim()) other++;
    index++;
  }
  return { blocks, other };
}
// An @ line names only "@所有人" or real members of the team (`members`, the logins Identity lists): never @all/@everyone
// or arbitrary prose words.
const RESERVED_MENTIONS = new Set(["all", "everyone"]);
const mentionOk = (mention, members) => !mention || mention === "@所有人"
  || (members instanceof Set && members.size > 0 && mention.split(" ").every(word => !RESERVED_MENTIONS.has(word.slice(1).toLowerCase()) && members.has(word.slice(1))));
// A stretch of lines put in (`added`) or taken out (`removed`) that holds nothing but decision blocks, at a line that
// is not inside front matter, a code fence or a comment of the committed text (`blocked`, `at` the index of the line
// before the stretch, -1 at the top). `decisionOf(id)` answers from the journal: { exists, deleted, owner, deletedBy },
// or null while the device cannot tell (the journal is not ready, or the record is still packed). Put in: every block
// names a live decision owned by `actor` and its @ line names real members (or @所有人 for the actor's own vote). Taken
// out: every block's decision is the actor's own, or was deleted by the actor. Anything else is held.
function decisionStretch(lines, { added, blocked, at, actor, members, decisionOf }) {
  const scan = decisionScan(lines);
  if (!scan.blocks.length || scan.other || (at >= 0 && blocked[at])) return false;
  return scan.blocks.every(block => {
    let decision = null;
    try { decision = decisionOf?.(block.id) || null; } catch { decision = null; }
    if (!decision || decision.exists !== true) return false;
    if (added) return Boolean(actor) && decision.owner === actor && !decision.deleted && mentionOk(block.mention, members);
    return Boolean(actor) && (decision.owner === actor || (decision.deleted === true && decision.deletedBy === actor));
  });
}

// ---- Links that follow a rename ----

// One link of a line: a wiki link or embed ([[target#sub|text]], ![[…]]), a Markdown link or image ([text](target
// "title"), ![alt](<target>); one level of parentheses inside the target) or a Canvas node's "file" value.
const LINK = /(!?)\[\[([^[\]\n]+)\]\]|(!?)\[([^[\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))*)\)|"file"\s*:\s*"((?:[^"\\\n]|\\.)*)"/g;
function splitTarget(target) {
  const hash = target.indexOf("#");
  return hash < 0 ? { dest: target, sub: "" } : { dest: target.slice(0, hash), sub: target.slice(hash) };
}
function linkOf(match) {
  if (match[2] !== undefined) {
    // A table cell escapes the pipe: [[target\|text]].
    const inner = match[2], pipe = inner.search(/\\?\|/);
    const target = pipe < 0 ? inner : inner.slice(0, pipe), text = pipe < 0 ? null : inner.slice(pipe).replace(/^\\?\|/, "");
    return { kind: `wiki${match[1]}`, ...splitTarget(target), text, title: "", pipe: pipe < 0 ? "" : inner.slice(pipe, pipe + (inner[pipe] === "\\" ? 2 : 1)) };
  }
  if (match[5] !== undefined) {
    const inside = match[5].trim();
    let target, title = "";
    if (inside.startsWith("<")) { const end = inside.indexOf(">"); target = end < 0 ? inside : inside.slice(1, end); title = end < 0 ? "" : inside.slice(end + 1).trim(); }
    else { const space = inside.search(/\s/); target = space < 0 ? inside : inside.slice(0, space); title = space < 0 ? "" : inside.slice(space).trim(); }
    // %20 and the like; an encoded `#` stays encoded, so it never reads as a heading.
    let decoded = target;
    try { decoded = decodeURI(target); } catch { decoded = target; }
    return { kind: `md${match[3]}`, ...splitTarget(decoded), text: match[4], title, pipe: "" };
  }
  let dest = match[6];
  try { dest = JSON.parse(`"${match[6]}"`); } catch { dest = match[6]; }
  return { kind: "canvas", dest, sub: "", text: null, title: "", pipe: "" };
}
function tokens(line) {
  const parts = [], links = [];
  let at = 0;
  for (const match of line.matchAll(LINK)) { parts.push(line.slice(at, match.index)); at = match.index + match[0].length; links.push(linkOf(match)); }
  parts.push(line.slice(at));
  return { parts, links };
}
const nameOf = path => String(path).split("/").pop();
const stemOf = path => nameOf(path).replace(/\.md$/i, "");
// Whether a link destination names `file` (a vault path): explicit ./ and ../ relative links resolve from
// `sourcePath`'s directory (and climb past vault root returns false) to prevent sibling/prefix collisions; non-relative
// links match trailing segments (or bare stem) case-insensitively as Obsidian resolves links.
function namesFile(dest, file, sourcePath = "") {
  let value = String(dest || "").replace(/\\/g, "/").trim();
  const hasRel = /^\.{1,2}\//.test(value);
  value = value.replace(/^\/+/, "");
  if (!value) return false;
  const full = String(file).toLowerCase(), bare = full.replace(/\.md$/, "");
  if (hasRel || /(?:^|\/)\.{1,2}(?:\/|$)/.test(value)) {
    const baseParts = sourcePath ? String(sourcePath).replace(/\\/g, "/").split("/").slice(0, -1).filter(Boolean) : null;
    if (hasRel && !baseParts) return false;
    const parts = baseParts ? [...baseParts] : [];
    for (const seg of value.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") {
        if (!parts.length) return false;
        parts.pop();
      } else {
        parts.push(seg);
      }
    }
    const resolved = parts.join("/").toLowerCase();
    if (!resolved) return false;
    return resolved === full || resolved === bare;
  }
  const lower = value.toLowerCase();
  return [full, bare].some(candidate => candidate === lower || candidate.endsWith(`/${lower}`));
}
// A lookup over renames [{ from, to }] (vault paths of files, each one the member may make at both ends):
// follows(oldDest, newDest, sourcePath) → the rename that changed one destination into the other, or null. A rename
// counts only when its old name is a file of the committed tree (`tracked`, HEAD's paths) and the old destination
// resolved to that file and to no other.
function renameIndex(pairs = [], { tracked = null, path: defaultPath = "" } = {}) {
  const byName = new Map();
  for (const pair of pairs) {
    if (!pair || typeof pair.from !== "string" || typeof pair.to !== "string" || pair.from === pair.to || !tracked?.has?.(pair.from)) continue;
    const key = stemOf(pair.from).toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(pair);
  }
  let byStem = null;
  const named = (dest, sourcePath) => {
    if (!byStem) { byStem = new Map(); for (const file of tracked) { const key = stemOf(file).toLowerCase(); if (!byStem.has(key)) byStem.set(key, []); byStem.get(key).push(file); } }
    return (byStem.get(stemOf(dest).toLowerCase()) || []).filter(file => namesFile(dest, file, sourcePath));
  };
  return (oldDest, newDest, sourcePath = defaultPath) => {
    for (const pair of byName.get(stemOf(oldDest).toLowerCase()) || []) {
      if (!namesFile(oldDest, pair.from, sourcePath) || !namesFile(newDest, pair.to, sourcePath)) continue;
      const resolved = named(oldDest, sourcePath);
      if (resolved.length === 1 && resolved[0] === pair.from) return pair;
    }
    return null;
  };
}
// In YAML front matter, allow balanced single <-> double quote switches immediately wrapping each link token (e.g.
// `'[[a]]'` ↔ `"[[b]]"`). Elsewhere text around links must match verbatim.
function linkPartsMatch(aParts, bParts, yaml) {
  if (aParts.length !== bParts.length) return false;
  if (!yaml) return aParts.every((part, index) => part === bParts[index]);
  const aWork = [...aParts], bWork = [...bParts];
  for (let index = 0; index < aWork.length - 1; index++) {
    if (aWork[index] === bWork[index]) continue;
    const aOpen = aWork[index].slice(-1), bOpen = bWork[index].slice(-1);
    const aClose = aWork[index + 1][0], bClose = bWork[index + 1][0];
    if ((aOpen === "'" || aOpen === '"') && aClose === aOpen && (bOpen === "'" || bOpen === '"') && bClose === bOpen
      && aWork[index].slice(0, -1) === bWork[index].slice(0, -1)) {
      aWork[index] = aWork[index].slice(0, -1);
      bWork[index] = bWork[index].slice(0, -1);
      aWork[index + 1] = aWork[index + 1].slice(1);
      bWork[index + 1] = bWork[index + 1].slice(1);
    }
  }
  return aWork.every((part, index) => part === bWork[index]);
}
// Whether two versions of one line differ only in link destinations that follow a rename (renameIndex): every text
// around the links is the same (modulo balanced YAML quote switches around frontmatter links), each link keeps its kind,
// heading or block reference, title, pipe and display text, and each changed destination names the rename's old file
// before and its new file after.
function linkOnly(before, after, follows, options = {}) {
  if (before === after || typeof follows !== "function") return false;
  const opts = typeof options === "string" ? { sourcePath: options, frontmatter: false } : (options || {});
  const sourcePath = typeof opts.sourcePath === "string" ? opts.sourcePath : "";
  const x = tokens(before), y = tokens(after);
  if (!x.links.length || x.links.length !== y.links.length || !linkPartsMatch(x.parts, y.parts, Boolean(opts.frontmatter))) return false;
  let changed = false;
  for (let index = 0; index < x.links.length; index++) {
    const a = x.links[index], b = y.links[index];
    if (a.kind !== b.kind || a.sub !== b.sub || a.title !== b.title || a.pipe !== b.pipe || a.text !== b.text) return false;
    if (a.dest === b.dest) continue;
    if (!follows(a.dest, b.dest, sourcePath)) return false;
    changed = true;
  }
  return changed;
}

// ---- The whole change ----

// Judges a change to a note the member may not edit. `before`: the committed version (HEAD); `after`: the member's
// file; `actor`: the member's login ("" while the device's account is not known: then nothing that names the actor is
// exempt); `follows`: renameIndex over the renames the member may make; `members`: a Set of the team's logins;
// `decisionOf(id)`: { exists, deleted, archived, owner, deletedBy, rationale, options } from the journal, or null when
// the device cannot know; `requester`: who asked for this page's review; `path`: the note's vault path;
// `maintainers`/`admins`: maintainer logins for orbit_notify_round resend checks.
function judgeChange({ before, after, actor = "", follows = null, members = null, decisionOf = null, requester = "", path = "", maintainers = null, admins = null }) {
  const a = textOf(before), b = textOf(after), kinds = new Set();
  if (a === null || b === null) return { exempt: false, mixed: false, kinds: [] };
  const rawEqual = sameRaw(before, after);
  if (rawEqual) return { exempt: true, mixed: false, kinds: [] };
  if (a === b) return { exempt: false, mixed: false, kinds: [] };
  const teamMaintainers = Array.isArray(maintainers) ? maintainers : Array.isArray(admins) ? admins : [];
  let refused = false;
  // 1. Lines that differ only in links following a rename go back to their committed form, wherever they are (front
  // matter link properties too). Lines are paired one for one inside each changed stretch of equal length.
  const fmSpan = props.span(a), fmEndLine = fmSpan ? fmSpan.lines.length + 1 : 0;
  const was = a.split("\n"), now = b.split("\n"), relinked = [...now];
  for (const hunk of diffKeys(was, now)) {
    if (hunk.a1 - hunk.a0 !== hunk.b1 - hunk.b0) continue;
    for (let index = 0; index < hunk.a1 - hunk.a0; index++) {
      const lineNo = hunk.a0 + index;
      const inFm = fmEndLine > 0 && lineNo > 0 && lineNo < fmEndLine;
      if (linkOnly(was[lineNo], now[hunk.b0 + index], follows, { sourcePath: path, frontmatter: inFm })) {
        relinked[hunk.b0 + index] = was[lineNo];
        kinds.add("links");
      }
    }
  }
  const c = relinked.join("\n");
  if (c === a) return { exempt: true, mixed: false, kinds: [...kinds] };
  // Never a way to grant oneself the right: a change after which the note's own policy names the member as its owner or
  // an editor, when the committed version did not, is refused whatever else it is.
  const grants = doc => Boolean(doc && actor) && (doc.owner === actor || doc.editors.includes(actor));
  if (grants(notePolicy(c)) && !grants(notePolicy(a))) return { exempt: false, mixed: kinds.size > 0, kinds: [...kinds] };
  // 2. A whole review step (or a request for review) accounts for every remaining difference, or for none.
  if (reviewMove(a, c, { actor, requester, decisionOf, path })) return { exempt: true, mixed: false, kinds: [...kinds, "review"] };
  // 3. Front matter, key by key in canonical form.
  const old = frontOf(a), next = frontOf(c);
  if (old.refused || next.refused) { if (old.raw !== next.raw) refused = true; }
  else {
    const oldFm = old.has ? parsed(a).frontmatter : {};
    for (const key of new Set([...old.values.keys(), ...next.values.keys()])) {
      const x = old.values.get(key), y = next.values.get(key);
      if (x === y) continue;
      if (keyExempt(key, x, y, { actor, frontmatter: oldFm, maintainers: teamMaintainers })) kinds.add("properties"); else refused = true;
    }
    if (!kinds.has("properties") && old.raw !== next.raw) refused = true;
  }
  // 4. The body, stretch by stretch: decision blocks put in, or taken out again by their owner.
  if (old.body !== next.body) {
    const x = old.body.split("\n"), y = next.body.split("\n");
    const blocked = layout(a.split("\n")).blocked, offset = old.has ? old.lines : 0;
    for (const hunk of diffKeys(x, y)) {
      const gone = x.slice(hunk.a0, hunk.a1), added = y.slice(hunk.b0, hunk.b1), at = offset + hunk.a0 - 1;
      const context = { blocked, at, actor, members, decisionOf };
      if (!gone.length && decisionStretch(added, { ...context, added: true })) { kinds.add("decision"); continue; }
      if (!added.length && decisionStretch(gone, { ...context, added: false })) { kinds.add("decision"); continue; }
      // Held; a decision block inside the stretch still counts as the exempt part of a mixed change.
      if (decisionScan(added).blocks.length || decisionScan(gone).blocks.length) kinds.add("decision");
      refused = true;
    }
  }
  if (!refused && !kinds.size && !rawEqual) refused = true;
  return { exempt: !refused, mixed: refused && kinds.size > 0, kinds: [...kinds] };
}

module.exports = { managedPath, boardPage, boardKind, memberFolderOk, memberRootOf, DEFAULT_MEMBER_ROOT, noteKind, textOf, frontOf, notePolicy, judgeChange, reviewMove, linkOnly, renameIndex, namesFile, decisionScan, keyExempt };
