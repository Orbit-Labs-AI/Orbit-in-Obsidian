"use strict";

const props = require("../../orbit-collab-core/properties");
const { diffKeys } = require("../../orbit-collab-core/diff");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { documentOwner, documentLogins } = require("../../orbit-collab-core/document-metadata");
const reviewStateMod = require("../../orbit-collab-core/review-state");
const { reviewState, bannerLine, withBanner, legacyReview, legacyPatch, readCallout, MOVES, VERDICTS } = reviewStateMod;
const MANAGED_NOTICE = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
const canStep = (info, to, actor, asked) => reviewStateMod.canStepReview(info, to, actor, { requester: asked });
const { mayResend } = require("../../orbit-core/collab/resend");
const { REVIEW_OPTION_IDS } = require("../../orbit-core/collab/core-constants");
const { layout } = require("../../orbit-core/collab/placement");

const ATTACHMENT_INDEX = /^attachments\/清单\.json$/i;
function managedPath(path) {
  if (typeof path !== "string" || !path) return "";
  if (inStore(path)) return "store";
  if (ATTACHMENT_INDEX.test(path)) return "index";
  return "";
}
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
const folderKey = value => String(value).normalize("NFKC").toLowerCase();
function memberFolderOk(board, members) {
  if (!board || !Array.isArray(members)) return false;
  const member = members.find(item => item && item.id === board.login);
  return Boolean(member && typeof member.label === "string" && member.label) && folderKey(board.folder) === folderKey(`${member.label} (@${member.id})`);
}
const DEFAULT_MEMBER_ROOT = "团队/成员与分工";
function memberRootOf(settings) {
  const value = settings && typeof settings === "object" ? settings.memberRoot : undefined;
  const safe = typeof value === "string" && value.length > 0 && value.length <= 512 && !/[\\:*?"<>|\u0000-\u001f]/.test(value)
    && value.split("/").every(part => part && part === part.trim() && part !== "." && part !== ".." && !part.startsWith("."));
  return safe ? value : DEFAULT_MEMBER_ROOT;
}
const boardKind = page => (page === "个人看板.md" ? "personal-board" : "personal-tasks");

const MAX_TEXT = 2 * 1048576, MAX_LINE = 4096;
const decoder = new TextDecoder("utf-8", { fatal: true });
function textOf(value) {
  if (value === null || value === undefined) return null;
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
  if (bytes.length > MAX_TEXT || bytes.includes(0)) return null;
  let text;
  try { text = decoder.decode(bytes); } catch { return null; }
  return text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}
function parsed(text) {
  const span = props.span(text);
  if (span && span.lines.some(line => line.length > MAX_LINE)) return { span, entries: [], frontmatter: {}, refused: "long" };
  return props.parse(text);
}

const LEGACY_PEOPLE = ["orbit_author", "author", "authors"];
function frontOf(text) {
  const span = props.span(text);
  if (!span) return { has: false, values: new Map(), raw: "", body: text, fm: {}, lines: 0 };
  const end = span.to + (text[span.to] === "\n" ? 1 : 0), raw = text.slice(0, end), body = text.slice(end), lines = raw.split("\n").length - 1;
  const read = parsed(text);
  if (read.refused) return { has: true, refused: true, values: new Map(), raw, body, fm: {}, lines };
  const fm = props.normalizeValues(props.migrate(read.frontmatter).frontmatter).frontmatter;
  if (Array.isArray(fm.Author) && !fm.Author.length && !LEGACY_PEOPLE.some(key => Object.hasOwn(read.frontmatter, key))) delete fm.Author;
  const values = new Map(Object.entries(fm).map(([key, value]) => [key, JSON.stringify(value)]));
  for (const entry of read.entries) if (!entry.known) values.set(entry.key, `raw:${entry.lines.join("\n")}`);
  return { has: true, values, raw, body, fm, lines };
}
const sameValues = (x, y) => x.size === y.size && [...x].every(([key, value]) => y.get(key) === value);
function notePolicy(text) {
  const value = textOf(text);
  if (value === null) return null;
  const read = parsed(value);
  if (!read.span || read.refused) return null;
  const fm = read.frontmatter;
  return { owner: documentOwner(fm) || "", permission: typeof fm.orbit_permission === "string" && fm.orbit_permission ? fm.orbit_permission : "team",
    editors: documentLogins(fm.orbit_editors), assignees: documentLogins(fm.orbit_assignees) };
}
function noteKind(text, page = "") {
  const value = textOf(text);
  if (value === null) return "";
  const read = parsed(value);
  if (!read.span || read.refused) return "";
  if (Object.hasOwn(read.frontmatter, "orbit_kind")) return typeof read.frontmatter.orbit_kind === "string" ? read.frontmatter.orbit_kind : "";
  return page && value.includes(MANAGED_NOTICE) ? boardKind(page) : "";
}

const rawBytes = value => (Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8"));
const sameRaw = (a, b) => a !== null && a !== undefined && b !== null && b !== undefined && rawBytes(a).equals(rawBytes(b));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const valueOf = text => (text === undefined || text.startsWith("raw:") ? undefined : JSON.parse(text));
function keyExempt(key, before, after, { actor = "", frontmatter = null, maintainers = [] } = {}) {
  if (key !== "orbit_notify_round") return false;
  const now = valueOf(after), was = valueOf(before), round = Number.isSafeInteger(was) && was > 0 ? was : 0;
  if (!(Number.isSafeInteger(now) && now === round + 1)) return false;
  return mayResend(actor, frontmatter && typeof frontmatter === "object" ? frontmatter : {}, maintainers);
}

function askDecision(decisionOf, id) {
  try { return typeof id === "string" && UUID.test(id) ? decisionOf?.(id) || null : null; } catch { return null; }
}
function askedRequester(requester, info) {
  try { return typeof requester === "function" ? String(requester(info) || "") : String(requester || ""); } catch { return ""; }
}
function sameAs(after) {
  const target = frontOf(after);
  return text => { const made = frontOf(text); return !made.refused && sameValues(made.values, target.values) && made.body === target.body; };
}
function writtenMove(before, legacy, info, { state, actor, id, patch }) {
  const planned = props.plan(before, legacy ? { patch } : {});
  return planned.refused ? null : withBanner(planned.text, bannerLine(state, info.reviewers, actor, legacy ? "" : id, { legacy }));
}
function attachedDecision(before, legacy, info, id) {
  const planned = props.plan(before, legacy ? { patch: { orbit_review_decision: id } } : {});
  if (planned.refused) return null;
  return legacy ? planned.text : withBanner(planned.text, bannerLine(info.state, info.reviewers, "", id));
}
function reviewContext(before, after, decisionOf, path) {
  const old = parsed(before), next = parsed(after);
  if (!old.span || old.refused || !next.span || next.refused) return null;
  const legacy = legacyReview(old.frontmatter), info = reviewState(old.frontmatter, { callout: readCallout(before) });
  if (!info) return null;
  const ask = id => askDecision(decisionOf, id);
  return {
    info, ask, same: sameAs(after),
    newDecision: id => replaceable(info.decisionId, ask) && pageDecision(ask(id), path),
    nextDecision: (legacy ? next.frontmatter.orbit_review_decision : readCallout(after)?.decisionId) || undefined,
    written: move => writtenMove(before, legacy, info, move),
    attached: id => attachedDecision(before, legacy, info, id),
  };
}
function stepMove(context, actor, asked) {
  const { info, nextDecision } = context;
  for (const to of MOVES[info.state] || []) {
    if (!canStep(info, to, actor, asked)) continue;
    let id = info.decisionId || undefined;
    if (VERDICTS.includes(to) && nextDecision !== id) { if (!context.newDecision(nextDecision)) continue; id = nextDecision; }
    const text = context.written({ state: to, actor, id, patch: legacyPatch(to, info.round, id) });
    if (text !== null && context.same(text)) return to;
  }
  return "";
}
function requestMove(context, actor) {
  const { info, nextDecision } = context;
  if (nextDecision === (info.decisionId || undefined) || !context.newDecision(nextDecision)) return "";
  const allowed = info.authors.includes(actor) || ((!info.authors.length || info.reviewers.includes(actor)) && context.ask(nextDecision)?.owner === actor);
  const text = allowed ? context.attached(nextDecision) : null;
  return text !== null && context.same(text) ? "request" : "";
}
function reviewMove(before, after, { actor, requester = "", decisionOf = null, path = "" }) {
  if (!actor) return "";
  const context = reviewContext(before, after, decisionOf, path);
  if (!context) return "";
  return stepMove(context, actor, askedRequester(requester, context.info)) || requestMove(context, actor);
}

function pageDecision(decision, path) {
  if (!decision || decision.exists !== true || decision.deleted || decision.archived || typeof path !== "string" || !path) return false;
  const link = path.replace(/\.md$/i, "");
  return typeof decision.rationale === "string" && decision.rationale.startsWith(`审阅 [[${link}|`) && Array.isArray(decision.options) && decision.options.join(",") === REVIEW_OPTION_IDS;
}
function replaceable(id, ask) {
  if (!id) return true;
  const decision = ask(id);
  return Boolean(decision) && (decision.exists !== true || decision.deleted === true || decision.archived === true);
}

const FENCE = "```orbit-decision", CLOSE = "```", DECISION_ID = /^\{"id":"([0-9a-f-]{36})"\}$/;
const MENTION = /^(?:@所有人|@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?(?: @[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)*)$/;
const BLOCK_PREFIX_MAX_CHARS = 64;
const BLOCK_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*[ \t]*$/, QUOTE_BLANK = /^(?:[ \t]{0,3}>[ \t]?)+$/;
const blankLines = lines => lines.every(line => !line.trim() || QUOTE_BLANK.test(line));
function blockPrefix(line) {
  if (typeof line !== "string" || !line.endsWith(FENCE)) return null;
  const prefix = line.slice(0, line.length - FENCE.length);
  return prefix.length <= BLOCK_PREFIX_MAX_CHARS && BLOCK_PREFIX.test(prefix) ? prefix : null;
}
function decisionScan(lines) {
  const blocks = [];
  let other = 0;
  for (let index = 0; index < lines.length;) {
    const mention = lines[index].length <= 2000 && MENTION.test(lines[index]) && lines[index + 1] === FENCE ? lines[index] : "";
    const at = mention ? index + 1 : index, prefix = mention ? "" : blockPrefix(lines[at]), body = lines[at + 1] || "";
    const id = prefix !== null && body.startsWith(prefix) ? DECISION_ID.exec(body.slice(prefix.length))?.[1] : undefined;
    if (prefix !== null && lines[at] === `${prefix}${FENCE}` && id && UUID.test(id) && lines[at + 2] === `${prefix}${CLOSE}`) { blocks.push({ id, mention }); index = at + 3; continue; }
    if (lines[index].trim() && !QUOTE_BLANK.test(lines[index])) other++;
    index++;
  }
  return { blocks, other };
}
const RESERVED_MENTIONS = new Set(["all", "everyone"]);
const mentionOk = (mention, members) => !mention || mention === "@所有人"
  || (members instanceof Set && members.size > 0 && mention.split(" ").every(word => !RESERVED_MENTIONS.has(word.slice(1).toLowerCase()) && members.has(word.slice(1))));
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

const LINK = /(!?)\[\[([^[\]\n]+)\]\]|(!?)\[([^[\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))*)\)|"file"\s*:\s*"((?:[^"\\\n]|\\.)*)"/g;
function splitTarget(target) {
  const hash = target.indexOf("#");
  return hash < 0 ? { dest: target, sub: "" } : { dest: target.slice(0, hash), sub: target.slice(hash) };
}
function linkOf(match) {
  if (match[2] !== undefined) {
    const inner = match[2], pipe = inner.search(/\\?\|/);
    const target = pipe < 0 ? inner : inner.slice(0, pipe), text = pipe < 0 ? null : inner.slice(pipe).replace(/^\\?\|/, "");
    return { kind: `wiki${match[1]}`, ...splitTarget(target), text, title: "", pipe: pipe < 0 ? "" : inner.slice(pipe, pipe + (inner[pipe] === "\\" ? 2 : 1)) };
  }
  if (match[5] !== undefined) {
    const inside = match[5].trim();
    let target, title = "";
    if (inside.startsWith("<")) { const end = inside.indexOf(">"); target = end < 0 ? inside : inside.slice(1, end); title = end < 0 ? "" : inside.slice(end + 1).trim(); }
    else { const space = inside.search(/\s/); target = space < 0 ? inside : inside.slice(0, space); title = space < 0 ? "" : inside.slice(space).trim(); }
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

function judgeChange({ before, after, actor = "", follows = null, members = null, decisionOf = null, requester = "", path = "", maintainers = null, admins = null }) {
  const a = textOf(before), b = textOf(after), kinds = new Set();
  if (a === null || b === null) return { exempt: false, mixed: false, kinds: [] };
  const rawEqual = sameRaw(before, after);
  if (rawEqual) return { exempt: true, mixed: false, kinds: [] };
  if (a === b) return { exempt: false, mixed: false, kinds: [] };
  const teamMaintainers = Array.isArray(maintainers) ? maintainers : Array.isArray(admins) ? admins : [];
  let refused = false;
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
  const grants = doc => Boolean(doc && actor) && (doc.owner === actor || doc.editors.includes(actor));
  if (grants(notePolicy(c)) && !grants(notePolicy(a))) return { exempt: false, mixed: kinds.size > 0, kinds: [...kinds] };
  if (reviewMove(a, c, { actor, requester, decisionOf, path })) return { exempt: true, mixed: false, kinds: [...kinds, "review"] };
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
  if (old.body !== next.body) {
    const x = old.body.split("\n"), y = next.body.split("\n");
    const blocked = layout(a.split("\n")).blocked, offset = old.has ? old.lines : 0;
    for (const hunk of diffKeys(x, y)) {
      const gone = x.slice(hunk.a0, hunk.a1), added = y.slice(hunk.b0, hunk.b1), at = offset + hunk.a0 - 1;
      const context = { blocked, at, actor, members, decisionOf };
      if (blankLines(gone) && decisionStretch(added, { ...context, added: true })) { kinds.add("decision"); continue; }
      if (blankLines(added) && decisionStretch(gone, { ...context, added: false })) { kinds.add("decision"); continue; }
      if (decisionScan(added).blocks.length || decisionScan(gone).blocks.length) kinds.add("decision");
      refused = true;
    }
  }
  if (!refused && !kinds.size && !rawEqual) refused = true;
  return { exempt: !refused, mixed: refused && kinds.size > 0, kinds: [...kinds] };
}

module.exports = { managedPath, boardPage, boardKind, memberFolderOk, memberRootOf, DEFAULT_MEMBER_ROOT, noteKind, textOf, frontOf, notePolicy, judgeChange, reviewMove, linkOnly, renameIndex, namesFile, decisionScan, keyExempt };
