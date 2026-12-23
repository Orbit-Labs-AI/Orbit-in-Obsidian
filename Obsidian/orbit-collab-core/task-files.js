"use strict";

const { TFile, parseYaml } = require("obsidian");
const { scanMarkdown } = require("../orbit-core/collab/markdown");
const { assertCanEdit, canEdit } = require("../orbit-core/collab/permissions");
const {
  MANAGED_NOTICE, emptyRegion, insertBlocks, isLiveTaskPath, isRolledTaskPath, parsePersonalTasks, removeBlocks, rolledTaskPath, rolledTitle, sameTaskBlock,
  renumberTasks, staleParentLabel, updatePersonalTask,
} = require("../orbit-core/collab/personal-tasks");
const { pageProperties, serialize } = require("../orbit-core/collab/properties");
const { place } = require("../orbit-core/collab/store-layout");
const { digest } = require("../orbit-core/markdown/markdown");
const { todayIso } = require("../orbit-core/runtime/dates");
const { validLogin } = require("../orbit-core/runtime/login");
const { isIndexComplete, whenIndexComplete } = require("../orbit-core/runtime/metadata-index");
const { armTimer, clearTimers } = require("../orbit-core/runtime/timers");
const { withoutMark } = require("../orbit-core/storage/note-text");
const openEditor = require("../orbit-core/storage/open-editor");
const { atomicWriteFile } = require("../orbit-core/storage/vault-paths");
const { stable } = require("./history-record");
const { freeTaskId, madeTwice } = require("./mention-tasks");
const { whyNotSettled, withSyncHold } = require("./sync-hold");

const rewriteNote = (app, file, edit) => openEditor.rewriteNote(app, file, withoutMark(edit));
const fail = msg => { throw new Error(msg); };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const errName = e => e?.name || "Error";
const dirOf = p => p.slice(0, p.lastIndexOf("/") + 1);
const pushMap = (map, k, v) => { let a = map.get(k); if (!a) map.set(k, (a = [])); a.push(v); };
const isClosed = s => s === "done" || s === "canceled";
const toTime = v => { const at = Date.parse(v || ""); return Number.isFinite(at) ? at : 0; };
const DAY_MS = 86400000;

function buildChildMap(records, filter = null) {
  const map = new Map();
  for (const r of records) {
    const pid = r.values?.parentId;
    if (pid && (!filter || filter(pid))) pushMap(map, pid, r);
  }
  return map;
}

class TaskFiles {
  constructor(workspace) {
    Object.assign(this, { workspace, repairTimer: null, repairScheduledFor: null, parentTitles: null, tidying: null, tidyAfter: 0, rollTimes: null });
  }
  dispose() { clearTimers(this, "repairTimer"); }

  scheduleRepair(delay = 2500) { if (!this.workspace.disposed) armTimer(this, "repairTimer", delay, () => { void this.repairRelations().catch(() => {}); }); }
  maybeScheduleRepair(next, documents, failed, key) {
    const vals = [...next.values()];
    const pIds = [...new Set(vals.filter(r => r.source.personal && r.values.parentId).map(r => r.values.parentId))].sort();
    const titles = stable(pIds.map(id => [id, next.get(id)?.values.title ?? null]));
    const canAct = validLogin(this.workspace.actor);
    const ownLive = canAct ? [...documents.keys()].find(p => isLiveTaskPath(p) && documents.get(p)?.values.owner === this.workspace.actor && !failed.has(p)) : "";
    const needsOwn = canAct && vals.some(r => (
      r.source.personal && documents.get(r.source.path)?.values.owner === this.workspace.actor
      && canEdit(r, this.workspace.actor, { admin: false }) && this.needsRepair(r.values, r.source.text, r.source.path, next.get(r.values.parentId)?.values.title)
    ));
    const hasDup = [...failed.entries()].some(([p, prob]) => prob.stage === "duplicate-id" && isRolledTaskPath(p));
    const liveHeavy = Boolean(ownLive && ((documents.get(ownLive)?.file?.stat?.size || 0) > 262144 || vals.some(r => r.source.path === ownLive && isClosed(r.values.status))));
    const needsStartup = this.parentTitles === null && canAct && (needsOwn || hasDup || liveHeavy);
    if ((this.parentTitles !== null && titles !== this.parentTitles && canAct) || needsStartup || (needsOwn && this.repairScheduledFor !== key)) {
      this.repairScheduledFor = key;
      this.scheduleRepair(needsOwn && vals.some(r => r.source.personal && this.namesOwnPlace(r.values, r.source.text, r.source.path)) ? 0 : 2500);
    }
    this.parentTitles = titles;
    if (canAct && vals.some(r => r.source.personal && isRolledTaskPath(r.source.path) && !isClosed(r.values.status) && documents.get(r.source.path)?.values.owner === this.workspace.actor)) {
      this.scheduleRepair();
    }
  }
  namesOwnPlace({ links }, text, p) { return this.workspace.metaHints(text, p).some(({ path }) => this.workspace.plugin.places?.has(path) && !links?.includes(path)); }
  needsRepair(data, text, p, title) { return Boolean(this.workspace.staleRelations(data, { hints: this.workspace.metaHints(text, p) })) || staleParentLabel(text, title) || this.namesOwnPlace(data, text, p); }
  async repairRelations() {
    const actor = this.workspace.actor;
    if (this.workspace.disposed || !validLogin(actor)) return;
    await this.workspace.scan();
    return this.workspace.enqueue(async () => {
      try { this.workspace.assertActor(actor); } catch { return; }
      await this.workspace.readyAccess();
      if (this.workspace.diagnostics.length) return;
      if (!(await this.workspace.movesRead())) { this.repairScheduledFor = null; return; }
      const files = new Map(), title = id => this.workspace.records.get(id)?.values.title;
      for (const r of this.workspace.records.values()) {
        if (!r.source?.personal || this.workspace.documents.get(r.source.path)?.values.owner !== actor || !canEdit(r, actor, { admin: false })) continue;
        if (this.needsRepair(r.values, r.source.text, r.source.path, title(r.values.parentId))) pushMap(files, r.source.path, r.id);
      }
      let wrote = false;
      for (const [p, ids] of files) {
        const rec = this.workspace.records.get(ids[0]);
        try {
          const file = this.workspace.fileAt(p);
          this.workspace.assertSourceEditor(rec, file, actor);
          this.workspace.assertEditDoc(p, this.workspace.documents.get(p), actor);
          await this.workspace.queueEdit(p, () => rewriteNote(this.workspace.app, file, raw => {
            this.workspace.assertSourceEditor(rec, file, actor);
            if (digest(raw) !== rec.source.documentHash) fail("Member task note changed; the next run repairs it.");
            const liveDoc = this.workspace.documentSnapshot(p, raw);
            assertCanEdit(liveDoc, actor);
            this.workspace.assertEditDoc(p, liveDoc, actor);
            let next = raw;
            for (const id of ids) {
              const task = parsePersonalTasks(next)?.tasks.find(i => i.data.id === id);
              if (!task || !this.needsRepair(task.data, task.text, p, title(task.data.parentId))) continue;
              const patch = this.workspace.staleRelations(task.data, { hints: this.workspace.metaHints(task.text, p) }) || {};
              next = updatePersonalTask(next, id, patch, this.workspace.taskContext(p, { ...task.data, ...patch }));
            }
            this.workspace.prepareWritten(p, next);
            wrote ||= next !== raw;
            return next;
          }));
        } catch {}
      }
      if (wrote) await this.workspace.scan();
    }).then(() => this.tidyTaskFiles());
  }
  isFolderRolled(p, folder) { return isRolledTaskPath(p) && p.startsWith(folder) && !p.slice(folder.length).includes("/"); }
  quarantinedDuplicatePages(live) {
    const folder = dirOf(live);
    return [...this.workspace.quarantine.entries()].filter(([p, q]) => q.stage === "duplicate-id" && this.isFolderRolled(p, folder)).map(([p]) => p);
  }
  async healRolledDuplicates(actor, live) {
    const pages = this.quarantinedDuplicatePages(live);
    if (!pages.length) return 0;
    await this.workspace.readyAccess();
    const liveFile = this.workspace.fileAt(live);
    if (!(liveFile instanceof TFile) || !this.workspace.allowedSource(live)) return 0;
    const liveRec = [...this.workspace.records.values()].find(r => r.source.path === live);
    if (liveRec) this.workspace.assertSourceEditor(liveRec, liveFile, actor);
    const rawLive = await this.workspace.vault.read(liveFile), liveParsed = parsePersonalTasks(rawLive);
    if (!liveParsed || this.workspace.documentSnapshot(live, rawLive).values.owner !== actor) return 0;
    const liveTasks = new Map(liveParsed.tasks.map(task => [task.data.id, task]));
    let healed = 0;
    for (const page of pages) {
      try {
        const ids = await this.rewriteSetAside(actor, page, (rawPage, tasks) => {
          const dupIds = tasks.filter(t => liveTasks.has(t.data.id) && sameTaskBlock(liveTasks.get(t.data.id), t)).map(t => t.data.id);
          return dupIds.length ? { ids: dupIds, text: removeBlocks(rawPage, dupIds).raw } : null;
        });
        if (!ids) continue;
        await this.workspace.audit({ action: "tasks-deduplicated", actor, ids, path: page, live });
        healed += ids.length;
        await this.workspace.scan();
      } catch {}
    }
    return healed;
  }
  async rewriteSetAside(actor, page, edit) {
    const file = this.workspace.fileAt(page);
    if (!(file instanceof TFile) || !this.workspace.allowedSource(page)) return null;
    this.workspace.assertActor(actor);
    this.workspace.plugin.validateNotePath(page);
    const raw = await this.workspace.vault.read(file), snap = this.workspace.documentSnapshot(page, raw);
    if (snap.values.owner !== actor) return null;
    assertCanEdit(snap, actor);
    this.workspace.assertEditDoc(page, snap, actor);
    this.workspace.assertEditorClean(page, snap.source.editorHash || snap.source.documentHash);
    const parsed = parsePersonalTasks(raw), edited = parsed && edit(raw, parsed.tasks);
    if (!edited || Buffer.byteLength(edited.text, "utf8") > this.workspace.scope.maxFileBytes) return null;
    scanMarkdown(page, edited.text, parseYaml, this.workspace.members());
    await this.workspace.queueEdit(page, () => rewriteNote(this.workspace.app, file, cur => {
      this.workspace.assertActor(actor);
      this.workspace.assertEditDoc(page, this.workspace.documentSnapshot(page, cur), actor);
      if (digest(cur) !== digest(raw)) fail("The task note changed in the meantime, so nothing was written.");
      return edited.text;
    }));
    return edited.ids;
  }
  async keepBothTasks(page) {
    const { actor } = this.workspace;
    await this.workspace.scan();
    return this.workspace.enqueue(async () => {
      this.workspace.assertActor(actor);
      await this.workspace.readyAccess();
      const elsewhere = id => { const other = this.workspace.records.get(id); return other && other.source.path !== page ? other : null; };
      const twice = ({ data }) => { const other = elsewhere(data.id); return Boolean(other) && madeTwice(data, other.values); };
      const ids = await this.rewriteSetAside(actor, page, (raw, tasks) => {
        const used = new Set(tasks.map(({ data }) => data.id)), renamed = new Map();
        for (const { data } of tasks.filter(twice)) {
          const id = freeTaskId(data.id, actor, next => used.has(next) || Boolean(elsewhere(next)));
          used.add(id);
          renamed.set(data.id, id);
        }
        return renamed.size ? { ids: [...renamed.values()], text: renumberTasks(raw, renamed, data => (renamed.has(data.parentId) ? { path: page } : this.workspace.taskContext(page, data))) } : null;
      });
      if (!ids) fail("Only the owner of this note can do this, and only while two tasks share an ID.");
      await this.workspace.audit({ action: "tasks-separated", actor, ids, path: page });
      await this.workspace.scan();
    });
  }
  async tidyTaskFiles({ now = Date.now() } = {}) {
    if (this.tidying) return this.tidying;
    this.tidying = (async () => {
      const actor = this.workspace.actor;
      if (this.workspace.disposed || !validLogin(actor) || this.workspace.diagnostics.length || Date.now() < this.tidyAfter) return null;
      const span = this.workspace.plugin.logger?.span?.("tasks.rollover"), result = { returned: 0, rolled: 0, pages: [], failed: 0, skipped: "" };
      let deduplicated = 0;
      try {
        const live = this.ownTaskFile(actor);
        if (!live) { result.skipped = "no-task-file"; return result; }
        const back = this.returnPlan(actor, live), dupPages = this.quarantinedDuplicatePages(live);
        const due = !back.size ? await this.rollDue(actor, live, now) : false;
        if (!back.size && !due && !dupPages.length) { result.skipped = "nothing-due"; return result; }
        if (!back.size && !dupPages.length) {
          const p = await this.rollPlan(actor, live, now);
          if (!p) { result.skipped = "links-unread"; return result; }
          if (!p.size) {
            await this.markRolled(actor, now);
            result.skipped = "nothing-eligible";
            return result;
          }
        }
        const unsettled = await whyNotSettled(this.workspace.app);
        if (unsettled) { result.skipped = unsettled; this.tidyAfter = Date.now() + 600000; return result; }
        await withSyncHold(this.workspace.app, { reason: "moving finished tasks" }, async () => {
          await this.workspace.scan();
          await this.workspace.enqueue(async () => {
            this.workspace.assertActor(actor);
            if (this.workspace.diagnostics.length) fail("Resolve workspace diagnostics before moving tasks.");
            deduplicated += await this.healRolledDuplicates(actor, live);
            const move = async (from, to, ids, action) => {
              try { await this.moveTaskBlocks(actor, from, to, ids, action); await this.workspace.scan(); return true; }
              catch (e) { result.failed++; this.workspace.warn("tasks.rollover-failed", { path: to, error: errName(e) }); await this.workspace.scan(); return false; }
            };
            for (const [page, ids] of this.returnPlan(actor, live)) if (await move(page, live, ids, "tasks-returned")) result.returned += ids.length;
            if (!await this.rollDue(actor, live, now)) return;
            const p = await this.rollPlan(actor, live, now);
            if (!p) { result.skipped = "links-unread"; return; }
            await this.markRolled(actor, now);
            for (const [page, ids] of p) if (await move(live, page, ids, "tasks-rolled")) { result.rolled += ids.length; result.pages.push(page); }
          });
          if (result.failed) this.tidyAfter = Date.now() + 600000;
          await this.workspace.scan();
        });
        return result;
      } catch (e) {
        result.skipped = e?.beforeWork ? "sync-busy" : "failed";
        this.tidyAfter = Date.now() + 600000;
        if (!e?.beforeWork) this.workspace.warn("tasks.rollover-failed", { error: errName(e) });
        return result;
      } finally {
        span?.end({ returned: result.returned, rolled: result.rolled, deduplicated, pages: result.pages.length, failed: result.failed, skipped: result.skipped });
      }
    })().finally(() => { this.tidying = null; });
    return this.tidying;
  }
  ownTaskFile(actor) {
    const paths = [...this.workspace.documents].filter(([p, doc]) => isLiveTaskPath(p) && doc.values.owner === actor && !this.workspace.quarantine.has(p)).map(([p]) => p);
    return paths.length === 1 ? paths[0] : "";
  }
  returnPlan(actor, live) {
    const folder = dirOf(live), p = new Map();
    const rolled = [...this.workspace.records.values()].filter(r => {
      const rp = r.source?.path;
      return Boolean(r.source?.personal && this.isFolderRolled(rp, folder) && this.workspace.documents.get(rp)?.values.owner === actor && !this.workspace.quarantine.has(rp));
    });
    if (!rolled.length) return p;
    const byId = new Map(rolled.map(r => [r.id, r])), children = buildChildMap(rolled, pid => byId.has(pid));
    const roots = new Set(), added = new Set();
    for (const r of rolled) {
      if (isClosed(r.values.status)) continue;
      let root = r;
      const seen = new Set([root.id]);
      while (root.values.parentId && byId.has(root.values.parentId) && !seen.has(root.values.parentId)) {
        seen.add(root.values.parentId);
        root = byId.get(root.values.parentId);
      }
      roots.add(root.id);
    }
    for (const rootId of roots) {
      const stack = [byId.get(rootId)];
      while (stack.length) {
        const cur = stack.pop();
        if (!cur || added.has(cur.id)) continue;
        added.add(cur.id);
        pushMap(p, cur.source.path, cur.id);
        for (const child of [...(children.get(cur.id) || [])].reverse()) stack.push(child);
      }
    }
    return p;
  }
  async changeTimes(records) {
    let touched = new Map();
    try { touched = await this.workspace.historyStore.touched(records.map(r => r.id)); } catch { touched = new Map(); }
    return new Map(records.map(r => {
      const rank = Number(r.values.rank), ranked = Number.isFinite(rank) && Math.abs(rank) >= 1e11 ? Math.abs(rank) : 0;
      return [r.id, Math.max(toTime(r.values.updatedAt), toTime(r.values.createdAt), ranked, toTime(touched.get(r.id)))];
    }));
  }
  async rollDue(actor, live, now) {
    if (now - (await this.rolledAt(actor)) < DAY_MS) return false;
    if ((this.workspace.fileAt(live)?.stat?.size || 0) > 262144) return true;
    const closed = [...this.workspace.records.values()].filter(r => r.source.path === live && r.source.personal && isClosed(r.values.status));
    if (!closed.length) return false;
    const times = await this.changeTimes(closed);
    return closed.some(r => times.get(r.id) > 0 && times.get(r.id) < now - 90 * DAY_MS);
  }
  async rolledAt(actor) {
    if (!this.rollTimes) {
      this.rollTimes = {};
      try {
        const p = this.workspace.localFile("rollover.json");
        if (await this.workspace.adapter.exists(p)) {
          const s = JSON.parse(await this.workspace.adapter.read(p));
          if (s?.schema === 1 && s.last && typeof s.last === "object") this.rollTimes = s.last;
        }
      } catch { this.rollTimes = {}; }
    }
    return Number(this.rollTimes[actor]) || 0;
  }
  async markRolled(actor, now) {
    await this.rolledAt(actor);
    this.rollTimes[actor] = now;
    try {
      await atomicWriteFile(this.workspace.adapter, this.workspace.localFile("rollover.json"), `${JSON.stringify({ schema: 1, last: this.rollTimes })}\n`, {
        allowHiddenRoots: this.workspace.localHiddenRoots(),
      });
    } catch {}
  }
  async linkedBlocks(path) {
    const cache = this.workspace.app.metadataCache, resolved = cache?.resolvedLinks, adapter = this.workspace.adapter;
    if (!resolved || typeof resolved !== "object") return null;
    const linked = new Set();
    try {
      const folder = place("canvases");
      for (const f of await adapter.exists(folder) ? (await adapter.list(folder)).files.filter(n => /\.canvas$/i.test(n)) : []) {
        const nodes = JSON.parse(await adapter.read(f))?.nodes;
        for (const node of Array.isArray(nodes) ? nodes : []) {
          const b = /^#\^(orbit-[0-9a-f-]{36})$/.exec(String(node?.subpath || ""));
          if (node?.type === "file" && node.file === path && b) linked.add(b[1]);
        }
      }
    } catch { return null; }
    if (!isIndexComplete(this.workspace.app)) { whenIndexComplete(this.workspace.app, () => this.scheduleRepair()); return null; }
    for (const [source, targets] of Object.entries(resolved)) {
      if (source === path || !/\.md$/i.test(source) || !targets || !has(targets, path)) continue;
      let refs = null;
      try { refs = typeof cache.getCache === "function" ? cache.getCache(source) : cache.getFileCache?.(this.workspace.fileAt(source)); } catch { refs = null; }
      if (!refs) return null;
      for (const ref of [...(refs.links || []), ...(refs.embeds || []), ...(refs.frontmatterLinks || [])]) {
        const b = /#\^(orbit-[0-9a-f-]{36})\s*$/.exec(String(ref?.link || ""));
        if (b) linked.add(b[1]);
      }
    }
    return linked;
  }
  async rollPlan(actor, live, now) {
    const p = new Map(), linked = await this.linkedBlocks(live);
    if (!linked) return null;
    const all = [...this.workspace.records.values()], own = all.filter(r => r.source.path === live && r.source.personal);
    const times = await this.changeTimes(own), children = buildChildMap(all), byId = new Map(all.map(r => [r.id, r]));
    const settled = r => r.source.path === live && r.source.personal === true && isClosed(r.values.status)
      && times.get(r.id) > 0 && times.get(r.id) < now - 30 * DAY_MS && !linked.has(r.source.blockId) && canEdit(r, actor, { admin: false });
    const whole = new Map(), visiting = new Set();
    const movable = r => {
      if (whole.has(r.id)) return whole.get(r.id);
      if (visiting.has(r.id)) return false;
      visiting.add(r.id);
      const res = settled(r) && (children.get(r.id) || []).every(movable);
      visiting.delete(r.id);
      whole.set(r.id, res);
      return res;
    };
    const moving = new Set(own.filter(movable).map(r => r.id));
    for (let again = true; again;) {
      again = false;
      for (const r of all) if (!moving.has(r.id)) {
        for (const id of Array.isArray(r.values?.blockedBy) ? r.values.blockedBy : []) {
          for (let up = byId.get(id); up && moving.has(up.id); up = byId.get(up.values.parentId)) { moving.delete(up.id); again = true; }
        }
      }
    }
    for (const root of own.filter(r => moving.has(r.id) && !moving.has(r.values.parentId))) {
      const ids = [], stack = [root];
      let newest = 0;
      while (stack.length) {
        const r = stack.pop();
        ids.push(r.id);
        newest = Math.max(newest, times.get(r.id));
        stack.push(...(children.get(r.id) || []).filter(c => moving.has(c.id)).reverse());
      }
      const page = rolledTaskPath(live, newest);
      if (!p.has(page)) p.set(page, []);
      p.get(page).push(...ids);
    }
    return p;
  }
  rolledDocument(member, p, eol) {
    return `${serialize({ added: todayIso(), updated: todayIso(), ...pageProperties(member) })}\n${MANAGED_NOTICE}\n\n# ${rolledTitle(p)}\n\n${emptyRegion("\n")}`.replace(/\r?\n/g, eol);
  }
  async moveTaskBlocks(actor, from, to, ids, action) {
    this.workspace.assertActor(actor);
    await this.workspace.readyAccess();
    if (!ids.length) return;
    const fromFile = this.workspace.fileAt(from), toFile = this.workspace.fileAt(to), first = this.workspace.records.get(ids[0]), members = this.workspace.members();
    if (!first || ids.some(id => this.workspace.records.get(id)?.source.path !== from)) fail("A task to move is no longer in its note.");
    this.workspace.assertSourceEditor(first, fromFile, actor);
    if (toFile && !(toFile instanceof TFile)) fail("The member task path is not a Markdown file.");
    if (!toFile && !isRolledTaskPath(to)) fail("The member task note is missing.");
    this.workspace.admitTaskPage(to);
    this.workspace.assertEditDoc(from, this.workspace.documents.get(from), actor);
    this.workspace.assertAccess(toFile ? "edit" : "create", to, { ...(toFile ? { doc: this.workspace.accessDoc(this.workspace.documents.get(to)) } : {}), actor });
    await this.workspace.queueEdits([from, to], async () => {
      const rawFrom = await this.workspace.vault.read(fromFile), rawTo = toFile ? await this.workspace.vault.read(toFile) : null;
      if (digest(rawFrom) !== this.workspace.files.get(from) || (toFile && digest(rawTo) !== this.workspace.files.get(to))) fail("A member task note changed; the next run moves the tasks.");
      const fromDoc = this.workspace.documentSnapshot(from, rawFrom), toDoc = toFile ? this.workspace.documentSnapshot(to, rawTo) : null;
      assertCanEdit(fromDoc, actor);
      this.workspace.assertEditDoc(from, fromDoc, actor);
      if (toFile) { this.workspace.assertSourceEditor(toDoc, toFile, actor); assertCanEdit(toDoc, actor); this.workspace.assertEditDoc(to, toDoc, actor); }
      else this.workspace.assertAccess("create", to, { actor });
      const base = rawTo ?? this.rolledDocument(fromDoc.values.owner || actor, to, rawFrom.includes("\r\n") ? "\r\n" : "\n");
      const there = new Map((parsePersonalTasks(base)?.tasks || []).map(t => [t.data.id, t])), taken = removeBlocks(rawFrom, ids);
      for (const b of taken.blocks) if (there.has(b.data.id) && !sameTaskBlock(there.get(b.data.id), b)) {
        fail("A task is in both member task notes with different data; both are kept for review.");
      }
      const fresh = taken.blocks.filter(b => !there.has(b.data.id)), moved = new Set(ids), title = id => this.workspace.records.get(id)?.values.title;
      const ctx = (p, data, inside) => ({
        path: p,
        parent: !data.parentId ? null
          : inside(data.parentId) ? { title: title(data.parentId), path: p, blockId: `orbit-${data.parentId}` }
            : moved.has(data.parentId) ? { title: title(data.parentId), path: to, blockId: `orbit-${data.parentId}` }
              : this.workspace.parentLink(data.parentId) || null,
      });
      let nextTo = insertBlocks(base, fresh);
      for (const b of fresh) nextTo = updatePersonalTask(nextTo, b.data.id, {}, ctx(to, b.data, id => moved.has(id) || there.has(id)));
      let nextFrom = taken.raw;
      for (const t of parsePersonalTasks(nextFrom)?.tasks || []) if (moved.has(t.data.parentId)) nextFrom = updatePersonalTask(nextFrom, t.data.id, {}, ctx(from, t.data, () => false));
      for (const [p, text] of [[to, nextTo], [from, nextFrom]]) this.workspace.prepareWritten(p, text, members, "Member task note exceeds 1 MiB; no text was written.");
      const check = () => { this.workspace.assertActor(actor); if (!this.workspace.allowedSource(to) || !this.workspace.allowedSource(from)) fail("The member task note left the allowed scope."); };
      check();
      let created = null;
      if (toFile) {
        await rewriteNote(this.workspace.app, toFile, cur => { check(); if (digest(cur) !== digest(rawTo)) fail("A member task note changed; the next run moves the tasks."); return nextTo; });
      } else {
        if (this.workspace.fileAt(to)) fail("Member task note appeared; retry without replacing it.");
        created = await this.workspace.vault.create(to, nextTo);
      }
      try {
        await rewriteNote(this.workspace.app, fromFile, cur => {
          this.workspace.assertSourceEditor(first, fromFile, actor);
          check();
          if (digest(cur) !== digest(rawFrom)) fail("A member task note changed; the next run moves the tasks.");
          return nextFrom;
        });
      } catch (err) {
        try {
          const f = created || toFile;
          if (digest(await this.workspace.vault.read(f)) === digest(nextTo)) {
            if (created) { if (typeof this.workspace.vault.delete === "function") await this.workspace.vault.delete(f); else await this.workspace.adapter.remove(to); }
            else await rewriteNote(this.workspace.app, f, cur => (digest(cur) === digest(nextTo) ? rawTo : cur));
          }
        } catch (undo) { this.workspace.warn("tasks.rollover-undo-failed", { path: to, error: errName(undo) }); }
        throw err;
      }
    });
    this.workspace.explain(ids);
    await this.workspace.audit({ action, actor, ids, path: from, to });
  }
}

module.exports = { TaskFiles };
