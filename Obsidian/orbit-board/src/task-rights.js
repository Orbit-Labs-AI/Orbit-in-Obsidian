"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { conflicted, canWriteTask, docPolicyOf, isQuarantinedTask, noteAccessRefusal, plainTitleOf } = require("./ui");

function taskRefusal(plugin, task, snapshot = plugin.snapshot(), resolving = false) {
  const no = (code, text, owners = []) => ({ code, text: t(text), owners });
  if (!task) return no("missing", "This task is no longer available.");
  if (!snapshot.canWrite) return no("readonly", snapshot.reason || "Read-only");
  if (task.lifecycle) return no("lifecycle", "This task belongs to an archived or deleted document.");
  if (!resolving && conflicted(task)) return no("conflict", "Normal edits are blocked until all conflicts are explicitly resolved.");
  if (isQuarantinedTask(snapshot, task)) return no("quarantined", t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }));
  if (!canWriteTask(task, snapshot.actor, resolving)) return no("permission", "You do not have permission to edit this item.");
  const path = task.source?.path;
  const access = path ? noteAccessRefusal(plugin.app, plugin.provider?.() || null, path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(task) }) : null;
  return access ? no(access.verdict?.reason === "loading" ? "loading" : "access", access.text, access.owners) : null;
}

module.exports = { taskRefusal };
