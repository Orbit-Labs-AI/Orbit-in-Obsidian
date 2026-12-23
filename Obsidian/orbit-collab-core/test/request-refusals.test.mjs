import assert from "node:assert/strict";
import { test } from "node:test";
import { compose, createGitLab } from "../../orbit-testkit/index.mjs";

const PLAN = "Notes/Plan.md", REPORT = "Notes/Report.md", GONE = "Notes/Gone.md", OLD = "0".repeat(64);
const json = value => JSON.stringify(value, null, 2) + "\n";
const page = (owner, fields, body) => ["---", "added: 2026-11-01", "updated: 2026-11-01", "Author:", "  - " + owner, "Owner: " + owner, ...fields, "---", "", body, ""].join("\n");
const FILES = {
  "Tools/obsidian/sync.json": json({ schema: 1, maintainers: ["alice"], plugins: {} }),
  "Tools/obsidian/protection.json": json({ schema: 1, paths: ["Guides/", "Tools/"], allow: [], topLevel: false, gitHook: false }),
  "Tools/obsidian/projects.json": json({ schema: 1, projects: {} }),
  "Collaboration/store.json": json({ layout: 2 }),
  "Collaboration/team/team.json": json({ schema: 1, tieBreaker: "alice", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-11-01T00:00:00.000Z" }),
  "Collaboration/team/scope.json": json({ version: 1, rosterSource: "Team.md", watchedFolders: [""], excludedFolders: ["Tools", "Collaboration"] }),
  "Team.md": "| Login | Name |\n| --- | --- |\n| `alice` | Alice |\n| `bob` | Bob |\n",
  "Guides/Update.md": page("alice", [], "# Update"), [PLAN]: page("alice", [], "# Plan\n\n@bob please check the budget."), [REPORT]: page("alice", ["Reviewer:", "  - bob"], "# Report"),
};
const NEEDS = { projects: "orbit-projects", sync: "orbit-sync" };

async function device(git, actor, hosts) {
  const host = await compose({ git, actor, plugins: ["orbit-identity", "orbit-sync", "orbit-projects"] });
  hosts.push(host);
  const { api } = host.app.plugins.plugins["orbit-identity"];
  for (let second = 0; second < 60 && (api.getActor() !== actor || api.getMembers().length < 2); second++) await host.clock.advance(1000);
  const apiOf = operation => host.app.plugins.plugins[NEEDS[operation.split(".")[0]] || "orbit-identity"].api;
  return {
    send: async (operation, params = {}) => host.clock.until(apiOf(operation).request({ operation, ...params }).then(value => ({ code: "accepted", value }), error => ({ code: error.code, message: error.message }))),
    texts: () => JSON.stringify(host.vault.getFiles().map(file => [file.path, host.disk.text(file.path)]).filter(([path]) => !path.includes("/audit/"))),
  };
}

test("a refusal before anything was written says what is wrong with the request, never that its result is unknown", async t => {
  const hosts = [];
  t.after(async () => { for (const host of hosts) await host.dispose(); });
  const git = createGitLab(t, { files: FILES }), alice = await device(git, "alice", hosts), bob = await device(git, "bob", hosts);
  const { value: task } = await alice.send("task.create", { values: { title: "Ship it", assignees: ["alice"] } });
  assert.deepEqual([Boolean(task), await alice.send("review.request", { path: REPORT })].map(answer => answer.code || answer), [true, "accepted"]);
  const mention = (await alice.send("workspace.query", {})).value.find(({ nativeKind }) => nativeKind === "mention");
  const low = { priority: "low" }, before = [alice.texts(), bob.texts()], wrong = [];
  for (const [who, operation, params, expected] of [
    [bob, "document.create", { path: PLAN }, "CONFLICT"], [bob, "document.create", { path: "Nowhere/x.md" }, "NOT_FOUND"], [bob, "document.create", { path: "Notes/x.md", authorship: "x" }, "INVALID_ARGUMENT"],
    [bob, "document.create", { path: "../x.md" }, "INVALID_ARGUMENT"], [bob, "document.create", {}, "INVALID_ARGUMENT"], [bob, "document.create", { path: "Guides/x.md" }, "FORBIDDEN"],
    [bob, "document.update", { path: PLAN, patch: low, expectedHash: OLD }, "CONFLICT"], [bob, "document.update", { path: PLAN, patch: low }, "INVALID_ARGUMENT"],
    [bob, "document.update", { path: PLAN, patch: { foo: 1 }, expectedHash: OLD }, "INVALID_ARGUMENT"], [bob, "document.update", { path: GONE, patch: low, expectedHash: OLD }, "NOT_FOUND"],
    [bob, "document.archive", { paths: ["Guides/Update.md"] }, "FORBIDDEN"], [bob, "document.delete", { paths: ["Guides/Update.md"] }, "FORBIDDEN"], [alice, "document.archive", { paths: [GONE] }, "NOT_FOUND"],
    [alice, "document.archive", {}, "INVALID_ARGUMENT"], [alice, "document.archive", { paths: [PLAN], choices: { x: "x" } }, "INVALID_ARGUMENT"], [alice, "document.archive", { paths: [PLAN], agent: { harness: "Pi" } }, "INVALID_ARGUMENT"],
    [alice, "document.restore", { path: PLAN }, "NOT_FOUND"], [alice, "document.restore", { path: PLAN, accept: "x" }, "INVALID_ARGUMENT"],
    [alice, "lifecycle.impact", { paths: [PLAN], action: "x" }, "INVALID_ARGUMENT"], [alice, "lifecycle.retry", { operationId: "x" }, "NOT_FOUND"], [alice, "lifecycle.log", { limit: 0 }, "INVALID_ARGUMENT"],
    [alice, "lifecycle.health", { refresh: "x" }, "INVALID_ARGUMENT"], [alice, "lifecycle.collect", { dryRun: "x" }, "INVALID_ARGUMENT"], [alice, "lifecycle.settle", { dryRun: "x" }, "INVALID_ARGUMENT"],
    [alice, "review.request", { path: GONE }, "NOT_FOUND"], [alice, "review.timeline", { path: GONE }, "NOT_FOUND"], [alice, "review.revised", { path: REPORT }, "CONFLICT"],
    [alice, "task.create", { values: {} }, "INVALID_ARGUMENT"], [alice, "task.create", { values: { title: "x", assignees: ["zoe"] } }, "INVALID_ARGUMENT"],
    [alice, "task.toggle", { id: task.id, expectedHeads: ["old"] }, "CONFLICT"], [alice, "task.toggle", { id: task.id }, "INVALID_ARGUMENT"], [alice, "task.toggle", { id: "x", expectedHeads: [] }, "NOT_FOUND"],
    [alice, "task.accept", { id: "x" }, "NOT_FOUND"], [alice, "task.accept", { id: "x", values: { x: 1 } }, "INVALID_ARGUMENT"],
    [alice, "task.link", { id: mention.id, taskId: task.id, expectedHeads: ["old"] }, "CONFLICT"], [alice, "task.link", { id: mention.id, taskId: task.id }, "INVALID_ARGUMENT"],
    [alice, "task.link", { id: "x", taskId: task.id, expectedHeads: task.heads }, "NOT_FOUND"], [alice, "task.link", { id: mention.id, taskId: "x", expectedHeads: [] }, "NOT_FOUND"],
    [alice, "workspace.canvas", { ids: [] }, "INVALID_ARGUMENT"], [alice, "workspace.canvas", { ids: ["x"] }, "NOT_FOUND"],
    [alice, "team.set", { decisionFormat: 1 }, "CONFLICT"], [alice, "reminders.ack", { id: "x" }, "NOT_FOUND"], [alice, "comment.query", {}, "PLUGIN_DISABLED"],
    [alice, "projects.set", {}, "INVALID_ARGUMENT"], [alice, "projects.set", { projects: { X: {} } }, "INVALID_ARGUMENT"],
    [bob, "sync.access", { action: "x" }, "INVALID_ARGUMENT"], [bob, "sync.access", { action: "keep" }, "INVALID_ARGUMENT"], [bob, "sync.access", { action: "keep", path: PLAN }, "NOT_FOUND"],
  ]) {
    const { code, message } = await who.send(operation, params);
    if (code !== expected || !message || message === "invalid") wrong.push([operation, JSON.stringify(params), expected, code, message].join(" | "));
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual([alice.texts(), bob.texts()], before, "nothing was written");
});
