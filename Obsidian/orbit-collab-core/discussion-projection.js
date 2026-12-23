"use strict";

const { TFile } = require("obsidian");
const { assertCanEdit, canEdit } = require("../orbit-core/collab/permissions");
const { syncComments } = require("../orbit-core/collab/personal-tasks");
const { digest } = require("../orbit-core/markdown/markdown");
const { withoutMark } = require("../orbit-core/storage/note-text");
const openEditor = require("../orbit-core/storage/open-editor");

const rewriteNote = (app, file, edit) => openEditor.rewriteNote(app, file, withoutMark(edit));
const fail = msg => { throw new Error(msg); };
const pushMap = (map, k, v) => { let a = map.get(k); if (!a) map.set(k, (a = [])); a.push(v); };

class DiscussionProjection {
  constructor(workspace) {
    Object.assign(this, { workspace, syncingDiscussions: null, discussionGate: null, discussionSignature: null, projectedComments: new Map() });
  }
  again() { this.discussionSignature = null; }

  async syncDiscussionProjections() {
    if (this.syncingDiscussions) return this.syncingDiscussions;
    let jRev;
    try { jRev = this.workspace.journal.revision?.(); } catch { jRev = undefined; }
    const gate = jRev === undefined ? null : `${this.workspace.actor}\0${jRev}\0${this.workspace.recordsRevision}`;
    if (gate !== null && gate === this.discussionGate && typeof this.discussionSignature === "string") return;
    const textDigest = r => r.source.hash || digest(r.source.text);
    this.syncingDiscussions = (async () => {
      const actor = this.workspace.actor, byTask = new Map();
      for (const r of this.workspace.journal.list("comment")) if (r.values.taskId) pushMap(byTask, r.values.taskId, [r.id, r.heads]);
      const notes = [...this.workspace.records.values()].filter(r => r.source?.personal).map(r => [r.id, textDigest(r)]);
      const sig = JSON.stringify([actor, [...byTask], notes]);
      if (sig === this.discussionSignature) { this.discussionGate = gate; return; }
      let complete = true;
      for (const [id, heads] of byTask) {
        const task = this.workspace.records.get(id);
        if (!task?.source.personal || !canEdit(task, actor, { admin: false })) continue;
        if (this.projectedComments.get(id) === JSON.stringify([actor, heads, textDigest(task)])) continue;
        try {
          const after = await this.syncTaskComments(id);
          this.projectedComments.set(id, JSON.stringify([actor, heads, after?.source?.text ? textDigest(after) : ""]));
        } catch { complete = false; }
      }
      if (complete) { this.discussionSignature = sig; this.discussionGate = gate; }
    })().finally(() => { this.syncingDiscussions = null; });
    return this.syncingDiscussions;
  }
  syncTaskComments(taskId) {
    const actor = this.workspace.actor;
    return this.workspace.enqueue(async () => {
      await this.workspace.readyAccess();
      await this.workspace.indexReady();
      for (let attempt = 0; ; attempt++) {
        this.workspace.assertActor(actor);
        const rec = this.workspace.get(taskId) || this.workspace.journal.get("task", taskId) || fail("Task is no longer indexed.");
        if (!rec.source?.personal) return rec;
        if (this.workspace.diagnostics.length) fail("Resolve workspace diagnostics before projecting comments.");
        const file = this.workspace.fileAt(rec.source.path);
        if (!attempt && file instanceof TFile && this.workspace.allowedSource(file.path) && digest(await this.workspace.vault.read(file)) !== rec.source.documentHash) { await this.workspace.scan(); continue; }
        this.workspace.assertSourceEditor(rec, file, actor);
        assertCanEdit(rec, actor);
        this.workspace.assertEditDoc(file.path, this.workspace.documents.get(file.path), actor);
        const changed = await this.workspace.queueEdit(file.path, async () => {
          const raw = await this.workspace.vault.read(file);
          if (digest(raw) !== rec.source.documentHash) fail("Task document changed; refresh before projecting comments.");
          if (syncComments(raw, taskId, this.workspace.journal.list("comment")) === raw) return false;
          await rewriteNote(this.workspace.app, file, cur => {
            this.workspace.assertSourceEditor(rec, file, actor);
            if (digest(cur) !== rec.source.documentHash) fail("Task document changed; refresh before projecting comments.");
            const liveDoc = this.workspace.documentSnapshot(file.path, cur), members = this.workspace.members();
            this.workspace.assertEditDoc(file.path, liveDoc, actor);
            assertCanEdit(this.workspace.parsedRecords(file.path, cur, undefined, members).find(i => i.id === taskId), actor);
            assertCanEdit(liveDoc, actor);
            return this.workspace.prepareWritten(file.path, syncComments(cur, taskId, this.workspace.journal.list("comment")), members);
          });
          return true;
        });
        if (!changed) return rec;
        await this.workspace.scan();
        return this.workspace.get(taskId);
      }
    });
  }
}

module.exports = { DiscussionProjection };
