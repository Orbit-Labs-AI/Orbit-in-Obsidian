"use strict";

// Commit-time edit rules (Orbit Collab 0.1.0-dev.6), the engine's part. The methods run as methods of the engine
// (engine.js mixes this class in, as it does ProtectPart), so `this` is the SyncEngine. orbit-collab-core/access.js
// answers whether a member may change a path; access-guard.js holds the pure rules for what is never judged and which
// changes are exempt. hooks.access() gives the rules for this device's commit, or null on a maintainer's device, while
// `enforce` is off and without a usable rules file: then nothing here holds anything.
//
// - Hold in place. A change the rules refuse is left out of the commit and nothing else happens to it: the file stays
//   exactly as the member wrote it (modified, untracked or deleted in the working tree), never moved to kept/ and never
//   restored, because the note may be open in an editor. status().heldAccess lists it. Every cycle that looks at the
//   files judges it again, so a grant, `enforce` turned off or an unusable rules file publishes it without any action.
// - Both ends of a move. A held end holds the other end too (paired by a rename this device saw, else by content, else
//   by file name, which the status marks as a guess), so a move into a folder the member may not change never publishes
//   the deletion of the source, and a move out of one never publishes a second copy.
// - Pulls keep working. A pull that changes a held file never touches the member's file: the pulled version goes into
//   the index first (Git's two-way merge then keeps that entry and leaves the working file alone), and after the
//   fast-forward the member's text, the version it was based on and the pulled version merge by the rules of any merge
//   (merge.js), written through the editor when the note is open. The same holds for the source of a held move: its
//   pulled change merges into the move's new file. A pull that deletes or moves away a held note leaves the member's
//   file where it is (it becomes a new file, still held). Where both changed the same words, the member's text stays
//   and a conflict record keeps the other version; it stays on this device until the held change is published.
// - Unfinished work survives a restart. .git/orbit-sync/held-merges.json keeps the base of each merge a pull started
//   (a path is never committed before its merge finishes: publishing it unmerged would undo the pulled change), each file
//   moved aside for a fast-forward, and each held file whose note the team deleted. Device files are written through a
//   temporary file and a rename.
// - Two ways out, both a person's choice: 申请编辑 (Identity's request to the owner) and 放弃我的修改 (discardHeld: the
//   member's version goes to .git/orbit-sync/kept/<time>/ first, then the team's version comes back).
// - Older builds. On a maintainer's device the commits that pulls bring are judged from a cursor kept in
//   .git/orbit-sync/access-audit.json (never the history before it), with the maintainers' committed rules, and those that
//   crossed the rules are listed in status().crossed for the maintainers to decide on; nothing is ever reverted.
const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const access = require("../../orbit-collab-core/access");
const { managedPath, boardPage, boardKind, memberFolderOk, noteKind, notePolicy, judgeChange, renameIndex } = require("./access-guard");
const { mergeFile } = require("./merge");
const { keptFolder } = require("./protection");
const { loginOf } = require("./login");
const { mergeCommitsAuthored, loadSigners, verifyCommitSignature } = require("./trust");
// A pull that waits for a pause in typing (settleDeferredForPull): the cycle ends without an error and comes back soon.
class SyncWait extends Error {
  constructor(message, detail = "") { super(message); this.state = "waiting"; this.detail = detail; this.wait = true; }
}

// The notes and canvases whose text the guard reads; other files are judged by their path alone.
const TEXT = /\.(?:md|canvas)$/i;
// Renames this device saw are remembered for an hour (the link updates that follow one arrive within seconds), at most
// RENAME_MAX of them.
const RENAME_MS = 3600000, RENAME_MAX = 5000;
const PENDING = "orbit-sync/held-merges.json", AUDIT = "orbit-sync/access-audit.json";
const HELD_CONFLICTS = "orbit-sync/held-conflicts", ASIDE = "orbit-sync/held-aside";
const MAX_LISTED = 200, MAX_CROSSED = 50, MAX_NOTES = 20;
// The audit of a pull's commits waits this long (settings.auditDelayMs): Orbit Identity takes in the pulled journal
// records shortly after a pull, and a vote's block is judged by its decision.
const AUDIT_DELAY_MS = 5000;
// A merge into an open editor is written only if the editor still holds the text the merge read (the plugin checks it in
// the same synchronous step as the change); else it is computed again from the current text, at most EDITOR_TRIES times,
// EDITOR_RETRY_MS apart (enough for Obsidian to copy one pane's typing to another, 10 ms after an edit).
const EDITOR_TRIES = 3, EDITOR_RETRY_MS = 50;
// Tries of editor merges stop for a commit step or a pull once EDITOR_BUDGET_MS have passed (each later note gets one
// try), so the vault lock is never held long. A merge deferred because of typing is listed in the status after
// TYPING_LIST_MS, and after TYPING_FILE_MS it goes through the file instead of the editor (Obsidian then merges the
// file's change into its editor itself, keeping its unsaved text).
const EDITOR_BUDGET_MS = 1000, TYPING_LIST_MS = 120000, TYPING_FILE_MS = 600000;
// The guard reads a blob of at most 2 MiB (a larger file is never exempt) and at most 200 blobs per Git process, so a
// large set of held files never exceeds what one process may return.
const BLOB_MAX = 2 * 1048576, BLOB_BATCH = 200;
// Path lists on a command line stay below this many characters (Windows allows 32,767 for the whole line).
const PATH_CHARS = 6000;
// Symbolic links and submodules never take part in a merge of held files.
const SPECIAL = new Set(["120000", "160000"]);
const nameOf = path => String(path).split("/").pop();
const lf = text => String(text).replace(/^﻿/, "").replace(/\r\n/g, "\n");
const buffer = text => (text === null ? null : Buffer.from(text, "utf8"));
const ID_FILE = /^[0-9a-f-]{36}$/;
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
  // ---- The commit ----

  // Applies the rules to this commit's paths (after the protected paths, the team settings and the mass-deletion guard,
  // which keep their own rules and come first) and returns the paths to stage: the allowed ones, and the conflict records
  // kept for a held file that goes out now. `entries` is the parsed status (staged renames name their source). Costs no
  // Git process while the path rules refuse nothing. An error is thrown to the caller (engine.js commitLocal), which
  // never lets it stop the cycle.
  async holdAccess(stage, candidates, tracked, entries = []) {
    const pending = await this.loadPending();
    // The guard of this step, kept for accessStep's error path (R2 of the second review): an error after this point
    // holds what these rules refuse, never publishes it.
    this.accessGuardNow = null;
    const guard = this.hooks.access ? await this.hooks.access() : null;
    this.accessGuardNow = guard;
    if (guard?.rules) { this.accessRulesSeen = true; this.lastAccessGuard = guard; }
    // The rules file could not be read (config-sync.js accessFile): the rules read before decide, and the status names
    // the failure (accessError "read", since its first step) until a read succeeds.
    if (guard?.readError) {
      const since = this.state.accessError?.kind === "read" ? this.state.accessError.at : this.clock.now();
      this.set({ accessError: { kind: "read", at: since, error: String(guard.readError.error || "Error"), file: String(guard.readError.path || ""), kept: Boolean(guard.rules) } });
    } else if (this.state.accessError?.kind === "read") this.set({ accessError: null });
    const actionOf = this.actionOf(candidates, tracked);
    const held = new Map();
    // A file whose merge with a pull has not finished is never committed, whatever the rules say: its text is still
    // based on the version before the pull, and committing it would undo the pulled change. It waits for the merge.
    // A merge into an open editor that kept meeting new typing waits the same way ("typing": in the status only after
    // TYPING_LIST_MS, in its own list); a rule that refuses the same change still shows as a rule hold.
    for (const path of stage) if (pending.has(path)) held.set(path, { path, action: actionOf(path), owners: [], reason: pending.get(path).kind === "editor" ? "typing" : "merge", mixed: false });
    if (guard?.rules) {
      if (this._lastRulesObj !== guard.rules) { this._lastRulesObj = guard.rules; this._rulesRev = (this._rulesRev || 0) + 1; }
      const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
      const context = { rules: guard.rules, rulesRevision: this._rulesRev, enforce: true, protection: null, admins };
      const refused = this.pathRefusals(stage, actionOf, guard, held);
      if (refused.size) {
        // Renames staged by hand (git mv) count like the ones Obsidian reported (noteRenames).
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
  // A status entry's action: "delete", "edit" (tracked in HEAD) or "create".
  actionOf(candidates, tracked) {
    return path => {
      const item = candidates.get(path);
      if (item && (item.y === "D" || (item.x === "D" && item.y === " "))) return "delete";
      return tracked.has(path) ? "edit" : "create";
    };
  }
  // The path rules alone, pure (no Git): Map path → held entry for each staged path they refuse. Without a known account
  // (the first seconds after startup, or a device with none) every change where the rules keep some members out waits:
  // holding it a moment is harmless, publishing it is not. `held`: paths already held for a merge are left out, but a
  // path held only for typing is judged too, so a rule hold is never hidden behind it.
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
  // Held moves outlive a restart (held-merges.json `moves`, R4 of the second review): both ends stay one change also when
  // nothing else can pair them any more (Obsidian's rename list is gone, the new file was edited, the names differ).
  // Written only when the set of held moves changes.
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
  // The second look at what the path rules refused: Board data in a member folder, the committed note's own policy (a
  // document can add people), and for an edit of a note or canvas the exempt kinds of access-guard.js. HEAD's blobs come
  // in bounded `git cat-file --batch` reads; a verdict is reused while HEAD, the rules, the account, the renames, the
  // team context (member root, roster, journal) and the file's times and size stay the same, so a held change costs
  // nothing more in the cycles after the first. A blob that cannot be read leaves its change held, without a stored
  // verdict, so the next cycle asks again. Returns the held entries.
  async judgeRefused(refused, { context, actor, guard, staged, tracked }) {
    const head = this.lastTips?.head || (await this.git.trimmed(["rev-parse", "HEAD"]));
    const team = await this.accessContext();
    const renames = `${this.renameVersion || 0}:${staged.length ? JSON.stringify(staged) : ""}`;
    const keys = new Map();
    for (const path of refused.keys()) {
      let stamp = "-";
      try { const stat = await this.fs.lstat(this.workFile(path)); stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`; } catch { /* Deleted. */ }
      keys.set(path, `${head}\0${guard.key || ""}\0${actor}\0${renames}\0${team.key}\0${stamp}`);
    }
    this.accessVerdicts ||= new Map();
    for (const path of [...this.accessVerdicts.keys()]) if (!refused.has(path)) this.accessVerdicts.delete(path);
    const fresh = [...refused.keys()].filter(path => this.accessVerdicts.get(path)?.key !== keys.get(path));
    const readable = fresh.filter(path => refused.get(path).action !== "create" && TEXT.test(path));
    let blobs = new Map(), unread = false;
    if (readable.length) {
      try { blobs = await this.catBlobs(readable.map(path => `${head}:${path}`)); }
      catch (error) { unread = true; try { this.log?.warn?.("sync.access-read-failed", { count: readable.length, error: String(error?.name || "Error") }); } catch { /* Diagnostics only. */ } }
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
  // Whether a change the path rules refused is still published, for this device's commit and for the audit of pulled
  // commits alike. → { held, mixed }.
  verdictOf({ path, action, before, after, actor, context, follows, team }) {
    // The Board's own pages in a real member folder directly under the team's member root (access-guard.js boardPage and
    // memberFolderOk): an edit when the committed page is Board data, a creation only in the member's own folder.
    const board = team.memberRoot ? boardPage(path, team.memberRoot) : null;
    if (board && memberFolderOk(board, team.members)) {
      if (action === "create" && actor && board.login === actor) return { held: false };
      if (action === "edit" && before && noteKind(before) === boardKind(board.page)) return { held: false };
    }
    // The note's own owner and editors, from the committed version: a member who adds themselves in their own copy
    // grants themselves nothing. Asked only after the folder refused, so a note's policy never refuses more here.
    const doc = before && actor && /\.md$/i.test(path) ? notePolicy(before) : null;
    if (doc && access.can(context, actor, action, path, { doc }).ok) return { held: false };
    if (action === "edit" && before && after) {
      const judged = judgeChange({ before, after, actor, follows, members: team.memberSet, decisionOf: team.decisionOf, requester: team.requesterOf, path, admins: context?.admins });
      return judged.exempt ? { held: false } : { held: true, mixed: judged.mixed };
    }
    return { held: true, mixed: false };
  }
  // What the exemptions need to know about the team, from the plugin (hooks.accessContext): the member root from the
  // maintainers' committed shared settings, Identity's roster, its journal's decisions and who asked for a page's review.
  // Anything missing makes the exemptions that need it hold (a decision block, an @ line, a Board page, a revision).
  async accessContext() {
    let value = null;
    try { value = this.hooks.accessContext ? await this.hooks.accessContext() : null; } catch { value = null; }
    const members = Array.isArray(value?.members) ? value.members : [];
    return { memberRoot: typeof value?.memberRoot === "string" ? value.memberRoot : "", members, memberSet: new Set(members.map(item => item?.id).filter(id => typeof id === "string" && id)),
      decisionOf: typeof value?.decisionOf === "function" ? value.decisionOf : null, requesterOf: typeof value?.requesterOf === "function" ? value.requesterOf : "",
      key: typeof value?.key === "string" ? value.key : "" };
  }
  // A working file's bytes for the guard, or null when it is gone, not a file or larger than the guard reads.
  async readBounded(path) {
    try {
      const stat = await this.fs.lstat(this.workFile(path));
      if (!stat.isFile() || stat.size > BLOB_MAX) return null;
      return await this.fs.readFile(this.workFile(path));
    } catch { return null; }
  }
  // A move is held as a whole: a held end holds its other end, and the two become one entry { action: "move", path: <new>,
  // from: <old> }. Ends pair by a rename this device saw, else by content (the new file's blob against HEAD's blob of the
  // deleted one), else by file name (`guess`: the status says so, since two unrelated changes can share a name). The
  // content pairing is kept while HEAD, both sets and the new files' times stay the same, so a held folder move costs no
  // Git process in the cycles after the first.
  async pairMoves(held, stage, actionOf, staged) {
    const creates = [], deletes = [];
    for (const path of stage) {
      if (managedPath(path)) continue;
      const action = actionOf(path);
      if (action === "create") creates.push(path); else if (action === "delete") deletes.push(path);
    }
    if (!creates.length || !deletes.length || ![...creates, ...deletes].some(path => held.has(path))) return;
    // A pair this device held before (also before a restart) first, then staged renames and Obsidian's renames.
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
      // `ruled`: the end the rules refused (the new one when both were), which 申请编辑 asks about.
      held.set(to, { path: to, from, ruled: b ? to : from, action: "move", owners: [...new Set([...(a?.owners || []), ...(b?.owners || [])])],
        reason: [a?.reason, b?.reason].includes("account") ? "account" : [a?.reason, b?.reason].includes("merge") ? "merge" : "rules", mixed: false, ...(guess ? { guess: true } : {}) });
    }
  }
  // The new set of held changes: keeps each entry's `since`, marks the held files whose note the team deleted (orphan),
  // updates the status only when the set changed, reports what was newly held (one notice per batch) and what went out
  // or was undone since.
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
    } catch { /* Diagnostics only. */ }
    const fresh = added.filter(path => held.get(path).reason === "rules");
    if (fresh.length) { try { this.hooks.onAccessHeld?.({ count: held.size, added: fresh.length, paths: fresh.slice(0, 5) }); } catch { /* The status keeps the list. */ } }
  }
  // The status: the first MAX_LISTED held changes, oldest first, with the total; set only when something changed. A merge
  // into an open editor that waits for the next commit step ("typing") is no change of the member's to list.
  showHeld() {
    const listed = this.heldList(), total = [...(this.accessHeld?.values() || [])].filter(entry => entry.reason !== "typing").length;
    // Merges into an open note that wait for a pause in typing: listed once they have waited TYPING_LIST_MS (R6).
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
  // A note for the status about something the rules' handling did by itself (at most MAX_NOTES, newest first):
  // "restored" (a pull brought back a file whose deletion was held), "orphan" (the team deleted or moved a held note; the
  // member's version stays as a new file), "kept" (a file moved aside for a pull met a newer file at its path; the
  // member's version went to kept/).
  noteAccess(note) {
    this.set({ accessNotes: [{ ...note, at: this.clock.now() }, ...(this.state.accessNotes || []).filter(item => item.path !== note.path || item.kind !== note.kind)].slice(0, MAX_NOTES) });
  }
  clearAccessNotes() { this.set({ accessNotes: [] }); return []; }

  // ---- Renames ----

  // Renames Obsidian reported on this device ([[from, to]] vault paths of files; the plugin lists a renamed folder's
  // files): a link that changes from one name to the other in a note the member may not edit is the link update
  // Obsidian made, and goes out with the rename.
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
  // The renames whose link updates are exempt: seen in the last hour (a chain A → B → C also as A → C, since a note may
  // still name A) or staged in this commit, and only those the member may make at both ends. A rename the rules refuse
  // is held itself, and the links that follow it stay held with it.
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
  // The tree a link update is judged against: HEAD's files, with this device's renames that an earlier commit already
  // published taken back (the new name out, the old one in). Obsidian writes link updates after the rename itself, and a
  // commit can come between them; the update is then judged as it would have been with the rename.
  renameTree(tracked) {
    const committed = [...(this.renames || [])].filter(([to, item]) => tracked.has(to) && !tracked.has(item.from));
    if (!committed.length) return tracked;
    const tree = new Set(tracked);
    for (const [to, item] of committed) { tree.delete(to); tree.add(item.from); }
    return tree;
  }

  // ---- Git reads ----

  // Blobs by revision spec ("<commit>:<path>"): Map spec → Buffer; missing ones and blobs larger than BLOB_MAX are left
  // out. Sizes come first (`--batch-check`), then the contents in batches of BLOB_BATCH, so one read never holds more
  // than BLOB_BATCH × BLOB_MAX bytes. A spec with a line break cannot travel on the batch's input and is read on its own.
  async catBlobs(specs) {
    const out = new Map(), list = [...new Set(specs)].filter(spec => !/[\r\n]/.test(spec));
    for (const spec of specs) if (/[\r\n]/.test(spec)) { const blob = await this.blobAt(spec); if (blob !== null && blob.length <= BLOB_MAX) out.set(spec, blob); }
    if (!list.length) return out;
    const checked = (await this.git.run(["cat-file", "--batch-check"], { input: Buffer.from(list.map(spec => `${spec}\n`).join(""), "utf8") })).stdout.toString("utf8").split("\n");
    const wanted = list.filter((spec, index) => { const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(checked[index] || ""); return Boolean(match) && match[1] === "blob" && Number(match[2]) <= BLOB_MAX; });
    for (let index = 0; index < wanted.length; index += BLOB_BATCH) {
      const batch = wanted.slice(index, index + BLOB_BATCH);
      const { stdout } = await this.git.run(["cat-file", "--batch"], { input: Buffer.from(batch.map(spec => `${spec}\n`).join(""), "utf8") });
      let at = 0;
      for (const spec of batch) {
        const end = stdout.indexOf(10, at);
        if (end < 0) break;
        const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(stdout.subarray(at, end).toString("utf8"));
        at = end + 1;
        if (!match) continue; // "<spec> missing"
        const size = Number(match[2]);
        if (match[1] === "blob") out.set(spec, Buffer.from(stdout.subarray(at, at + size)));
        at += size + 1;
      }
    }
    return out;
  }
  // A tree's entries for some paths: Map path → { mode, sha }.
  async treeEntries(tree, paths) {
    const out = new Map();
    for (const batch of chunksOf(paths)) {
      const text = await this.git.text(["ls-tree", "-z", tree, "--", ...batch], { ok: [0, 128] });
      for (const entry of text.split("\0")) { const match = /^(\d+) blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry); if (match) out.set(match[3], { mode: match[1], sha: match[2] }); }
    }
    return out;
  }
  // Git's status of some paths, a few thousand characters of paths per process: Map path → { x, y }.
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

  // ---- A pull that meets held changes ----

  // The new files of held moves whose source the paths changed by a pull touch: their editors join the pull's editor
  // session, since the source's pulled change merges into them. Pure.
  heldMoveTargets(changed) {
    const out = [];
    for (const entry of this.accessHeld?.values() || []) if (entry.action === "move" && entry.from && changed.has(entry.from) && !changed.has(entry.path)) out.push(entry.path);
    return out;
  }
  // Before the fast-forward, for each held file the pull touches (`list()` gives the paths it changes, asked once per
  // pull). Returns null when nothing needs doing, else { paths, base, from, added, sources, aside }:
  // - A held edit or new file that the pull changes too: the pulled version goes into the index. Git's two-way merge then
  //   keeps that entry and never writes the file, so the member's text is not touched; settleHeld merges after the pull.
  // - The source of a held move that the pull changes: the pulled entry goes into the index the same way, so the
  //   fast-forward leaves the source absent, and the pulled change merges into the move's new file (`from`). When the
  //   pull also writes the new file's path, or an earlier merge into it is unfinished, the source comes back instead
  //   (the move then shows as a copy, and nothing is lost).
  // - A held edit of a note the pull deletes or moves away: the member's file is moved aside within .git/orbit-sync/ for
  //   the length of the fast-forward (Git would refuse to delete a changed file, and nothing may write the team's
  //   version over a note open in an editor) and put back at its path right after; it is then a new file, still held.
  // - A held deletion of a file the pull changes: the pull brings the file back, as for any change made beside a
  //   deletion, and the status says so.
  // The base of each merge, and each file moved aside, is written to held-merges.json before the index changes.
  async stageHeldForPull(before, target, list) {
    if (!this.accessHeld?.size) return null;
    // A merge into an open note that waits for typing ("typing") is no held change: it is settled before the pull
    // (settleDeferredForPull) and never put aside.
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
      // Clean again (the member undid the change): the file takes the pulled version as usual.
      if (!state) continue;
      if (pulled && SPECIAL.has(pulled.mode)) continue;
      if (state.x === "D" || state.y === "D") {
        if (entry.action === "move" && entry.from === path && pulled && was) {
          if (changed.has(entry.path) || pending.has(entry.path)) { try { this.log?.info?.("sync.access-move-source-back", { path, to: entry.path }, { keep: true }); } catch { /* Diagnostics only. */ } continue; }
          prep.sources.push({ path, mode: pulled.mode, sha: pulled.sha });
          merge(entry.path, was.sha, path);
        } else if (entry.action === "delete" && pulled) this.noteAccess({ path, kind: "restored" });
        continue;
      }
      if (!pulled) { if (was) prep.aside.push(path); continue; }
      // An unfinished earlier merge keeps its own base: the file is still based on that version.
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
  // The fast-forward failed: the index goes back to HEAD for those paths, the merges this attempt registered go (HEAD did
  // not move; a merge an earlier pull left unfinished keeps waiting) and the files moved aside come back.
  async unstageHeld(prep) {
    if (!prep) return;
    const paths = [...prep.paths.filter(path => !prep.from.has(path)), ...prep.sources.map(item => item.path)];
    if (paths.length) { try { await this.git.chunked(["reset", "-q"], paths); } catch { /* commitLocal unstages a held path that stays staged. */ } }
    await this.dropPending(prep.added || []);
    if (prep.aside?.length) await this.restoreAside(prep.aside, { pulled: false });
  }
  // After the fast-forward: the files moved aside come back first, then each prepared file merges (mergeHeld). Conflict
  // records of held files stay on this device (keepHeldConflicts) until the held change is published.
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
        try { this.log?.info?.("sync.access-merged", { path, done: outcome.done, conflicts: outcome.records.length, ...(prep.from.has(path) ? { from: prep.from.get(path) } : {}) }, { keep: true }); } catch { /* Diagnostics only. */ }
      } catch (error) {
        try { this.log?.warn?.("sync.access-merge-failed", { path, error: String(error?.name || "Error") }); } catch { /* Diagnostics only. */ }
      }
    }
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
  }
  // One held file after a pull: base = the version the member's change started from, theirs = HEAD's version of
  // `theirsPath` (the file itself, or the source of a held move), ours = the member's file and, when the note is open,
  // the editor (mergeHeldEditor). Returns { done, records }: done false when the file changed between the read and the
  // write (the next commit step merges again from the same base, held-merges.json). A file the member removed meanwhile
  // has nothing left to merge. `deadline`: editor tries stop after it (one try each). `settle`: a merge through the file
  // that is done only once the file already holds the pulled change (a write leaves it pending, and the next step checks
  // again), for an open note whose editor may still save its older text over the file before Obsidian takes it in.
  async mergeHeld(path, baseSha, session, at, theirsPath = path, { deadline = Infinity, settle = false } = {}) {
    const file = this.workFile(path);
    const theirs = await this.blobAt(`HEAD:${theirsPath}`);
    if (theirs === null) return { done: true, records: [] };
    const base = baseSha ? await this.blobAt(baseSha) : null;
    if (session?.paths?.includes?.(path)) {
      const outcome = await this.mergeHeldEditor(path, { base, theirs, theirsPath, session, at, deadline });
      // null: the note was closed meanwhile; its file merges below.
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
    // A drawing or binary file stays as the member has it; the pulled version becomes a copy beside it, as in any merge.
    for (const copy of result.copies) { await this.fs.mkdir(nodePath.dirname(this.workFile(copy.path)), { recursive: true }); await this.fs.writeFile(this.workFile(copy.path), copy.content); }
    if (!result.content.equals(disk)) {
      await this.fs.writeFile(file, result.content);
      if (settle) return { done: false, records: [] };
    }
    return { done: true, records };
  }
  // The same merge for an open note, written through the editor (settleEditors' rule). The member's file is their held
  // change and always merges in; the editor's own changes since its baseline (the text it last took in from disk, which
  // is that file once the editor has loaded or saved it) go on top, so an undo or a deletion in the editor stays made,
  // and text the file no longer has does not come back from an editor that has not loaded the file yet. The write
  // happens only if the editor still holds the text the merge read; else the merge runs again from the current text, at
  // most EDITOR_TRIES times and not after `deadline`. When every try meets new typing the member's text stays and
  // { done: false } leaves the merge for the next commit step. Returns null when the note was closed meanwhile.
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
      // A drawing or a file that is not text is never merged in an editor: it stays as the member has it.
      if (!outcome) return { done: true, records: [] };
      const records = outcome.conflicts.map(conflict => ({ path, conflict, theirs, theirsPath }));
      if (outcome.text === diskText && outcome.text === editorText) return { done: true, records };
      let written;
      try { written = await session.write(path, outcome.text, editorText); } catch { written = "changed"; }
      if (written === "changed") continue;
      return written ? { done: true, records } : { done: false, records: [] };
    }
    try { this.log?.info?.("sync.editor-merge-deferred", { path, tries: EDITOR_TRIES, held: true }, { keep: true }); } catch { /* Diagnostics only. */ }
    return { done: false, records: [] };
  }
  // A merge into an open note that every try met new typing, or whose write failed (settleEditors): the member's text
  // stays as it is and the pulled change waits for the next commit step, which merges it (settlePending, through the
  // editor, from the version before the pull, with HEAD's version as theirs) before anything of the file is committed
  // (holdAccess holds it as "typing"), so the member's text never goes out without the pulled change. Defined end: the
  // status lists it after TYPING_LIST_MS with 立即合并 (mergeDeferred); after TYPING_FILE_MS the merge goes through the
  // file, and the note is committed once the file holds the pulled change. A pull that changes the note again settles it
  // first (settleDeferredForPull).
  async deferEditorMerge(path, before) {
    const pending = await this.loadPending();
    if (pending.has(path)) return;
    const base = (await this.treeEntries(before, [path])).get(path)?.sha || "";
    pending.set(path, { base, at: this.clock.now(), kind: "editor" });
    await this.writePending();
    try { this.log?.info?.("sync.editor-merge-deferred", { path, tries: EDITOR_TRIES }, { keep: true }); } catch { /* Diagnostics only. */ }
  }
  // Before a fast-forward: a note whose editor merge waits and that this pull changes again (or deletes, or moves) is
  // merged now, through its editor when open, and then committed before the pull, as dev.5 committed a note's local
  // changes before merging a pull: the pull then merges with that commit like with any local change, so a deletion by the
  // team becomes a "deleted" conflict record, a rename carries the text along, and the note's tab stays open. It is never
  // put aside. Throws { commitFirst } when one was merged (cycleLocked commits and integrates again), or a "waiting" stop
  // when one cannot be merged yet (typing continues): the pull waits a few seconds rather than lose either side.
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
    try { this.log?.info?.("sync.editor-merge-before-pull", { count: touched.length, merged: touched.length - left }, { keep: true }); } catch { /* Diagnostics only. */ }
    if (left) throw new SyncWait("A note you are typing in was changed again by the team; it merges and syncs as soon as you pause typing.", touched.map(([path]) => path).join("\n"));
    throw Object.assign(new Error("A merged note is committed before the pull."), { commitFirst: true });
  }
  // 立即合并 (the status's button for a note that waits for typing): the merge now, under the vault lock, through the
  // editor when its texts agree (the member is clicking, not typing), else through the file (Obsidian then merges the
  // file's change into the editor itself, keeping its unsaved text; the note is committed once the file holds the pulled
  // change). Returns { path, merged }.
  async mergeDeferred(path) {
    const result = await this.exclusive(async () => {
      await this.locate();
      const pending = await this.loadPending(), item = pending.get(path);
      if (!item || item.kind !== "editor") throw new Error("This note does not wait for a merge.");
      const at = this.clock.now();
      const session = await this.openEditors("", "", async () => [path]);
      let outcome;
      try { outcome = await this.mergeHeld(path, item.base, session, at, path, { deadline: at + EDITOR_BUDGET_MS }); }
      finally { try { session?.close?.(); } catch { /* The session only listened. */ } }
      if (!outcome.done) {
        outcome = await this.mergeHeld(path, item.base, null, at, path, { settle: true });
        // From now on through the file until it holds the pulled change.
        if (!outcome.done) item.at = Math.min(item.at, at - TYPING_FILE_MS);
      }
      if (outcome.records.length) await this.recordEditorConflicts(outcome.records, at, { local: true });
      if (outcome.done) pending.delete(path);
      await this.writePending();
      this.showHeld();
      try { this.log?.info?.("sync.editor-merge-now", { path, done: outcome.done }, { keep: true }); } catch { /* Diagnostics only. */ }
      return { path, merged: outcome.done };
    });
    await this.sync("manual");
    return result;
  }
  // The text an open note must hold after a pull, for settleEditors and mergeHeldEditor. `theirsText` is the pulled
  // version and `baseText` the version it replaced. `saves` are texts the member's side wrote that the editor may no
  // longer hold (Obsidian's saves before the editor last took in text from outside, which that reload replaced; a held
  // file the editor has not loaded): each merges in against `baseText`. Then the editor's own changes since its baseline
  // (`editorBase`: the text it last took in from outside, or held when the pull began; else `baseText`) go on top, so a
  // change the member made in the editor since (an undo, a deletion) stays made. When that baseline held part of the
  // pulled change that the editor's text does not (a copy from another pane that had not taken in the pull yet, landing
  // after this pane's reload), the editor's changes are taken against `baseText` instead, so the pulled change stays.
  // Where both sides changed the same words the member's text stays. The conflicts come from one merge of the final text
  // against the pulled version, with the same base: the places where the final text kept the member's words over a
  // pulled change are exactly the conflicts (each step above only knows its own pair, and a later step that meets the
  // member's words on both sides reports nothing). → { text, conflicts }, or null for a file that is not merged in an
  // editor (a drawing, not text).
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

  // ---- Files moved aside for a fast-forward ----

  // Moves each held file of `prep.aside` into .git/orbit-sync/held-aside/<id> (a rename; a copy and a removal across
  // volumes). The record is written first, so a quit at any point finds the file again (settlePending).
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
        try { this.log?.warn?.("sync.access-aside-failed", { path: item.path, error: String(error?.code || error?.name || "Error") }); } catch { /* Diagnostics only. */ }
      }
    }
    if (moved.length !== planned.length) await this.writePending();
    prep.aside = moved;
    try { if (moved.length) this.log?.info?.("sync.access-aside", { count: moved.length, paths: moved.map(item => item.path).slice(0, 20) }, { keep: true }); } catch { /* Diagnostics only. */ }
  }
  // Puts files moved aside back at their paths. A path that holds a file again (an editor saved it meanwhile) keeps that
  // newer file, and the member's version goes to .git/orbit-sync/kept/<time>/ instead: nothing is lost either way.
  // `pulled`: the fast-forward went through, so the team's note is gone and the file is now a new one (orphan).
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
        // Stays recorded: the next commit step tries again, and the file waits in .git/orbit-sync/held-aside/.
        try { this.log?.warn?.("sync.access-restore-failed", { path, error: String(error?.code || error?.name || "Error") }); } catch { /* Diagnostics only. */ }
      }
    }
    await this.writePending();
    // The team deleted (or moved away) a note whose change is held: a "deleted" conflict record, as a merge writes for a
    // deletion against a change, kept on this device with the held change and published with it, so that publishing the
    // member's version later never undoes the team's deletion without a word (N8 of the second review).
    if (orphans.length) {
      try {
        const oursLogin = await this.localLogin(), items = [];
        for (const path of orphans) {
          items.push({ item: { schema: 1, id: randomUUID(), path, kind: "deleted", at: now, line: 0, from: 0, to: 0, quote: "", prefix: "", suffix: "", base: "", ours: "", theirs: "",
            oursLogin, theirsLogin: await this.lastAuthor(path), copyPath: "", deletedBy: "theirs" }, copy: null });
        }
        await this.keepHeldConflicts(items);
      } catch (error) { try { this.log?.warn?.("sync.access-orphan-record-failed", { count: orphans.length, error: String(error?.name || "Error") }); } catch { /* Diagnostics only. */ } }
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

  // ---- Device files ----

  // Written through a temporary file and a rename: a quit or a power loss leaves the old file or the new one, never part.
  async writeJson(rel, value) {
    const file = this.gitFile(rel.split("/").join(nodePath.sep)), temp = `${file}.tmp`;
    await this.fs.mkdir(nodePath.dirname(file), { recursive: true });
    await this.fs.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
    await this.fs.rename(temp, file);
  }
  // { value } | { missing: true } | { unreadable: true }.
  async readJson(rel) {
    let text;
    try { text = await this.fs.readFile(this.gitFile(rel.split("/").join(nodePath.sep)), "utf8"); } catch (error) { return error?.code === "ENOENT" ? { missing: true } : { unreadable: true }; }
    try { return { value: JSON.parse(text) }; } catch { return { unreadable: true }; }
  }
  // An unreadable device file is kept beside (never overwritten, so a person can look at it) and named in the status.
  async keepUnreadable(rel, kind) {
    const file = this.gitFile(rel.split("/").join(nodePath.sep)), aside = `${file}.unreadable-${new Date(this.clock.now()).toISOString().replace(/:/g, "-")}`;
    try { await this.fs.rename(file, aside); } catch { /* Left where it is; it is read again next session. */ }
    this.set({ accessError: { kind, at: this.clock.now(), file: `.git/${rel}` } });
    try { this.log?.warn?.("sync.access-file-unreadable", { file: `.git/${rel}` }); } catch { /* Diagnostics only. */ }
  }
  // .git/orbit-sync/held-merges.json: { schema: 1, paths: { <path>: { base, at, from? } }, aside: { <path>: { file, at } },
  // orphans: { <path>: at } }. Read once per session.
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
  // Work a pull started and could not finish (a save raced it, Obsidian quit): files moved aside come back, then each
  // merge finishes against the base it started from, at the start of the next commit step, before anything looks at the
  // files. An open note merges through its editor (hooks.editors), as during a pull.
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
    // Editor tries share one time budget per commit step, and a merge into an open note that has waited TYPING_FILE_MS
    // for a pause in typing goes through the file (settle: done once the file holds the pulled change).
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
        } catch (error) { try { this.log?.warn?.("sync.access-merge-failed", { path, error: String(error?.name || "Error") }); } catch { /* Diagnostics only. */ } }
      }
    } finally { try { session?.close?.(); } catch { /* The session only listened. */ } }
    if (changed) await this.writePending();
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
    this.showHeld();
  }

  // ---- Conflict records of held files ----

  // .git/orbit-sync/held-conflicts/<id>.json (and <id>.copy for a long passage's file): a held file's conflict records stay
  // on this device while the held change does, since a record quotes the member's refused words. Map path → [id], read
  // once per session.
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
      } catch { /* A record that cannot be read stays where it is. */ }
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
  // At each commit: the records of a held file that goes out now (`staging`) move into the collaboration store and are
  // staged with it; those of a file that is neither held (`skip`) nor changed any more go (the member's words they quote
  // are no longer in the file). Returns the store paths to stage.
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
          } catch { /* Unreadable: dropped below. */ }
        }
        try { out.push(...await this.writeConflicts(items)); }
        catch (error) { try { this.log?.warn?.("sync.access-conflict-release-failed", { path, error: String(error?.name || "Error") }); } catch { /* Diagnostics only. */ } continue; }
        try { if (items.length) { this.log?.info?.("sync.conflict", { count: items.length, held: "released", items: items.map(entry => ({ path: entry.item.path, kind: entry.item.kind })) }, { keep: true }); this.hooks.onConflicts?.(items.map(entry => entry.item)); } } catch { /* Diagnostics only. */ }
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

  // ---- The two ways out ----

  // 放弃我的修改 (and 恢复文件 for a held deletion): the held change at `path` (either end of a move; an array discards
  // several at once) is undone on this device. Every file of the change that exists is copied to
  // .git/orbit-sync/kept/<UTC time>/<path> first, and nothing is restored or removed unless its copy is there and the
  // file did not change while it was copied; then the team's version comes back from HEAD (an edit, a deletion, the
  // source of a move) and a new file goes (a creation, the new end of a move). Its local conflict records go too.
  // Returns { path, action, kept, restored, removed, count } (the first change's path and action; count for several).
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
      try { this.log?.info?.("sync.access-discarded", { count: entries.length, actions: [...new Set(entries.map(entry => entry.action))], kept: kept.length, restored: back.length, removed: remove.length, folder: kept.length ? `.git/${folder}` : "" }, { keep: true }); } catch { /* Diagnostics only. */ }
      return { path: entries[0].path, action: entries[0].action, count: entries.length, kept: kept.length ? `.git/${folder}` : "", restored: back, removed: remove };
    });
    await this.sync("manual");
    return result;
  }

  // A held change that a pull cannot pass (engine.js setAside names it): its file is copied to
  // .git/orbit-sync/kept/<time>/<path> first (nothing goes unless the copy is there and the file did not change while it
  // was copied), then the team's version comes back from HEAD, or a new file goes, the change leaves the held list, and a
  // status note ("kept") names where the member's version is. The pull then goes through. Returns the paths handled.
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
      try { this.log?.info?.("sync.access-kept-for-pull", { count: kept.length, paths: kept.slice(0, 20), folder: `.git/${folder}` }, { keep: true }); } catch { /* Diagnostics only. */ }
    }
    return kept;
  }

  // ---- What older builds pushed (maintainers' devices) ----

  // .git/orbit-sync/access-audit.json: { schema: 1, cursor, crossed }. `cursor` is the last commit the audit looked at;
  // `crossed` the list the status shows, so both survive a restart. Read once per session.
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
  // After a pull (`before`: HEAD before it): on a maintainer's device, or while the role is not known, the audit of the
  // pulled commits becomes due (cycleLocked runs checkCrossed once AUDIT_DELAY_MS have passed); a device without a cursor
  // starts it at `before`, so the history before this build is never judged. Nothing at all on a member's device.
  async noteAudit(before) {
    let guard = null;
    try { guard = this.hooks.accessAudit ? await this.hooks.accessAudit() : null; } catch { guard = { pending: true }; }
    if (!guard) return;
    const state = await this.loadAudit();
    if (!state.cursor && before) { state.cursor = before; await this.writeAudit(); }
    this.auditDue = true;
    this.auditAfter = this.clock.now() + (Number.isFinite(this.settings.auditDelayMs) ? this.settings.auditDelayMs : AUDIT_DELAY_MS);
  }
  // At the end of a cycle while an audit is due (noteAudit), or with `before` the HEAD before a pull. hooks.accessAudit
  // answers null on a member's device (nothing happens, no Git process), { pending: true } while the device's role is not
  // known yet (the audit waits, keeping its cursor), and on a maintainer's device { path, admins, enforce, rules }: the
  // rules file and the maintainers' current committed version, or { enforce: false } without any (the cursor then follows
  // HEAD). The commits from the cursor to HEAD are judged like a member's commit here, each by the rules it was made
  // under (rulesByCommit): devices on older builds, and commits made with Git by hand, publish without the check. Those
  // that crossed the rules join status().crossed, newest first, at most 50. Nothing is reverted; the maintainers decide.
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
    // A cursor that is not in HEAD's history any more (history rewritten by hand, a new clone): this pull only.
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
      try { this.log?.info?.("sync.access-crossed", { count: found.length, commits: [...new Set(found.map(item => item.commit.slice(0, 12)))].slice(0, 20), paths: found.map(item => item.path).slice(0, 20) }, { keep: true }); } catch { /* Diagnostics only. */ }
    }
    await this.writeAudit();
  }
  // The rules each of `shas` was made under: the maintainers' last version of the rules file among its ancestors (a
  // member's version never counts, as on members' devices), so a commit made while the team did not enforce the rules is
  // never listed, and one made before a later change of the rules is judged by the rules it was made under. Map sha →
  // { rules } or null (not enforced, no file, an invalid file). The newest maintainer version that a commit descends
  // from wins (the maintainers' versions, newest first, from one `git log`; one `git rev-list --ancestry-path` per
  // version until every commit has one: usually one). Without guard.path every commit takes guard.rules.
  async rulesByCommit(shas, head, guard) {
    const out = new Map();
    if (!guard.path) { for (const sha of shas) out.set(sha, guard.rules && guard.enforce !== false && !guard.off ? { rules: guard.rules } : null); return out; }
    const admins = Array.isArray(guard.admins) ? guard.admins : [], members = (await this.hooks.members?.()) || [];
    const parsed = (await this.git.text(["log", "--full-history", "--format=%H%x00%P%x00%ae%x00%an", head, "--", guard.path], { ok: [0, 128] }))
      .split("\n").filter(Boolean).map(line => {
        const [sha, parentsStr, email, name] = line.split("\0");
        const parents = parentsStr ? parentsStr.split(" ").filter(Boolean) : [];
        return { sha, parents, login: loginOf(email, name, members, { strict: true }) };
      });
    const adminCandidates = parsed.filter(item => admins.includes(item.login));
    const mergeAuthored = await mergeCommitsAuthored(this.git, guard.path, adminCandidates.filter(item => item.parents.length > 1));
    const signers = await loadSigners(this.git, admins, members, { signersPaths: [guard.path.replace(/[^/]+$/, "allowed_signers")] });
    const versions = [];
    for (const item of adminCandidates) {
      if (item.parents.length > 1 && !mergeAuthored.has(item.sha)) continue;
      if (signers.active && !(await verifyCommitSignature(this.git, item.sha, signers))) continue;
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
  // The rules of the maintainers' version of the rules file in `sha`, when that version enforces them: { rules } or null.
  // Parsed once per version.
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
  // Commits of members in from..head (including evil merges / rollback merges) that the rules they were made under refuse.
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
      // For a non-maintainer merge commit, also catch rollback merges that revert first-parent changes without differing
      // from every parent (so `--cc` omitted them). Any diff against parent 1 not introduced on parent k since merge-base counts.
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
    // The same second look as on a member's device: Board data, the note's own policy before the commit, the exempt kinds.
    const team = await this.accessContext();
    const notes = candidates.filter(item => item.action !== "create" && TEXT.test(item.path));
    const blobs = notes.length ? await this.catBlobs(notes.flatMap(item => [`${item.commit.sha}^:${item.path}`, ...(item.action === "edit" ? [`${item.commit.sha}:${item.path}`] : [])])) : new Map();
    const trees = new Map(), found = [];
    for (const item of candidates) {
      const was = blobs.get(`${item.commit.sha}^:${item.path}`) || null, now = item.action === "edit" ? blobs.get(`${item.commit.sha}:${item.path}`) || null : null;
      let follows = null;
      if (item.action === "edit" && was && now && item.login) {
        // The author's renames in this commit and in the older commits of the range (`commits` is newest first): a link
        // update can come in a commit after its rename. The tree is the commit's parent with those older renames taken
        // back, as renameTree does on a member's device.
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
  // 知道了: the maintainers have seen the list.
  async clearCrossed() {
    this.set({ crossed: [] });
    const state = await this.loadAudit();
    state.crossed = [];
    await this.writeAudit();
    return [];
  }
}

module.exports = { AccessPart, SyncWait, PENDING, AUDIT, HELD_CONFLICTS, ASIDE, EDITOR_TRIES, EDITOR_RETRY_MS, EDITOR_BUDGET_MS, TYPING_LIST_MS, TYPING_FILE_MS, chunksOf };
