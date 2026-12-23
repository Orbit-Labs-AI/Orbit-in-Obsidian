import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const R = require("../lifecycle-service.js");
const { LifecycleMonitor, electDevice, buildRank, compareRank, digestOf, lastStamp, AWAY_MS } = R;
const PTYPES = "leak partial-operation forked orphan-attachment unreadable-operation registry-missing registry-changed registry-unregistered registry-unreadable expired-batch cycle dangling-record".split(" ");
const { place } = require("../store-layout.js");
const { teamFileUnavailable } = require("../team-file.js");

const NOTICE_KEY = /^[A-Za-z0-9._:-]{1,128}$/;
const DECLARATION = JSON.stringify({ version: 1, registries: [{ id: "attachments", path: "Attachments/清单.json", format: "teamhub-attachments" }] });
const ARCHIVED = "Archive/2026-12-04-页/Attachments/x.png";
const row = (path, notes) => ({ path, sha256: "00", bytes: 3, kind: "original", original_names: ["x.png"], source: "s", registered: "2026-12-01", tags: [], related_notes: notes });
const archiveOp = { schema: 1, id: "11111111-1111-4111-8111-111111111111", action: "archive", actor: "bob", device: "dev-b", at: "2026-12-04T01:00:00.000Z", state: "applied",
  documents: [{ path: "页.md", to: "Archive/2026-12-04-页/页.md", documentId: "" }], items: [], attachments: [{ path: "Attachments/x.png", to: ARCHIVED, choice: "archive", done: true }], supersedes: [], restores: [], errors: [] };

function setup({ actor = "maint", device = "dev-a", admins = ["maint"], devices = [], ops = [archiveOp], findings = [], files = null, olderNotify = false } = {}) {
  const store = new Map(files || [
    ["Tools/obsidian/registries.json", DECLARATION],
    ["Attachments/清单.json", R.serialize({ version: 1, assets: [row("Attachments/x.png", ["页.md"])] })],
    [ARCHIVED, "png"],
    ["Archive/2026-12-04-页/页.md", "![](../Attachments/x.png)"],
  ]);
  const children = folder => {
    const out = new Map();
    for (const key of store.keys()) {
      if (folder && !key.startsWith(folder + "/")) continue;
      const rest = folder ? key.slice(folder.length + 1) : key;
      const head = rest.split("/")[0], path = folder ? folder + "/" + head : head;
      if (rest.includes("/")) out.set(path, { path, name: head, get children() { return children(path); } });
      else out.set(path, { path, name: head, stat: { size: store.get(key).length } });
    }
    return [...out.values()];
  };
  const fileAt = path => store.has(path) ? { path, stat: { size: store.get(path).length } } : [...store.keys()].some(key => key.startsWith(path + "/")) ? { path, children: children(path) } : null;
  const adapter = {
    exists: async path => Boolean(fileAt(path)),
    read: async path => { if (!store.has(path)) throw new Error("ENOENT"); return store.get(path); },
    write: async (path, text) => { store.set(path, text); },
    append: async (path, text) => { store.set(path, (store.get(path) || "") + text); },
    stat: async path => store.has(path) ? { size: store.get(path).length, mtime: 1 } : null,
    list: async folder => { const list = children(folder); return { files: list.filter(entry => !entry.children).map(entry => entry.path), folders: list.filter(entry => entry.children).map(entry => entry.path) }; },
  };
  const posted = [], local = new Map(), issues = [];
  const app = {
    vault: { adapter, configDir: ".obsidian", getRoot: () => ({ children: children("") }), cachedRead: async file => store.get(file.path) },
    metadataCache: { resolvedLinks: {}, isCacheClean: () => true },
    workspace: { on: () => ({}), offref: () => {}, trigger: () => {} },
    loadLocalStorage: key => local.get(key) ?? null, saveLocalStorage: (key, value) => local.set(key, value),
    plugins: { plugins: { "orbit-notify": { api: { postNotice: async notice => { posted.push({ ...notice, from: "member" }); return { notice: { id: "n" + posted.length } }; },
      ...(olderNotify ? {} : { postSystemNotice: async notice => { posted.push({ ...notice, from: "orbit" }); return { notice: { id: "n" + posted.length } }; } }) } } } },
  };
  const plugin = { app, isAdmin: login => admins.includes(login), admins: () => admins, devices: new Map(devices.map(record => ["Collaboration/state/devices/" + record.login + "--" + record.device + ".json", { stat: "1:1", record, problem: "" }])), suiteBuild: () => "0.1.0+2026.12.04-dev.19", workspaceService: { ensureFolder: async () => {} }, setIssue: (key, error) => issues.push([key, error?.message || null]) };
  let scans = 0, active = 0, most = 0;
  const service = {
    plugin, app, applying: null, logger: () => null, actor: () => actor, device: () => device,
    exists: path => Boolean(fileAt(path)), fileAt, follow: path => path, operations: () => ops, facts: () => ({ reverted: new Set() }), load: async () => {},
    scan: async () => { scans++; active++; most = Math.max(most, active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return { at: "", counts: {}, findings }; },
  };
  const monitor = new LifecycleMonitor(service);
  return { monitor, store, posted, issues, stats: () => ({ scans, most }) };
}

const manifestPaths = store => JSON.parse(store.get("Attachments/清单.json")).assets.map(entry => [entry.path, entry.related_notes]);

describe("the lifecycle monitor", () => {
  it("a registry change comes from the verified team file, even if the disk cache says otherwise", async () => {
    const { monitor, store } = setup();
    const path = "Tools/obsidian/registries.json";
    store.set(path, JSON.stringify({ version: 1, archive: { retentionDays: 1 }, registries: [] }));
    assert.equal((await monitor.declarations()).retentionDays, 1);
    monitor.app.plugins.enabledPlugins = new Set(["orbit-sync"]);
    await assert.rejects(monitor.declarations());
    const api = { readTeamFile: async name => { assert.equal(name, "registries.json"); return DECLARATION; } };
    monitor.app.plugins.plugins["orbit-sync"] = { api };
    const verified = await monitor.declarations();
    assert.equal(verified.retentionDays, 30);
    assert.equal(verified.registries[0]?.id, "attachments");
    store.delete(path);
    assert.equal((await monitor.declarations()).registries.length, 1);
    api.readTeamFile = async () => { throw Error("git unavailable"); };
    await assert.rejects(monitor.declarations());
  });

  it("every device elects the same acting device from the maintainers' device records, and an older build never wins", () => {
    const records = [
      { login: "maint", device: "zeta", build: "0.1.0+2026.12.04-dev.19" },
      { login: "maint", device: "alpha", build: "0.1.0+2026.12.04-dev.18" },
      { login: "bob", device: "aaa", build: "0.1.0+2026.12.05-dev.20" },
      { login: "maint", device: "beta", build: "0.1.0+2026.12.04-dev.19" },
    ];
    const one = electDevice(records, { admins: ["maint"] });
    const two = electDevice([...records].reverse(), { admins: ["maint"] });
    assert.deepEqual([one.device, one.candidates], ["beta", 3]);
    assert.deepEqual(two, one);
    assert.equal(electDevice(records, { admins: ["maint"], device: "omega", build: "0.1.0+2026.12.05-dev.20" }).device, "omega");
    const order = ["0.1.1+2026.12.01", "0.1.0+2026.12.04", "0.1.0+2026.12.04-dev.19", "0.1.0+2026.12.04-dev.18", "0.0.9+2026.11.09-dev.4", "unknown"].map(build => buildRank(build));
    for (let index = 1; index < order.length; index++) assert.ok(compareRank(order[index - 1], order[index]) > 0, index);
  });

  it("the digest is one notice for all findings that need a person, keyed by day and counts", () => {
    const findings = [{ type: "leak" }, { type: "leak" }, { type: "registry-missing", count: 3 }, { type: "dangling", written: "derived" }, { type: "registry-history", count: 9 }];
    const digest = digestOf(findings, { now: Date.parse("2026-12-04T05:00:00.000Z") });
    assert.equal(digest.total, 5);
    assert.deepEqual(digest.counts, { leak: 2, "registry-missing": 3 });
    assert.match(digest.key, NOTICE_KEY);
    assert.ok(digest.key.startsWith("lifecycle-digest-2026-12-04-"));
    assert.ok(digest.title.length <= 120 && !/[\r\n]/.test(digest.title));
    assert.ok(digest.body.length <= 2000);
    assert.equal(digestOf([...findings].reverse(), { now: Date.parse("2026-12-04T23:00:00.000Z") }).key, digest.key);
    assert.equal(digestOf([{ type: "dangling" }, { type: "registry-history" }]), null);
  });

  it("the digest says in the interface language what was found and what helps, for every type, and fits into a notice", () => {
    const i18n = require("../../orbit-core/runtime/i18n.js"), findings = PTYPES.map(type => ({ type, count: 123456 }));
    try {
      for (const [language, line] of [["en", "- 3 × Registry rows whose file is gone: Bring the files back or remove their rows from the registry."], ["zh-CN", "- 3 项登记表里文件已不在的行：找回这些文件，或从登记表中移除它们的行。"]]) {
        i18n.configureI18n({ language, catalogs: [require("../../orbit-core/locales/collab/lifecycle.js")] });
        assert.equal(digestOf([{ type: "registry-missing", count: 3 }]).body.split("\n")[1], line);
        const { body } = digestOf(findings), lines = body.split("\n");
        assert.ok(body.length < 1990, String(body.length));
        assert.equal(lines.length, PTYPES.length + 2);
        assert.match(lines.at(-1), /lifecycle\.scan/);
        for (const text of lines) assert.equal(/\p{Script=Han}/u.test(text), language === "zh-CN", text);
        for (const text of lines) assert.ok(!PTYPES.some(type => text.includes("× " + type) || text.includes("项" + type)), text);
      }
    } finally { i18n.configureI18n({ language: "zh-CN", catalogs: [] }); }
  });

  it("the acting maintainers' device repairs a registry once, logs the repair with its undo and posts one digest", async () => {
    const { monitor, store, posted } = setup({ findings: [{ type: "leak", written: "person" }] });
    const health = await monitor.pass("test", { trace: true });
    assert.equal(health.acting, true);
    assert.deepEqual(manifestPaths(store), [[ARCHIVED, []]]);
    assert.deepEqual(health.registries.map(entry => [entry.id, entry.state, entry.changes]), [["attachments", "updated", 1]]);
    const log = await monitor.log({});
    assert.equal(log.entries.length, 1);
    assert.equal(log.entries[0].action, "registry.update");
    assert.deepEqual(log.entries[0].changes[0].path, ["Attachments/x.png", ARCHIVED]);
    assert.ok(log.entries[0].undo.length > 0);
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0].to, ["maint"]);
    assert.equal(posted[0].from, "orbit", "the digest comes from Orbit itself, so the one maintainer whose device posts it receives it too");
    assert.match(posted[0].key, /^lifecycle-digest-\d{4}-\d\d-\d\d-[0-9a-f]{8}$/, "with the key that makes a second post of the same digest a no-op on every device");
    const again = await monitor.pass("test", { trace: true });
    assert.deepEqual(again.registries.map(entry => entry.state), ["current"]);
    assert.equal((await monitor.log({})).entries.length, 1);
    assert.equal(posted.length, 1);
    monitor.dispose();
  });

  it("a device that is not elected only watches: it reports the repair as pending and writes nothing", async () => {
    for (const options of [{ actor: "bob", device: "dev-b" }, { device: "zz-second", devices: [{ login: "maint", device: "aa-first", build: "0.1.0+2026.12.04-dev.19" }] }]) {
      const { monitor, store, posted } = setup({ ...options, findings: [{ type: "leak", written: "person" }] });
      const before = store.get("Attachments/清单.json");
      const health = await monitor.pass("test", { trace: true });
      assert.equal(health.acting, false);
      assert.equal(store.get("Attachments/清单.json"), before);
      assert.deepEqual(health.registries.map(entry => entry.state), ["pending"]);
      assert.equal(health.counts["registry-pending"], 1);
      assert.equal((await monitor.log({})).entries.length, 0);
      assert.equal(posted.length, 0);
      monitor.dispose();
    }
  });

  it("the finalizer of an operation writes the registry on a maintainer's device and leaves it to the maintainers on a member's", async () => {
    const member = setup({ actor: "bob", device: "dev-b", ops: [] });
    const before = member.store.get("Attachments/清单.json");
    const waiting = await member.monitor.finalize(archiveOp);
    assert.deepEqual(waiting.map(entry => entry.state), ["pending"]);
    assert.equal(member.store.get("Attachments/清单.json"), before);
    const maintainer = setup({ ops: [] });
    const done = await maintainer.monitor.finalize({ ...archiveOp, state: "planned" });
    assert.deepEqual(done.map(entry => entry.state), ["updated"]);
    assert.deepEqual(manifestPaths(maintainer.store), [[ARCHIVED, []]]);
    assert.equal((await maintainer.monitor.log({})).entries[0].cause, "operation:" + archiveOp.id);
  });

  it("an edit that adds or drops a Markdown link to a registered file updates that row's notes at the next pass (the write barrier for edits)", async () => {
    const files = [
      ["Tools/obsidian/registries.json", DECLARATION],
      ["Attachments/清单.json", R.serialize({ version: 1, assets: [{ ...row("Attachments/x.png", ["旧.md"]), bytes: 3 }] })],
      ["Attachments/x.png", "png"],
      ["新.md", "![](Attachments/x.png)"],
      ["旧.md", "no link any more"],
    ];
    const { monitor, store } = setup({ ops: [], files });
    monitor.started = true;
    monitor.touched(["新.md", "旧.md", "Attachments/x.png"]);
    await monitor.pass("test");
    assert.deepEqual(manifestPaths(store), [["Attachments/x.png", ["新.md"]]]);
    assert.equal(monitor.dirtyNotes.size, 0);
    monitor.dispose();
  });

it("a maintainer device not seen for 48 hours is skipped, so a retired device never holds the repairs", () => {
    const now = Date.parse("2026-12-10T12:00:00.000Z");
    const records = [
      { login: "maint", device: "aaa", build: "0.1.0+2026.12.05-dev.20", at: "2026-12-05T00:00:00.000Z" },
      { login: "maint", device: "bbb", build: "0.1.0+2026.12.04-dev.19", at: "2026-12-04T00:00:00.000Z" },
    ];
    const away = electDevice(records, { admins: ["maint"], now, seen: new Map([["aaa", now - AWAY_MS - 1], ["bbb", now - 3600000]]) });
    assert.deepEqual(away, { device: "bbb", candidates: 2, present: 1, away: ["aaa"] });
    const back = electDevice(records, { admins: ["maint"], now, seen: new Map([["aaa", now - 60000], ["bbb", now - 3600000]]) });
    assert.equal(back.device, "aaa");
    const recordOnly = electDevice([{ ...records[0], at: new Date(now - 3600000).toISOString() }, records[1]], { admins: ["maint"], now, seen: new Map() });
    assert.equal(recordOnly.device, "aaa");
    assert.equal(AWAY_MS, 172800000);
  });

  it("every device reaches the same choice from the same records, in any order and whichever device asks", () => {
    const now = Date.parse("2026-12-10T12:00:00.000Z");
    const records = ["ccc", "aaa", "bbb"].map((device, index) => ({ login: "maint", device, build: "0.1.0+2026.12.04-dev.19", at: new Date(now - (index + 1) * 86400000 * 3).toISOString() }));
    const seen = new Map([["ccc", now - 1000], ["aaa", now - 3 * 86400000], ["bbb", now - 2000]]);
    const answers = ["aaa", "bbb", "ccc"].flatMap(device => [records, [...records].reverse()].map(list => electDevice(list, { admins: ["maint"], device, build: "0.1.0+2026.12.04-dev.19", now, seen }).device));
    assert.deepEqual(new Set(answers), new Set(["bbb"]));
    const nobody = electDevice(records, { admins: ["maint"], now: now + 30 * 86400000, seen });
    assert.deepEqual([nobody.device, nobody.present], ["aaa", 0]);
  });

  it("presence is the last time in each maintainer device's diagnostics file of this month or the last", async () => {
    const { monitor, store } = setup({ ops: [] });
    const month = new Date().toISOString().slice(0, 7);
    store.set(place("diagnostics") + "/" + month + "/maint--dev-a.jsonl", '{"ts":"2026-12-01T00:00:00.000Z"}\n{"ts":"2026-12-03T12:00:00.000Z"}\n');
    store.set(place("diagnostics") + "/" + month + "/bob--dev-b.jsonl", '{"ts":"2026-12-04T00:00:00.000Z"}\n');
    const seen = await monitor.presence();
    assert.deepEqual([...seen], [["dev-a", Date.parse("2026-12-03T12:00:00.000Z")]]);
    assert.equal(lastStamp('{"ts":"2026-12-03T12:00:00.000Z"}\nbroken\n'), Date.parse("2026-12-03T12:00:00.000Z"));
  });

  it("a registry write by a pass does not ask for another pass by its own write", async () => {
    const { monitor } = setup({ findings: [] });
    monitor.started = true;
    await monitor.pass("test");
    assert.equal(monitor.wanted, null);
    monitor.touched(["Attachments/清单.json"]);
    assert.equal(monitor.wanted, null);
    monitor.touched(["Attachments/清单.json", "页.md"]);
    assert.notEqual(monitor.wanted, null);
    monitor.dispose();
  });

  it("background repairs wait while Orbit Sync has commits to pull or a merge to finish", async () => {
    const { monitor, store } = setup({ findings: [] });
    const before = store.get("Attachments/清单.json");
    monitor.app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => DECLARATION, status: () => ({ behind: 2, conflicts: 0, waitingMerge: [] }) } };
    const health = await monitor.pass("test");
    assert.equal(health.acting, true);
    assert.deepEqual(health.registries.map(entry => entry.state), ["pending"]);
    assert.equal(store.get("Attachments/清单.json"), before);
    monitor.app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => DECLARATION, status: () => ({ behind: 0, conflicts: 0, waitingMerge: [] }) } };
    assert.deepEqual((await monitor.pass("test")).registries.map(entry => entry.state), ["updated"]);
    monitor.dispose();
  });

  for (const [what, api] of [["still runs its older build during an update", {}], ["cannot verify the team's files yet", { readTeamFile: async () => { throw teamFileUnavailable(); } }]]) {
    it("while Orbit Sync " + what + ", the check asks nobody to look and goes on by itself", async () => {
      for (const [actor, registry] of [["maint", "updated"], ["bob", "pending"]]) {
        const { monitor, issues } = setup({ actor }), { plugins } = monitor.app, status = () => ({ behind: 0, conflicts: 0 });
        monitor.retryMs = 5;
        plugins.enabledPlugins = new Set(["orbit-sync"]);
        plugins.plugins["orbit-sync"] = { api: { status, ...api } };
        assert.equal((await monitor.pass("start", { trace: true })).state, "failed");
        assert.deepEqual(issues, [["lifecycle-monitor", null]]);
        plugins.plugins["orbit-sync"] = { api: { status, readTeamFile: async () => DECLARATION } };
        for (let waited = 0; monitor.healthValue.errors.length && waited < 3000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
        assert.deepEqual([monitor.healthValue.errors, monitor.healthValue.registries.map(entry => entry.state)], [[], [registry]]);
        monitor.dispose();
      }
    });
  }

  it("a check that cannot be made for another reason asks a person to look, and names only that reason", async () => {
    const { monitor, issues } = setup();
    monitor.app.plugins.enabledPlugins = new Set(["orbit-sync"]);
    monitor.service.scan = async () => { throw new Error("The disk does not answer."); };
    await monitor.pass("start", { trace: true });
    assert.deepEqual(issues, [["lifecycle-monitor", "scan: The disk does not answer."]]);
    monitor.dispose();
  });

  it("the digest counts unused files only inside the attachment folders: tools, code and settings elsewhere are no person's to-do", async () => {
    const files = [["Tools/obsidian/registries.json", DECLARATION], ["Attachments/清单.json", R.serialize({ version: 1, assets: [row("Attachments/x.png", [])] })], ["Attachments/x.png", "png"]];
    const { monitor, posted } = setup({ ops: [], files, findings: [{ type: "orphan-attachment", path: "Tools/teamhub/cli.py", users: [] }, { type: "orphan-attachment", path: "Attachments/loose.png", users: [] }, { type: "orphan-attachment", path: "Tools/obsidian/sync.json", users: [] }] });
    const health = await monitor.pass("test", { trace: true });
    assert.deepEqual([health.counts["orphan-attachment"], health.counts["unused-file"], health.needPerson], [1, 2, 1]);
    assert.equal(posted.length, 1);
    assert.match(posted[0].body, /1 × Attachments that no note or canvas uses/);
    monitor.dispose();
  });

  it("a registry's own file is no attachment that nobody uses, whatever its name, and asks nobody to look", async () => {
    const orphan = path => ({ type: "orphan-attachment", path, written: "person" });
    const { monitor } = setup({ ops: [], findings: [orphan("Attachments/清单.json"), orphan("Attachments/x.png")] });
    const health = await monitor.pass("test", { trace: true });
    assert.deepEqual(health.findings.filter(({ path }) => path).map(({ type, path }) => [type, path]), [["unused-file", "Attachments/清单.json"], ["orphan-attachment", "Attachments/x.png"]]);
    monitor.dispose();
  });

  it("a mistake in registries.json is reported to the maintainers with the name of the entry, and the other entries go on", async () => {
    const entry = { id: "attachments", path: "Attachments/清单.json", format: "teamhub-attachments" };
    for (const [text, reason] of [[JSON.stringify({ version: 1, registries: [entry, { ...entry, id: "guides", owner: "maint" }] }), "guides"], ["{ not JSON", "not JSON"]]) {
      const { monitor, store, posted } = setup();
      store.set("Tools/obsidian/registries.json", text);
      const health = await monitor.pass("test", { trace: true });
      assert.deepEqual(health.findings.filter(({ type }) => type === "registry-unreadable"), [{ type: "registry-unreadable", path: "Tools/obsidian/registries.json", reason, written: "person" }]);
      assert.deepEqual([health.state, health.registries.map(({ id, state }) => [id, state]), posted.length], ["attention", reason === "guides" ? [["attachments", "updated"]] : [], 1]);
      monitor.dispose();
    }
  });

  it("a repair deferred while Orbit Sync is behind is written by itself once the sync is ready, with no vault event, and the log names the pass", async () => {
    const { monitor, store } = setup({ findings: [] });
    monitor.retryMs = 5;
    let behind = 1;
    monitor.app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => DECLARATION, status: () => ({ behind, conflicts: 0, waitingMerge: [] }), conflicts: () => [] } };
    const first = await monitor.pass("pull");
    assert.deepEqual(first.registries.map(entry => [entry.state, entry.reason]), [["pending", "sync-behind"]]);
    assert.equal(first.counts["registry-pending"], 1);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(manifestPaths(store)[0][0], "Attachments/x.png");
    behind = 0;
    for (let waited = 0; manifestPaths(store)[0][0] !== ARCHIVED && waited < 3000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(manifestPaths(store), [[ARCHIVED, []]]);
    for (let waited = 0; monitor.running && waited < 1000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await monitor.log({})).entries[0].cause, "pass:retry");
    assert.deepEqual(monitor.healthValue.registries.map(entry => [entry.state, entry.reason]), [["updated", undefined]]);
    assert.equal(monitor.retryTimer, null);
    monitor.dispose();
  });

  it("a conflict on another file does not hold a registry repair; a conflict on the registry file itself does", async () => {
    const { monitor, store } = setup({ findings: [] });
    let conflicts = [{ path: "Attachments/清单.json" }];
    monitor.app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => DECLARATION, status: () => ({ behind: 0, conflicts: conflicts.length, waitingMerge: [] }), conflicts: () => conflicts } };
    const held = await monitor.pass("test");
    assert.deepEqual(held.registries.map(entry => [entry.state, entry.reason]), [["pending", "sync-conflict"]]);
    conflicts = [{ path: "公司/别的页.md" }];
    const written = await monitor.pass("test");
    assert.deepEqual(written.registries.map(entry => entry.state), ["updated"]);
    assert.deepEqual(manifestPaths(store), [[ARCHIVED, []]]);
    monitor.dispose();
  });

  it("passes never run two at once: a request during a pass waits for it", async () => {
    const { monitor, stats } = setup();
    await Promise.all([monitor.pass("one", { trace: true }), monitor.pass("two", { trace: true }), monitor.health({ refresh: true })]);
    assert.equal(stats().most, 1);
    monitor.dispose();
  });

  it("the action log reads newest first, skips broken lines and checks its inputs", async () => {
    const { monitor, store } = setup();
    await monitor.record({ action: "collect", target: "t", cause: "c", summary: "first", undo: "u" });
    await monitor.record({ action: "operation.resume", target: "t", cause: "c", summary: "second", undo: "u" });
    const path = [...store.keys()].find(key => key.endsWith(".actions.jsonl"));
    store.set(path, store.get(path) + "not json\n");
    const log = await monitor.log({ limit: 5 });
    assert.deepEqual(log.entries.map(entry => entry.summary).sort(), ["first", "second"]);
    assert.ok(log.entries[0].at >= log.entries[1].at);
    assert.equal(log.problems.length, 1);
    assert.deepEqual(log.operations.map(op => [op.id, op.action, op.attachments[0].to]), [[archiveOp.id, "archive", ARCHIVED]]);
    await assert.rejects(monitor.log({ limit: 0 }));
    await assert.rejects(monitor.log({ since: "yesterday" }));
    await assert.rejects(monitor.health({ refresh: "yes" }));
  });

  it("with an older Notify that has no Orbit notices the digest still goes out as before, with its key", async () => {
    const { monitor, posted } = setup({ olderNotify: true, findings: [{ type: "leak", written: "person" }] });
    await monitor.pass("test", { trace: true });
    assert.equal(posted.length, 1);
    assert.equal(posted[0].from, "member");
    assert.match(posted[0].key, /^lifecycle-digest-/);
    monitor.dispose();
  });

  it("SL-P1-9: iso() returns 0 on equal instants and monitor.log() resolves non-UTC since to UTC YYYY-MM folder", async () => {
    const { _ } = require("../reference-providers.js");
    assert.equal(_.iso("2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00Z"), 0);
    assert.equal(_.iso("2026-12-01T08:00:00+08:00", "2026-12-01T00:00:00.000Z"), 0);
    const { monitor, store } = setup({ ops: [] });
    const novEntry = JSON.stringify({
      schema: 1, id: "00000000-0000-4000-8000-000000000011", at: "2026-11-30T20:00:00.000Z",
      device: "dev-a", actor: "maint", action: "collect", target: "t", cause: "c", summary: "nov-late", undo: "u", changes: [],
    }) + "\n";
    store.set(place("lifecycle") + "/2026-11/dev-a.actions.jsonl", novEntry);
    const res1 = await monitor.log({ since: "2026-12-01T01:00:00+08:00" });
    assert.deepEqual(res1.entries.map(e => e.summary), ["nov-late"]);
    const res2 = await monitor.log({ since: "Nov 30, 2026 17:00:00 UTC" });
    assert.deepEqual(res2.entries.map(e => e.summary), ["nov-late"]);
    monitor.dispose();
  });
});
