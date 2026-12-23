import childProcess from "node:child_process";

import { createClock } from "../../../orbit-testkit/clock.mjs";
import { openFolderDisk } from "../../../orbit-testkit/disk.mjs";
import { createDom } from "../../../orbit-testkit/dom.mjs";
import { createGitLab, subcommandOf } from "../../../orbit-testkit/git.mjs";
import loader from "../../../orbit-testkit/loader.cjs";
import { parseYaml } from "../../../orbit-testkit/obsidian/yaml.mjs";
import { describeApp, describeView, printsAs } from "../../../orbit-testkit/print.mjs";
import { createVault, createVaultClasses } from "../../../orbit-testkit/vault.mjs";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const SESSION = "a1b2c3d4e5f6";
export const OTHER_SESSION = "b2c3d4e5f6a1";
export const TEAM = Object.freeze([
  { id: "alice", label: "Alice", aliases: [] }, { id: "bob", label: "小鲍", aliases: [] },
  { id: "carol", label: "Carol", aliases: [] }, { id: "dave", label: "Dave", aliases: [] },
]);
export const IDENTITY_STEPS = Object.freeze(["identity:actor", "identity:journal", "identity:workspace", "identity:reminders"]);
export const PLUGIN_FOLDER = ".obsidian/plugins/orbit-notify";
const ACCOUNT_FOLDER = "Agent/collaboration/accounts";
const STATE_FILE = "state.json";
const START_MS = 2000;
const QUIET_START_MS = 10 * MINUTE;
const PULL_MS = 1000;

export const timedOut = () => Object.assign(new Error("git timed out"), { killed: true, signal: "SIGTERM", code: null });
export const page = (lines, front = {}) => `---\n${Object.entries(front).map(([name, value]) => `${name}: ${value}\n`).join("")}---\n\n${lines.join("\n")}\n`;

function createCommands(clock, env) {
  const failures = [];
  const plannedFailure = args => {
    const { name, rest } = subcommandOf(args);
    const rule = failures.find(entry => entry.times > 0 && entry.name === name && (!entry.about || rest.some(word => word.includes(entry.about))));
    if (!rule) return null;
    if (rule.skip > 0) {
      rule.skip -= 1;
      return null;
    }
    rule.times -= 1;
    rule.met += 1;
    return rule.failure();
  };
  const own = options => ({ ...options, env: { ...options?.env, HOME: env.HOME, GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: "1" } });
  const pending = () => {
    let finish;
    clock.track(new Promise(resolve => { finish = resolve; }));
    return finish;
  };
  return {
    fail(name, { failure = timedOut, times = 1, about = "", skip = 0 } = {}) {
      const rule = { name, failure, times, about, skip, met: 0 };
      failures.push(rule);
      return rule;
    },
    childProcess: {
      ...childProcess,
      execFile(file, args, options, callback) {
        const finish = pending();
        const failure = plannedFailure(args);
        if (failure) {
          setImmediate(() => { callback(failure, Buffer.alloc(0), Buffer.alloc(0)); finish(); });
          return { kill: () => true };
        }
        return childProcess.execFile(file, args, { ...own(options), timeout: 0 }, (...answer) => { callback(...answer); finish(); });
      },
      spawn(file, args, options) {
        const finish = pending();
        const failure = plannedFailure(args);
        const child = childProcess.spawn(file, failure ? ["rev-parse", "--verify", "--quiet", "refs/planned/failure"] : args, own(options));
        child.once("close", finish);
        child.once("error", finish);
        return child;
      },
    },
  };
}

export function createTeam(t, { files, now } = {}) {
  const clock = createClock(now === undefined ? {} : { now });
  const lab = createGitLab(t, files ? { files } : {});
  const devices = [];
  t.after(() => { for (const device of devices) device.end(); clock.dispose(); });

  const team = {
    clock,
    lab,
    commit(login, changes, { session = "", at = clock.now() } = {}) {
      const trailers = session ? `\n\n${Object.keys(changes).map(path => `Orbit-Editing: ${session} ${encodeURI(path)}`).join("\n")}` : "";
      return lab.push(login, changes, { message: `docs: ${login} edits${trailers}`, at });
    },
    async device(login, name = login, options = {}) {
      const device = createDevice({ team, login, name, ...options });
      devices.push(device);
      await device.start();
      return device;
    },
    async ready(login, name = login, options = {}) {
      const device = await team.device(login, name, options);
      await device.cycle();
      await clock.advance(QUIET_START_MS);
      await device.cycle();
      return device;
    },
    copyAccount(from, to) {
      for (const path of from.accountFiles()) if (path.includes(from.deviceId)) to.disk.outside.write(path, from.disk.text(path));
    },
    async share(...members) {
      for (const from of members) {
        await clock.until(from.flush());
        for (const to of members) if (to !== from) team.copyAccount(from, to);
      }
      for (const member of members) await clock.until(member.reloadAccount());
    },
  };
  return printsAs(team, () => `team with ${devices.length} devices`);
}

function createObsidian({ clock, disk, dom, local }) {
  const classes = createVaultClasses(clock);
  const commands = new Map();
  class Plugin extends classes.Component {
    constructor(app, manifest) {
      super();
      Object.assign(this, { app, manifest });
    }
    addCommand(command) { commands.set(command.id, command); return command; }
    addRibbonIcon(icon, title) { return dom.document.body.createDiv({ attr: { title } }); }
    addStatusBarItem() { return dom.document.body.createDiv(); }
    addSettingTab() {}
    registerHoverLinkSource() {}
    registerView() {}
    loadData() { return vault.readPluginData(this.manifest.dir); }
    saveData(value) { return vault.writePluginData(this.manifest.dir, value); }
  }
  const exports = {
    ...classes, Plugin, parseYaml,
    ItemView: printsAs(class extends classes.Component {}, describeView), Modal: class {}, Notice: class {}, PluginSettingTab: class {}, Setting: class {}, ButtonComponent: class {},
  };
  const vault = createVault(disk, { clock, classes });
  vault.getAbstractFileByPath = path => (path && disk.exists(path) ? new classes.TFile(vault, path) : null);
  const workspace = Object.assign(new classes.Events(), { onLayoutReady: ready => ready(), getLeavesOfType: () => [], getActiveFile: () => null });
  const metadataCache = Object.assign(new classes.Events(), { getFileCache: () => null });
  const app = printsAs({
    appId: "vault", vault, workspace, metadataCache, plugins: { plugins: {}, manifests: {}, enabledPlugins: new Set() },
    loadLocalStorage: key => structuredClone(local.get(key) ?? null), saveLocalStorage: (key, value) => { local.set(key, structuredClone(value)); },
  }, describeApp);
  return { app, exports, commands };
}

function identityOf({ login, members, deviceId, startup, reminders, more }) {
  return {
    version: 1, getActor: () => login, getMembers: () => (startup().reached("identity:journal") ? members : []), errors: () => [], get: () => null, list: () => [], deviceId: () => deviceId,
    workspace: { allowedSource: () => true, scopeLoaded: true, scopeError: "", diagnostics: [], documents: new Map() },
    async request({ operation }) {
      if (!startup().reached("identity:reminders")) throw new Error("Local reminders are not ready.");
      return operation === "reminders.list" ? reminders() : null;
    },
    ...more,
  };
}

let serial = 0;
function createDevice({ team, login, name, members = TEAM, api: more = {}, plugins = {}, reminders = () => [] }) {
  const { clock, lab } = team;
  const folder = lab.clone(login, name);
  serial += 1;
  const deviceId = `${String(serial).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const disk = openFolderDisk(folder, { home: lab.root, clock, owner: name });
  const commands = createCommands(clock, lab.env);
  const local = new Map([["orbit-identity-device", deviceId], ["orbit-notify-device", { bulletinOnStart: false }]]);
  const banners = [];
  let dom = null;
  let plugin = null;
  let app = null;
  let sandbox = null;

  class Notification {
    static permission = "granted";
    constructor(title, { body }) { banners.push(`${title}: ${body}`); }
    close() {}
  }
  const startup = () => sandbox.source("orbit-core/runtime/startup.js").startupScheduler(app);
  const api = identityOf({ login, members, deviceId, startup, reminders, more });

  const device = {
    name, login, deviceId, disk, api, commands, banners, local,
    stateFile: `${PLUGIN_FOLDER}/delivery/${deviceId}/${STATE_FILE}`,
    get plugin() { return plugin; },
    get app() { return app; },
    get window() { return dom.window; },
    source: path => sandbox.source(path),
    async start({ identity = IDENTITY_STEPS } = {}) {
      dom = createDom({ clock });
      dom.window.Notification = Notification;
      const { app: opened, exports } = createObsidian({ clock, disk, dom, local });
      app = opened;
      const files = Object.create(disk.fs, { watch: { value: undefined } });
      sandbox = loader.createSandbox(exports, { builtins: { fs: files, child_process: commands.childProcess }, globals: Object.assign(dom.globals(), { Notification }) });
      const Notify = sandbox.source("orbit-notify/src/plugin.js");
      plugin = new Notify(app, { id: "orbit-notify", dir: PLUGIN_FOLDER, version: "0.0.0" });
      Object.assign(app.plugins.plugins, plugins, { "orbit-identity": { api }, "orbit-notify": plugin });
      await clock.until(plugin.load());
      await device.identityReaches(...identity);
    },
    async identityReaches(...steps) {
      if (!steps.length) return;
      for (const step of steps) startup().signal(step);
      app.workspace.trigger("orbit-identity:changed");
      await clock.advance(START_MS);
    },
    end() {
      plugin?.unload();
      dom?.dispose();
      plugin = dom = null;
    },
    async restart(options) {
      await clock.until(device.flush());
      device.end();
      await clock.settle();
      await device.start(options);
      return device;
    },
    pull: () => lab.git(folder, "pull", "-q", "--ff-only", "origin", lab.branch),
    head: () => lab.head(folder),
    cycle: (options = { feed: true }) => clock.until(plugin.refresh(options)),
    async pulled() {
      device.pull();
      await clock.advance(PULL_MS);
      await device.cycle();
    },
    cursor: () => plugin.delivery.cursor(login)?.head ?? "",
    rows: () => plugin.activity(login).map(row => ({ id: row.id, kind: row.kind, reason: row.reason, path: row.path, sender: row.sender ?? "", line: row.line ?? 0, read: row.read, added: row.added ?? 0, delivery: plugin.delivery.receipt(login, row.id)?.status ?? "" })),
    unread: () => device.rows().filter(row => !row.read),
    async entries() {
      const { api: current, rows } = await clock.until(plugin.snapshot({ fresh: true }));
      return plugin.activityEntries(login, current, rows).map(entry => ({ kind: entry.kind, reason: entry.reason, read: entry.read, reminder: Boolean(entry.reminder) }));
    },
    warnings: () => sandbox.source("orbit-core/runtime/diagnostics.js").sinkOf(app).recent(500, { plugin: "orbit-notify" }).filter(entry => entry.level === "warn" || entry.level === "error"),
    read: (...ids) => plugin.markActivity(ids, true, login),
    flush: () => plugin?.account?.store.flush?.() ?? Promise.resolve(),
    reloadAccount: () => plugin.account?.store.reload?.() ?? Promise.resolve(),
    accountFiles: () => (disk.exists(ACCOUNT_FOLDER) ? disk.paths(ACCOUNT_FOLDER) : []),
  };
  return printsAs(device, () => `device ${name} of ${login}`);
}
