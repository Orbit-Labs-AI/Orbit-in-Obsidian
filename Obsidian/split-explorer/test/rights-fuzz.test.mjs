import assert from "node:assert/strict";
import { test } from "node:test";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { createRandom, forAll } from "../../orbit-testkit/random.mjs";
import { createDevice, identityWith, syncWith, TEAM_FILES, TEAM_PROTECTION } from "./vault-device.mjs";

const access = createSandbox({}).source("orbit-core/collab/access.js");
const PAGES = ["Work/a.md", "Work/初稿.md", "Work/Sub/c.md", "Work/Sub/Deep/d.md", "Work/pic.png", "Other/a.md", "Other/Sub/c.md", "Archive/log/x.md", "Archive/Work/Sub/old.md", "Guides/g.md", "Top/t.md"];
const RULES = [{}, { "Other/": { owners: ["ann"], editors: [] } }, { "Work/Sub/": { owners: ["ann"], editors: [] } }, { "Archive/": { owners: ["ann"], editors: [] } }, { "Work/a.md": { owners: ["ann"], editors: [] } }];
const OWN_RECORDS = /^(?:\.obsidian|\.split-explorer-history|Collaboration)(?:\/|$)/;
const TRIALS = 8;

function refusalOf({ identity: { state }, sync, isFolder }, action, path, to) {
  if (state.loading) return "loading";
  if (!state.actor) return "unknown";
  if (sync.state.maintainers.includes(state.actor)) return "";
  const outside = target => target !== undefined && !target.includes("/");
  if (outside(to) || (outside(path) && (action === "create" || (action !== "edit" && isFolder(path))))) return "top level";
  if ([path, to].some(target => target && access.protectedFor(TEAM_PROTECTION, state.actor, target))) return "protected";
  const verdict = action === "copy" ? access.can(state, state.actor, "create", to) : access.can(state, state.actor, action, path, { to: to ?? null });
  return verdict.ok ? "" : verdict.reason;
}

async function open(random) {
  const identity = identityWith({ actor: "bob", enforce: true, protection: TEAM_PROTECTION });
  const sync = syncWith();
  const world = { identity, sync, isFolder: path => Boolean(world.d.item(path)?.children), refusedWrites: [], moved: [] };
  const asked = new Map();
  world.d = await createDevice({
    identity, sync, config: { alwaysUpdateLinks: false },
    files: { ...TEAM_FILES, ".split-explorer": "/Guides\n/Tools\n", "团队/Bob (@bob)/me.md": "page me#", ...Object.fromEntries(PAGES.map((path, index) => [path, "page " + index + "# [a](a.md)\r\n"])) },
    onProgram({ app: { vault } }) {
      for (const method of ["create", "createBinary", "createFolder"]) {
        const write = vault[method].bind(vault);
        vault[method] = async (path, ...rest) => { asked.set(path, refusalOf(world, "create", path)); try { return await write(path, ...rest); } finally { asked.delete(path); } };
      }
    },
  });
  const { d } = world;
  const { adapter } = d.app.vault;
  for (const [method, action] of Object.entries({ rename: "move", copy: "copy", write: "edit", writeBinary: "edit", process: "edit", mkdir: "create", rmdir: "delete", remove: "delete" })) {
    const write = adapter[method].bind(adapter);
    adapter[method] = (path, second, ...rest) => {
      const to = method === "rename" || method === "copy" ? second : undefined;
      const refusal = OWN_RECORDS.test(path) ? "" : asked.get(path) ?? refusalOf(world, action, path, to);
      const written = write(path, second, ...rest);
      if (refusal) written.then(() => world.refusedWrites.push([method, path, to, refusal].join(" ")), () => {});
      return written;
    };
  }
  d.app.vault.on("rename", (item, from) => { if ([...d.plugin.moves.ownMoves].some(move => move.from === from && move.to === item.path)) world.moved.push(from + " > " + item.path); });
  world.items = () => d.app.vault.getAllLoadedFiles().filter(item => /^(?:Work|Other|Archive|Guides|Top)(?:\/|$)/.test(item.path)).sort((left, right) => (left.path < right.path ? -1 : 1));
  world.some = () => [...new Set(Array.from({ length: random.int(1, 3) }, () => random.pick(world.items())))];
  world.folder = () => random.pick([...world.items().filter(item => item.children), d.app.vault.getRoot()]);
  return world;
}

const isPage = item => item.path.endsWith(".md");
const ACTIONS = [
  [4, ({ d, some, folder }) => d.plugin.moveToFolder(some(), folder())],
  [1, ({ d, some }) => d.plugin.archiveItems(some().filter(item => !item.path.startsWith("Archive")))],
  [1, ({ d, some }, random) => d.plugin.moveItems(some().filter(isPage), random.pick(["agent", "human"]))],
  [1, ({ d, some }, random) => d.plugin.markItems(some().filter(isPage), "record", random.bool())],
  [2, ({ d }) => d.plugin.undoLast()],
  [2, async (world, random) => {
    const place = random.int(0, 3);
    const entry = (await world.d.plugin.loadHistory())[place];
    if (entry) await world.d.plugin.restore(entry);
    if (world.d.dialog) await world.d.confirm();
  }],
  [2, ({ d, some, folder }, random) => {
    const view = d.view("upper");
    const clipboardData = new d.dom.DataTransfer();
    clipboardData.setData("obsidian/files", JSON.stringify({ paths: some().map(item => item.path), operation: random.pick(["cut", "copy"]) }));
    view.tree.setFocusedItem(view.fileItems[folder().path] ?? null);
    return view.handlePaste({ clipboardData, preventDefault() {}, stopPropagation() {} });
  }],
  [2, async ({ d, folder }, random) => {
    const [target, name, wait] = [folder(), "import " + random.int(0, 999) + ".png", random.int(1, 30)];
    const row = target.isRoot() ? d.view("upper").navFileContainerEl : await d.reveal(target.path);
    if (row) d.dom.dropFiles(row, [{ name, arrayBuffer: () => new Promise(resolve => { d.clock.setTimeout(() => resolve(Buffer.from("png")), wait); }) }]);
  }],
  [2, ({ d }, random) => d.app.fileManager.createNewFile(null, random.pick(["Work/New", "Other/x", "quick", "Guides/x", "NewTop/x", "Work/Sub/Deep/note"]) + random.int(0, 999), "md", "new")],
  [3, ({ d, identity }, random) => { identity.state.rules = random.pick(RULES); d.app.workspace.trigger("orbit-access:changed"); }],
  [2, ({ d, identity }, random) => { identity.state.actor = random.pick(["maint", "bob", "bob", null]); d.app.workspace.trigger("orbit-identity:changed"); }],
  [1, ({ identity }, random) => { identity.state.loading = random.bool(0.3); }],
  [1, ({ d, sync }, random) => { sync.state.maintainers = random.pick([["maint"], ["maint", "bob"], ["ann"]]); d.app.workspace.trigger("orbit-sync:team-settings"); }],
];

test("whatever order changes, waits and lost rights take, nothing is written without a right, lost, or moved without a record", async () => {
  const landed = { moves: 0, imports: 0 };
  await forAll({
    name: "rights", trials: TRIALS, gen: random => random.seed,
    async check(seed) {
      const random = createRandom(seed);
      const world = await open(random);
      const { d, identity, sync } = world;
      const running = [];
      for (let step = random.int(10, 18); step > 0; step -= 1) {
        const action = random.weighted(ACTIONS);
        running.push((async () => action(world, random))().catch(error => { if (error instanceof TypeError) throw error; }));
        if (random.bool()) await d.clock.advance(random.int(0, 12));
      }
      await d.on(Promise.all(running));
      const recorded = (await d.history()).flatMap(entry => (entry.changes ?? []).filter(change => change.kind === "path").map(change => change.from + " > " + change.to));
      assert.deepEqual(world.refusedWrites, []);
      const left = [...world.moved];
      const take = move => left.includes(move) && left.splice(left.indexOf(move), 1).length > 0;
      assert.deepEqual(recorded.filter(move => !take(move)), [], "recorded, but never moved");
      while (left.length) {
        const move = left.shift();
        assert.ok(take(move.split(" > ").reverse().join(" > ")), "moved, neither recorded nor taken back: " + move);
      }
      landed.moves += world.moved.length;
      landed.imports += d.paths().filter(path => path.includes("/import ")).length;
      const texts = d.paths().map(path => d.text(path) ?? "");
      assert.deepEqual([...PAGES.keys(), "me"].filter(page => !texts.some(text => text.includes("page " + page + "#"))), []);
      Object.assign(identity.state, { actor: "maint", loading: false, rules: {} });
      sync.state.maintainers = ["maint"];
      await d.on(d.app.vault.createFolder("Last"));
      const page = world.items().find(isPage);
      await d.on(d.plugin.moveToFolder([page], d.item("Last")));
      assert.ok(page.path.startsWith("Last/"), "the queue still works: " + page.path);
      await d.dispose();
    },
  });
  assert.ok(landed.moves > 0 && landed.imports > 0, JSON.stringify(landed));
});
