import assert from "node:assert/strict";
import { createIdentityFake } from "../../orbit-testkit/fakes/providers.mjs";
import { printsAs } from "../../orbit-testkit/print.mjs";
import { commentsHost, newDevice } from "./helpers-host.mjs";

export function createHistory(files = {}) {
  const commits = [], shaOf = count => count.toString(16).padStart(40, "a");
  const blobOf = text => [...text].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 2 ** 40, 7).toString(16).padStart(40, "b");
  const at = sha => commits.findIndex(commit => commit.sha === sha);
  const changeOf = ([status, path, text = "", oldPath = path]) => ({ status, path, oldPath: status === "A" ? "" : oldPath, oldBlob: blobOf(text), newBlob: blobOf(text) });
  const commit = (changes, { login = "bob", time = 0 } = {}) => commits.push({ sha: shaOf(commits.length + 1), email: `${login}@users.noreply.github.com`, login, at: time, changes: changes.map(changeOf) });
  let landing = "";
  commit(Object.entries(files).map(([path, text]) => ["A", path, text]));
  const fetch = changes => {
    landing = commits.at(-1).sha;
    commit(changes);
    return { target: commits.at(-1).sha, land() { landing = ""; } };
  };
  const git = () => ({
    available: async () => true, head: async () => landing || commits.at(-1).sha, isAncestor: async () => true,
    changes: async (base, head) => commits.slice(at(base) + 1, at(head) + 1), dispose() {},
  });
  return { commit, fetch, git };
}

const published = (service, names) => Object.fromEntries(names.map(name => [name, (...args) => service[name](...args)]));

export async function serviceScene(t, files, { device = { ...newDevice(t, files), history: createHistory(files) } } = {}) {
  const host = commentsHost(t, { device }), { app, vault, disk, clock, box, cleanup } = host, { history } = device;
  await host.start();
  const { WorkspaceService } = box.source("orbit-collab-core/workspace.js"), { PathMoves } = box.source("orbit-collab-core/path-moves.js"), { DocumentLifecycle } = box.source("orbit-collab-core/document-lifecycle.js");
  const { Journal } = box.source("orbit-core/collab/journal.js"), { openTaskStore, taskStoreOf } = box.source("orbit-core/collab/document-store.js");
  const { safePath } = box.source("orbit-core/markdown/markdown.js");
  const state = { actor: "alice" }, identity = new host.obsidian.Plugin(app, { id: "orbit-identity" }), { getActor } = Object.assign(identity, {
    settings: { language: "en" }, settingsTrusted: true,
    getActor: () => state.actor, getMembers: () => [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }],
    validateNotePath: path => assert.ok(safePath(path)), withJournal: write => write(),
  });
  await identity.load();
  cleanup.push(() => identity.unload());
  const moves = new PathMoves({ app, actor: getActor, git: history.git(), index: null, onChange: () => app.workspace.trigger("orbit-moves:changed") });
  const lifecycle = new DocumentLifecycle({ app, moves, documents: () => identity.workspaceService?.documents, onChange: () => app.workspace.trigger("orbit-identity:lifecycle") });
  await moves.start();
  cleanup.push(() => { lifecycle.dispose(); moves.dispose(); });
  cleanup.push(openTaskStore(app, { actor: getActor, device: () => "test-device", isAdmin: () => false, moves: () => moves }));
  await clock.until(taskStoreOf(app).whenReady());
  const workspace = identity.workspaceService = new WorkspaceService(identity);
  cleanup.push(() => workspace.dispose());
  const journal = identity.journal = new Journal({
    adapter: vault.adapter, actor: getActor, externalTask: id => workspace.get(id),
    externalDocument: (values, id) => identity.commentsService.journalSource(values, id),
  });
  await clock.until(journal.refresh());
  Object.assign(identity, { purge: (...args) => journal.purge(...args), mutate: (_kind, ...args) => identity.commentsService.mutate(...args) });
  const provider = createIdentityFake({ actor: state.actor, journal });
  const api = identity.api = {
    ...provider, workspace, getActor, getMembers: identity.getMembers, admins: () => [], errors: () => [], refresh: async () => {},
    journalRevision: () => journal.revision(), hidden: (...args) => journal.hidden(...args),
    registerCommentsProvider: factory => provider.registerCommentsProvider(() => (identity.commentsService = factory(identity))),
    get comments() { return identity.commentsService; },
    documentLifecycle: { version: 1, ...published(lifecycle, ["status", "history", "deletionsAt", "deletedPaths"]) },
    moves: { version: 1, ...published(moves, ["resolve", "history", "list", "trail", "leftFrom", "current"]), ready: path => moves.isRead(path) },
  };
  app.plugins.plugins["orbit-identity"] = identity;
  const scan = () => clock.until(workspace.scan());
  await scan();
  const plugin = await host.boot();
  cleanup.push(() => host.unload("orbit-comments"));
  plugin.ensureProvider();
  plugin.startup.signal("identity:journal");
  await clock.frame();
  return printsAs({
    host, app, vault, disk, clock, plugin, api, state, journal, workspace, taskStore: taskStoreOf(app), device, history, scan,
    async readMoves() { await moves.refresh(); await clock.settle(); },
    async pull(commits, { read = true, time = clock.now() } = {}) {
      const texts = new Map();
      for (const [status, path, text, from] of commits.flat()) {
        if (status === "R") texts.set(from, null);
        texts.set(path, status === "D" ? null : text);
      }
      for (const [path, text] of texts) {
        const file = vault.getFileByPath(path);
        if (text !== null) await (file ? vault.modify(file, text) : vault.create(path, text));
        else if (file) await vault.delete(file);
      }
      for (const changes of commits) history.commit(changes, { time });
      if (!read) return;
      await moves.refresh();
      await scan();
    },
  }, "comments service scene");
}
