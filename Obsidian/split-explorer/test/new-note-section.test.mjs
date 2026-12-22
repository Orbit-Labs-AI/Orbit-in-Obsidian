import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin, vault } from "./load-plugin.mjs";

import { createDevice, identityWith, team } from "./vault-device.mjs";

const { watchFileManagerCreation } = loadPlugin(["watchFileManagerCreation"]);

const human = "---\nadded: 2026-12-01\nupdated: 2026-12-01\nAuthor: bob\nOwner: bob\nAgent: []\nReviewer: []\nTypes: []\n---\nKeep my words.";

test("team section changes use rules and leave the page's seven properties alone, including Undo and creation", async t => {
  const { d } = await team(t, {
    identity: identityWith({ actor: "maint" }),
    files: { ".split-explorer": "/Tools\n", "Work/a.md": human },
  });
  const p = d.plugin;
  const entry = await d.on(p.moveItems(d.items("Work/a.md"), "agent"));
  assert.equal(d.text("Work/a.md"), human);
  assert.equal(p.api.sectionOf("Work/a.md"), "agent");
  assert.deepEqual(entry.changes.map(c => c.kind), ["vault"]);
  assert.match(d.text(".split-explorer"), /\/Work\/a\.md/);
  await d.on(p.undo(entry));
  assert.equal(d.text("Work/a.md"), human);
  assert.equal(p.api.sectionOf("Work/a.md"), "human");
  p.assignCreated(d.item("Other/b.md"), "agent");
  await d.settle();
  assert.equal(d.text("Other/b.md"), "b");
  assert.equal(p.api.sectionOf("Other/b.md"), "agent");
});

test("a team note keeps its old workspace value under explicit rules, across drops and when moved back", async t => {
  const file = "---\nworkspace: agent\n---\nKeep";
  const { d } = await team(t, {
    identity: identityWith({ actor: "maint" }),
    files: { ".split-explorer": "/Other\n", "Work/a.md": file },
  });
  const p = d.plugin;
  assert.equal(p.api.sectionOf("Work/a.md"), "agent");
  await d.on(p.dropItems(d.items("Work/a.md"), "Work", { section: "human" }));
  assert.equal(d.text("Work/a.md"), file);
  assert.equal(p.api.sectionOf("Work/a.md"), "human");
  assert.equal(p.classifier.explain(d.item("Work/a.md")).by, "rule");
  await d.on(p.moveItems(d.items("Work/a.md"), "agent"));
  await d.on(p.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.text("Other/a.md"), file);
  assert.equal(p.api.sectionOf("Other/a.md"), "agent");
});

test("members cannot bypass locked section rules with a note, but can move into a matching folder and mark a log", async t => {
  const { d } = await team(t, { files: { ".split-explorer": "/Other\n", "Work/a.md": human } });
  const p = d.plugin;
  await d.on(p.moveItems(d.items("Work/a.md"), "agent"));
  await d.on(p.dropItems(d.items("Work/a.md"), "Work", { section: "agent" }));
  assert.equal(d.text("Work/a.md"), human);
  assert.equal(d.text(".split-explorer"), "/Other\n");
  assert.equal(p.createRefusal("md", d.item("Work"), "agent"), "protected");
  assert.match(d.notices().join(" "), /maint/);
  await d.on(p.dropItems(d.items("Work/a.md"), "Other", { section: "agent" }));
  assert.equal(d.text("Other/a.md"), human);
  await d.on(p.markItems(d.items("Other/a.md"), "record", true));
  assert.match(d.text("Other/a.md"), /- Log/);
});

test("a section rule waits for the page edit check at save time, not only when the command starts", async t => {
  for (const moves of ["vault", "device"]) {
    const { d, identity } = await team(t, { identity: identityWith({ actor: "maint" }), settings: { moves } });
    const wait = Promise.withResolvers();
    if (moves === "vault") d.plugin.rules.vaultWrite = wait.promise;
    else d.plugin.settingsWrite = wait.promise;
    const save = d.plugin.moveItems(d.items("Work/a.md"), "agent");
    const api = identity.plugin.api.access;
    const can = api.can;
    api.can = (action, path, opts) => action === "edit" && path === "Work/a.md"
      ? { ok: false, enforced: true, reason: "document", owners: ["ann"] }
      : can(action, path, opts);
    wait.resolve(true);
    await d.on(save);
    assert.equal(d.plugin.api.sectionOf("Work/a.md"), "human");
    assert.match(d.notices().join(" "), /ann/);
  }
});

test("a note named while a pull holds its creation rule keeps its section under the final name", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "maint" }), files: { ".split-explorer": "/Tools\n" } });
  const file = await d.on(d.app.vault.create("Work/Untitled.md", human));
  d.app.workspace.trigger("orbit-sync:pulling", { modified: ["Other/b.md"] });
  const created = d.plugin.assignCreated(file, "agent");
  await d.on(d.app.fileManager.renameFile(file, "Work/Design.md"));
  await d.on(d.app.fileManager.renameFile(file, "Work/Final.md"));
  assert.equal(d.text(".split-explorer"), "/Tools\n");
  d.app.workspace.trigger("orbit-sync:pulled", { modified: ["Other/b.md"] });
  await d.on(created);
  await d.settle();
  assert.equal(d.text(".split-explorer"), "/Tools\n/Work/Final.md\n");
  assert.equal(d.plugin.api.sectionOf(file.path), "agent");
  assert.equal(d.text(file.path), human);
  assert.deepEqual(d.notices(), []);
});

test("a creation rule held by a pull checks permission on the name the note gets", async t => {
  const identity = identityWith({ actor: "maint" });
  const { d } = await team(t, { identity, files: { ".split-explorer": "/Tools\n" } });
  const file = d.item("Work/a.md");
  d.app.workspace.trigger("orbit-sync:pulling");
  const created = d.plugin.assignCreated(file, "agent");
  await d.on(d.app.fileManager.renameFile(file, "Work/Final.md"));
  const api = identity.plugin.api.access;
  const can = api.can;
  api.can = (action, path, opts) => action === "edit" && path === file.path
    ? { ok: false, enforced: true, reason: "document", owners: ["ann"] }
    : can(action, path, opts);
  d.app.workspace.trigger("orbit-sync:pulled");
  await d.on(created);
  await d.settle();
  assert.equal(d.text(".split-explorer"), "/Tools\n");
  assert.match(d.notices().join(" "), /ann/);
});

test("restoring a legacy team snapshot cannot add an eighth property", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "maint" }), files: { "Work/a.md": human } });
  const changes = [{ kind: "property", path: "Work/a.md", before: null, after: { key: "workspace", value: "agent" } }];
  assert.equal(await d.on(d.plugin.applyPlan({ changes }, { type: "restore" })), false);
  assert.equal(d.text("Work/a.md"), human);
  assert.match(d.notices().join(" "), /rule|规则/);
});

for (const actor of ["maint", "bob"]) test("a drop that an older build recorded with a section property can be undone by " + actor, async t => {
  const old = {
    v: 1, id: "m1-cccccccc-1", time: "2026-11-20T08:59:00.000Z", sequence: 1, clock: 1, device: "cccccccc", author: "maint", type: "drop", target: "Other", section: "agent",
    items: [{ path: "Work/spec.md", to: "Other/spec.md", kind: "note" }],
    changes: [
      { kind: "path", from: "Work/spec.md", to: "Other/spec.md", folder: false },
      { kind: "property", path: "Other/spec.md", before: null, after: { key: "workspace", value: "agent" } },
    ],
  };
  const { d } = await team(t, {
    identity: identityWith({ actor, enforce: true }),
    files: {
      "Other/spec.md": human.replace("Types: []", "Types: []\nworkspace: agent"),
      "Collaboration/log/explorer/2026-11/cccccccc.jsonl": JSON.stringify(old) + "\n",
    },
  });
  const [entry] = await d.history();
  assert.equal(d.plugin.api.sectionOf("Other/spec.md"), "agent");
  await d.on(d.plugin.undo(entry));
  assert.equal(d.text("Work/spec.md"), human);
  assert.equal(d.text("Other/spec.md"), null);
  assert.equal(d.plugin.api.sectionOf("Work/spec.md"), "human");
});

test("standalone notes still use a section property and do not need a rules file", async t => {
  const d = await createDevice({ files: { "Work/a.md": "a" } });
  t.after(() => d.dispose());
  await d.on(d.plugin.moveItems(d.items("Work/a.md"), "agent"));
  assert.equal(d.properties("Work/a.md").workspace, "agent");
  assert.equal(d.text(".split-explorer"), null);
});

function setup() {
  const claims = [];
  const agentView = { name: "agent pane" };
  const tree = vault(["产品与研发/示例项目/", "Memory/", "产品与研发/示例项目/未命名.md", "Memory/未命名.md"]);
  const human = tree.get("产品与研发/示例项目"), agentFolder = tree.get("Memory");
  const manager = {
    async createNewFile(parent, name) { return tree.get(`${parent.path}/${name}.md`); },
  };
  const plugin = {
    app: { fileManager: manager },
    disposers: [],
    register(dispose) { this.disposers.push(dispose); },
    activePane: () => "agent",
    paneView: () => agentView,
    viewSection: () => "agent",
    targetFolder: () => agentFolder,
    allowedParent: (folder) => folder,
    whenReady: () => undefined,
    createRefusal: () => null,
    claimCreated: (item, view, section) => claims.push({ path: item.path, view, section }),
  };
  watchFileManagerCreation(plugin, { refusalIn: () => null, creating: (run) => run() });
  return { manager, claims, human, agentView };
}

test("a note created in a folder its caller chose keeps that folder's section, also while the Agent pane is the active explorer", async () => {
  const { manager, claims, human } = setup();
  await manager.createNewFile(human, "未命名");
  assert.deepEqual(claims, [{ path: "产品与研发/示例项目/未命名.md", view: null, section: null }]);
});

test("a note whose folder the active pane chose is that pane's", async () => {
  const { manager, claims, agentView } = setup();
  await manager.createNewFile(undefined, "未命名");
  assert.deepEqual(claims, [{ path: "Memory/未命名.md", view: agentView, section: "agent" }]);
});
