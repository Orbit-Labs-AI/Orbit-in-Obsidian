import { describe, it } from "node:test";
import assert from "node:assert/strict";
import nodeChildProcess from "node:child_process";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk, openFolderDisk } from "../../orbit-testkit/disk.mjs";
import { createGitLab } from "../../orbit-testkit/git.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const FILE = "Tools/obsidian/access.json", PROTECTION = "Tools/obsidian/protection.json", SYNC = "Tools/obsidian/sync.json";
const RULES = { "Finance/": { owners: ["alice"], editors: [] }, "Legal/": { owners: ["carol"], editors: ["carol"] }, "Projects/Old/": { owners: ["maint"], editors: [] } };
const textOf = (rules = RULES, extra = {}) => `${JSON.stringify({ schema: 1, enforce: true, rules, ...extra }, null, 2)}\n`;
const DAMAGED = textOf().replace("],", "]");

class TFolder { constructor(path) { Object.assign(this, { path, name: path.split("/").at(-1), children: [] }); } }

function childProcesses(clock) {
  const tracked = start => (...args) => {
    const child = start(...args);
    clock.track(new Promise(resolve => { for (const event of ["error", "close"]) child.once(event, resolve); }));
    return child;
  };
  return { ...nodeChildProcess, execFile: tracked(nodeChildProcess.execFile), spawn: tracked(nodeChildProcess.spawn) };
}

function events() {
  const handlers = new Map();
  return {
    on(name, handler) { handlers.set(name, [...(handlers.get(name) || []), handler]); return { name, handler }; },
    trigger(name, ...args) { for (const handler of handlers.get(name) || []) handler(...args); },
  };
}

function device(files, { actor = "maint", stored = new Map(), clock = createClock(), disk = createMemoryDisk(files, { clock }) } = {}) {
  const issues = {}, told = [], warnings = [];
  const program = createProgram({ clock, disk, builtins: { child_process: childProcesses(clock) }, obsidian: {
    TFolder, TFile: class {}, MarkdownView: class {}, Modal: class {}, Setting: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {}, EditorSuggest: class {}, setIcon() {}, Notice: class {},
  } });
  const adapter = createAdapter(disk, { clock });
  const app = printsAs({
    vault: {
      ...events(), configDir: ".obsidian", adapter,
      getRoot: () => ({ children: ["Tools", "Finance", "Projects"].map(name => new TFolder(name)) }), getAbstractFileByPath: () => null,
    },
    workspace: { ...events(), getLeavesOfType: () => [] }, metadataCache: { ...events(), getFileCache: () => null },
  }, describeApp);
  const plugin = {
    app, getActor: () => actor, admins: () => ["maint"], isAdmin: login => login === "maint", getMembers: () => [], registerEvent() {},
    logger: { warn: (event, data) => warnings.push([event, data]) }, notifyError: error => told.push(error.message),
    setIssue(key, error) { if (error) issues[key] = error.message; else delete issues[key]; },
    localValue: key => (stored.has(key) ? JSON.parse(stored.get(key)) : null), saveLocalValue: (key, value) => stored.set(key, JSON.stringify(value)),
  };
  program.source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  const host = new (program.source("orbit-identity/src/access.js").AccessHost)(plugin);
  const on = work => clock.until(work);
  return {
    app, clock, disk, faults: disk.faults, host, issues, told, warnings, stored, on, plugin, program,
    load: () => on(host.load()), saved: () => JSON.parse(disk.text(FILE)),
    refused: work => on(Promise.resolve(work).then(() => null, error => error)),
    mayEdit: (path, login = "bob") => host.can("edit", path, { actor: login, doc: null }).ok,
    renamed: async (from, to) => { disk.outside.rename(from, to); host.followRename(new TFolder(to), from); await clock.advance(0); await on(host.queue); },
  };
}
const vault = (access = textOf(), more = {}) => ({ [SYNC]: "{}", ...(access === null ? {} : { [FILE]: access }), ...more });
const unreadable = (box, path = FILE, times = Infinity) => box.faults.fail("readFile", { path, code: "EBUSY", times });

describe("Owners and permissions: a rules file that cannot be read is never written over", () => {
  it("changing one rule keeps every other rule and the enforcement, also when the first look at the file fails", async () => {
    const box = device(vault());
    await box.load();
    unreadable(box, FILE, 1);
    await box.on(box.host.set("Team/", { owners: ["bob"] }));
    assert.deepEqual([box.saved().enforce, Object.keys(box.saved().rules)], [true, ["Finance/", "Legal/", "Projects/Old/", "Team/"]]);
    box.faults.assertUsed();
  });

  it("Save rule, Remove rule and the enforcement switch change nothing while the file cannot be read, and say so", async () => {
    const box = device(vault());
    await box.load();
    unreadable(box);
    for (const change of [() => box.host.set("Team/", { owners: ["bob"] }), () => box.host.remove("Finance/"), () => box.host.setEnforce(false)]) {
      const error = await box.refused(change());
      assert.equal(error?.code, "NOT_READY");
      assert.match(error.message, /No rule was changed: Tools\/obsidian\/access\.json could not be read/);
      assert.equal(box.disk.text(FILE), textOf());
    }
  });

  it("a damaged file, a newer format and a rule that this build does not know are left as they are", async () => {
    const newer = textOf({ ...RULES, "Finance/": { owners: ["alice"], editors: [], until: "2027-01-01" } });
    for (const text of [DAMAGED, "", textOf(RULES, { schema: 2 }), newer]) {
      const box = device(vault(text));
      await box.load();
      const error = await box.refused(box.host.set("Team/", { owners: ["bob"] }));
      assert.match(error?.message || "saved", /No rule was changed: .*Repair the file first/, text.slice(0, 40));
      assert.equal(box.disk.text(FILE), text);
    }
  });

  it("a rule that this device can read but that lies in the private folder survives a change of another rule", async () => {
    const box = device(vault(textOf({ ...RULES, "Private/": { owners: ["maint"] } }), { [PROTECTION]: JSON.stringify({ schema: 1, privateFolder: "Private" }) }));
    await box.load();
    await box.on(box.host.set("Team/", { owners: ["bob"] }));
    assert.ok("Private/" in box.saved().rules && "Team/" in box.saved().rules);
  });

  it("renaming a folder that has a rule leaves an unusable file alone and tells the maintainer that the rule did not follow", async () => {
    const text = textOf({ ...RULES, "Finance/": { owners: ["alice"], editors: [], until: "2027-01-01" } });
    const box = device(vault(text, { "Projects/Old/a.md": "" }));
    await box.load();
    await box.renamed("Projects/Old", "Projects/New");
    assert.equal(box.disk.text(FILE), text);
    assert.match(box.told.join(), /rule for Projects\/Old\/ did not follow the rename to Projects\/New\//);
    const good = device(vault(textOf(), { "Projects/Old/a.md": "" }));
    await good.load();
    await good.renamed("Projects/Old", "Projects/New");
    assert.deepEqual([Object.keys(good.saved().rules), good.told], [["Finance/", "Legal/", "Projects/New/"], []]);
  });

  it("a rule that a pull brings while another one is being saved stays", async () => {
    const box = device(vault());
    await box.load();
    const pulled = textOf({ ...RULES, "Pulled/": { owners: ["bob"] } });
    box.faults.after("readFile", { path: FILE }, () => box.disk.outside.write(FILE, pulled));
    await box.on(box.host.set("Team/", { owners: ["bob"] }));
    assert.deepEqual(Object.keys(box.saved().rules).filter(key => key === "Pulled/" || key === "Team/"), ["Pulled/", "Team/"]);
  });

  it("a change that would make the file too large for every device is refused", async () => {
    const full = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`Area ${String(index).padStart(3, "0")}/`, { owners: ["alice"] }]));
    const box = device(vault(textOf(full)));
    await box.load();
    const error = await box.refused(box.host.set("Team/", { owners: ["bob"] }));
    assert.match(error?.message || "saved", /at most 200 rules/);
    assert.equal(Object.keys(box.saved().rules).length, 200);
  });

  it("a missing file is created with the first rule, and a repaired file can be changed again", async () => {
    const box = device(vault(null));
    await box.load();
    await box.on(box.host.set("Team/", { owners: ["bob"] }));
    assert.deepEqual(box.saved(), { schema: 1, enforce: false, rules: { "Team/": { owners: ["bob"] } } });
    box.disk.outside.write(FILE, DAMAGED);
    assert.equal((await box.refused(box.host.setEnforce(true)))?.code, "NOT_READY");
    box.disk.outside.write(FILE, textOf());
    await box.on(box.host.setEnforce(false));
    assert.deepEqual([box.saved().enforce, Object.keys(box.saved().rules)], [false, Object.keys(RULES)]);
  });
});

describe("Owners and permissions: the interface keeps the rules it read last", () => {
  it("a file that becomes unusable opens no folder: the rules stay, the status names the file, and a repaired file counts at once", async () => {
    const box = device(vault());
    await box.load();
    for (const [text, says] of [[DAMAGED, /access\.json is damaged or comes from a newer version; the rules read last stay in force/], [textOf(RULES, { schema: 2 }), /damaged or comes from a newer version/]]) {
      box.disk.outside.write(FILE, text);
      await box.load();
      assert.deepEqual([box.mayEdit("Finance/a.md"), box.mayEdit("Legal/a.md"), box.mayEdit("Legal/a.md", "carol"), box.host.enforce()], [false, false, true, true]);
      assert.match(box.issues.access, says);
    }
    box.disk.outside.write(FILE, textOf({ "Legal/": { owners: ["carol"], editors: [] } }));
    await box.load();
    assert.deepEqual([box.mayEdit("Finance/a.md"), box.mayEdit("Legal/a.md"), box.issues.access], [true, false, undefined]);
    box.disk.outside.remove(FILE);
    await box.load();
    assert.deepEqual([box.mayEdit("Legal/a.md"), box.host.enforce(), box.issues.access], [true, false, undefined], "a file that is gone holds no rules");
  });

  it("after a restart the rules read before are still in force while the file is damaged", async () => {
    const before = device(vault());
    await before.load();
    const after = device(vault(DAMAGED), { stored: before.stored });
    await after.load();
    assert.deepEqual([after.mayEdit("Finance/a.md"), after.mayEdit("Finance/a.md", "alice"), after.mayEdit("Notes/a.md")], [false, true, true]);
    assert.match(after.issues.access, /access\.json is damaged/);
  });

  it("both rules files are read at the same time, and the private folder counts in the edit rules also when protection.json arrives last", async () => {
    const box = device(vault(textOf({ ...RULES, "Private/": { owners: ["maint"], editors: [] } }), { [PROTECTION]: JSON.stringify({ schema: 1, privateFolder: "Private" }) }));
    const { read } = box.app.vault.adapter, order = [];
    box.app.vault.adapter.read = async path => {
      order.push(`asks ${path}`);
      if (path === PROTECTION) { await new Promise(resolve => box.clock.setTimeout(resolve, 500)); order.push(`has ${path}`); }
      return read(path);
    };
    await box.load();
    assert.deepEqual(order, [`asks ${PROTECTION}`, `asks ${FILE}`, `has ${PROTECTION}`]);
    assert.deepEqual([Object.keys(box.host.rules()), box.host.state.errors.map(error => error.path)], [Object.keys(RULES), ["Private/"]]);
  });

  it("a first start that cannot read the file refuses instead of opening every folder, and reads it again by itself", async t => {
    const box = device(vault());
    t.after(() => box.host.dispose());
    unreadable(box, FILE, 2);
    await box.load();
    const verdict = box.host.can("edit", "Finance/a.md", { actor: "bob", doc: null });
    assert.deepEqual([verdict.ok, verdict.reason, box.host.refusalOf(verdict)?.pending], [false, "loading", true]);
    assert.match(box.issues.access, /access\.json could not be read yet, so notes stay read-only/);
    await box.clock.advance(2000);
    assert.deepEqual([box.host.loaded, box.mayEdit("Finance/a.md"), box.mayEdit("Notes/a.md"), box.issues.access], [true, false, true, undefined]);
  });

  it("a damaged file that never had a readable version restricts nothing, and the status asks a maintainer to repair it", async () => {
    const box = device(vault(DAMAGED));
    await box.load();
    assert.deepEqual([box.host.loaded, box.mayEdit("Finance/a.md")], [true, true]);
    assert.match(box.issues.access, /no earlier version can be read\. A maintainer needs to repair it/);
  });

  it("protected paths stay protected in the interface while protection.json cannot be used", async () => {
    const box = device(vault(null, { [PROTECTION]: JSON.stringify({ schema: 1, paths: ["Guides/"], allow: [] }) }));
    await box.load();
    assert.equal(box.mayEdit("Guides/a.md"), false);
    box.disk.outside.write(PROTECTION, '{ "schema": 1, "paths": ["Guides/" }');
    await box.load();
    assert.equal(box.mayEdit("Guides/a.md"), false);
    assert.match(box.issues.protection, /protection\.json is damaged/);
  });

  it("a protection.json that Orbit Sync does not accept opens no protected folder in the interface either", async () => {
    const protection = extra => JSON.stringify({ schema: 1, paths: ["Guides/"], allow: [], ...extra });
    for (const text of [protection({ schema: 2, paths: ["Other/"] }), protection({ paths: "Guides/" }), protection({ paths: ["/Guides/"] }), protection({ paths: [], topLevel: "yes" }), "[]"]) {
      const box = device(vault(null, { [PROTECTION]: protection() }));
      await box.load();
      box.disk.outside.write(PROTECTION, text);
      await box.load();
      assert.equal(box.mayEdit("Guides/a.md"), false, text);
      assert.match(box.issues.protection || "", /protection\.json is damaged or comes from a newer version; the rules read last stay in force/, text);
    }
  });

  it("without any version of protection.json that can be used, the interface protects the same built-in paths as Orbit Sync", async () => {
    const box = device(vault(null, { [PROTECTION]: "{" })), none = device(vault(null));
    for (const each of [box, none]) await each.load();
    assert.deepEqual(["Guides/a.md", "Tools/obsidian/access.json", "AGENTS.md", "Notes/a.md"].map(path => box.mayEdit(path)), [false, false, false, true]);
    assert.equal(box.mayEdit("Guides/a.md", "maint"), true);
    assert.match(box.issues.protection, /no earlier version can be read\. A maintainer needs to repair it/);
    assert.deepEqual([none.mayEdit("Guides/a.md"), none.issues.protection], [true, undefined], "a missing file protects nothing");
  });

  it("a new device that finds a damaged file takes the newest version from Git that it can read", async t => {
    const lab = createGitLab(t, { files: vault(textOf(RULES, { enforce: false })) });
    const folder = lab.clone("maint", "maint");
    const clock = createClock(), disk = openFolderDisk(folder, { home: lab.root, clock });
    for (const text of [textOf(), DAMAGED]) { disk.outside.write(FILE, text); lab.git(folder, "commit", "-q", "-am", "rules"); }
    const box = device({}, { clock, disk });
    t.after(() => box.host.dispose());
    await box.load();
    assert.deepEqual([box.host.loaded, box.host.enforce(), box.mayEdit("Finance/a.md")], [true, true, false]);
  });
});

describe("Owners and permissions: the enforcement switch in the settings", () => {
  it("a refused change flips the switch back once and shows one message, although setting an Obsidian toggle calls its handler again", async () => {
    const box = device(vault());
    await box.load();
    unreadable(box);
    const toggle = {
      on: true, change: null,
      setValue(value) { if (this.on !== value) { this.on = value; this.change?.(value); } return this; },
      onChange(handler) { this.change = handler; return this; },
    };
    box.host.enforceSwitch(toggle);
    toggle.setValue(false);
    await box.clock.advance(10_000);
    assert.deepEqual([toggle.on, box.told.length], [true, 1]);
  });
});
