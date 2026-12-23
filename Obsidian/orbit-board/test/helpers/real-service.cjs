"use strict";

const path = require("node:path");
const { createBoardFixture } = require("./board-test-env.cjs");

const NOTICED_AFTER_MS = 50;
const LABELS = Object.freeze({ alice: "Alice A", bob: "Bob B", carol: "Carol C" });
const memberNote = login => `Team/${LABELS[login] || login} (@${login})/任务与待办.md`;

async function realServiceFixture({ actor = "alice", members = ["alice", "bob", "carol"], notes = {}, ...options } = {}) {
  let current = actor;
  const fixture = await createBoardFixture({
    ...options, actor, notes, snapshot: { tasks: [], members: members.map(id => ({ id, values: { label: LABELS[id] || id } })) },
  });
  const { app, clock, disk, host, identityApi, moduleOf, plugin, settle, view } = fixture;
  const { WorkspaceService } = moduleOf("orbit-collab-core/workspace.js");
  const { Journal } = moduleOf("orbit-core/collab/journal.js");
  const { openTaskStore, taskStoreOf } = moduleOf("orbit-core/collab/document-store.js");
  const markdown = moduleOf("orbit-collab-core/markdown.js");
  const getMembers = () => members.map(id => ({ id, label: LABELS[id] || id }));
  const identity = Object.assign(new host.Component(), {
    app, settings: {}, getMembers, getActor: () => current,
    validateNotePath(target) { if (!markdown.safePath(target)) throw new Error("Excluded"); return target; },
    extension: {
      async ensureMemberFolders(login) {
        const tasksPath = memberNote(login), memberFolder = path.posix.dirname(tasksPath);
        if (!await app.vault.adapter.exists(memberFolder)) await app.vault.createFolder(memberFolder);
        return { memberFolder, tasksPath };
      },
    },
  });
  identity.load();
  const closeDocuments = openTaskStore(app, { actor: () => current, device: () => "board-test" });
  await clock.until(taskStoreOf(app).whenReady());
  const service = identity.workspaceService = new WorkspaceService(identity);
  const journal = identity.journal = new Journal({ adapter: app.vault.adapter, team: identityApi.team, actor: () => current, externalTask: id => Boolean(service.get(id)) });
  service.scope = markdown.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] });
  Object.assign(identityApi, {
    workspace: service,
    journalRevision: () => journal.revision(),
    getMembers,
    getActor: () => current,
    errors: () => journal.errors(),
    refresh: async () => {},
    list: kind => (kind === "task" ? service.list() : journal.list(kind)),
    get: (kind, id) => (kind === "task" ? service.get(id) : journal.get(kind, id)),
    mutate: async (kind, id, patch, given = {}) => {
      if (kind === "task") return service.get(id) ? service.updateTask(id, patch, given) : service.createTask(patch, id);
      const record = await journal.mutate(kind, id, patch, { ...given, expectedHeads: given.expectedHeads ?? journal.get(kind, id)?.heads ?? [] });
      app.workspace.trigger("orbit-collab:changed", { keys: [`${kind}/${id}`] });
      return record;
    },
  });
  await clock.until(service.scan());
  const as = async (login, action) => {
    const before = current;
    current = login;
    try { return await action(); } finally { current = before; await settle(); }
  };
  const pull = async (target, text) => {
    disk.outside.write(target, text);
    await clock.advance(NOTICED_AFTER_MS);
  };
  view.selectTab("tasks", "");
  await settle();
  const cleanup = async () => {
    try {
      service.dispose();
      identity.unload();
      await journal.dispose();
      await closeDocuments();
      await clock.settle();
    } finally { await fixture.cleanup(); }
  };
  return {
    ...fixture, service, identity, as, pull, cleanup, memberNote,
    shown: id => plugin.snapshot().tasks.find(task => task.id === id),
    stored: id => service.get(id),
    async createTask(values) { const task = await service.createTask({ priority: "none", ...values }); await settle(); return task; },
    change: (login, id, patch) => as(login, () => service.updateTask(id, patch, { expectedHeads: service.get(id).heads })),
  };
}

module.exports = { realServiceFixture };
