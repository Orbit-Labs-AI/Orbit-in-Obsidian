"use strict";

const path = require("node:path");
const { loadLocal } = require("../../../orbit-collab-core/test/load.cjs");
const { createBoardFixture } = require("./board-test-env.cjs");
const markdown = require("../../../orbit-collab-core/markdown");
const { Journal } = require("../../../orbit-core/collab/journal");
const { parse } = require("../../../orbit-collab-core/properties");
const { openTaskStore, taskStoreOf } = require("../../../orbit-core/collab/document-store");

const WORKSPACE_FILE = path.resolve(__dirname, "../../../orbit-collab-core/workspace.js");
const LABELS = Object.freeze({ alice: "Alice A", bob: "Bob B", carol: "Carol C" });
const memberNote = login => `Team/${LABELS[login] || login} (@${login})/任务与待办.md`;

function parseYaml(text) {
  try { return JSON.parse(text); } catch { return parse(`---\n${text}\n---\n`).frontmatter; }
}

function memoryVault(TFile) {
  const texts = new Map(), files = new Map(), folders = new Set();
  let clock = 1000;
  const put = (target, text) => {
    texts.set(target, text);
    const file = files.get(target) || files.set(target, new TFile(target, 0)).get(target);
    file.stat = { size: Buffer.byteLength(text), mtime: ++clock, ctime: 1 };
    return file;
  };
  const drop = target => { texts.delete(target); files.delete(target); };
  const read = async target => {
    if (!texts.has(target)) throw Object.assign(new Error("Missing file"), { code: "ENOENT" });
    return texts.get(target);
  };
  const adapter = {
    exists: async target => texts.has(target) || folders.has(target) || [...texts.keys()].some(name => name.startsWith(`${target}/`)),
    mkdir: async target => { folders.add(target); },
    read,
    write: async (target, text) => { put(target, text); },
    append: async (target, text) => { put(target, (texts.get(target) || "") + text); },
    remove: async target => { drop(target); },
    rename: async (from, to) => { put(to, await read(from)); drop(from); },
    stat: async target => files.get(target)?.stat || null,
    list: async target => {
      const inside = [...texts.keys()].filter(name => name.startsWith(`${target}/`)).map(name => name.slice(target.length + 1));
      return {
        files: inside.filter(name => !name.includes("/")).map(name => `${target}/${name}`),
        folders: [...new Set(inside.filter(name => name.includes("/")).map(name => `${target}/${name.split("/")[0]}`))],
      };
    },
  };
  const vault = {
    adapter,
    configDir: ".obsidian",
    getMarkdownFiles: () => [...files.values()].filter(file => file.extension === "md"),
    getAbstractFileByPath: target => files.get(target) || null,
    read: file => read(file.path),
    modify: async (file, text) => { put(file.path, text); },
    createFolder: async target => { folders.add(target); },
    create: async (target, text) => { if (texts.has(target)) throw new Error("File already exists."); return put(target, text); },
    process: async (file, edit) => { const next = edit(await read(file.path)); put(file.path, next); return next; },
    on: () => ({}),
  };
  return { vault, adapter, texts, put };
}

async function realServiceFixture({ actor = "alice", members = ["alice", "bob", "carol"], notes = {}, ...options } = {}) {
  let current = actor;
  const fixture = await createBoardFixture({
    ...options, actor, snapshot: { tasks: [], members: members.map(id => ({ id, values: { label: LABELS[id] || id } })) },
  });
  const { app, plugin, view, host, identityApi } = fixture;
  const memory = memoryVault(host.TFile);
  for (const [target, text] of Object.entries(notes)) memory.put(target, text);
  Object.assign(app.vault, memory.vault);
  const { WorkspaceService } = loadLocal(WORKSPACE_FILE, { ...host, parseYaml, stringifyYaml: value => JSON.stringify(value, null, 2) });
  const getMembers = () => members.map(id => ({ id, label: LABELS[id] || id }));
  const identity = {
    app, settings: {}, getMembers, getActor: () => current, registerEvent() {}, register() {},
    validateNotePath(target) { if (!markdown.safePath(target)) throw new Error("Excluded"); return target; },
    extension: {
      async ensureMemberFolders(login) {
        const tasksPath = memberNote(login);
        return { memberFolder: path.posix.dirname(tasksPath), tasksPath };
      },
    },
  };
  const closeDocuments = openTaskStore(app, { actor: () => current, device: () => "board-test" });
  await taskStoreOf(app).whenReady();
  const service = new WorkspaceService(identity);
  identity.workspaceService = service;
  identity.journal = new Journal({ adapter: memory.adapter, actor: () => current, externalTask: id => Boolean(service.get(id)) });
  service.scope = markdown.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] });
  Object.assign(identityApi, {
    workspace: service,
    getMembers,
    getActor: () => current,
    errors: () => identity.journal.errors(),
    refresh: async () => {},
    list: kind => kind === "task" ? service.list() : identity.journal.list(kind),
    get: (kind, id) => kind === "task" ? service.get(id) : identity.journal.get(kind, id),
    mutate: async (kind, id, patch, given = {}) => {
      if (kind === "task") return service.get(id) ? service.updateTask(id, patch, given) : service.createTask(patch, id);
      const record = await identity.journal.mutate(kind, id, patch, { ...given, expectedHeads: given.expectedHeads ?? identity.journal.get(kind, id)?.heads ?? [] });
      app.workspace.trigger("orbit-collab:changed", { keys: [`${kind}/${id}`] });
      return record;
    },
  });
  await service.scan();
  const settle = async (rounds = 4) => {
    for (let round = 0; round < rounds; round++) {
      for (let turn = 0; turn < 4; turn++) await new Promise(resolve => setImmediate(resolve));
      plugin.notifySoon?.flush?.();
      fixture.flushRaf();
    }
  };
  const as = async (login, action) => {
    const before = current;
    current = login;
    try { return await action(); } finally { current = before; await settle(); }
  };
  view.selectTab("tasks", "");
  await settle();
  const cleanup = async () => { await fixture.cleanup(); service.dispose(); await closeDocuments(); await settle(1); };
  return {
    ...fixture, service, identity, memory, settle, as, cleanup, memberNote,
    shown: id => plugin.snapshot().tasks.find(task => task.id === id),
    stored: id => service.get(id),
    async createTask(values) { const task = await service.createTask({ priority: "none", ...values }); await settle(); return task; },
    change: (login, id, patch) => as(login, () => service.updateTask(id, patch, { expectedHeads: service.get(id).heads })),
  };
}

module.exports = { realServiceFixture, memoryVault };
