"use strict";

const props = require("../../orbit-collab-core/properties");
const { diffKeys } = require("../../orbit-collab-core/diff");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { documentOwner, documentLogins } = require("../../orbit-collab-core/document-metadata");
const reviewMod = require("../../orbit-collab-core/review-state");
const { reviewState, bannerLine, withBanner, legacyReview, legacyPatch, readCallout, MOVES, VERDICTS } = reviewMod;
const { mayResend } = require("../../orbit-core/collab/resend");
const REVIEW_OPTION_IDS = reviewMod.OPTIONS.map(o => o.id).join(",");
const { layout } = require("../../orbit-core/collab/placement");
const { lf } = require("./git");

const DEFAULT_MEMBER_ROOT = "团队/成员与分工", MANAGED_NOTICE = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
const MAX_TEXT = 2 * 1048576, MAX_LINE = 4096, decoder = new TextDecoder("utf-8", { fatal: true });
const LOGIN_TAIL = / \(@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\)$/i, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FENCE = "```orbit-decision", CLOSE = "```", DECISION_ID = /^\{"id":"([0-9a-f-]{36})"\}$/;
const MENTION = /^(?:@所有人|@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?(?: @[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)*)$/;
const BLOCK_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*[ \t]*$/, QUOTE_BLANK = /^(?:[ \t]{0,3}>[ \t]?)+$/;
const RESERVED_MENTIONS = new Set(["all", "everyone"]);
const LINK = /(!?)\[\[([^[\]\n]+)\]\]|(!?)\[([^[\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))*)\)|"file"\s*:\s*"((?:[^"\\\n]|\\.)*)"/g;

const managedPath = p => (typeof p !== "string" || !p ? "" : inStore(p) ? "store" : /^attachments\/清单\.json$/i.test(p) ? "index" : "");
const boardKind = page => (page === "个人看板.md" ? "personal-board" : "personal-tasks");
const folderKey = v => String(v).normalize("NFKC").toLowerCase();
const stemOf = p => String(p).split("/").pop().replace(/\.md$/i, "");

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

function memberFolderOk(board, members) {
  const m = board && Array.isArray(members) && members.find(x => x?.id === board.login);
  return Boolean(m && typeof m.label === "string" && m.label) && folderKey(board.folder) === folderKey(`${m.label} (@${m.id})`);
}

function memberRootOf(settings) {
  const v = settings && typeof settings === "object" ? settings.memberRoot : undefined;
  return typeof v === "string" && v.length > 0 && v.length <= 512 && !/[\\:*?"<>|\u0000-\u001f]/.test(v)
    && v.split("/").every(p => p && p === p.trim() && p !== "." && p !== ".." && !p.startsWith(".")) ? v : DEFAULT_MEMBER_ROOT;
}

function textOf(v) {
  if (v === null || v === undefined) return null;
  const b = Buffer.isBuffer(v) ? v : Buffer.from(String(v), "utf8");
  if (b.length > MAX_TEXT || b.includes(0)) return null;
  try { return lf(decoder.decode(b)); } catch { return null; }
}

function parsed(text) {
  const span = props.span(text);
  return span?.lines.some(l => l.length > MAX_LINE) ? { span, entries: [], frontmatter: {}, refused: "long" } : props.parse(text);
}

function readFm(text) {
  const v = textOf(text), r = v === null ? null : parsed(v);
  return r?.span && !r.refused ? { v, fm: r.frontmatter } : null;
}

function frontOf(text) {
  const span = props.span(text);
  if (!span) return { has: false, values: new Map(), raw: "", body: text, fm: {}, lines: 0 };
  const end = span.to + (text[span.to] === "\n" ? 1 : 0), raw = text.slice(0, end), body = text.slice(end), lines = raw.split("\n").length - 1;
  const read = parsed(text);
  if (read.refused) return { has: true, refused: true, values: new Map(), raw, body, fm: {}, lines };
  const fm = props.normalizeValues(props.migrate(read.frontmatter).frontmatter).frontmatter;
  if (Array.isArray(fm.Author) && !fm.Author.length && !["orbit_author", "author", "authors"].some(k => Object.hasOwn(read.frontmatter, k))) delete fm.Author;
  const values = new Map(Object.entries(fm).map(([k, v]) => [k, JSON.stringify(v)]));
  for (const e of read.entries) if (!e.known) values.set(e.key, `raw:${e.lines.join("\n")}`);
  return { has: true, values, raw, body, fm, lines };
}

function notePolicy(text) {
  const hit = readFm(text);
  if (!hit) return null;
  const fm = hit.fm;
  return {
    owner: documentOwner(fm) || "",
    permission: typeof fm.orbit_permission === "string" && fm.orbit_permission ? fm.orbit_permission : "team",
    editors: documentLogins(fm.orbit_editors),
    assignees: documentLogins(fm.orbit_assignees),
  };
}

function noteKind(text, page = "") {
  const hit = readFm(text);
  if (!hit) return "";
  if (Object.hasOwn(hit.fm, "orbit_kind")) return typeof hit.fm.orbit_kind === "string" ? hit.fm.orbit_kind : "";
  return page && hit.v.includes(MANAGED_NOTICE) ? boardKind(page) : "";
}

const rawBytes = v => (Buffer.isBuffer(v) ? v : Buffer.from(String(v), "utf8"));
const sameRaw = (a, b) => a != null && b != null && rawBytes(a).equals(rawBytes(b));
const sameValues = (x, y) => x.size === y.size && [...x].every(([k, v]) => y.get(k) === v);
const parseVal = s => (s === undefined || s.startsWith("raw:") ? undefined : JSON.parse(s));

function keyExempt(key, before, after, { actor = "", frontmatter = null, maintainers = [] } = {}) {
  if (key !== "orbit_notify_round") return false;
  const now = parseVal(after), was = parseVal(before), round = Number.isSafeInteger(was) && was > 0 ? was : 0;
  return Number.isSafeInteger(now) && now === round + 1 && mayResend(actor, frontmatter && typeof frontmatter === "object" ? frontmatter : {}, maintainers);
}

function liveReview(d) {
  return d?.exists === true && !d.deleted && !d.archived && typeof d.rationale === "string" && d.rationale.startsWith("审阅 [[")
    && Array.isArray(d.options) && d.options.join(",") === REVIEW_OPTION_IDS;
}

function pageDecision(d, path) {
  return liveReview(d) && Boolean(path) && (!d.home || d.home === path)
    && d.rationale.startsWith(`审阅 [[${path.replace(/\.md$/i, "")}|`);
}

function reviewMove(before, after, { actor, requester = "", decisionOf = null, path = "" }) {
  if (!actor) return "";
  const old = parsed(before), next = parsed(after);
  if (!old.span || old.refused || !next.span || next.refused) return "";
  const legacy = legacyReview(old.frontmatter), callout = readCallout(before);
  if (!legacy && !callout && !readCallout(after)?.decisionId) return "";
  const info = reviewState(old.frontmatter, { callout: callout || reviewMod.PENDING_CALLOUT });
  if (!info) return "";
  const ask = id => { try { return typeof id === "string" && UUID.test(id) ? decisionOf?.(id) || null : null; } catch { return null; } };
  const target = frontOf(after);
  const same = txt => { if (txt === null) return false; const m = frontOf(txt); return !m.refused && sameValues(m.values, target.values) && m.body === target.body; };
  const oldDec = ask(info.decisionId), nextDec = (legacy ? next.frontmatter.orbit_review_decision : readCallout(after)?.decisionId) || undefined;
  const copied = oldDec?.home && oldDec.home !== path && liveReview(oldDec);
  const replacement = nextDec !== info.decisionId && liveReview(oldDec) && reviewMod.missingReviewer(oldDec.eligible, info.reviewers, actor)
    && ask(nextDec)?.owner === actor && ask(nextDec)?.eligible?.join(",") === info.reviewers.join(",");
  if (copied || replacement) {
    if (nextDec === info.decisionId) return "";
    Object.assign(info, { state: "pending", round: 1, decisionId: "" });
  }
  const replaceable = !info.decisionId || (oldDec && (!oldDec.exists || oldDec.deleted || oldDec.archived));
  const newDec = id => replaceable && pageDecision(ask(id), path);
  let asked = "";
  try { asked = typeof requester === "function" ? String(requester(info) || "") : String(requester || ""); } catch {}
  if (!legacy && liveReview(oldDec) && oldDec.home === path && nextDec === info.decisionId && oldDec.review
    && reviewMod.staleBanner({ ...info, ...oldDec.review }, callout, actor)) {
    const to = oldDec.review.state;
    const mayWrite = reviewMod.STATES.some(state => reviewMod.canStepReview({ ...info, state }, to, actor, { requester: asked }));
    const planned = props.plan(before);
    if (mayWrite && !planned.refused && same(withBanner(planned.text, bannerLine(to, info.reviewers, actor, nextDec)))) return to;
  }
  for (const to of MOVES[info.state] || []) {
    if (!reviewMod.canStepReview(info, to, actor, { requester: asked })) continue;
    let id = info.decisionId || undefined;
    if (VERDICTS.includes(to) && nextDec !== id) { if (!newDec(nextDec)) continue; id = nextDec; }
    const planned = props.plan(before, legacy ? { patch: legacyPatch(to, info.round, id) } : {});
    if (!planned.refused && same(withBanner(planned.text, bannerLine(to, info.reviewers, actor, legacy ? "" : id, { legacy })))) return to;
  }
  const canAttach = info.authors.includes(actor) || ((!info.authors.length || info.reviewers.includes(actor)) && ask(nextDec)?.owner === actor);
  if (nextDec !== (info.decisionId || undefined) && newDec(nextDec) && canAttach) {
    const { patch, banner } = reviewMod.reviewAttachment(old.frontmatter, info.state, nextDec, copied || replacement);
    const planned = props.plan(before, { patch });
    const txt = planned.refused ? null : banner ? withBanner(planned.text, banner) : planned.text;
    if (same(txt)) return "request";
  }
  return "";
}

const blankLines = ls => ls.every(l => !l.trim() || QUOTE_BLANK.test(l));

function decisionScan(ls) {
  const blocks = [];
  let other = 0;
  for (let i = 0; i < ls.length;) {
    const mention = ls[i].length <= 2000 && MENTION.test(ls[i]) && ls[i + 1] === FENCE ? ls[i] : "";
    const at = mention ? i + 1 : i, line = ls[at];
    const pre = mention ? ""
      : (typeof line === "string" && line.endsWith(FENCE) && line.length - FENCE.length <= 64 && BLOCK_PREFIX.test(line.slice(0, -FENCE.length))
        ? line.slice(0, -FENCE.length) : null);
    const body = ls[at + 1] || "", id = pre !== null && body.startsWith(pre) ? DECISION_ID.exec(body.slice(pre.length))?.[1] : undefined;
    if (pre !== null && line === `${pre}${FENCE}` && id && UUID.test(id) && ls[at + 2] === `${pre}${CLOSE}`) {
      blocks.push({ id, mention });
      i = at + 3;
      continue;
    }
    if (ls[i].trim() && !QUOTE_BLANK.test(ls[i])) other++;
    i++;
  }
  return { blocks, other };
}

const mentionOk = (m, members) => !m || m === "@所有人" || (members instanceof Set && members.size > 0 && m.split(" ").every(w => !RESERVED_MENTIONS.has(w.slice(1).toLowerCase()) && members.has(w.slice(1))));

function decisionStretch(ls, { added, blocked, at, actor, members, decisionOf }) {
  const scan = decisionScan(ls);
  if (!scan.blocks.length || scan.other || (at >= 0 && blocked[at])) return false;
  return scan.blocks.every(b => {
    let d = null;
    try { d = decisionOf?.(b.id) || null; } catch {}
    if (!d || d.exists !== true || !actor) return false;
    return added ? d.owner === actor && !d.deleted && mentionOk(b.mention, members) : (d.owner === actor || (d.deleted === true && d.deletedBy === actor));
  });
}

function linkOf(m) {
  const split = t => { const h = t.indexOf("#"); return h < 0 ? { dest: t, sub: "" } : { dest: t.slice(0, h), sub: t.slice(h) }; };
  if (m[2] !== undefined) {
    const inner = m[2], pipe = inner.search(/\\?\|/);
    const sep = pipe < 0 ? "" : inner.slice(pipe, pipe + (inner[pipe] === "\\" ? 2 : 1));
    return { kind: `wiki${m[1]}`, ...split(pipe < 0 ? inner : inner.slice(0, pipe)), text: pipe < 0 ? null : inner.slice(pipe + sep.length), title: "", pipe: sep };
  }
  if (m[5] !== undefined) {
    const inside = m[5].trim();
    let target, title = "";
    if (inside.startsWith("<")) {
      const end = inside.indexOf(">");
      target = end < 0 ? inside : inside.slice(1, end);
      title = end < 0 ? "" : inside.slice(end + 1).trim();
    } else {
      const sp = inside.search(/\s/);
      target = sp < 0 ? inside : inside.slice(0, sp);
      title = sp < 0 ? "" : inside.slice(sp).trim();
    }
    try { target = decodeURI(target); } catch {}
    return { kind: `md${m[3]}`, ...split(target), text: m[4], title, pipe: "" };
  }
  let dest = m[6];
  try { dest = JSON.parse(`"${m[6]}"`); } catch {}
  return { kind: "canvas", dest, sub: "", text: null, title: "", pipe: "" };
}

function namesFile(dest, file, sourcePath = "") {
  let v = String(dest || "").replace(/\\/g, "/").trim();
  const hasRel = /^\.{1,2}\//.test(v);
  v = v.replace(/^\/+/, "");
  if (!v) return false;
  const full = String(file).toLowerCase(), bare = full.replace(/\.md$/, "");
  if (hasRel || /(?:^|\/)\.{1,2}(?:\/|$)/.test(v)) {
    const base = sourcePath ? String(sourcePath).replace(/\\/g, "/").split("/").slice(0, -1).filter(Boolean) : null;
    if (hasRel && !base) return false;
    const parts = base ? [...base] : [];
    for (const seg of v.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") { if (!parts.length) return false; parts.pop(); }
      else parts.push(seg);
    }
    const res = parts.join("/").toLowerCase();
    return Boolean(res) && (res === full || res === bare);
  }
  const lower = v.toLowerCase();
  return [full, bare].some(c => c === lower || c.endsWith(`/${lower}`));
}

function renameIndex(pairs = [], { tracked = null, path: defPath = "" } = {}) {
  const byName = new Map(), push = (m, k, v) => { let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(v); };
  for (const p of pairs) {
    if (p && typeof p.from === "string" && typeof p.to === "string" && p.from !== p.to && tracked?.has?.(p.from)) push(byName, stemOf(p.from).toLowerCase(), p);
  }
  let byStem = null;
  const named = (dest, src) => {
    if (!byStem) { byStem = new Map(); for (const f of tracked) push(byStem, stemOf(f).toLowerCase(), f); }
    return (byStem.get(stemOf(dest).toLowerCase()) || []).filter(f => namesFile(dest, f, src));
  };
  return (oldDest, newDest, src = defPath) => {
    for (const p of byName.get(stemOf(oldDest).toLowerCase()) || []) {
      if (namesFile(oldDest, p.from, src) && namesFile(newDest, p.to, src)) {
        const res = named(oldDest, src);
        if (res.length === 1 && res[0] === p.from) return p;
      }
    }
    return null;
  };
}

function linkOnly(before, after, follows, options = {}) {
  if (before === after || typeof follows !== "function") return false;
  const opts = typeof options === "string" ? { sourcePath: options, frontmatter: false } : (options || {});
  const src = typeof opts.sourcePath === "string" ? opts.sourcePath : "";
  const parse = l => {
    const parts = [], links = [];
    let at = 0;
    for (const m of l.matchAll(LINK)) { parts.push(l.slice(at, m.index)); at = m.index + m[0].length; links.push(linkOf(m)); }
    parts.push(l.slice(at));
    return { parts, links };
  };
  const x = parse(before), y = parse(after);
  if (!x.links.length || x.links.length !== y.links.length || x.parts.length !== y.parts.length) return false;
  const ap = [...x.parts], bp = [...y.parts];
  if (opts.frontmatter) {
    for (let i = 0; i < ap.length - 1; i++) {
      if (ap[i] === bp[i]) continue;
      const ao = ap[i].slice(-1), bo = bp[i].slice(-1);
      if ((ao === "'" || ao === '"') && ap[i + 1][0] === ao && (bo === "'" || bo === '"') && bp[i + 1][0] === bo && ap[i].slice(0, -1) === bp[i].slice(0, -1)) {
        ap[i] = ap[i].slice(0, -1); bp[i] = bp[i].slice(0, -1);
        ap[i + 1] = ap[i + 1].slice(1); bp[i + 1] = bp[i + 1].slice(1);
      }
    }
  }
  if (!ap.every((p, i) => p === bp[i])) return false;
  let changed = false;
  for (let i = 0; i < x.links.length; i++) {
    const a = x.links[i], b = y.links[i];
    if (a.kind !== b.kind || a.sub !== b.sub || a.title !== b.title || a.pipe !== b.pipe || a.text !== b.text) return false;
    if (a.dest !== b.dest) { if (!follows(a.dest, b.dest, src)) return false; changed = true; }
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
  const fmSpan = props.span(a), fmEnd = fmSpan ? fmSpan.lines.length + 1 : 0, was = a.split("\n"), now = b.split("\n"), relinked = [...now];
  for (const h of diffKeys(was, now)) {
    if (h.a1 - h.a0 !== h.b1 - h.b0) continue;
    for (let i = 0; i < h.a1 - h.a0; i++) {
      const ln = h.a0 + i;
      if (linkOnly(was[ln], now[h.b0 + i], follows, { sourcePath: path, frontmatter: fmEnd > 0 && ln > 0 && ln < fmEnd })) {
        relinked[h.b0 + i] = was[ln];
        kinds.add("links");
      }
    }
  }
  const c = relinked.join("\n");
  if (c === a) return { exempt: true, mixed: false, kinds: [...kinds] };
  const grants = d => Boolean(d && actor) && (d.owner === actor || d.editors.includes(actor));
  if (grants(notePolicy(c)) && !grants(notePolicy(a))) return { exempt: false, mixed: kinds.size > 0, kinds: [...kinds] };
  if (reviewMove(a, c, { actor, requester, decisionOf, path })) return { exempt: true, mixed: false, kinds: [...kinds, "review"] };
  const old = frontOf(a), next = frontOf(c);
  if (old.refused || next.refused) { if (old.raw !== next.raw) refused = true; }
  else {
    const oldFm = old.has ? parsed(a).frontmatter : {};
    for (const k of new Set([...old.values.keys(), ...next.values.keys()])) {
      const x = old.values.get(k), y = next.values.get(k);
      if (x !== y) {
        if (keyExempt(k, x, y, { actor, frontmatter: oldFm, maintainers: teamMaintainers })) kinds.add("properties");
        else refused = true;
      }
    }
    if (!kinds.has("properties") && old.raw !== next.raw) refused = true;
  }
  if (old.body !== next.body) {
    const x = old.body.split("\n"), y = next.body.split("\n"), blocked = layout(a.split("\n")).blocked, off = old.has ? old.lines : 0;
    for (const h of diffKeys(x, y)) {
      const gone = x.slice(h.a0, h.a1), added = y.slice(h.b0, h.b1), ctx = { blocked, at: off + h.a0 - 1, actor, members, decisionOf };
      if (blankLines(gone) && decisionStretch(added, { ...ctx, added: true })) { kinds.add("decision"); continue; }
      if (blankLines(added) && decisionStretch(gone, { ...ctx, added: false })) { kinds.add("decision"); continue; }
      if (decisionScan(added).blocks.length || decisionScan(gone).blocks.length) kinds.add("decision");
      refused = true;
    }
  }
  if (!refused && !kinds.size && !rawEqual) refused = true;
  return { exempt: !refused, mixed: refused && kinds.size > 0, kinds: [...kinds] };
}

module.exports = {
  managedPath, boardPage, boardKind, memberFolderOk, memberRootOf, DEFAULT_MEMBER_ROOT,
  noteKind, textOf, frontOf, notePolicy, judgeChange, reviewMove, linkOnly, renameIndex,
  namesFile, decisionScan, keyExempt,
};
