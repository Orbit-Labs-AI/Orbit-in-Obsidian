"use strict";

const { TFile, parseYaml } = require("obsidian");
const { splitFrontmatter } = require("../../orbit-collab-core/markdown");
const { documentPolicy } = require("../../orbit-collab-core/document-metadata");
const { place, currentLayout } = require("../../orbit-collab-core/store-layout");
const { LATE_CATEGORIES } = require("../../orbit-collab-core/reminders");
const { sinkOf, diagnosticsFile } = require("../../orbit-core/runtime/diagnostics");
const { catalogOf } = require("../../orbit-collab-core/store-catalog");
const { t } = require("../../orbit-core/runtime/i18n");

const refuse = (msg, code) => require("../../orbit-core/runtime/request-errors").requestRefusal(msg, code);
const ops = () => require("./operations");
const coded = (message, code) => Object.assign(new Error(message), { code });
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

async function docForPath(app, p) {
  if (typeof p !== "string" || !p) return null;
  const file = app.vault.getAbstractFileByPath?.(p);
  let fm = file ? app.metadataCache?.getFileCache?.(file)?.frontmatter : null;
  if (!fm && file && ((typeof TFile === "function" && file instanceof TFile) || file.extension === "md") && typeof app.vault.read === "function") {
    try { fm = splitFrontmatter(await app.vault.read(file), parseYaml).properties; }
    catch { fm = null; }
  }
  if (!fm) return null;
  const policy = documentPolicy(fm, "team");
  return { ...policy.values, assignees: policy.assignees };
}

async function assertWriteAccess(plugin, action, p, doc) {
  if (!plugin.access) return;
  await plugin.access.ready?.();
  plugin.access.assert(action, p, doc === undefined ? {} : { doc });
}

async function assertTaskWriteAccess(plugin, id) {
  const task = plugin.api?.get?.("task", id);
  if (task?.source?.path) await assertWriteAccess(plugin, "edit", task.source.path, await docForPath(plugin.app, task.source.path));
  return task;
}

async function assertTaskCreateAccess(plugin, values) {
  if (!plugin.access) return;
  const checkTarget = async p => {
    if (typeof p !== "string" || !p) return;
    const exists = Boolean(plugin.app?.vault?.getAbstractFileByPath?.(p)) || Boolean(await plugin.app?.vault?.adapter?.exists?.(p));
    await assertWriteAccess(plugin, exists ? "edit" : "create", p, exists ? await docForPath(plugin.app, p) : null);
  };
  if (typeof values?.path === "string" && values.path) { await checkTarget(values.path); return; }
  if (values?.parentId) {
    const parent = plugin.workspaceService?.get?.(values.parentId);
    if (parent?.source?.path) await assertWriteAccess(plugin, "edit", parent.source.path, await docForPath(plugin.app, parent.source.path));
    return;
  }
  const actor = (Array.isArray(values?.assignees) && values.assignees[0]) || values?.assignee || plugin.getActor?.();
  const target = (actor && plugin.memberTaskFile?.(actor)?.path) || (actor ? plugin.extension?.memberFolders?.folderPaths?.(actor)?.tasksPath : "");
  if (target) await checkTarget(target);
}

async function readyReferences(plugin) {
  if (typeof plugin.ensureReferencesStarted === "function") return plugin.ensureReferencesStarted();
  const service = plugin.referencesService?.();
  if (service && !service.started && !service.disposed && service.app?.vault?.adapter && typeof service.start === "function") {
    await service.start();
  }
  return service;
}

async function lifecycleMonitor(plugin) {
  const monitor = (await readyReferences(plugin))?.monitor?.() || null;
  if (!monitor) throw refuse(t("The lifecycle service is not running on this device. Reload Orbit Identity."), "NOT_READY");
  return monitor;
}

async function remindersStarted(plugin) {
  if (!plugin.reminderService.started && plugin.layoutStarted && plugin.remindersReady && !plugin.disposed) {
    await plugin.remindersReady;
  }
}

async function dispatchRequest(plugin, request, { commentsProvider, liveComments, topicSpec }) {
  plugin.assertActive();
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw refuse(t("Provide a JSON request object."), "INVALID_ARGUMENT");
  }
  const { operation, ...args } = request;
  const unknown = ops().unknownFields(operation, request);
  if (unknown.length) {
    const accepted = ops().OPERATION_FIELDS[operation];
    throw refuse(
      accepted.length
        ? t("{operation} does not take {fields}. It takes {accepted}.", { operation, fields: unknown.join(", "), accepted: accepted.join(", ") })
        : t("{operation} takes no parameters; remove {fields}.", { operation, fields: unknown.join(", ") }),
      "INVALID_ARGUMENT"
    );
  }
  const ws = plugin.workspaceService;
  const ext = plugin.extension;
  const c = () => commentsProvider(plugin);
  const cm = m => {
    const s = c();
    if (typeof s[m] !== "function") throw coded(t("Update Orbit Comments to use this request."), "ORBIT_COMMENTS_OUTDATED");
    return s;
  };
  const ref = () => readyReferences(plugin);
  const dry = () => args.dryRun ?? true;
  const choices = () => args.choices ?? {};

  switch (operation) {
    case "identity.get": return { actor: plugin.getActor(), members: plugin.getMembers() };
    case "comment.query": return c().query(args);
    case "comment.capture": return c().capture(args);
    case "comment.add": return c().add(args);
    case "comment.edit": return c().edit(args.id, args.patch, args);
    case "comment.resolve": return c().resolve(args.id, args.resolved, args);
    case "comment.reattach": return c().reattach(args.id, args.anchor, args);
    case "comment.open": return c().open(args.id, args);
    case "comment.react": return c().react(args.id, args.value, args);
    case "comment.reactions": return c().reactions(args.id);
    case "comment.threads": return cm("threads").threads(args);
    case "comment.thread": return cm("thread").thread(args.id);
    case "comment.select": return cm("select").select(args);
    case "comment.post": return cm("post").post(args);
    case "comment.reply": return cm("reply").reply(args);
    case "comment.state": return cm("setState").setState(args);
    case "reminders.list": {
      await remindersStarted(plugin);
      const accept = new Set(Array.isArray(args.accept) ? args.accept.filter(x => typeof x === "string") : []);
      const rows = plugin.reminderService.list();
      plugin.reminderService.keepAlive?.(rows);
      return rows.filter(r => !LATE_CATEGORIES.includes(r.category) || accept.has(r.category));
    }
    case "reminders.ack": await remindersStarted(plugin); return plugin.reminderService.acknowledge(args.id);
    case "reminders.open": {
      await remindersStarted(plugin);
      const row = plugin.reminderService.list().find(i => i.id === args.id);
      if (!row) throw refuse(t("Reminder changed or disappeared; refresh before opening it."), "NOT_FOUND");
      const comments = liveComments(plugin);
      return row.commentId && comments ? comments.open(row.commentId) : plugin.reminderService.open(row);
    }
    case "review.list": return plugin.reviewService.list();
    case "review.timeline": return plugin.reviewService.timeline(args.path);
    case "review.revised": await plugin.access?.ready?.(); return plugin.reviewService.transition(args.path, "revised", { expected: "changes-requested" });
    case "review.request": await plugin.access?.ready?.(); return plugin.reviewService.request(args.path);
    case "journal.receipts": try { await plugin.thaw({ hidden: true }); } catch {} return plugin.journal.receiptList();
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
    case "store.catalog": return catalogOf(currentLayout());
    case "store.migrate": return plugin.migrateStore(args);
    case "diagnostics.recent": {
      const filter = {};
      for (const k of ["level", "plugin", "event", "since"]) {
        if (args[k] === undefined) continue;
        if (typeof args[k] !== "string" || args[k].length > 200) {
          throw refuse(t("diagnostics.recent takes limit, level, plugin, event and since."), "INVALID_ARGUMENT");
        }
        filter[k] = args[k];
      }
      if (args.limit !== undefined && !(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 500)) {
        throw refuse(t("diagnostics.recent takes limit, level, plugin, event and since."), "INVALID_ARGUMENT");
      }
      return sinkOf(plugin.app).recent(args.limit ?? 100, filter);
    }
    case "diagnostics.stats": {
      const stats = sinkOf(plugin.app).stats();
      const month = new Date().toISOString().slice(0, 7);
      return {
        ...stats,
        file: stats.configured && plugin.diagnosticsKey ? `${place("diagnostics")}/${diagnosticsFile(month, plugin.getActor(), plugin.deviceId())}` : null,
      };
    }
    case "diagnostics.flush": return { written: await sinkOf(plugin.app).flush() };
    case "workspace.query": return ws.query(args);
    case "workspace.scan":
      await ws.scan();
      plugin.quarantineIssue();
      return { items: ws.size, diagnostics: ws.diagnostics, quarantined: ws.quarantined?.() || [], persistence: ws.persistenceIssue || "" };
    case "workspace.canvas": return ws.exportCanvas(args.ids, { title: args.title });
    case "document.create": await assertWriteAccess(plugin, "create", args.path, null); return ws.createDocument(args.path, args.content || "", { authorship: args.authorship ?? "agent" });
    case "document.author": return ext.setAuthor(args.path, args.member);
    case "document.owner": return ext.setOwner(args.path, args.to);
    case "document.reviewers": return ext.setReviewers(args.path, { set: args.set ?? null });
    case "document.authors": return ext.setAuthors(args.path, { add: args.add, remove: args.remove, set: args.set });
    case "document.normalize": return ext.normalizeDocument(args.path, { final: args.final === true });
    case "document.normalizeAll": return ext.normalizeAll({ dryRun: dry(), final: args.final === true, folder: args.folder ?? "", limit: args.limit });
    case "document.update":
      if (typeof ws.updateDocument !== "function") throw refuse(t("Document updates are unavailable. Update the collaboration plugins together."), "PLUGIN_DISABLED");
      await assertWriteAccess(plugin, "edit", args.path, await docForPath(plugin.app, args.path));
      return ws.updateDocument(args.path, args.patch, args.expectedHash);
    case "maintenance.status": return require("./maintenance").status(plugin);
    case "maintenance.clean": return require("./maintenance").clean(plugin, { dryRun: dry(), shared: args.shared ?? false });
    case "access.get": case "access.check": case "access.set": case "access.remove": return plugin.access.request(operation, args);
    case "board.layout.get":
      if (typeof ws.boardLayout !== "function") throw coded(t("Update Orbit Identity to save the whiteboard layout."), "ORBIT_BOARD_LAYOUT_UNSUPPORTED");
      return ws.boardLayout();
    case "board.layout.set":
      if (typeof ws.setBoardLayout !== "function") throw coded(t("Update Orbit Identity to save the whiteboard layout."), "ORBIT_BOARD_LAYOUT_UNSUPPORTED");
      return ws.setBoardLayout({ nodes: args.nodes });
    case "history.compact":
      if (!plugin.isAdmin(plugin.getActor())) throw refuse(t("Only a maintainer can compact the task history."), "FORBIDDEN");
      if (typeof ws.compactHistory !== "function") throw refuse(t("History compaction is unavailable. Update the collaboration plugins together."), "PLUGIN_DISABLED");
      return ws.compactHistory({ dryRun: dry() });
    case "history.query": return ws.history(args.id, args.limit || 50);
    case "task.create": await assertTaskCreateAccess(plugin, args.values); return ws.createTask(args.values);
    case "task.update": {
      if (!plugin.api.get("task", args.id)) throw refuse(t("Task no longer exists; update cannot create it."), "NOT_FOUND");
      await assertTaskWriteAccess(plugin, args.id);
      if (!Array.isArray(args.expectedHeads)) throw refuse(t("Query the task, then provide expectedHeads for a guarded update."), "INVALID_ARGUMENT");
      if (!sameHeads(plugin.api.get("task", args.id)?.heads, args.expectedHeads)) {
        throw refuse(t("The task changed since you read it. Query it again and decide on the new state."), "CONFLICT");
      }
      return plugin.api.mutate("task", args.id, args.patch, { expectedHeads: args.expectedHeads });
    }
    case "task.toggle": {
      await assertTaskWriteAccess(plugin, args.id);
      if (args.done !== undefined) {
        if (typeof args.done !== "boolean") throw refuse(t("done is true or false: the state the task should have."), "INVALID_ARGUMENT");
        const task = plugin.api.get("task", args.id);
        if (!task) throw refuse(t("Task no longer exists; update cannot create it."), "NOT_FOUND");
        if ((task.values?.status === "done") === args.done) return task;
      }
      return ws.toggleTask(args.id, args.expectedHeads);
    }
    case "task.accept": await assertTaskWriteAccess(plugin, args.id); return ws.promote(args.id, args.values);
    case "task.link": case "task.unlink": await assertTaskWriteAccess(plugin, args.id); return ws.linkMention(args.id, args.taskId, args.expectedHeads, operation === "task.link");
    case "lifecycle.impact": return (await ref()).impact({ action: args.action ?? "archive", paths: args.paths, choices: choices() });
    case "lifecycle.scan": return (await ref()).scan();
    case "lifecycle.collect": return (await ref()).collect({ dryRun: dry() });
    case "lifecycle.retry": return (await ref()).retry(args.operationId);
    case "lifecycle.settle": return (await ref()).settle({ choices: choices(), dryRun: dry(), agent: args.agent ?? null });
    case "lifecycle.health": return (await lifecycleMonitor(plugin)).health({ refresh: args.refresh ?? false });
    case "lifecycle.log": return (await lifecycleMonitor(plugin)).log({ since: args.since ?? "", limit: args.limit ?? 100, device: args.device ?? "" });
    case "document.archive": return (await ref()).apply({ action: "archive", paths: args.paths, choices: choices(), to: args.to ?? "", dryRun: dry(), agent: args.agent ?? null });
    case "document.delete": return (await ref()).apply({ action: "delete", paths: args.paths, choices: choices(), dryRun: dry(), agent: args.agent ?? null });
    case "document.restore": return (await ref()).restore({ path: args.path ?? "", operation: args.operationId ?? "", dryRun: dry() });
    default: throw coded(t("Unknown Identity request operation."), "ORBIT_REQUEST_UNKNOWN_OPERATION");
  }
}

module.exports = { dispatchRequest, assertTaskCreateAccess };
