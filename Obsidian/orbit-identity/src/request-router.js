"use strict";

const { TFile, parseYaml } = require("obsidian");
const { splitFrontmatter } = require("../../orbit-collab-core/markdown");
const { documentPolicy } = require("../../orbit-collab-core/document-metadata");
const { place, currentLayout } = require("../../orbit-collab-core/store-layout");
const { LATE_CATEGORIES } = require("../../orbit-collab-core/reminders");
const { sinkOf, diagnosticsFile } = require("../../orbit-core/runtime/diagnostics");
const { catalogOf } = require("../../orbit-collab-core/store-catalog");
const { t } = require("../../orbit-core/runtime/i18n");
const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const operations = () => require("./operations");

const UNKNOWN_OPERATION_CODE = "ORBIT_REQUEST_UNKNOWN_OPERATION";
const BOARD_LAYOUT_UNSUPPORTED_CODE = "ORBIT_BOARD_LAYOUT_UNSUPPORTED";

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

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

async function remindersStarted(plugin) {
  if (!plugin.reminderService.started && plugin.layoutStarted && plugin.remindersReady && !plugin.disposed) await plugin.remindersReady;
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

function commentsWith(commentsProvider, plugin, method) {
  const service = commentsProvider(plugin);
  if (typeof service[method] !== "function") throw codedError(t("Update Orbit Comments to use this request."), "ORBIT_COMMENTS_OUTDATED");
  return service;
}

const sameHeads = (left, right) => Array.isArray(left) && Array.isArray(right) && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

function lifecycleMonitor(plugin) {
  const monitor = plugin.referencesService?.()?.monitor?.() || null;
  if (!monitor) throw requestErrors().requestRefusal(t("The lifecycle service is not running on this device. Reload Orbit Identity."), "NOT_READY");
  return monitor;
}

async function dispatchRequest(plugin, request, { commentsProvider, liveComments, topicSpec }) {
  plugin.assertActive();
  if (!request || typeof request !== "object" || Array.isArray(request)) throw requestErrors().requestRefusal(t("Provide a JSON request object."), "INVALID_ARGUMENT");
  const { operation, ...args } = request;
  const unknown = operations().unknownFields(operation, request);
  if (unknown.length) {
    const accepted = operations().OPERATION_FIELDS[operation];
    throw requestErrors().requestRefusal(accepted.length ? t("{operation} does not take {fields}. It takes {accepted}.", { operation, fields: unknown.join(", "), accepted: accepted.join(", ") })
      : t("{operation} takes no parameters; remove {fields}.", { operation, fields: unknown.join(", ") }), "INVALID_ARGUMENT");
  }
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
    case "comment.threads": return commentsWith(commentsProvider, plugin, "threads").threads(args);
    case "comment.thread": return commentsWith(commentsProvider, plugin, "thread").thread(args.id);
    case "comment.select": return commentsWith(commentsProvider, plugin, "select").select(args);
    case "comment.post": return commentsWith(commentsProvider, plugin, "post").post(args);
    case "comment.reply": return commentsWith(commentsProvider, plugin, "reply").reply(args);
    case "comment.state": return commentsWith(commentsProvider, plugin, "setState").setState(args);
    case "reminders.list": {
      await remindersStarted(plugin);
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
      try { await plugin.thaw({ hidden: true }); } catch {}
      return plugin.journal.receiptList();
    case "journal.restore": return plugin.restore(args.receipt);
    case "journal.capacity": return plugin.journal.capacity();
    case "journal.held": return plugin.heldWithAuthors();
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
        if (typeof args[key] !== "string" || args[key].length > 200) throw requestErrors().requestRefusal(t("diagnostics.recent takes limit, level, plugin, event and since."), "INVALID_ARGUMENT");
        filter[key] = args[key];
      }
      if (args.limit !== undefined && !(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 500)) {
        throw requestErrors().requestRefusal(t("diagnostics.recent takes limit, level, plugin, event and since."), "INVALID_ARGUMENT");
      }
      return sinkOf(plugin.app).recent(args.limit ?? 100, filter);
    }
    case "diagnostics.stats": {
      const stats = sinkOf(plugin.app).stats(), month = new Date().toISOString().slice(0, 7);
      return { ...stats, file: stats.configured && plugin.diagnosticsKey ? `${place("diagnostics")}/${diagnosticsFile(month, plugin.getActor(), plugin.deviceId())}` : null };
    }
    case "diagnostics.flush": return { written: await sinkOf(plugin.app).flush() };
    case "store.catalog": return catalogOf(currentLayout());
    case "store.migrate": return plugin.migrateStore(args);
    case "reminders.ack":
      await remindersStarted(plugin);
      return plugin.reminderService.acknowledge(args.id);
    case "reminders.open": {
      await remindersStarted(plugin);
      const row = plugin.reminderService.list().find(item => item.id === args.id);
      if (!row) throw requestErrors().requestRefusal(t("Reminder changed or disappeared; refresh before opening it."), "NOT_FOUND");
      const comments = liveComments(plugin);
      if (row.commentId && comments) return comments.open(row.commentId);
      return plugin.reminderService.open(row);
    }
    case "workspace.query": return plugin.workspaceService.query(args);
    case "workspace.scan":
      await plugin.workspaceService.scan();
      plugin.quarantineIssue();
      return { items: plugin.workspaceService.size, diagnostics: plugin.workspaceService.diagnostics, quarantined: plugin.workspaceService.quarantined?.() || [], persistence: plugin.workspaceService.persistenceIssue || "" };
    case "workspace.canvas": return plugin.workspaceService.exportCanvas(args.ids, { title: args.title });
    case "document.create":
      await assertWriteAccess(plugin, "create", args.path, null);
      return plugin.workspaceService.createDocument(args.path, args.content || "", { authorship: args.authorship ?? "agent" });
    case "document.author": return plugin.extension.setAuthor(args.path, args.member);
    case "document.owner": return plugin.extension.setOwner(args.path, args.to);
    case "document.reviewers": return plugin.extension.setReviewers(args.path, args.set);
    case "document.authors": return plugin.extension.setAuthors(args.path, { add: args.add, remove: args.remove, set: args.set });
    case "document.normalize": return plugin.extension.normalizeDocument(args.path, { final: args.final === true });
    case "document.normalizeAll": return plugin.extension.normalizeAll({ dryRun: args.dryRun ?? true, final: args.final === true, folder: args.folder ?? "", limit: args.limit });
    case "maintenance.status": return require("./maintenance").status(plugin);
    case "maintenance.clean": return require("./maintenance").clean(plugin, { dryRun: args.dryRun ?? true, shared: args.shared ?? false });
    case "access.get": case "access.check": case "access.set": case "access.remove": return plugin.access.request(operation, args);
    case "board.layout.get":
      if (typeof plugin.workspaceService.boardLayout !== "function") throw codedError(t("Update Orbit Identity to save the whiteboard layout."), BOARD_LAYOUT_UNSUPPORTED_CODE);
      return plugin.workspaceService.boardLayout();
    case "board.layout.set":
      if (typeof plugin.workspaceService.setBoardLayout !== "function") throw codedError(t("Update Orbit Identity to save the whiteboard layout."), BOARD_LAYOUT_UNSUPPORTED_CODE);
      return plugin.workspaceService.setBoardLayout({ nodes: args.nodes });
    case "history.compact":
      if (!plugin.isAdmin(plugin.getActor())) throw requestErrors().requestRefusal(t("Only a maintainer can compact the task history."), "FORBIDDEN");
      if (typeof plugin.workspaceService.compactHistory !== "function") throw requestErrors().requestRefusal(t("History compaction is unavailable. Update the collaboration plugins together."), "PLUGIN_DISABLED");
      return plugin.workspaceService.compactHistory({ dryRun: args.dryRun ?? true });
    case "document.update":
      if (typeof plugin.workspaceService.updateDocument !== "function") throw requestErrors().requestRefusal(t("Document updates are unavailable. Update the collaboration plugins together."), "PLUGIN_DISABLED");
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
    case "task.update": {
      const task = plugin.api.get("task", args.id);
      if (!task) throw requestErrors().requestRefusal(t("Task no longer exists; update cannot create it."), "NOT_FOUND");
      await assertTaskWriteAccess(plugin, args.id);
      if (!Array.isArray(args.expectedHeads)) throw requestErrors().requestRefusal(t("Query the task, then provide expectedHeads for a guarded update."), "INVALID_ARGUMENT");
      if (!sameHeads(plugin.api.get("task", args.id)?.heads, args.expectedHeads)) throw requestErrors().requestRefusal(t("The task changed since you read it. Query it again and decide on the new state."), "CONFLICT");
      return plugin.api.mutate("task", args.id, args.patch, { expectedHeads: args.expectedHeads });
    }
    case "task.toggle": {
      await assertTaskWriteAccess(plugin, args.id);
      if (args.done !== undefined) {
        if (typeof args.done !== "boolean") throw requestErrors().requestRefusal(t("done is true or false: the state the task should have."), "INVALID_ARGUMENT");
        const task = plugin.api.get("task", args.id);
        if (!task) throw requestErrors().requestRefusal(t("Task no longer exists; update cannot create it."), "NOT_FOUND");
        if ((task.values?.status === "done") === args.done) return task;
      }
      return plugin.workspaceService.toggleTask(args.id, args.expectedHeads);
    }
    case "task.accept":
      await assertTaskWriteAccess(plugin, args.id);
      return plugin.workspaceService.promote(args.id, args.values);
    case "task.link": case "task.unlink":
      await assertTaskWriteAccess(plugin, args.id);
      return plugin.workspaceService.linkMention(args.id, args.taskId, args.expectedHeads, operation === "task.link");
    case "history.query": return plugin.workspaceService.history(args.id, args.limit || 50);
    case "lifecycle.impact": return plugin.referencesService().impact({ action: args.action ?? "archive", paths: args.paths, choices: args.choices ?? {} });
    case "lifecycle.scan": return plugin.referencesService().scan();
    case "lifecycle.collect": return plugin.referencesService().collect({ dryRun: args.dryRun ?? true });
    case "lifecycle.retry": return plugin.referencesService().retry(args.operationId);
    case "lifecycle.settle": return plugin.referencesService().settle({ choices: args.choices ?? {}, dryRun: args.dryRun ?? true, agent: args.agent ?? null });
    case "lifecycle.health": return lifecycleMonitor(plugin).health({ refresh: args.refresh ?? false });
    case "lifecycle.log": return lifecycleMonitor(plugin).log({ since: args.since ?? "", limit: args.limit ?? 100, device: args.device ?? "" });
    case "document.archive": return plugin.referencesService().apply({ action: "archive", paths: args.paths, choices: args.choices ?? {}, to: args.to ?? "", dryRun: args.dryRun ?? true, agent: args.agent ?? null });
    case "document.delete": return plugin.referencesService().apply({ action: "delete", paths: args.paths, choices: args.choices ?? {}, dryRun: args.dryRun ?? true, agent: args.agent ?? null });
    case "document.restore": return plugin.referencesService().restore({ path: args.path ?? "", operation: args.operationId ?? "", dryRun: args.dryRun ?? true });
    default: throw codedError(t("Unknown Identity request operation."), UNKNOWN_OPERATION_CODE);
  }
}

module.exports = { dispatchRequest };
