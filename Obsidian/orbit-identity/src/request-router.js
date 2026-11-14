"use strict";
// JSON request dispatcher backing `api.request()`, enforcing access.json & document rules on all write operations.

const { TFile, parseYaml } = require("obsidian");
const { splitFrontmatter } = require("../../orbit-collab-core/markdown");
const { documentPolicy } = require("../../orbit-collab-core/document-metadata");
const { place, currentLayout } = require("../../orbit-collab-core/store-layout");
const { LATE_CATEGORIES } = require("../../orbit-collab-core/reminders");
const { sinkOf, diagnosticsFile } = require("../../orbit-collab-core/diagnostics");
const { catalogOf } = require("../../orbit-collab-core/store-catalog");
const { t } = require("../../orbit-core/runtime/i18n");
const maintenance = require("./maintenance");

async function docForPath(app, path) {
  if (typeof path !== "string" || !path) return null;
  const file = app.vault.getAbstractFileByPath?.(path);
  let fm = file ? app.metadataCache?.getFileCache?.(file)?.frontmatter : null;
  if (!fm && file && ((typeof TFile === "function" && file instanceof TFile) || file.extension === "md") && typeof app.vault.read === "function") {
    try { fm = splitFrontmatter(await app.vault.read(file), parseYaml).properties; } catch { fm = null; }
  }
  if (!fm) return null;
  const policy = documentPolicy(fm, "team");
  return { ...policy.values, assignees: policy.assignees };
}

async function assertWriteAccess(plugin, action, path, doc = undefined) {
  if (!plugin.access) return;
  await plugin.access.ready?.();
  plugin.access.assert(action, path, doc === undefined ? {} : { doc });
}

async function assertTaskWriteAccess(plugin, id) {
  const task = plugin.api?.get?.("task", id);
  if (task?.source?.path) {
    await assertWriteAccess(plugin, "edit", task.source.path, await docForPath(plugin.app, task.source.path));
  }
  return task;
}

/** Route an agent or bridge request to the owning Identity service with access enforcement. */
async function dispatchRequest(plugin, request, { commentsProvider, liveComments, topicSpec }) {
  plugin.assertActive();
  if (!request || typeof request !== "object") throw new Error(t("Provide a JSON request object."));
  const { operation, ...args } = request;
  switch (operation) {
    case "identity.get": return { actor: plugin.getActor(), members: plugin.getMembers() };
    case "comment.query": return commentsProvider(plugin).query(args);
    case "comment.capture": return commentsProvider(plugin).capture(args);
    case "comment.add": return commentsProvider(plugin).add(args);
    case "comment.edit": return commentsProvider(plugin).edit(args.id, args.patch, args);
    case "comment.resolve": return commentsProvider(plugin).resolve(args.id, args.resolved, args);
    case "comment.reattach": return commentsProvider(plugin).reattach(args.id, args.anchor, args);
    case "comment.open": return commentsProvider(plugin).open(args.id, args);
    case "comment.react": return commentsProvider(plugin).react(args.id, args.value, args);
    case "comment.reactions": return commentsProvider(plugin).reactions(args.id);
    case "reminders.list": {
      if (!plugin.reminderService.started && plugin.remindersReady && !plugin.disposed) await plugin.remindersReady;
      const accept = new Set(Array.isArray(args.accept) ? args.accept.filter(item => typeof item === "string") : []);
      const rows = plugin.reminderService.list();
      plugin.reminderService.keepAlive?.(rows);
      return rows.filter(row => !LATE_CATEGORIES.includes(row.category) || accept.has(row.category));
    }
    case "review.list": return plugin.reviewService.list();
    case "review.timeline": return plugin.reviewService.timeline(args.path);
    case "review.revised":
      await plugin.access?.ready?.();
      return plugin.reviewService.transition(args.path, "revised", { expected: "changes-requested" });
    case "review.request":
      await plugin.access?.ready?.();
      return plugin.reviewService.request(args.path);
    case "journal.receipts":
      try { await plugin.thaw({ hidden: true }); } catch { /* Restoring reports the unreadable pack. */ }
      return plugin.journal.receiptList();
    case "journal.restore": return plugin.restore(args.receipt);
    case "journal.capacity": return plugin.journal.capacity();
    case "journal.cold": return plugin.journal.coldTopics(topicSpec(args));
    case "journal.thaw": return plugin.thaw(topicSpec(args));
    case "journal.compact": return plugin.compact();
    case "team.get":
      await plugin.readTeam();
      await plugin.readDevices();
      return { ...plugin.team(), problem: plugin.teamState.problem, readiness: plugin.readiness(), admins: plugin.admins(), adminReadiness: plugin.adminReadiness() };
    case "team.set": return plugin.setTeam(args);
    case "store.status": return plugin.storeStatus();
    case "diagnostics.recent": {
      const filter = {};
      for (const key of ["level", "plugin", "event", "since"]) if (args[key] !== undefined) {
        if (typeof args[key] !== "string" || args[key].length > 200) throw new Error(t("diagnostics.recent takes limit, level, plugin, event and since."));
        filter[key] = args[key];
      }
      if (args.limit !== undefined && !(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 500)) {
        throw new Error(t("diagnostics.recent takes limit, level, plugin, event and since."));
      }
      return sinkOf(plugin.app).recent(args.limit ?? 100, filter);
    }
    case "diagnostics.stats": {
      const stats = sinkOf(plugin.app).stats(), month = new Date().toISOString().slice(0, 7);
      return { ...stats, file: stats.configured && plugin.diagnosticsKey ? `${place("diagnostics")}/${diagnosticsFile(month, plugin.getActor(), plugin.deviceId()).slice("diagnostics/".length)}` : null };
    }
    case "diagnostics.flush": return { written: await sinkOf(plugin.app).flush() };
    case "store.catalog": return catalogOf(currentLayout());
    case "store.migrate": return plugin.migrateStore(args);
    case "reminders.ack":
      if (!plugin.reminderService.started && plugin.remindersReady && !plugin.disposed) await plugin.remindersReady;
      return plugin.reminderService.acknowledge(args.id);
    case "reminders.open": {
      if (!plugin.reminderService.started && plugin.remindersReady && !plugin.disposed) await plugin.remindersReady;
      const row = plugin.reminderService.list().find(item => item.id === args.id);
      if (!row) throw new Error("Reminder changed or disappeared; refresh before opening it.");
      const comments = liveComments(plugin);
      if (row.commentId && comments) return comments.open(row.commentId);
      return plugin.reminderService.open(row);
    }
    case "workspace.query": return plugin.workspaceService.query(args);
    case "workspace.scan":
      await plugin.workspaceService.scan();
      plugin.quarantineIssue();
      return { items: plugin.workspaceService.list().length, diagnostics: plugin.workspaceService.diagnostics, quarantined: plugin.workspaceService.quarantined?.() || [] };
    case "workspace.canvas": return plugin.workspaceService.exportCanvas(args.ids, { title: args.title });
    case "document.create":
      await assertWriteAccess(plugin, "create", args.path, null);
      return plugin.workspaceService.createDocument(args.path, args.content || "");
    case "document.author": return plugin.extension.setAuthor(args.path, args.member);
    case "document.authors": return plugin.extension.setAuthors(args.path, { add: args.add, remove: args.remove, set: args.set });
    case "document.normalize": return plugin.extension.normalizeDocument(args.path);
    case "document.normalizeAll": return plugin.extension.normalizeAll({ dryRun: args.dryRun ?? true, folder: args.folder ?? "", limit: args.limit });
    case "maintenance.status": return maintenance.status(plugin);
    case "maintenance.clean": return maintenance.clean(plugin, { dryRun: args.dryRun ?? true, shared: args.shared ?? false });
    case "access.get": case "access.check": case "access.set": case "access.remove": return plugin.access.request(operation, args);
    case "board.layout.get":
      if (typeof plugin.workspaceService.boardLayout !== "function") throw new Error(t("Update Orbit Identity to save the whiteboard layout."));
      return plugin.workspaceService.boardLayout();
    case "board.layout.set":
      if (typeof plugin.workspaceService.setBoardLayout !== "function") throw new Error(t("Update Orbit Identity to save the whiteboard layout."));
      return plugin.workspaceService.setBoardLayout({ nodes: args.nodes });
    case "history.compact":
      if (!plugin.isAdmin(plugin.getActor())) throw new Error(t("Only a maintainer can compact the task history."));
      if (typeof plugin.workspaceService.compactHistory !== "function") throw new Error(t("History compaction is unavailable. Update the collaboration plugins together."));
      return plugin.workspaceService.compactHistory({ dryRun: args.dryRun ?? true });
    case "document.update":
      if (typeof plugin.workspaceService.updateDocument !== "function") throw new Error(t("Document updates are unavailable. Update the collaboration plugins together."));
      await assertWriteAccess(plugin, "edit", args.path, await docForPath(plugin.app, args.path));
      return plugin.workspaceService.updateDocument(args.path, args.patch, args.expectedHash);
    case "task.create": {
      if (typeof args?.values?.path === "string" && args.values.path) {
        await assertWriteAccess(plugin, "create", args.values.path, null);
      } else {
        const taskFile = plugin.memberTaskFile?.(plugin.getActor());
        if (taskFile?.path) await assertWriteAccess(plugin, "edit", taskFile.path, await docForPath(plugin.app, taskFile.path));
      }
      return plugin.workspaceService.createTask(args.values);
    }
    case "task.update":
      if (!plugin.api.get("task", args.id)) throw new Error(t("Task no longer exists; update cannot create it."));
      await assertTaskWriteAccess(plugin, args.id);
      if (!Array.isArray(args.expectedHeads)) throw new Error(t("Query the task, then provide expectedHeads for a guarded update."));
      return plugin.api.mutate("task", args.id, args.patch, { expectedHeads: args.expectedHeads });
    case "task.toggle":
      await assertTaskWriteAccess(plugin, args.id);
      return plugin.workspaceService.toggleTask(args.id, args.expectedHeads);
    case "task.accept":
      await assertTaskWriteAccess(plugin, args.id);
      return plugin.workspaceService.promote(args.id, args.values);
    case "task.link": case "task.unlink":
      await assertTaskWriteAccess(plugin, args.id);
      return plugin.workspaceService.linkMention(args.id, args.taskId, args.expectedHeads, operation === "task.link");
    case "history.query": return plugin.workspaceService.history(args.id, args.limit || 50);
    default: throw new Error(t("Unknown Identity request operation."));
  }
}

module.exports = { dispatchRequest };
