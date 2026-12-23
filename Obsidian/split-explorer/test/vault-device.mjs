import { readdirSync } from "node:fs";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createDom, createStorage } from "../../orbit-testkit/dom.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { FILE_EXPLORER, sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";
import { parseNote } from "../../orbit-testkit/obsidian/notes.mjs";
import { printsAs } from "../../orbit-testkit/print.mjs";

const access = loader.createSandbox({}).source("orbit-core/collab/access.js");
const PLAIN = Object.freeze(Object.fromEntries(readdirSync(new URL("../../orbit-core/styles/", import.meta.url)).map(name => ["../styles/" + name, ""])));

export const PLUGIN_ID = "orbit-split-explorer";
export const DATA_FILE = ".obsidian/plugins/orbit-split-explorer/data.json";
export const PANES = Object.freeze({ upper: FILE_EXPLORER, middle: "split-explorer-middle", agent: "split-explorer-agent" });
const APP_ID = "test";
const INDEX_LAG_MS = 5;
const START_MS = 3000;
const REVEAL_MS = 100;

export function identityWith({ actor = null, admins = ["maint"], language = "en", rules = {}, enforce = false, protection, managed = true, loading = false, ...api } = {}) {
  const state = { actor, admins, rules, enforce, protection, managed, loading, language };
  let moves = null;
  const plugin = {
    get settings() { return { language: state.language === "en" ? "en" : "zh" }; },
    getActor: () => state.actor,
    api: {
      version: 1,
      getActor: () => state.actor,
      preferences: () => ({ language: state.language }),
      admins: () => [...state.admins],
      journalRevision: () => "1",
      moves: { current: () => moves?.current() ?? Promise.resolve(true), history: path => moves?.history(path) ?? [] },
      access: {
        version: 1,
        can: (action, path, { to = null } = {}) => access.can(state, state.actor, action, path, { to }),
        effective: path => access.effective(state.rules, path),
        rules: () => structuredClone(state.rules),
      },
      ...api,
    },
  };
  return {
    state, plugin: printsAs(plugin, () => "Identity of " + (state.actor ?? "nobody")),
    setMoves(index) { moves?.dispose(); moves = index; },
  };
}

export function syncWith({ maintainers = ["maint"], managed = true, editable = true, local = ["author", "history"], policy = "shared", keys } = {}) {
  const state = { maintainers, managed, editable, local, policy, ...(keys ? { keys } : {}) };
  return { state, plugin: { api: { teamSettings: () => ({ ...state, maintainers: [...state.maintainers] }), status: () => ({ state: "synced" }) } } };
}

export const TEAM_FILES = Object.freeze({
  "Tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: {} }),
  "Tools/obsidian/protection.json": JSON.stringify({ schema: 1, paths: ["AGENTS.md", ".split-explorer", "Guides/", "Tools/"], allow: [] }),
  "Collaboration/store.json": "{}",
});
export const TEAM_PROTECTION = Object.freeze(JSON.parse(TEAM_FILES["Tools/obsidian/protection.json"]));

export async function createDevice({ files = {}, settings = null, deviceId = "aaaaaaaa", storage = {}, clock = createClock(), platform = "darwin", identity = null, sync = null, plugins = {}, enabledPlugins, onProgram = null, offsetMs = 0, config = {}, layout = sidebarWith(PANES.upper, PANES.agent), globals, version, styled = false, coreOnly = false, closed = false } = {}) {
  const disk = createMemoryDisk({
    ".obsidian/app.json": JSON.stringify({ alwaysUpdateLinks: true, ...config }),
    ".obsidian/workspace.json": JSON.stringify(layout),
    ...files,
    ...(settings ? { [DATA_FILE]: JSON.stringify(settings) } : {}),
  }, { clock, platform });
  if (identity) identity.state.protection ??= JSON.parse(files["Tools/obsidian/protection.json"] ?? "null");
  const kept = createStorage(Object.fromEntries(Object.entries({ "split-explorer-device": deviceId, "split-explorer-set-up": "1", ...storage })
    .filter(([, value]) => value !== null).map(([key, value]) => [APP_ID + "-" + key, JSON.stringify(value)])));
  const installed = Object.fromEntries(Object.entries({ "orbit-identity": identity?.plugin, "orbit-sync": sync?.plugin, ...plugins }).filter(([, plugin]) => plugin));
  const logged = [];
  let time, host, sandbox, plugin;

  const start = () => {
    time = clock.device({ offsetMs });
    host = createObsidian({
      clock: time, disk, appId: APP_ID, version, fileExplorer: true, metadataDelay: INDEX_LAG_MS,
      dom: createDom({ clock: time, platform, localStorage: kept }),
      obsidian: { moment: { locale: () => "en" } },
      overrides: styled ? {} : PLAIN,
      globals: { ...globals, console: { ...console, ...Object.fromEntries(["error", "warn"].map(name => [name, (...args) => logged.push(args.map(part => part?.message ?? String(part)).join(" "))])) } },
    });
    sandbox = host.sandbox();
    Object.assign(host.app.plugins.plugins, installed);
    for (const id of enabledPlugins ?? Object.keys(installed)) host.app.plugins.enabledPlugins.add(id);
  };
  const entry = () => {
    const Plugin = coreOnly ? sandbox.source("orbit-core/split-explorer/explorer-core.js").SplitExplorerCorePlugin : sandbox.source("split-explorer/src/plugin.js");
    return {
      ...sandbox.source("split-explorer/manifest.json"),
      Plugin: class extends Plugin {
        onload() {
          plugin = this;
          onProgram?.(device);
          return super.onload();
        }
      },
    };
  };
  const end = () => {
    disk.end();
    time.stop();
    host.dom.dispose();
  };

  const device = {
    clock, disk, logged,
    faults: disk.faults,
    get host() { return host; },
    get dom() { return host.dom; },
    get app() { return host.app; },
    get plugin() { return plugin; },
    get dialog() { return [...host.modals].at(-1) ?? null; },
    view: pane => host.app.workspace.getLeavesOfType(PANES[pane])[0]?.view ?? null,
    row: path => Object.keys(PANES).map(pane => device.view(pane)?.fileItems[path]?.selfEl).find(row => row && host.dom.isShown(row)) ?? null,
    async reveal(path) {
      host.app.internalPlugins.plugins[FILE_EXPLORER].instance.revealInFolder(device.item(path));
      await clock.advance(REVEAL_MS);
      return device.row(path);
    },
    menuItem: icon => [...host.menus].at(-1).items.find(item => item.iconEl.querySelector(".lucide-" + icon))?.dom ?? null,
    notices: () => [...host.messages],
    forgetNotices: () => host.messages.splice(0),
    lastNotice: () => host.messages.at(-1) ?? "",
    source: path => sandbox.source(path),
    item: path => host.app.vault.getAbstractFileByPath(path),
    items: (...paths) => paths.map(path => { const item = device.item(path); if (!item) throw new Error("Nothing is at " + path); return item; }),
    text: path => disk.text(path),
    paths: () => disk.paths().filter(path => !path.startsWith(".obsidian/") && !path.startsWith("Tools/obsidian/")),
    properties: path => parseNote(disk.text(path)).frontmatter ?? null,
    on: work => clock.until(work),
    async settle() {
      for (let round = 0; round < 3; round += 1) {
        await clock.advance(400);
        await clock.until(Promise.all([plugin.vaultWrite, plugin.settingsWrite, plugin.historyWrite, plugin.moves.moveQueue].map(work => Promise.resolve(work).catch(() => {}))));
      }
    },
    async history() {
      await device.settle();
      return clock.until(plugin.loadHistory());
    },
    openSettings: () => host.app.setting.openTabById(PLUGIN_ID),
    setting(name) {
      const rows = [...plugin.settingTab.containerEl.querySelectorAll(".setting-item")];
      return rows.find(row => row.querySelector(".setting-item-name")?.firstChild?.textContent === name) ?? null;
    },
    write(field, text) {
      host.dom.click(field);
      field.select();
      host.dom.type(text);
    },
    async press(row, label) {
      host.dom.click([...row.querySelectorAll("button")].find(button => button.textContent === label));
      await device.settle();
    },
    async confirm() {
      host.dom.click(device.dialog.contentEl.querySelector("button.mod-cta"));
      await device.settle();
    },
    shared: () => disk.paths().filter(path => !path.startsWith(".obsidian/") && !path.startsWith(".git/")),
    async pull(changes, { settle = true } = {}) {
      const { workspace } = host.app;
      const paths = Object.keys(changes);
      const announced = {
        added: paths.filter(path => changes[path] !== null && !disk.exists(path)),
        modified: paths.filter(path => changes[path] !== null && disk.exists(path)),
        deleted: paths.filter(path => changes[path] === null),
      };
      workspace.trigger("orbit-sync:pulling", announced);
      if (identity?.setMoves && announced.added.length && announced.deleted.length) {
        const { PathMoves } = sandbox.source("orbit-collab-core/path-moves.js");
        const commit = { sha: "a".repeat(40), at: clock.now(), changes: [
          ...announced.deleted.map(oldPath => ({ status: "D", oldPath, oldBlob: device.text(oldPath) })),
          ...announced.added.map(path => ({ status: "A", path, newBlob: changes[path] })),
        ] };
        const git = { available: async () => true, head: async () => commit.sha, changes: async () => [commit] };
        const moves = new PathMoves({ app: host.app, index: null, git });
        identity.setMoves(moves);
        await moves.refresh();
      }
      for (const [path, text] of Object.entries(changes)) {
        if (text === null) disk.outside.remove(path);
        else disk.outside.write(path, text);
      }
      workspace.trigger("orbit-sync:pulled", announced);
      if (settle) await device.settle();
    },
    pullFrom(other, options) {
      const theirs = other.shared();
      const changes = Object.fromEntries(theirs.filter(path => device.text(path) !== other.text(path)).map(path => [path, other.text(path)]));
      for (const path of device.shared()) if (!theirs.includes(path)) changes[path] = null;
      return device.pull(changes, options);
    },
    async open({ early = false } = {}) {
      await clock.until(host.start([entry()]));
      if (early) return device;
      await clock.advance(START_MS);
      await device.settle();
      return device;
    },
    async reload() {
      sandbox = host.sandbox();
      return host.load(entry());
    },
    restart(options) {
      end();
      disk.restart();
      start();
      return device.open(options);
    },
    async dispose() {
      identity?.setMoves?.(null);
      for (const id of host.app.plugins.enabledPlugins) if (id !== PLUGIN_ID) host.app.plugins.enabledPlugins.delete(id);
      await clock.until(host.dispose());
      end();
    },
  };
  printsAs(device, () => "device " + deviceId + (identity ? " of " + identity.state.actor : ""));
  start();
  return closed ? device : device.open();
}

export async function team(t, { identity = identityWith({ actor: "bob", enforce: true }), files, ...options } = {}) {
  const d = await createDevice({
    identity, ...options,
    files: { ...TEAM_FILES, "Work/a.md": "a", "Other/b.md": "b", "Guides/g.md": "g", ...files },
  });
  t.after(() => d.dispose());
  return { d, policy: d.plugin.suite, identity };
}
