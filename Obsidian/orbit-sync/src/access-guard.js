"use strict";

// Commit-time edit rules, the pure part (Orbit Collab 0.1.0-dev.6). orbit-collab-core/access.js decides whether a member
// may change a path; this file decides what the engine never judges (files Orbit itself manages), what a note's own
// policy says in the committed version, and which changes to a note the member may not edit are still published because
// the suite wrote them on the member's behalf. No Obsidian imports and no Git: engine-access.js applies these rules to a
// commit, and the offline tests run them directly.
//
// The one rule of this file: a change to a note the member may not edit is published only when every difference between
// the committed text and the member's text is one of the exempt kinds below, each recognized by its bytes. A change with
// an exempt part and any other part is held as a whole. A rule here can be wrong in two ways. Too narrow, it holds a
// change that could have gone out: the member's text stays on the device, listed in the sync status, and goes out by
// itself once the rules allow it (or the member discards it), so nothing is lost. Too wide, it publishes a change the
// rules refuse, which is what a device on an older build does anyway. Each rule is therefore as narrow as the bytes the
// suite writes.
const props = require("../../orbit-collab-core/properties");
const { diffKeys } = require("../../orbit-collab-core/diff");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath, MEMBER_FILE } = require("../../orbit-collab-core/personal-tasks");
const { documentOwner, documentLogins, documentAuthors } = require("../../orbit-collab-core/document-metadata");
const { MARKER, STATES } = require("../../orbit-collab-core/review-state");

// ---- Files the rules never judge ----

// A member's Board page beside the task list: 个人看板.md in "<alias> (@<login>)/" (member-folders.js writes it).
const BOARD_PAGE = MEMBER_FILE("个人看板\\.md");
// The attachment index that TeamHub's `teamhub.py attachments` rebuilds (any spelling of the attachments folder).
const ATTACHMENT_INDEX = /^attachments\/清单\.json$/i;
// Why Orbit manages `path` itself ("store", "board" or "index"), or "" for a path the rules judge. The collaboration
// store holds the journal (votes, comments, tasks, decisions), account and device state, conflict records and every
// other record; the member Board pages and their period pages are task data that Board writes for any member who
// assigns or moves a task; the attachment index is generated. Holding any of them would stop the suite's own writes.
function managedPath(path) {
  if (typeof path !== "string" || !path) return "";
  if (inStore(path)) return "store";
  if (isPersonalTaskPath(path) || BOARD_PAGE.test(path)) return "board";
  if (ATTACHMENT_INDEX.test(path)) return "index";
  return "";
}

// ---- Text ----

const MAX_TEXT = 2 * 1048576;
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

// ---- Front matter ----

const LEGACY_PEOPLE = ["orbit_author", "author", "authors"];
// A note's front matter as canonical values (properties.js: legacy keys folded, values canonical), so formatting, key
// order and the normalization Orbit's writer applies on every write are never a difference. { has, values: Map(key →
// JSON text), raw, body }: `body` starts after the closing `---` line and its line break, so a front matter block that
// Identity adds to a note without one leaves the body as it was. A block this reader refuses (a repeated key, a comment,
// a line that is no key) is compared as raw text: any difference there is a refused change.
function frontOf(text) {
  const span = props.span(text);
  if (!span) return { has: false, values: new Map(), raw: "", body: text, fm: {} };
  const end = span.to + (text[span.to] === "\n" ? 1 : 0), raw = text.slice(0, end), body = text.slice(end);
  const read = props.parse(text);
  if (read.refused) return { has: true, refused: true, values: new Map(), raw, body, fm: {} };
  const fm = props.normalizeValues(props.migrate(read.frontmatter).frontmatter).frontmatter;
  // `Author: []` and no Author say the same here: the canonical writer drops an empty Author on notes in the Agent
  // section (properties.migrate), so a review step there must not look like a change of contributors. Not when a legacy
  // attribution key is present, where the presence of Author decides who owns the note (document-metadata.js).
  if (Array.isArray(fm.Author) && !fm.Author.length && !LEGACY_PEOPLE.some(key => Object.hasOwn(read.frontmatter, key))) delete fm.Author;
  const values = new Map(Object.entries(fm).map(([key, value]) => [key, JSON.stringify(value)]));
  // A value this reader cannot read stays as written: its lines are its value.
  for (const entry of read.entries) if (!entry.known) values.set(entry.key, `raw:${entry.lines.join("\n")}`);
  return { has: true, values, raw, body, fm };
}
// The committed note's own policy ({ owner, permission, editors, assignees }, as Identity's api.access reads it from
// the metadata cache), or null without readable front matter. The engine passes HEAD's text, never the member's: a
// member who adds themselves to `orbit_editors` in their own copy grants themselves nothing.
function notePolicy(text) {
  const value = textOf(text);
  if (value === null) return null;
  const read = props.parse(value);
  if (!read.span || read.refused) return null;
  const fm = read.frontmatter;
  return { owner: documentOwner(fm) || "", permission: typeof fm.orbit_permission === "string" && fm.orbit_permission ? fm.orbit_permission : "team",
    editors: documentLogins(fm.orbit_editors), assignees: documentLogins(fm.orbit_assignees) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const listOf = text => { if (text === undefined) return []; const value = JSON.parse(text); return Array.isArray(value) ? value : value === null ? [] : [value]; };
const valueOf = text => (text === undefined || text.startsWith("raw:") ? undefined : JSON.parse(text));
// Whether one changed front matter key is a write the suite makes for the member's own action. `before` and `after` are
// the canonical JSON texts (undefined when the key is absent). `reviewer`: the actor reviews or wrote this agent page
// (the committed version says so), which is who the review service lets move a review.
//   updated                   Identity's contribution and every Orbit writer set today's date: any date.
//   Author                    Identity's contribution adds the member, and takes that back when the edit is undone:
//                             exactly the actor added or removed, nobody else.
//   orbit_notify_round        Notify's 再次发送提及 raises it by one: any higher whole number.
//   orbit_notify_senders,     the other Notify keys of the page model.
//   orbit_notify_rewrites
//   orbit_review, orbit_review_round, orbit_review_decision, status
//                             a review step (review.js): a known state, a round from 1, a decision UUID, and `status`
//                             between `review` and absent; only on an agent page under review and only for its
//                             reviewers and authors.
function keyExempt(key, before, after, { actor, reviewer }) {
  switch (key) {
    case "updated": return typeof valueOf(after) === "string" && DAY.test(valueOf(after));
    case "Author": {
      if (!actor || (before !== undefined && before.startsWith("raw:")) || (after !== undefined && after.startsWith("raw:"))) return false;
      const was = new Set(listOf(before)), now = new Set(listOf(after));
      const added = [...now].filter(login => !was.has(login)), removed = [...was].filter(login => !now.has(login));
      return (added.length === 1 && added[0] === actor && !removed.length) || (removed.length === 1 && removed[0] === actor && !added.length);
    }
    case "orbit_notify_round": { const now = valueOf(after), was = valueOf(before); return Number.isSafeInteger(now) && now > (Number.isSafeInteger(was) ? was : 0); }
    case "orbit_notify_senders": case "orbit_notify_rewrites": return !(after || "").startsWith("raw:");
    case "orbit_review": return reviewer && (after === undefined || STATES.includes(valueOf(after)));
    case "orbit_review_round": return reviewer && Number.isSafeInteger(valueOf(after)) && valueOf(after) >= 1;
    case "orbit_review_decision": return reviewer && typeof valueOf(after) === "string" && UUID.test(valueOf(after));
    case "status": return reviewer && [undefined, "review"].includes(valueOf(before)) && [undefined, "review"].includes(valueOf(after));
    default: return false;
  }
}

// ---- Body: blocks the suite inserts ----

// A decision block exactly as Orbit Decisions writes it (decisionBlock: the fence, `{"id":"<uuid>"}` from
// JSON.stringify, the closing fence), optionally under the @ line that decision.create puts above it ("@所有人", or
// "@alice @bob"). Votes and comments themselves live in the collaboration store and write nothing into the note.
const FENCE = "```orbit-decision", CLOSE = "```", DECISION_ID = /^\{"id":"([0-9a-f-]{36})"\}$/;
const MENTION = /^(?:@所有人|@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?(?: @[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)*)$/;
// The decision blocks among `lines` (each optionally under its @ line) and the count of other lines that are not blank.
// A stretch that holds nothing else is a decision put in (the blank lines placeBlock and insertBlock add around it
// included) or taken out again by the vote's Undo.
function decisionScan(lines) {
  let blocks = 0, other = 0;
  for (let index = 0; index < lines.length;) {
    const at = MENTION.test(lines[index]) && lines[index + 1] === FENCE ? index + 1 : index;
    const id = DECISION_ID.exec(lines[at + 1] || "")?.[1];
    if (lines[at] === FENCE && id && UUID.test(id) && lines[at + 2] === CLOSE) { blocks++; index = at + 3; continue; }
    if (lines[index].trim()) other++;
    index++;
  }
  return { blocks, other };
}
const decisionLines = lines => { const scan = decisionScan(lines); return scan.blocks > 0 && !scan.other; };
// The review banner (review-state.js bannerLine): the first line of the body that is not blank.
const bannerLine = line => typeof line === "string" && line.startsWith(`${MARKER} · `);
const firstText = lines => lines.findIndex(line => line.trim());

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
// Whether a link destination names `file` (a vault path): its last segments, with or without `.md`, compared without
// regard to case as Obsidian resolves links; leading ./ and ../ are dropped, since a relative link names the file by its
// trailing segments too.
function namesFile(dest, file) {
  let value = String(dest || "").replace(/\\/g, "/").trim();
  while (/^\.{1,2}\//.test(value)) value = value.replace(/^\.{1,2}\//, "");
  value = value.replace(/^\/+/, "").toLowerCase();
  if (!value) return false;
  const full = String(file).toLowerCase(), bare = full.replace(/\.md$/, "");
  return [full, bare].some(candidate => candidate === value || candidate.endsWith(`/${value}`));
}
// A lookup over renames [{ from, to }] (vault paths of files): follows(oldDest, newDest) → the rename that changed one
// destination into the other, or null. Indexed by the old file name, so a line costs a few comparisons, not one per
// rename of a moved folder.
function renameIndex(pairs = []) {
  const byName = new Map();
  for (const pair of pairs) {
    if (!pair || typeof pair.from !== "string" || typeof pair.to !== "string" || pair.from === pair.to) continue;
    const key = stemOf(pair.from).toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(pair);
  }
  return (oldDest, newDest) => {
    for (const pair of byName.get(stemOf(oldDest).toLowerCase()) || []) if (namesFile(oldDest, pair.from) && namesFile(newDest, pair.to)) return pair;
    return null;
  };
}
// The text of a link may follow the rename too (Obsidian updates a display text that was the old name): unchanged, or
// the old file's name (with or without .md) or old destination that became the new one in the same form.
function textFollows(before, after, pair, oldDest, newDest) {
  if (before === after) return true;
  if (before === null || after === null) return false;
  return (before === nameOf(pair.from) && after === nameOf(pair.to)) || (before === stemOf(pair.from) && after === stemOf(pair.to)) || (before === oldDest && after === newDest);
}
// Whether two versions of one line differ only in links whose destination follows a rename the member may make: every
// text around the links is the same, each link keeps its kind, heading or block reference and title, and each changed
// destination names the rename's old file before and its new file after. A link whose destination changed without such
// a rename (a member pointing a link somewhere else) is no link update.
function linkOnly(before, after, follows) {
  if (before === after || typeof follows !== "function") return false;
  const x = tokens(before), y = tokens(after);
  if (!x.links.length || x.links.length !== y.links.length || x.parts.some((part, index) => part !== y.parts[index])) return false;
  let changed = false;
  for (let index = 0; index < x.links.length; index++) {
    const a = x.links[index], b = y.links[index];
    if (a.kind !== b.kind || a.sub !== b.sub || a.title !== b.title || a.pipe !== b.pipe) return false;
    if (a.dest === b.dest && a.text === b.text) continue;
    const pair = follows(a.dest, b.dest);
    if (!pair || !textFollows(a.text, b.text, pair, a.dest, b.dest)) return false;
    changed = true;
  }
  return changed;
}

// ---- The whole change ----

// Judges a change to a note the member may not edit. `before`: the committed version (HEAD); `after`: the member's
// file; `actor`: the member's login ("" while the device's account is not known: then nothing that names the actor is
// exempt); `follows`: renameIndex over the renames the member may make. Returns { exempt, mixed, kinds }: `exempt` when
// every difference is exempt, `mixed` when some were and something else was not (the change is held as a whole), `kinds`
// the exempt kinds found (links, properties, decision, review).
function judgeChange({ before, after, actor = "", follows = null }) {
  const a = textOf(before), b = textOf(after), kinds = new Set();
  if (a === null || b === null) return { exempt: false, mixed: false, kinds: [] };
  if (a === b) return { exempt: true, mixed: false, kinds: [] };
  let refused = false;
  // 1. Lines that differ only in links following a rename go back to their committed form, wherever they are (front
  // matter link properties too). Lines are paired one for one inside each changed stretch of equal length.
  const was = a.split("\n"), now = b.split("\n"), relinked = [...now];
  for (const hunk of diffKeys(was, now)) {
    if (hunk.a1 - hunk.a0 !== hunk.b1 - hunk.b0) continue;
    for (let index = 0; index < hunk.a1 - hunk.a0; index++) {
      if (linkOnly(was[hunk.a0 + index], now[hunk.b0 + index], follows)) { relinked[hunk.b0 + index] = was[hunk.a0 + index]; kinds.add("links"); }
    }
  }
  const c = relinked.join("\n");
  // Never a way to grant oneself the right: a change after which the note's own policy names the member as its owner or
  // an editor, when the committed version did not, is refused whatever else it is (contributors never grant ownership,
  // so Identity's Author update is not such a change).
  const grants = doc => Boolean(doc && actor) && (doc.owner === actor || doc.editors.includes(actor));
  if (grants(notePolicy(c)) && !grants(notePolicy(a))) refused = true;
  // 2. Front matter, key by key in canonical form.
  const old = frontOf(a), next = frontOf(c);
  const reviewers = documentLogins(old.fm.orbit_reviewers), authors = documentAuthors(old.fm);
  const reviewPage = old.fm.origin === "agent" && Object.hasOwn(old.fm, "orbit_reviewers") && reviewers.length > 0;
  const reviewer = Boolean(actor) && reviewPage && (reviewers.includes(actor) || authors.includes(actor));
  if (old.refused || next.refused) { if (old.raw !== next.raw) refused = true; }
  else {
    for (const key of new Set([...old.values.keys(), ...next.values.keys()])) {
      const x = old.values.get(key), y = next.values.get(key);
      if (x === y) continue;
      if (keyExempt(key, x, y, { actor, reviewer })) kinds.add(key.startsWith("orbit_review") || key === "status" ? "review" : "properties");
      else refused = true;
    }
  }
  // 3. The body, stretch by stretch: a decision block put in or taken out again, or the review banner.
  if (old.body !== next.body) {
    const x = old.body.split("\n"), y = next.body.split("\n"), firstX = firstText(x), firstY = firstText(y);
    for (const hunk of diffKeys(x, y)) {
      const gone = x.slice(hunk.a0, hunk.a1), added = y.slice(hunk.b0, hunk.b1);
      if (!gone.length && decisionLines(added)) { kinds.add("decision"); continue; }
      if (!added.length && decisionLines(gone)) { kinds.add("decision"); continue; }
      const text = added.filter(line => line.trim()), removed = gone.filter(line => line.trim());
      // The banner put in (with the blank lines around it) as the first line of the body.
      if (reviewer && !removed.length && text.length === 1 && bannerLine(text[0]) && y.indexOf(text[0], hunk.b0) === firstY) { kinds.add("review"); continue; }
      // The banner replaced in place.
      if (reviewer && gone.length === 1 && added.length === 1 && bannerLine(gone[0]) && bannerLine(added[0]) && hunk.a0 === firstX && hunk.b0 === firstY) { kinds.add("review"); continue; }
      // Held; a decision block inside the stretch still counts as the exempt part of a mixed change.
      if (decisionScan(added).blocks || decisionScan(gone).blocks) kinds.add("decision");
      refused = true;
    }
  }
  return { exempt: !refused, mixed: refused && kinds.size > 0, kinds: [...kinds] };
}

module.exports = { managedPath, textOf, frontOf, notePolicy, judgeChange, linkOnly, renameIndex, namesFile, decisionLines, keyExempt };
