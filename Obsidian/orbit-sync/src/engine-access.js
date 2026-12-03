"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const access = require("../../orbit-collab-core/access");
const { managedPath, boardPage, boardKind, memberFolderOk, noteKind, notePolicy, judgeChange, renameIndex } = require("./access-guard");
const { mergeFile } = require("./merge");
const { keptFolder } = require("./protection");
const { loginOf } = require("./login");
const { mergeCommitsAuthored, loadSigners, verifyCommitSignature, authorityOf } = require("./trust");
class SyncWait extends Error {
  constructor(message, detail = "") { super(message); this.state = "waiting"; this.detail = detail; this.wait = true; }
}

const TEXT = /\.(?:md|canvas)$/i;
const RENAME_MS = 3600000, RENAME_MAX = 5000;
const PENDING = "orbit-sync/held-merges.json", AUDIT = "orbit-sync/access-audit.json";
const HELD_CONFLICTS = "orbit-sync/held-conflicts", ASIDE = "orbit-sync/held-aside";
const MAX_LISTED = 200, MAX_CROSSED = 50, MAX_NOTES = 20;
const AUDIT_DELAY_MS = 5000;
const EDITOR_TRIES = 3, EDITOR_RETRY_MS = 50;
const EDITOR_BUDGET_MS = 1000, TYPING_LIST_MS = 120000, TYPING_FILE_MS = 600000;
const BLOB_MAX = 2 * 1048576, BLOB_BATCH = 200, BLOB_BATCH_BYTES = 64 * 1048576;
const PATH_CHARS = 6000;
const SPECIAL = new Set(["120000", "160000"]);
const nameOf = path => String(path).split("/").pop();
const lf = text => String(text).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const buffer = text => (text === null ? null : Buffer.from(text, "utf8"));
const ID_FILE = /^[0-9a-f-]{36}$/;
function blobBatches(items, batchBytes) {
  const out = [];
  let batch = [], bytes = 0;
  for (const item of items) {
    if (batch.length && (batch.length >= BLOB_BATCH || bytes + item.size > batchBytes)) { out.push(batch); batch = []; bytes = 0; }
    batch.push(item); bytes += item.size;
  }
  if (batch.length) out.push(batch);
  return out;
}
function chunksOf(paths, limit = PATH_CHARS) {
  const out = [];
  let batch = [], size = 0;
  for (const path of paths) {
    if (batch.length && size + path.length + 3 > limit) { out.push(batch); batch = []; size = 0; }
    batch.push(path); size += path.length + 3;
  }
  if (batch.length) out.push(batch);
  return out;
}

class AccessPart {
  async holdAccess(stage, candidates, tracked, entries = []) {
    const pending = await this.loadPending();
    this.accessGuardNow = null;
    const guard = this.hooks.access ? await this.hooks.access() : null;
    this.accessGuardNow = guard;
    if (guard?.rules) { this.accessRulesSeen = true; this.lastAccessGuard = guard; }
    if (guard?.readError) {
      const since = this.state.accessError?.kind === "read" ? this.state.accessError.at : this.clock.now();
      this.set({ accessError: { kind: "read", at: since, error: String(guard.readError.error || "Error"), file: String(guard.readError.path || ""), kept: Boolean(guard.rules) } });
    } else if (this.state.accessError?.kind === "read") this.set({ accessError: null });
    const actionOf = this.actionOf(candidates, tracked);
    const held = new Map();
    for (const path of stage) if (pending.has(path)) held.set(path, { path, action: actionOf(path), owners: [], reason: pending.get(path).kind === "editor" ? "typing" : "merge", mixed: false });
    if (guard?.rules) {
      if (this._lastRulesObj !== guard.rules) { this._lastRulesObj = guard.rules; this._rulesRev = (this._rulesRev || 0) + 1; }
      const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
      const context = { rules: guard.rules, rulesRevision: this._rulesRev, enforce: true, protection: null, admins };
      const refused = this.pathRefusals(stage, actionOf, guard, held);
      if (refused.size) {
        const staged = entries.filter(entry => entry.from && "RC".includes(entry.x)).map(entry => ({ from: entry.from, to: entry.path }));
        for (const [path, entry] of await this.judgeRefused(refused, { context, actor, guard, staged, tracked })) held.set(path, entry);
        await this.pairMoves(held, stage, actionOf, staged);
      }
    }
    await this.rememberMoves(held);
    const skip = new Set();
    for (const entry of held.values()) { skip.add(entry.path); if (entry.from) skip.add(entry.from); }
    const out = stage.filter(path => !skip.has(path));
    await this.settleAccess(held);
    out.push(...await this.releaseHeldConflicts(new Set(out), skip));
    return out;
  }
  actionOf(candidates, tracked) {
    return path => {
      const item = candidates.get(path);
      if (item && (item.y === "D" || (item.x === "D" && item.y === " "))) return "delete";
      return tracked.has(path) ? "edit" : "create";
    };
  }
  pathRefusals(stage, actionOf, guard, held = new Map()) {
    const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
    const context = { rules: guard.rules, enforce: true, protection: null, admins }, refused = new Map();
    for (const path of stage) {
      if ((held.has(path) && held.get(path).reason !== "typing") || managedPath(path)) continue;
      const action = actionOf(path);
      if (actor) {
        const verdict = access.can(context, actor, action, path);
        if (!verdict.ok) refused.set(path, { path, action, owners: verdict.owners, reason: "rules" });
      } else if (access.restricts(guard.rules, path)) {
        const owners = access.effective(guard.rules, path).owners;
        refused.set(path, { path, action, owners: owners.length ? owners : [...admins], reason: "account" });
      }
    }
    return refused;
  }
  async rememberMoves(held) {
    await this.loadPending();
    const now = new Map();
    for (const entry of held.values()) {
      if (entry.action !== "move" || !entry.from) continue;
      const old = this.heldMoves.get(entry.path);
      now.set(entry.path, { from: entry.from, at: old && old.from === entry.from ? old.at : this.clock.now(), ...(entry.guess ? { guess: true } : {}) });
    }
    if (JSON.stringify([...now]) === JSON.stringify([...this.heldMoves])) return;
    this.heldMoves = now;
    await this.writePending();
  }
  async judgeRefused(refused, { context, actor, guard, staged, tracked }) {
    const head = this.lastTips?.head || (await this.git.trimmed(["rev-parse", "HEAD"]));
    const team = await this.accessContext();
    const renames = `${this.renameVersion || 0}:${staged.length ? JSON.stringify(staged) : ""}`;
    const keys = new Map();
    for (const path of refused.keys()) {
      let stamp = "-";
      try { const stat = await this.fs.lstat(this.workFile(path)); stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`; } catch {}
      keys.set(path, `${head}\0${guard.key || ""}\0${actor}\0${renames}\0${team.key}\0${stamp}`);
    }
    this.accessVerdicts ||= new Map();
    for (const path of [...this.accessVerdicts.keys()]) if (!refused.has(path)) this.accessVerdicts.delete(path);
    const fresh = [...refused.keys()].filter(path => this.accessVerdicts.get(path)?.key !== keys.get(path));
    const readable = fresh.filter(path => refused.get(path).action !== "create" && TEXT.test(path));
    let blobs = new Map(), unread = false;
    if (readable.length) {
      try { blobs = await this.catBlobs(readable.map(path => `${head}:${path}`)); }
      catch (error) { unread = true; try { this.log?.warn?.("sync.access-read-failed", { count: readable.length, error: String(error?.name || "Error") }); } catch {} }
    }
    const follows = fresh.some(path => refused.get(path).action === "edit") ? renameIndex(this.renamePairs(context, actor, staged), { tracked: this.renameTree(tracked) }) : null;
    for (const path of fresh) {
      const item = refused.get(path), before = blobs.get(`${head}:${path}`) || null;
      if (unread && readable.includes(path)) continue;
      let after = null;
      if (item.action === "edit" && before) after = await this.readBounded(path);
      const verdict = this.verdictOf({ path, action: item.action, before, after, actor, context, follows, team });
      this.accessVerdicts.set(path, { key: keys.get(path), verdict });
    }
    const out = new Map();
    for (const [path, item] of refused) {
      const verdict = this.accessVerdicts.get(path)?.key === keys.get(path) ? this.accessVerdicts.get(path).verdict : null;
      if (verdict?.held !== false) out.set(path, { ...item, mixed: Boolean(verdict?.mixed) });
    }
    return out;
  }
  verdictOf({ path, action, before, after, actor, context, follows, team }) {
    const board = team.memberRoot ? boardPage(path, team.memberRoot) : null;
    if (board && memberFolderOk(board, team.members)) {
      if (action === "create" && actor && board.login === actor) return { held: false };
      if (action === "edit" && before && noteKind(before, board.page) === boardKind(board.page)) return { held: false };
    }
    const doc = before && actor && /\.md$/i.test(path) ? notePolicy(before) : null;
    if (doc && access.can(context, actor, action, path, { doc }).ok) return { held: false };
    if (action === "edit" && before && after) {
      const judged = judgeChange({ before, after, actor, follows, members: team.memberSet, decisionOf: team.decisionOf, requester: team.requesterOf, path, admins: context?.admins });
      return judged.exempt ? { held: false } : { held: true, mixed: judged.mixed };
    }
    return { held: true, mixed: false };
  }
  async accessContext() {
    let value = null;
    try { value = this.hooks.accessContext ? await this.hooks.accessContext() : null; } catch { value = null; }
    const members = Array.isArray(value?.members) ? value.members : [];
    return { memberRoot: typeof value?.memberRoot === "string" ? value.memberRoot : "", members, memberSet: new Set(members.map(item => item?.id).filter(id => typeof id === "string" && id)),
      decisionOf: typeof value?.decisionOf === "function" ? value.decisionOf : null, requesterOf: typeof value?.requesterOf === "function" ? value.requesterOf : "",
      key: typeof value?.key === "string" ? value.key : "" };
  }
  async readBounded(path) {
    try {
      const stat = await this.fs.lstat(this.workFile(path));
      if (!stat.isFile() || stat.size > BLOB_MAX) return null;
      return await this.fs.readFile(this.workFile(path));
    } catch { return null; }
  }
  async pairMoves(held, stage, actionOf, staged) {
    const creates = [], deletes = [];
    for (const path of stage) {
      if (managedPath(path)) continue;
      const action = actionOf(path);
      if (action === "create") creates.push(path); else if (action === "delete") deletes.push(path);
    }
    if (!creates.length || !deletes.length || ![...creates, ...deletes].some(path => held.has(path))) return;
    const seen = new Map(), guessed = new Set();
    for (const [to, item] of this.heldMoves || []) { seen.set(to, item.from); if (item.guess) guessed.add(to); }
    for (const pair of staged) if (!seen.has(pair.to)) seen.set(pair.to, pair.from);
    for (const [to, item] of this.renames || []) if (!seen.has(to)) seen.set(to, item.from);
    const pairs = [], used = new Set(), take = (from, to, guess) => { pairs.push([from, to, guess]); used.add(from); used.add(to); };
    const deleting = new Set(deletes);
    for (const to of creates) { const from = seen.get(to); if (from && deleting.has(from) && !used.has(from)) take(from, to, guessed.has(to) && this.heldMoves.get(to)?.from === from); }
    const restCreates = creates.filter(path => !used.has(path)), restDeletes = deletes.filter(path => !used.has(path));
    if (restCreates.length && restDeletes.length && [...restCreates, ...restDeletes].some(path => held.has(path))) {
      const stamps = [];
      for (const path of restCreates) { try { const stat = await this.fs.lstat(this.workFile(path)); stamps.push(`${stat.mtimeMs}:${stat.size}`); } catch { stamps.push("-"); } }
      const key = JSON.stringify([this.lastTips?.head || "", restCreates, restDeletes, stamps]);
      if (this.pairCache?.key !== key) {
        const found = [], taken = new Set(), hashes = await this.hashFiles(restCreates), blobs = await this.headBlobs(restDeletes);
        const bySha = new Map(), byName = new Map();
        for (const path of restDeletes) {
          const sha = blobs.get(path);
          if (sha) { if (!bySha.has(sha)) bySha.set(sha, []); bySha.get(sha).push(path); }
          if (!byName.has(nameOf(path))) byName.set(nameOf(path), []);
          byName.get(nameOf(path)).push(path);
        }
        const first = list => (list || []).find(path => !taken.has(path));
        for (const to of restCreates) { const from = first(bySha.get(hashes.get(to))); if (from) { found.push([from, to, false]); taken.add(from); taken.add(to); } }
        for (const to of restCreates) { if (taken.has(to)) continue; const from = first(byName.get(nameOf(to))); if (from) { found.push([from, to, true]); taken.add(from); taken.add(to); } }
        this.pairCache = { key, pairs: found };
      }
      for (const [from, to, guess] of this.pairCache.pairs) if (!used.has(from) && !used.has(to)) take(from, to, guess);
    }
    for (const [from, to, guess] of pairs) {
      const a = held.get(from), b = held.get(to);
      if (!a && !b) continue;
      held.delete(from);
      held.set(to, { path: to, from, ruled: b ? to : from, action: "move", owners: [...new Set([...(a?.owners || []), ...(b?.owners || [])])],
        reason: [a?.reason, b?.reason].includes("account") ? "account" : [a?.reason, b?.reason].includes("merge") ? "merge" : "rules", mixed: false, ...(guess ? { guess: true } : {}) });
    }
  }
  async settleAccess(held) {
    const before = this.accessHeld || new Map(), now = this.clock.now();
    await this.loadPending();
    for (const [path, entry] of held) {
      const old = before.get(path);
      entry.since = old && old.action === entry.action ? old.since : now;
      if (this.heldOrphans.has(path)) entry.orphan = true;
    }
    this.accessHeld = held;
    let orphans = false;
    for (const path of [...this.heldOrphans.keys()]) if (!held.has(path)) { this.heldOrphans.delete(path); orphans = true; }
    if (orphans) await this.writePending();
    const added = [...held.keys()].filter(path => !before.has(path)), released = [...before.keys()].filter(path => !held.has(path));
    this.showHeld();
    try {
      if (added.length) this.log?.info?.("sync.access-held", { count: held.size, added: added.length, actions: [...new Set(added.map(path => held.get(path).action))], reasons: [...new Set(added.map(path => held.get(path).reason))], paths: added.slice(0, 20) }, { keep: true });
      if (released.length) this.log?.info?.("sync.access-released", { count: released.length, paths: released.slice(0, 20) }, { keep: true });
    } catch {}
    const fresh = added.filter(path => held.get(path).reason === "rules");
    if (fresh.length) { try { this.hooks.onAccessHeld?.({ count: held.size, added: fresh.length, paths: fresh.slice(0, 5) }); } catch {} }
  }
  showHeld() {
    const listed = this.heldList(), total = [...(this.accessHeld?.values() || [])].filter(entry => entry.reason !== "typing").length;
    const now = this.clock.now(), waiting = [...(this.pendingHeld || [])].filter(([, item]) => item.kind === "editor" && now - item.at >= TYPING_LIST_MS)
      .map(([path, item]) => ({ path, since: item.at })).sort((a, b) => a.since - b.since).slice(0, MAX_LISTED);
    if (JSON.stringify(listed) !== JSON.stringify(this.state.heldAccess || []) || total !== (this.state.heldTotal || 0) || JSON.stringify(waiting) !== JSON.stringify(this.state.waitingMerge || [])) {
      this.set({ heldAccess: listed, heldTotal: total, waitingMerge: waiting });
    }
  }
  heldList() {
    const counts = this.heldConflictIndex || new Map();
    return [...(this.accessHeld?.values() || [])].filter(entry => entry.reason !== "typing").sort((a, b) => a.since - b.since || a.path.localeCompare(b.path)).slice(0, MAX_LISTED)
      .map(entry => ({ path: entry.path, action: entry.action, owners: [...(entry.owners || [])], since: entry.since, reason: entry.reason,
        ...(entry.from ? { from: entry.from } : {}), ...(entry.mixed ? { mixed: true } : {}), ...(entry.guess ? { guess: true } : {}), ...(entry.orphan ? { orphan: true } : {}),
        ...(counts.get(entry.path)?.length ? { conflicts: counts.get(entry.path).length } : {}) }));
  }
  heldEntry(path) { return [...(this.accessHeld?.values() || [])].find(entry => entry.path === path || entry.from === path) || null; }
  noteAccess(note) {
    this.set({ accessNotes: [{ ...note, at: this.clock.now() }, ...(this.state.accessNotes || []).filter(item => item.path !== note.path || item.kind !== note.kind)].slice(0, MAX_NOTES) });
  }
  clearAccessNotes() { this.set({ accessNotes: [] }); return []; }

  noteRenames(pairs) {
    if (!Array.isArray(pairs) || !pairs.length) return;
    this.renames ||= new Map();
    const at = this.clock.now();
    for (const pair of pairs) {
      const [from, to] = Array.isArray(pair) ? pair : [pair?.from, pair?.to];
      if (typeof from !== "string" || typeof to !== "string" || !from || !to || from === to) continue;
      this.renames.delete(to); this.renames.set(to, { from, at });
    }
    while (this.renames.size > RENAME_MAX) this.renames.delete(this.renames.keys().next().value);
    this.renameVersion = (this.renameVersion || 0) + 1;
  }
  renamePairs(context, actor, staged = []) {
    if (!actor) return [];
    const now = this.clock.now(), pairs = [...staged];
    for (const [to, item] of [...(this.renames || [])]) {
      if (now - item.at > RENAME_MS) { this.renames.delete(to); continue; }
      let from = item.from;
      for (let step = 0; step < 6 && from; step++) { pairs.push({ from, to }); from = this.renames.get(from)?.from; }
    }
    return pairs.filter(pair => { try { return access.can(context, actor, "move", pair.from, { to: pair.to }).ok; } catch { return false; } });
  }
  renameTree(tracked) {
    const committed = [...(this.renames || [])].filter(([to, item]) => tracked.has(to) && !tracked.has(item.from));
    if (!committed.length) return tracked;
    const tree = new Set(tracked);
    for (const [to, item] of committed) { tree.delete(to); tree.add(item.from); }
    return tree;
  }

  async catBlobs(specs, { maxBytes = BLOB_MAX, batchBytes = BLOB_BATCH_BYTES } = {}) {
    const out = new Map(), list = [...new Set(specs)].filter(spec => !/[\r\n]/.test(spec));
    for (const spec of specs) if (/[\r\n]/.test(spec)) { const blob = await this.blobAt(spec); if (blob !== null && blob.length <= maxBytes) out.set(spec, blob); }
    if (!list.length) return out;
    const checked = (await this.git.run(["cat-file", "--batch-check"], { input: Buffer.from(list.map(spec => `${spec}\n`).join(""), "utf8") })).stdout.toString("utf8").split("\n");
    const wanted = [];
    list.forEach((spec, index) => {
      const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(checked[index] || "");
      if (match && match[1] === "blob" && Number(match[2]) <= maxBytes) wanted.push({ spec, size: Number(match[2]) });
    });
    for (const items of blobBatches(wanted, batchBytes)) {
      const batch = items.map(item => item.spec);
      const { stdout } = await this.git.run(["cat-file", "--batch"], { input: Buffer.from(batch.map(spec => `${spec}\n`).join(""), "utf8") });
      let at = 0;
      for (const spec of batch) {
        const end = stdout.indexOf(10, at);
        if (end < 0) break;
        const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(stdout.subarray(at, end).toString("utf8"));
        at = end + 1;
        if (!match) continue;
        const size = Number(match[2]);
        if (match[1] === "blob") out.set(spec, Buffer.from(stdout.subarray(at, at + size)));
        at += size + 1;
      }
    }
    return out;
  }
  async treeEntries(tree, paths) {
    const out = new Map();
    for (const batch of chunksOf(paths)) {
      const text = await this.git.text(["ls-tree", "-z", tree, "--", ...batch], { ok: [0, 128] });
      for (const entry of text.split("\0")) { const match = /^(\d+) blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry); if (match) out.set(match[3], { mode: match[1], sha: match[2] }); }
    }
    return out;
  }
  async statusOf(paths) {
    const out = new Map();
    for (const batch of chunksOf(paths)) {
      const fields = (await this.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...batch])).split("\0");
      for (let index = 0; index < fields.length; index++) {
        const field = fields[index];
        if (field.length < 4) continue;
        if ("RC".includes(field[0]) || "RC".includes(field[1])) index++;
        out.set(field.slice(3), { x: field[0], y: field[1] });
      }
    }
    return out;
  }

  heldMoveTargets(changed) {
    const out = [];
    for (const entry of this.accessHeld?.values() || []) if (entry.action === "move" && entry.from && changed.has(entry.from) && !changed.has(entry.path)) out.push(entry.path);
    return out;
  }
  async stageHeldForPull(before, target, list) {
    if (!this.accessHeld?.size) return null;
    const owner = new Map();
    for (const entry of this.accessHeld.values()) { if (entry.reason === "typing") continue; owner.set(entry.path, entry); if (entry.from) owner.set(entry.from, entry); }
    const changed = new Set(await list()), touched = [...owner.keys()].filter(path => changed.has(path));
    if (!touched.length) return null;
    const status = await this.statusOf(touched);
    const theirs = await this.treeEntries(target, touched), bases = await this.treeEntries(before, touched), pending = await this.loadPending();
    const prep = { paths: [], base: new Map(), from: new Map(), added: [], sources: [], aside: [] }, at = this.clock.now();
    const merge = (path, base, from = "") => {
      prep.paths.push(path); prep.base.set(path, base); if (from) prep.from.set(path, from);
      if (!pending.has(path)) { pending.set(path, { base, at, ...(from ? { from } : {}) }); prep.added.push(path); }
    };
    for (const path of touched) {
      const entry = owner.get(path), state = status.get(path), pulled = theirs.get(path), was = bases.get(path);
      if (!state) continue;
      if (pulled && SPECIAL.has(pulled.mode)) continue;
      if (state.x === "D" || state.y === "D") {
        if (entry.action === "move" && entry.from === path && pulled && was) {
          if (changed.has(entry.path) || pending.has(entry.path)) { try { this.log?.info?.("sync.access-move-source-back", { path, to: entry.path }, { keep: true }); } catch {} continue; }
          prep.sources.push({ path, mode: pulled.mode, sha: pulled.sha });
          merge(entry.path, was.sha, path);
        } else if (entry.action === "delete" && pulled) this.noteAccess({ path, kind: "restored" });
        continue;
      }
      if (!pulled) { if (was) prep.aside.push(path); continue; }
      merge(path, pending.has(path) ? pending.get(path).base : was?.sha || "");
    }
    if (!prep.paths.length && !prep.sources.length && !prep.aside.length) return null;
    if (prep.added.length) await this.writePending();
    const index = [...prep.paths.filter(path => !prep.from.has(path)).map(path => [path, theirs.get(path)]), ...prep.sources.map(item => [item.path, item])];
    if (index.length) await this.git.run(["update-index", "-z", "--index-info"], { input: Buffer.from(index.map(([path, item]) => `${item.mode} ${item.sha}\t${path}\0`).join(""), "utf8") });
    if (prep.aside.length) {
      try { await this.putAside(prep); }
      catch (error) { await this.unstageHeld(prep).catch(() => {}); throw error; }
    }
    return prep;
  }
  async unstageHeld(prep) {
    if (!prep) return;
    const paths = [...prep.paths.filter(path => !prep.from.has(path)), ...prep.sources.map(item => item.path)];
    if (paths.length) { try { await this.git.chunked(["reset", "-q"], paths); } catch {} }
    await this.dropPending(prep.added || []);
    if (prep.aside?.length) await this.restoreAside(prep.aside, { pulled: false });
  }
  async settleHeld(prep, session) {
    if (!prep) return;
    if (prep.aside?.length) await this.restoreAside(prep.aside, { pulled: true });
    if (!prep.paths.length) return;
    const at = this.clock.now(), records = [];
    for (const path of prep.paths) {
      try {
        const outcome = await this.mergeHeld(path, prep.base.get(path) || "", session, at, prep.from.get(path) || path);
        records.push(...outcome.records);
        if (outcome.done) await this.dropPending([path]);
        try { this.log?.info?.("sync.access-merged", { path, done: outcome.done, conflicts: outcome.records.length, ...(prep.from.has(path) ? { from: prep.from.get(path) } : {}) }, { keep: true }); } catch {}
      } catch (error) {
        try { this.log?.warn?.("sync.access-merge-failed", { path, error: String(error?.name || "Error") }); } catch {}
      }
    }
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
  }
  async mergeHeld(path, baseSha, session, at, theirsPath = path, { deadline = Infinity, settle = false } = {}) {
    const file = this.workFile(path);
    const theirs = await this.blobAt(`HEAD:${theirsPath}`);
    if (theirs === null) return { done: true, records: [] };
    const base = baseSha ? await this.blobAt(baseSha) : null;
    if (session?.paths?.includes?.(path)) {
      const outcome = await this.mergeHeldEditor(path, { base, theirs, theirsPath, session, at, deadline });
      if (outcome) return outcome;
    }
    let disk = null, stat = null;
    try { stat = await this.fs.stat(file); disk = await this.fs.readFile(file); } catch { disk = null; }
    if (disk === null) return { done: true, records: [] };
    let result = mergeFile({ path, base, ours: disk, theirs, now: new Date(at) });
    if (result.copies.length) result = mergeFile({ path, base, ours: disk, theirs, theirsLogin: await this.lastAuthor(theirsPath), now: new Date(at) });
    if (result.content === null) return { done: true, records: [] };
    const records = result.conflicts.map(conflict => ({ path, conflict, theirs, theirsPath }));
    const now = await this.fs.stat(file).catch(() => null);
    if (!now || now.mtimeMs !== stat.mtimeMs || now.size !== stat.size) return { done: false, records: [] };
    for (const copy of result.copies) { await this.fs.mkdir(nodePath.dirname(this.workFile(copy.path)), { recursive: true }); await this.fs.writeFile(this.workFile(copy.path), copy.content); }
    if (!result.content.equals(disk)) {
      await this.fs.writeFile(file, result.content);
      if (settle) return { done: false, records: [] };
    }
    return { done: true, records };
  }
  async mergeHeldEditor(path, { base, theirs, theirsPath, session, at, deadline = Infinity }) {
    const baseText = base === null ? null : lf(base.toString("utf8")), theirsText = lf(theirs.toString("utf8"));
    for (let attempt = 0; attempt < EDITOR_TRIES; attempt++) {
      if (attempt) { if (this.clock.now() >= deadline) break; await this.sleep(EDITOR_RETRY_MS); }
      let disk;
      try { disk = await this.fs.readFile(this.workFile(path)); } catch { return { done: true, records: [] }; }
      const open = await session.read(path);
      if (!open || typeof open.text !== "string") return null;
      const diskText = lf(disk.toString("utf8")), editorText = lf(open.text);
      const outcome = this.mergeOpen({ path, baseText, theirsText, saves: [diskText, ...(Array.isArray(open.seen) ? open.seen : [])], editor: editorText, editorBase: typeof open.base === "string" ? lf(open.base) : null, at });
      if (!outcome) return { done: true, records: [] };
      const records = outcome.conflicts.map(conflict => ({ path, conflict, theirs, theirsPath }));
      if (outcome.text === diskText && outcome.text === editorText) return { done: true, records };
      let written;
      try { written = await session.write(path, outcome.text, editorText); } catch { written = "changed"; }
      if (written === "changed") continue;
      return written ? { done: true, records } : { done: false, records: [] };
    }
    try { this.log?.info?.("sync.editor-merge-deferred", { path, tries: EDITOR_TRIES, held: true }, { keep: true }); } catch {}
    return { done: false, records: [] };
  }
  async deferEditorMerge(path, before) {
    const pending = await this.loadPending();
    if (pending.has(path)) return;
    const base = (await this.treeEntries(before, [path])).get(path)?.sha || "";
    pending.set(path, { base, at: this.clock.now(), kind: "editor" });
    await this.writePending();
    try { this.log?.info?.("sync.editor-merge-deferred", { path, tries: EDITOR_TRIES }, { keep: true }); } catch {}
  }
  async settleDeferredForPull(list, session) {
    const pending = await this.loadPending();
    const deferred = [...pending].filter(([, item]) => item.kind === "editor");
    if (!deferred.length) return;
    const changed = new Set(await list()), touched = deferred.filter(([path]) => changed.has(path));
    if (!touched.length) return;
    const at = this.clock.now(), deadline = at + EDITOR_BUDGET_MS, records = [];
    let left = 0;
    for (const [path, item] of touched) {
      const late = at - item.at >= TYPING_FILE_MS;
      const outcome = await this.mergeHeld(path, item.base, late ? null : session, at, path, { deadline, settle: late });
      records.push(...outcome.records);
      if (outcome.done) pending.delete(path); else left += 1;
    }
    await this.writePending();
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
    try { this.log?.info?.("sync.editor-merge-before-pull", { count: touched.length, merged: touched.length - left }, { keep: true }); } catch {}
    if (left) throw new SyncWait("A note you are typing in was changed again by the team; it merges and syncs as soon as you pause typing.", touched.map(([path]) => path).join("\n"));
    throw Object.assign(new Error("A merged note is committed before the pull."), { commitFirst: true });
  }
  async mergeDeferred(path) {
    const result = await this.exclusive(async () => {
      await this.locate();
      const pending = await this.loadPending(), item = pending.get(path);
      if (!item || item.kind !== "editor") throw new Error("This note does not wait for a merge.");
      const at = this.clock.now();
      const session = await this.openEditors("", "", async () => [path]);
      let outcome;
      try { outcome = await this.mergeHeld(path, item.base, session, at, path, { deadline: at + EDITOR_BUDGET_MS }); }
      finally { try { session?.close?.(); } catch {} }
      if (!outcome.done) {
        outcome = await this.mergeHeld(path, item.base, null, at, path, { settle: true });
        if (!outcome.done) item.at = Math.min(item.at, at - TYPING_FILE_MS);
      }
      if (outcome.records.length) await this.recordEditorConflicts(outcome.records, at, { local: true });
      if (outcome.done) pending.delete(path);
      await this.writePending();
      this.showHeld();
      try { this.log?.info?.("sync.editor-merge-now", { path, done: outcome.done }, { keep: true }); } catch {}
      return { path, merged: outcome.done };
    });
    await this.sync("manual");
    return result;
  }
  mergeOpen({ path, baseText, theirsText, saves = [], editor = null, editorBase = null, at }) {
    const now = new Date(at), step = (from, ours, theirs) => {
      const result = mergeFile({ path, base: buffer(from), ours: buffer(ours), theirs: buffer(theirs), now });
      return result.copies.length || result.content === null ? null : lf(result.content.toString("utf8"));
    };
    let merged = theirsText;
    for (const text of saves.map(lf)) {
      if (text === merged || text === baseText) continue;
      merged = step(baseText, text, merged);
      if (merged === null) return null;
    }
    const from = editorBase ?? baseText;
    if (editor !== null && editor !== merged && editor !== from) {
      const before = merged;
      merged = step(from, editor, before);
      if (merged === null) return null;
      if (from !== baseText) {
        const again = step(baseText, merged, theirsText);
        if (again !== null && again !== merged) { merged = step(baseText, editor, before); if (merged === null) return null; }
      }
    }
    const conflicts = merged === theirsText ? [] : mergeFile({ path, base: buffer(baseText), ours: buffer(merged), theirs: buffer(theirsText), now }).conflicts;
    return { text: merged, conflicts };
  }
  async lastAuthor(path) {
    try {
      const [email, name] = (await this.git.text(["log", "-1", "--format=%ae%x00%an", "HEAD", "--", path], { ok: [0, 128] })).trim().split("\0");
      return loginOf(email, name, (await this.hooks.members?.()) || []);
    } catch { return ""; }
  }

  async putAside(prep) {
    const dir = this.gitFile(ASIDE.split("/").join(nodePath.sep)), now = this.clock.now(), planned = prep.aside.map(path => ({ path, id: randomUUID() }));
    for (const item of planned) this.heldAside.set(item.path, { file: item.id, at: now });
    await this.writePending();
    await this.fs.mkdir(dir, { recursive: true });
    const moved = [];
    for (const item of planned) {
      try { await this.moveFile(this.workFile(item.path), nodePath.join(dir, item.id)); moved.push(item); }
      catch (error) {
        this.heldAside.delete(item.path);
        try { this.log?.warn?.("sync.access-aside-failed", { path: item.path, error: String(error?.code || error?.name || "Error") }); } catch {}
      }
    }
    if (moved.length !== planned.length) await this.writePending();
    prep.aside = moved;
    try { if (moved.length) this.log?.info?.("sync.access-aside", { count: moved.length, paths: moved.map(item => item.path).slice(0, 20) }, { keep: true }); } catch {}
  }
  async restoreAside(items, { pulled }) {
    const dir = this.gitFile(ASIDE.split("/").join(nodePath.sep)), now = this.clock.now(), orphans = [];
    for (const { path, id } of items) {
      const stored = nodePath.join(dir, id), file = this.workFile(path);
      try {
        let taken = false;
        try { await this.fs.lstat(file); taken = true; } catch { taken = false; }
        if (taken) {
          const kept = nodePath.join(this.gitFile(keptFolder(now).split("/").join(nodePath.sep)), ...path.split("/"));
          await this.fs.mkdir(nodePath.dirname(kept), { recursive: true });
          await this.moveFile(stored, kept);
          this.noteAccess({ path, kind: "kept", kept: `.git/${keptFolder(now)}` });
        } else {
          await this.fs.mkdir(nodePath.dirname(file), { recursive: true });
          await this.moveFile(stored, file);
          if (pulled) { this.heldOrphans.set(path, now); this.noteAccess({ path, kind: "orphan" }); orphans.push(path); }
        }
        this.heldAside.delete(path);
      } catch (error) {
        try { this.log?.warn?.("sync.access-restore-failed", { path, error: String(error?.code || error?.name || "Error") }); } catch {}
      }
    }
    await this.writePending();
    if (orphans.length) {
      try {
        const oursLogin = await this.localLogin(), items = [];
        for (const path of orphans) {
          items.push({ item: { schema: 1, id: randomUUID(), path, kind: "deleted", at: now, line: 0, from: 0, to: 0, quote: "", prefix: "", suffix: "", base: "", ours: "", theirs: "",
            oursLogin, theirsLogin: await this.lastAuthor(path), copyPath: "", deletedBy: "theirs" }, copy: null });
        }
        await this.keepHeldConflicts(items);
      } catch (error) { try { this.log?.warn?.("sync.access-orphan-record-failed", { count: orphans.length, error: String(error?.name || "Error") }); } catch {} }
    }
  }
  async moveFile(from, to) {
    try { await this.fs.rename(from, to); }
    catch (error) {
      if (error?.code !== "EXDEV") throw error;
      const before = await this.fs.stat(from);
      await this.fs.copyFile(from, to);
      const after = await this.fs.stat(to);
      if (after.size !== before.size) throw new Error("The copy is incomplete.");
      await this.fs.unlink(from);
    }
  }

  async writeJson(rel, value) {
    const file = this.gitFile(rel.split("/").join(nodePath.sep)), temp = `${file}.tmp`;
    await this.fs.mkdir(nodePath.dirname(file), { recursive: true });
    await this.fs.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
    await this.fs.rename(temp, file);
  }
  async readJson(rel) {
    let text;
    try { text = await this.fs.readFile(this.gitFile(rel.split("/").join(nodePath.sep)), "utf8"); } catch (error) { return error?.code === "ENOENT" ? { missing: true } : { unreadable: true }; }
    try { return { value: JSON.parse(text) }; } catch { return { unreadable: true }; }
  }
  async keepUnreadable(rel, kind) {
    const file = this.gitFile(rel.split("/").join(nodePath.sep)), aside = `${file}.unreadable-${new Date(this.clock.now()).toISOString().replace(/:/g, "-")}`;
    try { await this.fs.rename(file, aside); } catch {}
    this.set({ accessError: { kind, at: this.clock.now(), file: `.git/${rel}` } });
    try { this.log?.warn?.("sync.access-file-unreadable", { file: `.git/${rel}` }); } catch {}
  }
  async loadPending() {
    if (this.pendingHeld) return this.pendingHeld;
    this.pendingHeld = new Map(); this.heldAside = new Map(); this.heldOrphans = new Map(); this.heldMoves = new Map();
    const read = await this.readJson(PENDING);
    if (read.unreadable) await this.keepUnreadable(PENDING, "pending");
    const value = read.value || {};
    for (const [path, item] of Object.entries(value.paths || {})) {
      if (typeof item?.base === "string") this.pendingHeld.set(path, { base: item.base, at: Number(item.at) || 0, ...(typeof item.from === "string" && item.from ? { from: item.from } : {}), ...(item.kind === "editor" ? { kind: "editor" } : {}) });
    }
    for (const [path, item] of Object.entries(value.aside || {})) if (typeof item?.file === "string" && ID_FILE.test(item.file)) this.heldAside.set(path, { file: item.file, at: Number(item.at) || 0 });
    for (const [path, at] of Object.entries(value.orphans || {})) this.heldOrphans.set(path, Number(at) || 0);
    for (const [to, item] of Object.entries(value.moves || {})) if (typeof item?.from === "string" && item.from) this.heldMoves.set(to, { from: item.from, at: Number(item.at) || 0, ...(item.guess ? { guess: true } : {}) });
    return this.pendingHeld;
  }
  async writePending() {
    const rel = PENDING, empty = !this.pendingHeld?.size && !this.heldAside?.size && !this.heldOrphans?.size && !this.heldMoves?.size;
    if (empty) { await this.fs.unlink(this.gitFile(rel.split("/").join(nodePath.sep))).catch(() => {}); return; }
    await this.writeJson(rel, { schema: 1, paths: Object.fromEntries(this.pendingHeld || []),
      ...(this.heldAside?.size ? { aside: Object.fromEntries(this.heldAside) } : {}), ...(this.heldOrphans?.size ? { orphans: Object.fromEntries(this.heldOrphans) } : {}),
      ...(this.heldMoves?.size ? { moves: Object.fromEntries(this.heldMoves) } : {}) });
  }
  async dropPending(paths) {
    const pending = await this.loadPending();
    let changed = false;
    for (const path of paths) changed = pending.delete(path) || changed;
    if (changed) await this.writePending();
  }
  async settlePending() {
    const pending = await this.loadPending();
    if (this.heldAside.size) {
      const items = [...this.heldAside].map(([path, item]) => ({ path, id: item.file }));
      const inHead = new Set();
      for (const batch of chunksOf(items.map(item => item.path))) {
        for (const item of await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...batch], { ok: [0, 128] })) inHead.add(item);
      }
      const gone = items.filter(item => !inHead.has(item.path)), kept = items.filter(item => inHead.has(item.path));
      if (kept.length) await this.restoreAside(kept, { pulled: false });
      if (gone.length) await this.restoreAside(gone, { pulled: true });
    }
    if (!pending.size) return;
    const at = this.clock.now(), deadline = at + EDITOR_BUDGET_MS, records = [];
    const late = item => item.kind === "editor" && at - item.at >= TYPING_FILE_MS;
    const session = await this.openEditors("", "", async () => [...pending].filter(([, item]) => !late(item)).map(([path]) => path));
    let changed = false;
    try {
      for (const [path, item] of [...pending]) {
        try {
          const outcome = await this.mergeHeld(path, item.base, late(item) ? null : session, at, item.from || path, { deadline, settle: late(item) });
          records.push(...outcome.records);
          if (outcome.done) { pending.delete(path); changed = true; }
        } catch (error) { try { this.log?.warn?.("sync.access-merge-failed", { path, error: String(error?.name || "Error") }); } catch {} }
      }
    } finally { try { session?.close?.(); } catch {} }
    if (changed) await this.writePending();
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
    this.showHeld();
  }

  async heldConflicts() {
    if (this.heldConflictIndex) return this.heldConflictIndex;
    const index = new Map(), dir = this.gitFile(HELD_CONFLICTS.split("/").join(nodePath.sep));
    let names = [];
    try { names = await this.fs.readdir(dir); } catch { names = []; }
    for (const name of names) {
      const match = /^([0-9a-f-]{36})\.json$/.exec(name);
      if (!match) continue;
      try {
        const item = JSON.parse(await this.fs.readFile(nodePath.join(dir, name), "utf8"));
        if (typeof item?.path === "string") { if (!index.has(item.path)) index.set(item.path, []); index.get(item.path).push(match[1]); }
      } catch {}
    }
    this.heldConflictIndex = index;
    return index;
  }
  async keepHeldConflicts(items) {
    const index = await this.heldConflicts(), dir = this.gitFile(HELD_CONFLICTS.split("/").join(nodePath.sep));
    await this.fs.mkdir(dir, { recursive: true });
    for (const { item, copy } of items) {
      if (copy) await this.fs.writeFile(nodePath.join(dir, `${item.id}.copy`), copy);
      await this.writeJson(`${HELD_CONFLICTS}/${item.id}.json`, item);
      if (!index.has(item.path)) index.set(item.path, []);
      index.get(item.path).push(item.id);
    }
    this.showHeld();
  }
  async releaseHeldConflicts(staging, skip) {
    const index = await this.heldConflicts();
    if (!index.size) return [];
    const dir = this.gitFile(HELD_CONFLICTS.split("/").join(nodePath.sep)), out = [];
    let changed = false;
    for (const [path, ids] of [...index]) {
      if (skip.has(path)) continue;
      if (staging.has(path)) {
        const items = [];
        for (const id of ids) {
          try {
            const item = JSON.parse(await this.fs.readFile(nodePath.join(dir, `${id}.json`), "utf8"));
            let copy = null;
            if (item.copyPath) { try { copy = await this.fs.readFile(nodePath.join(dir, `${id}.copy`)); } catch { copy = null; } }
            items.push({ item, copy });
          } catch {}
        }
        try { out.push(...await this.writeConflicts(items)); }
        catch (error) { try { this.log?.warn?.("sync.access-conflict-release-failed", { path, error: String(error?.name || "Error") }); } catch {} continue; }
        try { if (items.length) { this.log?.info?.("sync.conflict", { count: items.length, held: "released", items: items.map(entry => ({ path: entry.item.path, kind: entry.item.kind })) }, { keep: true }); this.hooks.onConflicts?.(items.map(entry => entry.item)); } } catch {}
      }
      for (const id of ids) { await this.fs.unlink(nodePath.join(dir, `${id}.json`)).catch(() => {}); await this.fs.unlink(nodePath.join(dir, `${id}.copy`)).catch(() => {}); }
      index.delete(path); changed = true;
    }
    if (changed) this.showHeld();
    return out;
  }
  async dropHeldConflicts(paths) {
    const index = await this.heldConflicts(), dir = this.gitFile(HELD_CONFLICTS.split("/").join(nodePath.sep));
    for (const path of paths) {
      for (const id of index.get(path) || []) { await this.fs.unlink(nodePath.join(dir, `${id}.json`)).catch(() => {}); await this.fs.unlink(nodePath.join(dir, `${id}.copy`)).catch(() => {}); }
      index.delete(path);
    }
  }

  async discardHeld(path) {
    const wanted = Array.isArray(path) ? path : [path];
    const result = await this.exclusive(async () => {
      await this.locate();
      if (await this.pausedUntil()) throw new Error("Sync is paused; resume it, then discard the change.");
      const entries = [...new Map(wanted.map(item => this.heldEntry(item)).filter(Boolean).map(entry => [entry.path, entry])).values()];
      if (!entries.length) throw new Error("This change is not held.");
      const restore = [], remove = [];
      for (const entry of entries) {
        if (entry.action === "move") { restore.push(entry.from); remove.push(entry.path); }
        else if (entry.action === "create") remove.push(entry.path);
        else restore.push(entry.path);
      }
      const now = this.clock.now(), folder = keptFolder(now), keptRoot = this.gitFile(folder.split("/").join(nodePath.sep));
      const kept = [];
      for (const item of [...restore, ...remove]) {
        const file = this.workFile(item);
        let before;
        try { before = await this.fs.stat(file); } catch { continue; }
        if (!before.isFile()) continue;
        const copy = nodePath.join(keptRoot, ...item.split("/"));
        await this.fs.mkdir(nodePath.dirname(copy), { recursive: true });
        await this.fs.copyFile(file, copy);
        const after = await this.fs.stat(file);
        if (after.mtimeMs !== before.mtimeMs || after.size !== before.size) throw new Error("The file changed while it was being kept aside. Try again.");
        kept.push(item);
      }
      const inHead = new Set();
      for (const batch of chunksOf(restore)) for (const item of await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...batch], { ok: [0, 128] })) inHead.add(item);
      const back = restore.filter(item => inHead.has(item));
      if (back.length) await this.git.chunked(["checkout", "HEAD"], back);
      for (const item of remove) {
        try { await this.fs.unlink(this.workFile(item)); } catch (error) { if (error?.code !== "ENOENT") throw error; }
        await this.removeEmptyParents(item);
      }
      if (remove.length) await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], remove);
      await this.dropPending([...restore, ...remove]);
      await this.dropHeldConflicts([...restore, ...remove]);
      for (const entry of entries) { this.accessHeld.delete(entry.path); this.accessVerdicts?.delete(entry.path); this.heldOrphans?.delete(entry.path); this.heldMoves?.delete(entry.path); }
      if (this.heldOrphans) await this.writePending();
      this.showHeld();
      try { this.log?.info?.("sync.access-discarded", { count: entries.length, actions: [...new Set(entries.map(entry => entry.action))], kept: kept.length, restored: back.length, removed: remove.length, folder: kept.length ? `.git/${folder}` : "" }, { keep: true }); } catch {}
      return { path: entries[0].path, action: entries[0].action, count: entries.length, kept: kept.length ? `.git/${folder}` : "", restored: back, removed: remove };
    });
    await this.sync("manual");
    return result;
  }

  async keepHeldForPull(paths) {
    const now = this.clock.now(), folder = keptFolder(now), keptRoot = this.gitFile(folder.split("/").join(nodePath.sep));
    const inHead = new Set();
    for (const batch of chunksOf(paths)) for (const item of await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...batch], { ok: [0, 128] })) inHead.add(item);
    await this.loadPending();
    const kept = [];
    for (const path of paths) {
      const file = this.workFile(path);
      let before;
      try { before = await this.fs.lstat(file); } catch { continue; }
      if (!before.isFile()) continue;
      const copy = nodePath.join(keptRoot, ...path.split("/"));
      await this.fs.mkdir(nodePath.dirname(copy), { recursive: true });
      await this.fs.copyFile(file, copy);
      const after = await this.fs.lstat(file);
      if (after.mtimeMs !== before.mtimeMs || after.size !== before.size) continue;
      if (inHead.has(path)) await this.git.run(["checkout", "HEAD", "--", path]);
      else { await this.fs.unlink(file); await this.removeEmptyParents(path); }
      for (const entry of [...(this.accessHeld?.values() || [])]) if (entry.path === path || entry.from === path) { this.accessHeld.delete(entry.path); this.heldMoves.delete(entry.path); }
      this.pendingHeld.delete(path); this.heldOrphans.delete(path); this.accessVerdicts?.delete(path);
      await this.dropHeldConflicts([path]);
      this.noteAccess({ path, kind: "kept", kept: `.git/${folder}` });
      kept.push(path);
    }
    if (kept.length) {
      await this.writePending();
      this.showHeld();
      try { this.log?.info?.("sync.access-kept-for-pull", { count: kept.length, paths: kept.slice(0, 20), folder: `.git/${folder}` }, { keep: true }); } catch {}
    }
    return kept;
  }

  async loadAudit() {
    if (this.auditState) return this.auditState;
    const read = await this.readJson(AUDIT);
    if (read.unreadable) await this.keepUnreadable(AUDIT, "audit");
    const value = read.value || {};
    this.auditState = { cursor: typeof value.cursor === "string" && /^[0-9a-f]{40,64}$/.test(value.cursor) ? value.cursor : "",
      crossed: Array.isArray(value.crossed) ? value.crossed.filter(item => item && typeof item.commit === "string" && typeof item.path === "string").slice(0, MAX_CROSSED) : [] };
    if (this.auditState.crossed.length && !(this.state.crossed || []).length) this.set({ crossed: this.auditState.crossed.map(item => ({ ...item })) });
    return this.auditState;
  }
  async writeAudit() { await this.writeJson(AUDIT, { schema: 1, cursor: this.auditState.cursor, crossed: this.auditState.crossed }); }
  async noteAudit(before) {
    let guard = null;
    try { guard = this.hooks.accessAudit ? await this.hooks.accessAudit() : null; } catch { guard = { pending: true }; }
    if (!guard) return;
    const state = await this.loadAudit();
    if (!state.cursor && before) { state.cursor = before; await this.writeAudit(); }
    this.auditDue = true;
    this.auditAfter = this.clock.now() + (Number.isFinite(this.settings.auditDelayMs) ? this.settings.auditDelayMs : AUDIT_DELAY_MS);
  }
  async checkCrossed(before = "") {
    let guard = null;
    try { guard = this.hooks.accessAudit ? await this.hooks.accessAudit() : null; } catch { guard = { pending: true }; }
    if (!guard) { this.auditDue = false; return; }
    const state = await this.loadAudit();
    if (guard.pending) {
      this.auditDue = true;
      if (!state.cursor && before) { state.cursor = before; await this.writeAudit(); }
      return;
    }
    const head = await this.git.trimmed(["rev-parse", "HEAD"]);
    let from = state.cursor || before;
    if (from && from !== before && from !== head) {
      const known = await this.git.run(["merge-base", "--is-ancestor", from, head], { ok: [0, 1, 128] });
      if (known.code !== 0) from = before;
    }
    this.auditDue = false;
    const judged = guard.path || (guard.rules && guard.enforce !== false && !guard.off);
    if (!judged || !from || from === head) { if (state.cursor !== head) { state.cursor = head; await this.writeAudit(); } return; }
    const found = await this.auditRange(from, head, guard);
    state.cursor = head;
    if (found.length) {
      const keys = new Set(found.map(item => `${item.commit}\0${item.path}`));
      state.crossed = [...found, ...state.crossed.filter(item => !keys.has(`${item.commit}\0${item.path}`))].slice(0, MAX_CROSSED);
      this.set({ crossed: state.crossed.map(item => ({ ...item })) });
      try { this.log?.info?.("sync.access-crossed", { count: found.length, commits: [...new Set(found.map(item => item.commit.slice(0, 12)))].slice(0, 20), paths: found.map(item => item.path).slice(0, 20) }, { keep: true }); } catch {}
    }
    await this.writeAudit();
  }
  async rulesByCommit(shas, head, guard) {
    const out = new Map();
    if (!guard.path) { for (const sha of shas) out.set(sha, guard.rules && guard.enforce !== false && !guard.off ? { rules: guard.rules } : null); return out; }
    const admins = Array.isArray(guard.admins) ? guard.admins : [], members = (await this.hooks.members?.()) || [];
    const authority = authorityOf(typeof guard.authority?.allows === "function" ? guard.authority : admins);
    const parsed = (await this.git.text(["log", "--full-history", "--format=%H%x00%P%x00%ae%x00%an", head, "--", guard.path], { ok: [0, 128] }))
      .split("\n").filter(Boolean).map(line => {
        const [sha, parentsStr, email, name] = line.split("\0");
        const parents = parentsStr ? parentsStr.split(" ").filter(Boolean) : [];
        return { sha, parents, email: String(email || "").trim(), login: loginOf(email, name, members, { strict: true }) };
      });
    const adminCandidates = parsed.filter(item => authority.allows(item));
    const mergeAuthored = await mergeCommitsAuthored(this.git, guard.path, adminCandidates.filter(item => item.parents.length > 1));
    const signers = guard.signers && typeof guard.signers === "object" ? guard.signers : await loadSigners(this.git, authority, members, { signersPaths: [guard.path.replace(/[^/]+$/, "allowed_signers")] });
    const roots = Array.isArray(signers.roots) ? signers.roots.filter(root => /^[0-9a-f]{40}$/i.test(String(root))) : [];
    const before = async sha => roots.length > 0 && (await Promise.all(roots.map(root => this.git.run(["merge-base", "--is-ancestor", sha, root], { ok: [0, 1, 128] })
      .then(result => result.code === 0, () => false)))).every(Boolean);
    const versions = [];
    for (const item of adminCandidates) {
      if (item.parents.length > 1 && !mergeAuthored.has(item.sha)) continue;
      if (signers.active && !(await before(item.sha)) && !(await verifyCommitSignature(this.git, item.sha, signers, null, null, item))) continue;
      versions.push(item.sha);
    }
    const left = new Set(shas);
    for (const version of versions) {
      if (!left.size) break;
      const below = new Set((await this.git.text(["rev-list", "--ancestry-path", `${version}..${head}`], { ok: [0, 128] })).split("\n").filter(Boolean));
      const rules = await this.rulesIn(version, guard.path);
      for (const sha of [...left]) if (below.has(sha)) { out.set(sha, rules); left.delete(sha); }
    }
    for (const sha of left) out.set(sha, null);
    return out;
  }
  async rulesIn(sha, path) {
    this.auditRules ||= new Map();
    if (this.auditRules.has(sha)) return this.auditRules.get(sha);
    let value = null;
    const blob = await this.blobAt(`${sha}:${path}`);
    if (blob !== null) {
      let folder = "";
      try { folder = (await this.hooks.privateFolder?.()) || ""; } catch { folder = ""; }
      const parsed = access.parseAccess(blob.toString("utf8"), { privateFolder: folder });
      if (!parsed.errors.some(item => item.path === "") && parsed.enforce) value = { rules: parsed.rules };
    }
    this.auditRules.set(sha, value);
    return value;
  }
  async auditRange(from, head, guard) {
    const admins = Array.isArray(guard.admins) ? guard.admins : [];
    const text = await this.git.text(["log", "-z", "--cc", "-M", "--name-status", "--format=%x1e%H%x1f%P%x1f%ae%x1f%an%x1f%ct%x1f", `${from}..${head}`], { ok: [0, 128] });
    const members = (await this.hooks.members?.()) || [], commits = [];
    const parseFiles = tokens => {
      const files = [];
      for (let index = 0; index < tokens.length;) {
        const status = tokens[index];
        if (/^[RC]\d*$/.test(status)) { files.push({ status: status[0], from: tokens[index + 1], path: tokens[index + 2] }); index += 3; }
        else { files.push({ status: status[0], path: tokens[index + 1] }); index += 2; }
      }
      return files;
    };
    for (const record of text.split("\x1e")) {
      const fields = record.split("\x1f");
      if (fields.length < 6) continue;
      const [sha, parentsStr, email, name, time] = fields;
      const parents = parentsStr ? parentsStr.split(" ").filter(Boolean) : [];
      const tokens = fields.slice(5).join("\x1f").split("\0").map(item => item.replace(/^\n+/, "")).filter(Boolean);
      const files = parseFiles(tokens);
      const login = loginOf(email, name, members, { strict: true });
      if (parents.length > 1 && !(login && admins.includes(login))) {
        const seen = new Set(files.map(item => item.path));
        const baseOut = (await this.git.trimmed(["merge-base", "--octopus", ...parents], { ok: [0, 1] })) || "";
        const branchChanged = new Set();
        for (const parent of parents.slice(1)) {
          const base = baseOut || (await this.git.trimmed(["merge-base", parents[0], parent], { ok: [0, 1] })) || "";
          if (!base) continue;
          for (const touched of await this.git.fields(["diff", "-z", "--name-only", base, parent], { ok: [0, 128] })) branchChanged.add(touched);
        }
        const firstTokens = (await this.git.text(["diff-tree", "-r", "-z", "-M", "--name-status", parents[0], sha], { ok: [0, 128] })).split("\0").filter(Boolean);
        for (const entry of parseFiles(firstTokens)) {
          if (!seen.has(entry.path) && !branchChanged.has(entry.path)) { seen.add(entry.path); files.push(entry); }
        }
      }
      commits.push({ sha, parents, login, name, at: (Number(time) || 0) * 1000, files });
    }
    const authored = commits.filter(commit => !(commit.login && admins.includes(commit.login)));
    if (!authored.length) return [];
    const ruled = await this.rulesByCommit(authored.map(commit => commit.sha), head, guard);
    const candidates = [];
    for (const commit of authored) {
      const rules = ruled.get(commit.sha);
      if (!rules) continue;
      const context = commit.context = { rules: rules.rules, enforce: true, protection: null, admins };
      for (const file of commit.files) {
        const ends = file.status === "R" ? [[file.from, "delete"], [file.path, "create"]] : [[file.path, file.status === "A" || file.status === "C" ? "create" : file.status === "D" ? "delete" : "edit"]];
        for (const [path, action] of ends) {
          if (!path || managedPath(path)) continue;
          const ok = commit.login ? access.can(context, commit.login, action, path).ok : !access.restricts(rules.rules, path);
          if (!ok) candidates.push({ commit, login: commit.login, author: commit.login || commit.name || "?", at: commit.at, path, action });
        }
      }
    }
    if (!candidates.length) return [];
    const team = await this.accessContext();
    const notes = candidates.filter(item => item.action !== "create" && TEXT.test(item.path));
    const blobs = notes.length ? await this.catBlobs(notes.flatMap(item => [`${item.commit.sha}^:${item.path}`, ...(item.action === "edit" ? [`${item.commit.sha}:${item.path}`] : [])])) : new Map();
    const trees = new Map(), found = [];
    for (const item of candidates) {
      const was = blobs.get(`${item.commit.sha}^:${item.path}`) || null, now = item.action === "edit" ? blobs.get(`${item.commit.sha}:${item.path}`) || null : null;
      let follows = null;
      if (item.action === "edit" && was && now && item.login) {
        const own = item.commit.files.filter(file => file.status === "R").map(file => ({ from: file.from, to: file.path }));
        const older = commits.slice(commits.indexOf(item.commit) + 1).filter(commit => commit.login === item.login).flatMap(commit => commit.files.filter(file => file.status === "R").map(file => ({ from: file.from, to: file.path })));
        const renames = [...own, ...older].filter(pair => { try { return access.can(item.commit.context, item.login, "move", pair.from, { to: pair.to }).ok; } catch { return false; } });
        if (renames.length) {
          if (!trees.has(item.commit.sha)) {
            const tree = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", `${item.commit.sha}^`], { ok: [0, 128] }));
            for (const pair of older) if (tree.has(pair.to) && !tree.has(pair.from)) { tree.delete(pair.to); tree.add(pair.from); }
            trees.set(item.commit.sha, tree);
          }
          follows = renameIndex(renames, { tracked: trees.get(item.commit.sha) });
        }
      }
      if (item.login && this.verdictOf({ path: item.path, action: item.action, before: was, after: now, actor: item.login, context: item.commit.context, follows, team }).held === false) continue;
      found.push({ commit: item.commit.sha, author: item.author, path: item.path, action: item.action, at: item.at });
    }
    return found;
  }
  async clearCrossed() {
    this.set({ crossed: [] });
    const state = await this.loadAudit();
    state.crossed = [];
    await this.writeAudit();
    return [];
  }
}

module.exports = { AccessPart, SyncWait, EDITOR_TRIES, EDITOR_RETRY_MS, EDITOR_BUDGET_MS, TYPING_LIST_MS, TYPING_FILE_MS, BLOB_BATCH_BYTES, chunksOf };
