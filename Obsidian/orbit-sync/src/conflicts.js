"use strict";

const { Modal, Notice } = require("obsidian");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { t, language, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { splitFrontmatter } = require("../../orbit-core/markdown/frontmatter");
const { editRefusal } = require("../../orbit-core/collab/edit-refusal");
const { removeRecord } = require("../../orbit-core/collab/store-removals");
const { OPEN_NOTE_CHANGED, rewriteNote, saveOpenNote } = require("../../orbit-core/storage/open-editor");
const { resolveAnchor, normalized } = require("../../orbit-collab-core/comment-anchor");
const kit = require("../../orbit-core/ui/ui-kit");
const { formatJson } = require("../../orbit-core/storage/json-layout");
const { isCopyOf, matches, passageAt, tokens } = require("./merge");
const { UNSAFE } = require("./git");
const { pluginActive } = require("./plugin-active");

registerCatalogs([
  require("../../orbit-core/locales/shared/controls"),
  require("../../orbit-core/locales/shared/overlay"),
  require("../../orbit-core/locales/shared/loading"),
]);

const KINDS = new Set(["text", "frontmatter", "json", "binary", "deleted", "moved", "special"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LINES_COMPACT = 3, LONG_TEXT = 160, NEIGHBOUR = 16;
const CHANGED_SINCE = "This file changed after the conflict, so nothing was replaced or deleted. Open it and decide by hand, then keep this version to close the conflict.";
const NOT_KNOWN_YET = "Orbit Sync cannot tell yet whether this file changed after the conflict, so nothing was replaced or deleted. Try again in a moment.";
const choiceKey = rec => `orbit-sync-choice:${rec.id}`;
const fingerprint = value => createHash("sha256").update(typeof value === "string" || ArrayBuffer.isView(value) ? value : new Uint8Array(value)).digest("hex");
const TASKS = "<!-- orbit-tasks:", MANAGED = /<!-- orbit-/, taskConflicts = () => require("./task-conflicts");
const leadBom = s => (s.charCodeAt(0) === 0xfeff ? 1 : 0);
const str = v => (typeof v === "string" ? v : "");
const fileName = p => String(p || "").split("/").pop();
const sameLogin = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();
const failureText = f => (f?.code === require("../../orbit-core/ui/load-state").LOAD_TIMEOUT_CODE ? t("Resolving took too long. Try again.") : t(f?.message || "Sync failed"));

function validRecord(v) {
  if (!v || typeof v !== "object" || v.schema !== 1 || !ID.test(v.id) || typeof v.path !== "string" || !v.path || !KINDS.has(v.kind)) return null;
  const num = k => (Number.isInteger(v[k]) && v[k] >= 0 ? v[k] : 0), copy = str(v.copyPath);
  return {
    schema: 1, id: v.id, path: v.path, kind: v.kind, at: Number(v.at) || 0, line: num("line"), from: num("from"), to: Math.max(num("from"), num("to")),
    quote: str(v.quote), prefix: str(v.prefix), suffix: str(v.suffix), base: str(v.base), ours: str(v.ours), theirs: str(v.theirs),
    oursLogin: str(v.oursLogin), theirsLogin: str(v.theirsLogin), copyPath: isCopyOf(copy, v.path) ? copy : "", pointer: Array.isArray(v.pointer) ? v.pointer : null,
    deletedBy: v.deletedBy === "ours" ? "ours" : "theirs",
  };
}

const isRenamed = ({ kind, base, path, ours, theirs }) => Boolean(kind === "special" && base && ours === path && theirs && theirs !== ours);
const isProperty = ({ kind, pointer, quote, theirs }) => kind === "frontmatter" && !pointer && !MANAGED.test(quote + theirs);

function atItsPlace(text, at, rec) {
  const { quote, prefix, suffix } = rec;
  if (isProperty(rec)) return at < splitFrontmatter(text, null).prefix.length;
  const before = prefix.slice(-NEIGHBOUR), after = suffix.slice(0, NEIGHBOUR);
  const end = at + quote.length;
  if (!(before || after) || (before && text.slice(0, at).endsWith(before)) || (after && text.startsWith(after, end))) return true;
  if (!before && at === 0 && !text.includes(after)) return quote.endsWith("\n") || text[end] === "\n";
  return !after && end === text.length && !text.includes(before) && (at === 0 || text[at - 1] === "\n");
}

function matchesPosition(text, pos) {
  const { from, to, prefix, quote, suffix } = pos;
  return Boolean(prefix || suffix) && from >= prefix.length && to - from === quote.length
    && text.startsWith(prefix + quote + suffix, from - prefix.length) && atItsPlace(text, from, pos);
}

function locatePassage(raw, rec, { from: start, to: end }) {
  const text = normalized(raw), within = ({ from, to }) => start <= from && to <= end;
  if (within(rec) && matchesPosition(text, rec)) return { from: rec.from, to: rec.to };
  if (rec.quote.trim() && rec.quote.length <= 4000) {
    try {
      const anchor = {
        kind: "range", path: rec.path, documentKey: "", documentHash: "0".repeat(64), textHash: "0".repeat(64),
        from: rec.from, to: rec.to, quote: rec.quote, prefix: rec.prefix.slice(-64), suffix: rec.suffix.slice(0, 64),
      };
      const found = resolveAnchor(anchor, raw, [], { strict: true });
      if (found.status === "attached" && within(found)) return { from: found.from, to: found.to };
    } catch {}
  }
  const only = (words, lead) => {
    let found = null;
    for (let at = text.indexOf(words, Math.max(0, start - lead)); at >= 0 && at + lead <= end; at = text.indexOf(words, at + 1)) {
      const place = { from: at + lead, to: at + lead + rec.quote.length };
      if (!within(place)) continue;
      if (found) return null;
      found = place;
    }
    return found;
  };
  if (rec.quote.trim()) { const place = only(rec.quote, 0); return place && atItsPlace(text, place.from, rec) ? place : null; }
  return rec.prefix || rec.suffix ? only(rec.prefix + rec.quote + rec.suffix, rec.prefix.length) || gapInPart(text, rec, start, end) : null;
}

function gapInPart(text, { prefix, quote, suffix }, start, end) {
  const isPart = start > 0 || end < text.length, gaps = [];
  for (let from = start, to = start + quote.length; isPart && to <= end; from++, to++) {
    if (text.startsWith(quote, from) && prefix.endsWith(text.slice(Math.max(start, from - prefix.length), from)) && suffix.startsWith(text.slice(to, Math.min(end, to + suffix.length)))) gaps.push({ from, to });
  }
  return gaps.length === 1 ? gaps[0] : null;
}

const spliced = (text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to);

function editBetween(text, next) {
  const least = Math.min(text.length, next.length);
  let from = 0, rest = 0;
  while (from < least && text[from] === next[from]) from++;
  while (rest < least - from && text.at(-1 - rest) === next.at(-1 - rest)) rest++;
  return { from, to: text.length - rest, insert: next.slice(from, next.length - rest) };
}

function passageEdit(text, at, theirs, choice) {
  if (!at) return null;
  if (choice === "theirs") return { from: at.from, to: at.to, insert: theirs };
  const kept = text.slice(at.from, at.to), after = text.slice(at.to), gap = kept.endsWith("\n\n") ? "" : kept.endsWith("\n") ? "\n" : "\n\n";
  return { from: at.to, to: at.to, insert: gap + theirs + (theirs.endsWith("\n") || after.startsWith("\n") ? "" : "\n") };
}

function stepKey(parent, step, requireOwn = true) {
  const k = step && typeof step === "object" ? (Array.isArray(parent) ? parent.findIndex(x => String(x?.id) === String(step.id)) : -1) : step;
  if (k === -1 || parent === null || typeof parent !== "object" || UNSAFE.has(k) || (requireOwn && !Object.hasOwn(parent, k))) return null;
  return k;
}

function keyAt(parent, step, requireOwn = true) {
  const k = stepKey(parent, step, requireOwn);
  if (k === null) throw new Error(t("The changed value is no longer in the file. Open it and edit it by hand."));
  return k;
}

function getAt(root, ptr) {
  let node = root;
  for (const step of ptr) {
    const k = stepKey(node, step);
    if (k === null) return { found: false };
    node = node[k];
  }
  return { found: true, value: node };
}

function setAt(root, ptr, value, remove = false, allowAdd = false) {
  if (!ptr.length) {
    if (remove) throw new Error(t("The changed value is no longer in the file. Open it and edit it by hand."));
    return value;
  }
  const parent = ptr.slice(0, -1).reduce((n, step) => n[keyAt(n, step)], root), last = ptr.at(-1);
  if (remove) {
    const k = keyAt(parent, last);
    if (Array.isArray(parent)) parent.splice(k, 1);
    else delete parent[k];
  } else if (last && typeof last === "object" && Array.isArray(parent)) {
    const idx = parent.findIndex(x => String(x?.id) === String(last.id));
    if (idx !== -1) parent[idx] = value;
    else if (allowAdd) parent.push(value);
    else keyAt(parent, last);
  } else parent[keyAt(parent, last, !allowAdd)] = value;
  return root;
}

function refusalText({ reason, owners }) {
  if (reason === "loading") return t("Access rules are still loading. Wait a moment and try again.");
  if (reason === "unknown") return t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.");
  const names = owners.map(login => `@${login}`).join(language() === "en" ? ", " : "、");
  if (reason === "task") return t("{owners} in charge of this task: only they can settle this conflict.", { owners: names });
  return names ? t("{owners} in charge of this file: only they can settle this conflict.", { owners: names }) : t("You may not change this file, so you cannot settle this conflict.");
}

class ConflictStore {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, records: new Map(), files: new Map(), loaded: false,
      merges: new Map(), resolving: new Map(), applied: new WeakMap(), positions: new WeakMap(), runningLoad: null, queuedLoad: null, removedDuringLoad: null,
    });
  }
  get identity() { return this.app.plugins?.plugins?.["orbit-identity"]?.api; }
  get actor() { return this.plugin.selfLogin?.() || ""; }
  get who() { return { actor: this.actor, isAdmin: login => this.identity?.isAdmin?.(login) === true }; }
  get folder() { return this.plugin.conflictFolder(); }
  load() {
    if (this.queuedLoad) return this.queuedLoad;
    const queued = (this.runningLoad || Promise.resolve()).then(() => {}, () => {}).then(() => {
      if (this.queuedLoad === queued) this.queuedLoad = null;
      const run = this.readRecords();
      this.runningLoad = run;
      return run.finally(() => { if (this.runningLoad === run) this.runningLoad = null; });
    });
    return (this.queuedLoad = queued);
  }
  async readRecords() {
    const adapter = this.app.vault.adapter, next = new Map(), files = new Map(), removed = new Set();
    this.removedDuringLoad = removed;
    try {
      const folders = this.plugin.conflictFolders?.() || [this.folder];
      for (const dir of new Set([this.folder, ...folders])) {
        let names = [];
        try { names = (await adapter.exists(dir)) ? (await adapter.list(dir)).files : []; } catch {}
        for (const f of names) {
          if (!f.endsWith(".json")) continue;
          let rec = null;
          try { rec = validRecord(JSON.parse(await adapter.read(f))); } catch {}
          if (rec && !next.has(rec.id)) {
            const known = this.records.get(rec.id);
            next.set(rec.id, isDeepStrictEqual(known, rec) ? known : rec);
            files.set(rec.id, f);
          }
        }
      }
    } finally { if (this.removedDuringLoad === removed) this.removedDuringLoad = null; }
    for (const id of removed) { next.delete(id); files.delete(id); }
    this.records = next;
    this.files = files;
    this.loaded = true;
    await this.findMerges();
  }
  pathsOf(rec) { return [...new Set([this.files.get(rec.id), ...[this.folder, ...(this.plugin.conflictFolders?.() || [])].map(folder => `${folder}/${rec.id}.json`)])].filter(Boolean); }
  async findMerges() {
    for (const id of this.merges.keys()) if (!this.records.has(id)) this.merges.delete(id);
    const open = [...this.records.values()].filter(rec => !this.merges.has(rec.id));
    if (!open.length) return;
    try {
      const added = await this.plugin.engine.addedIn(open.flatMap(rec => this.pathsOf(rec)));
      for (const { id } of open) {
        const commit = added.get(`${id}.json`);
        if (commit) this.merges.set(id, commit.parents.length > 1 ? commit.sha : "");
      }
    } catch {}
  }
  placeOf(rec, name = rec.path) {
    const { moves } = this.identity || {}, isThere = path => Boolean(this.app.vault?.getAbstractFileByPath(path));
    if (!moves) return isThere(name) ? name : "";
    const places = rec.at ? moves.trail(name, { since: rec.at, commit: this.merges.get(rec.id), here: true }).filter(isThere) : [];
    if (![name, ...places].every(path => moves.ready(path))) return null;
    if (places.length) return places.length === 1 ? places[0] : "";
    return moves.resolve(name, { sure: true }) || (moves.ready() ? "" : null);
  }
  async tellKept(rec) {
    const names = rec.kind === "deleted" ? [rec.path] : isRenamed(rec) ? [rec.ours, rec.theirs] : [];
    const asOf = rec.kind === "deleted" && rec.base ? { commit: this.merges.get(rec.id) || "" } : {};
    for (const path of names.map(name => this.placeOf(rec, name)).filter(Boolean)) await this.identity?.references?.keepPage?.({ path, was: rec.base || rec.path, ...asOf });
  }
  fileOf(rec) {
    const path = this.placeOf(rec);
    return path ? this.app.vault.getAbstractFileByPath(path) : null;
  }
  list() { return [...this.records.values()].sort((a, b) => b.at - a.at); }
  get(id) { return this.records.get(id) || null; }
  summary(r) {
    return {
      id: r.id, path: this.placeOf(r) || r.path, line: r.line, from: r.from, to: r.to, quote: r.quote,
      logins: [...new Set([r.oursLogin, r.theirsLogin].filter(Boolean))], at: r.at, kind: r.kind, copyPath: r.copyPath,
    };
  }
  async refusal(rec, action = "edit") {
    const managed = pluginActive(this.app, "orbit-identity");
    if (this.placeOf(rec) === null) await this.identity.moves.current().catch(() => {});
    const place = this.placeOf(rec), path = place || rec.path;
    if (place === null) return { reason: "loading", owners: [], pending: true };
    let verdict = null;
    try { verdict = this.identity?.access?.can(action, path); } catch {}
    return editRefusal(verdict, { managed }) || await this.plugin.engine?.refusalAt?.(path, action) || await this.taskRefusal(rec);
  }
  recordOf(kind, id) { try { return this.identity?.get?.(kind, id) || null; } catch { return null; } }
  titleOf(id) { return String((this.recordOf("task", id) || this.recordOf("decision", id))?.values?.title || ""); }
  async taskRefusal(rec) {
    if (!["text", "frontmatter"].includes(rec.kind)) return null;
    const file = this.fileOf(rec), raw = file ? await this.app.vault.adapter.read(file.path) : "", text = normalized(raw);
    if (!text.includes(TASKS) && !rec.pointer) return null;
    const edit = text && (rec.theirs || !rec.copyPath) ? this.editFor(rec, "theirs", text, raw) : null;
    return taskConflicts().refusalOf({ record: rec, before: text, edit, after: edit && spliced(text, edit), find: id => this.recordOf("task", id), ...this.who });
  }
  assertTaskEdits(rec, text, edit, next) {
    const { readableTaskNote, writableTaskNote, refusalOf, assertRelationsKept } = taskConflicts(), refused = refusalOf({ record: rec, before: text, edit, after: next, find: id => this.recordOf("task", id), ...this.who });
    if (refused) throw new Error(refusalText(refused));
    if (readableTaskNote(text) && !writableTaskNote(text, next)) throw new Error(t("This version would break the task list of the note, so nothing was changed. Open the note and edit it by hand."));
    try { assertRelationsKept(text, next, { ...this.who, others: () => this.identity?.list?.("task") || [] }); }
    catch (err) { throw new Error(t("{reason} Nothing was changed, and the conflict stays open.", { reason: t(err.message, err.values) })); }
  }
  async whyNot(rec) {
    const refused = await this.refusal(rec);
    return refused && !refused.pending ? refusalText(refused) : "";
  }
  async deletePath(p, removeFile = f => removeRecord(this.app, p, () => this.app.vault.delete(f))) {
    const f = this.app.vault.getAbstractFileByPath(p);
    if (f) await removeFile(f);
    else if (this.app.vault.adapter?.exists && await this.app.vault.adapter.exists(p)) await removeRecord(this.app, p);
  }
  trash(file) {
    const { fileManager, vault } = this.app;
    return removeRecord(this.app, file.path, () => (typeof fileManager?.trashFile === "function" ? fileManager.trashFile(file) : vault.trash(file, true)));
  }
  async changedSince(rec, p, was = p) {
    try {
      const changed = await this.plugin.engine.changedSince(this.pathsOf(rec), p, was);
      if (typeof changed === "boolean") return changed;
    } catch {}
    throw new Error(t(NOT_KNOWN_YET));
  }
  async saveTyping(file) { if (await saveOpenNote(this.app, file) === "changed") throw new Error(t(OPEN_NOTE_CHANGED)); }
  async stamp(path) {
    const s = await this.app.vault.adapter.stat?.(path);
    return `${s?.mtime}:${s?.size}`;
  }
  async assertUntouched(rec, file) {
    await this.saveTyping(file);
    const seen = await this.stamp(file.path);
    if (await this.changedSince(rec, file.path, rec.path) || await this.stamp(file.path) !== seen) throw new Error(t(CHANGED_SINCE));
  }
  async checkCopy(rec) {
    const p = rec.copyPath;
    if (!p || !(await this.app.vault.adapter.exists(p))) return null;
    const copy = this.app.vault.getAbstractFileByPath(p);
    if (copy) await this.saveTyping(copy);
    const seen = await this.stamp(p);
    return { seen, changed: await this.changedSince(rec, p) };
  }
  async dropCopy(rec, check) {
    if (!check) return;
    if (check.changed || await this.stamp(rec.copyPath) !== check.seen) new Notice(t("The other version was edited after the conflict, so it stays as a file of its own: {path}", { path: rec.copyPath }), 12000);
    else await this.deletePath(rec.copyPath, copy => this.trash(copy));
  }
  async remove(rec) {
    const path = this.files.get(rec.id) || `${this.folder}/${rec.id}.json`, adapter = this.app.vault.adapter;
    let source;
    if (await adapter.exists(path)) {
      source = await adapter.read(path);
      if (!isDeepStrictEqual(validRecord(JSON.parse(source)), rec)) throw new Error(t(CHANGED_SINCE));
      await this.deletePath(path);
      if (await adapter.exists(path)) throw new Error(t("The file was not deleted, so this conflict stays open."));
    }
    if (this.appliedChoice(rec)) {
      this.applied.delete(rec);
      try { this.app.saveLocalStorage?.(choiceKey(rec), null); } catch {}
    }
    this.records.delete(rec.id);
    this.files.delete(rec.id);
    this.removedDuringLoad?.add(rec.id);
  }
  appliedChoice(rec) {
    if (this.applied.has(rec)) return this.applied.get(rec);
    let saved;
    try { saved = this.app.loadLocalStorage?.(choiceKey(rec)); } catch {}
    return saved && saved.record === fingerprint(JSON.stringify(rec)) ? saved : null;
  }
  async finishChoice(rec, saved) {
    try {
      if (rec.kind === "binary" && await this.app.vault.adapter.exists(rec.copyPath)) {
        const copy = this.app.vault.getAbstractFileByPath(rec.copyPath);
        if (!copy || fingerprint(await this.app.vault.readBinary(copy)) !== saved.result) throw new Error(t(CHANGED_SINCE));
        await this.trash(copy);
        if (await this.app.vault.adapter.exists(rec.copyPath)) throw new Error(t("The file was not deleted, so this conflict stays open."));
      }
      if (rec.kind === "json" && saved.check && await this.app.vault.adapter.exists(rec.copyPath)) await this.dropCopy(rec, saved.check);
      await this.remove(rec);
    } catch (err) {
      this.applied.set(rec, saved);
      try { this.app.saveLocalStorage?.(choiceKey(rec), { ...saved, record: fingerprint(JSON.stringify(rec)) }); } catch {}
      if (err.message === t(CHANGED_SINCE)) throw err;
      throw new Error(t("Your choice was saved, but the conflict could not be closed. Choose the same option again to finish."));
    }
  }
  async resolve(id, choice) {
    const run = (this.resolving.get(id) || Promise.resolve()).then(() => {}, () => {}).then(() => this.resolveLocked(id, choice));
    this.resolving.set(id, run);
    try { return await run; }
    finally { if (this.resolving.get(id) === run) this.resolving.delete(id); }
  }
  async jsonTheirs(rec) {
    if (rec.theirs !== "") {
      try { return { remove: false, value: JSON.parse(rec.theirs) }; }
      catch (err) { if (!rec.copyPath) throw err; }
    }
    if (!rec.copyPath) return { remove: true };
    const got = getAt(JSON.parse(await this.app.vault.adapter.read(rec.copyPath)), rec.pointer);
    return got.found ? { remove: false, value: got.value } : { remove: true };
  }
  async resolveLocked(id, choice) {
    const fail = (msg, vars) => { throw new Error(t(msg, vars)); };
    const rec = this.get(id);
    if (!rec) fail("This conflict was already resolved.");
    const recPath = this.files.get(rec.id) || `${this.folder}/${rec.id}.json`, adapter = this.app.vault.adapter;
    if (adapter?.exists && !(await adapter.exists(recPath)) && !this.app.vault.getAbstractFileByPath(recPath)) {
      this.records.delete(id);
      this.files.delete(id);
      fail("This conflict was already resolved.");
    }
    if (!["keep", "theirs", "both"].includes(choice)) fail("Choose keep, theirs or both.");
    await this.findMerges();
    const refused = await this.refusal(rec, rec.kind === "deleted" && choice === "theirs" ? "delete" : "edit");
    if (refused) throw new Error(refusalText(refused));
    if (choice === "keep") {
      if (rec.kind !== "moved") await this.dropCopy(rec, await this.checkCopy(rec));
      await this.tellKept(rec);
      return this.remove(rec);
    }
    const file = this.fileOf(rec), successor = file ? null : this.app.vault.getAbstractFileByPath(rec.path), saved = this.appliedChoice(rec);
    if (saved) {
      if (choice !== saved.choice || !file) fail(CHANGED_SINCE);
      await this.saveTyping(file);
      const current = rec.kind === "binary" ? await this.app.vault.readBinary(file) : await adapter.read(file.path);
      if (fingerprint(current) !== saved.result) fail(CHANGED_SINCE);
      return this.finishChoice(rec, saved);
    }
    if (rec.kind === "moved" || rec.kind === "special") fail("Only one version of this file can stay.");
    if (rec.kind === "deleted") {
      if (choice !== "theirs") fail("Only one version of this file can stay.");
      if (file?.extension !== undefined) {
        await this.assertUntouched(rec, file);
        await this.trash(file);
      }
      if (!successor && await adapter?.exists?.(file ? file.path : rec.path)) fail("The file was not deleted, so this conflict stays open.");
      return this.remove(rec);
    }
    if (rec.kind === "binary") {
      const copy = rec.copyPath && this.app.vault.getAbstractFileByPath(rec.copyPath);
      if (!copy) fail("The other version's copy is gone.");
      if (choice === "theirs") {
        const data = await this.app.vault.readBinary(copy);
        if (file) {
          await this.assertUntouched(rec, file);
          await this.app.vault.modifyBinary(file, data);
        } else if (successor) fail(CHANGED_SINCE);
        else await this.app.vault.createBinary(rec.path, data);
        return this.finishChoice(rec, { choice, result: fingerprint(data) });
      }
      return this.remove(rec);
    }
    if (!file || file.extension === undefined) fail("The note {path} is unavailable. It may have been moved or deleted.", { path: rec.path });
    if (rec.kind === "json") {
      if (choice !== "theirs" || !rec.pointer) fail("Only one version of a setting can stay.");
      const check = await this.checkCopy(rec), target = await this.jsonTheirs(rec);
      if (!rec.ours) await this.assertUntouched(rec, file);
      const result = await this.app.vault.process(file, raw => {
        const root = JSON.parse(raw), now = getAt(root, rec.pointer);
        if (rec.ours && now.found && ![JSON.parse(rec.ours), target.value].some(v => isDeepStrictEqual(now.value, v))) fail(CHANGED_SINCE);
        return formatJson(setAt(root, rec.pointer, target.value, target.remove, !rec.ours), raw);
      });
      return this.finishChoice(rec, { choice, result: fingerprint(result), check });
    } else {
      if (!rec.theirs && !rec.copyPath && choice === "both") fail("The other version is empty.");
      if (!rec.theirs && rec.copyPath) fail("The other version is too long to insert here. Compare it with the copy {path}.", { path: rec.copyPath });
      if (choice === "both" && rec.kind !== "text") fail("Only one version of a setting can stay.");
      const result = await this.rewrite(file, rec, (text, raw) => this.editFor(rec, choice, text, raw));
      return this.finishChoice(rec, { choice, result: fingerprint(result) });
    }
  }
  editFor(rec, choice, text, raw) {
    const dispute = text.includes(TASKS) ? taskConflicts().disputeOf(rec) : null, by = this.actor;
    if (!dispute?.choose) {
      const place = dispute ? dispute.placeIn(text) : { from: 0, to: text.length };
      return place && passageEdit(text, locatePassage(raw, this.positions.get(rec) || rec, place), rec.theirs, choice);
    }
    try {
      const next = dispute.choose(text, { path: this.placeOf(rec) || rec.path, stamp: by ? { updatedAt: new Date().toISOString(), updatedBy: by } : {} });
      return next === null ? null : editBetween(text, next);
    } catch { return null; }
  }
  async rewrite(file, rec, change) {
    const updates = [];
    let result = "";
    await rewriteNote(this.app, file, raw => {
      const text = normalized(raw), edit = change(text, raw);
      if (!edit) throw new Error(t("The passage changed since the conflict. Open the note and edit it by hand."));
      const { from, to, insert } = edit, next = spliced(text, edit);
      if (text.includes(TASKS)) this.assertTaskEdits(rec, text, edit, next);
      for (const other of this.records.values()) {
        if (other === rec || !["text", "frontmatter"].includes(other.kind) || this.placeOf(other) !== file.path) continue;
        const pos = this.positions.get(other) || other;
        if ((pos.from < to && pos.to > from) || (pos.from === from && pos.to === to)) continue;
        if (!matchesPosition(text, pos)) continue;
        const shift = pos.from >= to ? insert.length - (to - from) : 0;
        updates.push([other, { ...other, ...passageAt(next, pos.from + shift, pos.to + shift) }]);
      }
      return (result = (leadBom(raw) ? "\uFEFF" : "") + (/\r\n/.test(raw) ? next.replace(/\n/g, "\r\n") : next));
    });
    for (const [record, position] of updates) this.positions.set(record, position);
    return result;
  }
}

class ConflictModal extends Modal {
  constructor(plugin, record) { super(plugin.app); this.plugin = plugin; this.record = record; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-resolver");
    this.modalEl.setAttribute("aria-label", t("Sync conflict"));
    this.plugin.renderConflictInto(this.contentEl, this.record, {
      compact: false,
      onDone: () => window.setTimeout(() => this.close(), 600),
      onOpen: async () => { this.close(); await this.plugin.revealConflict(this.record); },
    });
  }
  onClose() { this.contentEl.replaceChildren(); }
}

function diffSegments(a, b) {
  const ta = tokens(a), tb = tokens(b), out = [[], []];
  const push = (s, text, changed) => {
    if (!text) return;
    const l = out[s], last = l.at(-1);
    if (last?.changed === changed) last.text += text;
    else l.push({ text, changed });
  };
  let i = 0, j = 0;
  for (const [x, y] of [...matches(ta, tb), [ta.length, tb.length]]) {
    push(0, ta.slice(i, x).join(""), true);
    push(1, tb.slice(j, y).join(""), true);
    if (x < ta.length) push(0, ta[x], false);
    if (y < tb.length) push(1, tb[y], false);
    i = x + 1;
    j = y + 1;
  }
  for (const l of out) for (const item of l) if (item.changed && !item.text.trim()) item.changed = false;
  return out;
}

function perspective(rec, viewer) {
  const ours = rec.oursLogin || "", theirs = rec.theirsLogin || "";
  const side = sameLogin(ours, theirs) && (!viewer || sameLogin(viewer, ours)) ? "self"
    : !viewer || sameLogin(viewer, ours) ? "ours" : sameLogin(viewer, theirs) ? "theirs" : "third";
  return { side, ours, theirs };
}

function passageWords({ side, ours, theirs }) {
  if (side === "self") {
    return {
      meta: t("You changed this passage on two devices at the same time"),
      kept: t("Kept version"), other: t("Your change on another device"),
      keep: t("Keep current"), use: t("Use the other device's"),
    };
  }
  if (side === "theirs") {
    return {
      meta: t("You and @{login} changed this passage at the same time", { login: ours }),
      kept: t("@{login}'s version (kept)", { login: ours }), other: t("Your version"),
      keep: t("Use @{login}'s", { login: ours }), use: t("Keep mine"), swap: true,
    };
  }
  if (side === "third") {
    return {
      meta: t("@{a} and @{b} changed this passage at the same time", { a: ours, b: theirs }),
      kept: t("@{login}'s version (kept)", { login: ours }), other: t("@{login}'s version", { login: theirs }),
      keep: t("Keep @{login}'s", { login: ours }), use: t("Use @{login}'s", { login: theirs }),
    };
  }
  return {
    meta: t("You and @{login} changed this passage at the same time", { login: theirs }),
    kept: t("Your version (kept)"), other: t("@{login}'s version", { login: theirs }),
    keep: t("Keep mine"), use: t("Use @{login}'s", { login: theirs }),
  };
}

function fileWords(rec, { side, ours, theirs }) {
  const me = login => side === "self" || (side === "ours" && sameLogin(login, ours)) || (side === "theirs" && sameLogin(login, theirs));
  if (rec.kind === "deleted") {
    const del = rec.deletedBy === "ours" ? ours : theirs, chg = rec.deletedBy === "ours" ? theirs : ours;
    const meta = side === "self" ? t("You deleted this file on one device and changed it on another")
      : me(del) ? t("You deleted this file while @{login} changed it", { login: chg })
        : me(chg) ? t("@{login} deleted this file while you changed it", { login: del })
          : t("@{a} deleted this file while @{b} changed it", { a: del, b: chg });
    return { meta, actions: [["keep", t("Keep the file"), ""], ["theirs", t("Delete the file"), "danger"]] };
  }
  if (rec.kind === "moved") return { meta: t("@{login} made this file's name a folder; your file was saved as a copy.", { login: theirs }), actions: [["keep", t("Got it"), ""]] };
  if (rec.kind === "special") {
    const label = fileName(rec.ours) === fileName(rec.theirs) ? path => path.split("/").join(" › ") : fileName;
    const meta = isRenamed(rec) ? t("The same file was renamed to “{ours}” and “{theirs}”. Compare both saved versions before choosing a name.", { ours: label(rec.ours), theirs: label(rec.theirs) })
      : t("The link or submodule changed on both sides; this version stays.");
    return { meta, actions: [["keep", t("Got it"), ""]] };
  }
  return null;
}

function drawVersions(card, { kept, other, before, after }, { words, third, compact }) {
  const el = kit.el, [a, b] = diffSegments(kept, other), compare = el(card, "div", "orbit-sync-card-compare");
  for (const [label, segs, mine] of [[words.kept, a, !words.swap && !third], [words.other, b, Boolean(words.swap)]]) {
    const pane = el(compare, "section", `orbit-sync-pane${mine ? " is-mine" : ""}`);
    el(pane, "div", "orbit-sync-pane-label", label);
    const text = el(pane, "div", "orbit-sync-pane-text");
    if (before) el(text, "span", "orbit-sync-pane-context", `${before}\n`);
    if (!segs.some(x => x.text.trim())) el(text, "span", "orbit-sync-pane-empty", t("(removed in this version)"));
    else for (const x of segs) if (x.changed) el(text, "mark", "orbit-sync-diff", x.text); else text.appendChild(card.ownerDocument.createTextNode(x.text));
    if (after) el(text, "span", "orbit-sync-pane-context", `\n${after}`);
  }
  if (!compact || ![kept, other].some(v => v.length > LONG_TEXT || v.split("\n").length > LINES_COMPACT)) return;
  compare.classList.add("is-collapsed");
  const toggle = kit.button(card, {
    label: t("Show more"), variant: "quiet", size: "small",
    onClick: e => {
      e.stopPropagation();
      const open = !compare.classList.toggle("is-collapsed");
      toggle.firstElementChild.textContent = t(open ? "Show less" : "Show more");
      toggle.setAttribute("aria-expanded", String(open));
    },
  });
  toggle.classList.add("mod-flush", "orbit-sync-card-more");
  toggle.dataset.action = "show-more";
  toggle.setAttribute("aria-expanded", "false");
}

function renderConflictCard(container, rec, { compact = false, viewer = "", path = rec.path, refusal, titleOf, onResolve, onOpen, onOpenCopy, onDone } = {}) {
  const { chip, liveTime } = require("../../orbit-core/ui/controls"), el = kit.el;
  const card = el(container, "div", `orbit-sync-card${compact ? " is-compact" : ""}`);
  card.dataset.conflict = rec.id;
  const head = el(card, "div", "orbit-sync-card-head");
  el(head, "span", "orbit-sync-card-title", t("Sync conflict · “{note}”", { note: fileName(path).replace(/\.md$/i, "") }));
  chip(head, { text: t("Conflict"), tone: "red" });
  const view = perspective(rec, viewer), meta = el(card, "div", "orbit-ui-meta orbit-sync-card-meta"), metaText = el(meta, "span");
  const stamp = Number(rec.at);
  if (Number.isFinite(stamp) && stamp > 0) {
    const timeEl = el(meta, "time", "orbit-sync-card-time");
    timeEl.setAttribute("datetime", new Date(stamp).toISOString());
    queueMicrotask(() => { try { liveTime(timeEl, stamp); } catch {} });
  }
  const error = el(card, "p", "orbit-sync-card-error");
  error.setAttribute("role", "alert");
  const choices = [], busy = (ctl, task) => require("../../orbit-core/ui/loading").runBusy(ctl, task);
  let resolving = false;
  const act = (choice, ctl) => {
    if (resolving || ctl.disabled) return;
    resolving = true;
    error.textContent = "";
    const others = choices.filter(b => b !== ctl);
    for (const b of others) b.disabled = true;
    busy(ctl, () => onResolve?.(choice)).then(() => {
      card.classList.add("is-resolved");
      card.replaceChildren();
      el(card, "p", "orbit-ui-meta orbit-sync-card-done", t("Resolved"));
      onDone?.();
    }, f => {
      resolving = false;
      error.textContent = failureText(f);
      for (const b of others) b.disabled = false;
    });
  };
  const addBtn = (bar, action, label, variant, fn) => {
    const ctl = kit.button(bar, { label, variant, size: "small", onClick: e => { e.stopPropagation(); fn(ctl); } });
    ctl.dataset.action = action;
    return ctl;
  };
  const opener = (bar, action, label, variant, run) => addBtn(bar, action, label, variant, ctl => {
    busy(ctl, run).catch(f => { error.textContent = failureText(f); });
  });
  const addButtons = (bar, list) => list.forEach(([choice, label, variant]) => choices.push(addBtn(bar, choice, label, variant, ctl => act(choice, ctl))));
  const openBtn = bar => { if (onOpen) { el(bar, "span", "orbit-ui-spacer"); opener(bar, "open-note", t("Open the note"), "quiet", () => onOpen()); } };
  const finish = () => {
    card.appendChild(error);
    Promise.resolve(refusal?.()).then(text => {
      if (!text || resolving) return;
      for (const b of choices) b.disabled = true;
      el(card, "p", "orbit-sync-card-note", text);
    }, () => {});
    return card;
  };
  const special = fileWords(rec, view);
  if (special) {
    metaText.textContent = special.meta;
    const bar = el(card, "div", "orbit-sync-card-actions");
    addButtons(bar, special.actions);
    openBtn(bar);
    return finish();
  }
  const words = passageWords(view), labels = { keep: words.keep, theirs: words.use, both: t("Keep both") };
  let offered = ["keep", "theirs"], copy = false;
  if (rec.kind === "binary") {
    metaText.textContent = view.side === "self" ? t("You changed this file on two devices at the same time")
      : view.side === "third" ? t("@{a} and @{b} changed this file at the same time", { a: view.ours, b: view.theirs })
        : t("You and @{login} changed this file at the same time", { login: view.side === "theirs" ? view.ours : view.theirs });
    const compare = el(card, "div", "orbit-sync-card-compare");
    for (const [label, name] of [[words.kept, fileName(path)], [words.other, fileName(rec.copyPath)]]) {
      const pane = el(compare, "section", "orbit-sync-pane");
      el(pane, "div", "orbit-sync-pane-label", label);
      el(pane, "div", "orbit-sync-pane-text", name || t("(removed in this version)"));
    }
  } else {
    const told = require("./conflict-description").describeConflict(rec, { titleOf });
    metaText.textContent = words.meta;
    if (told.about) el(card, "div", "orbit-ui-meta orbit-sync-card-field", told.about);
    if (told.kept !== null && told.other !== null) drawVersions(card, told, { words, third: view.side === "third", compact });
    if (told.note) el(card, "p", "orbit-sync-card-note", told.note);
    if (told.effect) el(card, "div", "orbit-ui-meta orbit-sync-card-effect", told.effect);
    ({ choices: offered, copy } = told);
  }
  const first = words.swap && offered.includes("theirs") ? "theirs" : "keep", bar = el(card, "div", "orbit-sync-card-actions");
  addButtons(bar, [first, ...offered.filter(choice => choice !== first)].map(choice => [choice, labels[choice], choice === first ? "primary" : ""]));
  if (copy) opener(bar, "open-copy", t("Open full copy to compare"), "", () => (onOpenCopy ? onOpenCopy() : onOpen?.({ copy: true })));
  openBtn(bar);
  return finish();
}

module.exports = { ConflictStore, ConflictModal, renderConflictCard };
