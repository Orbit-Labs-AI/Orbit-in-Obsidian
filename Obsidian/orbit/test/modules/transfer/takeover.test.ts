import assert from "node:assert/strict";
import fs, { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { replaceVaultFile } from "../../../src/platform/desktop/replace-file.ts";
import { inspect, openTransfer, transferHost, transferModule, type Kept } from "../../../src/contracts/transfer.ts";
import { systemModule } from "../../../src/contracts/system.ts";
import { contract, implement, offer, Orbit, settings, updateSettings, type Setting } from "../../../src/kernel/index.ts";
import { groupMinutes } from "../../../src/contracts/notify.ts";
import { settingLayout } from "../../../src/contracts/split.ts";
import { Device as TestDevice, World } from "../../kit/world/world.ts";
import transferImpl from "../../../src/modules/transfer/index.ts";
import { switchSummary } from "../../../src/modules/transfer/dialog.ts";
import { Switch, type Device } from "../../../src/modules/transfer/engine.ts";
import { oldPlaces } from "../../../src/modules/transfer/places.ts";
import { loadTransferSupport } from "../../../src/modules/transfer/ready.ts";
import { transferDevice } from "../../../src/platform/services/transfer.ts";
import { createFakeObsidianSyncApp } from "../../platform/obsidian-sync/fake-app.ts";
import { lab } from "../../platform/desktop/git/lab.ts";
import { PERSONAL_LEGACY_PLUGINS, TEAM_LEGACY_PLUGINS, edition } from "../../../src/modules/transfer/plugins.ts";
import { readStore } from "../../../../orbit-testkit/old-stores/index.mjs";

const team = [...TEAM_LEGACY_PLUGINS], personal = [...PERSONAL_LEGACY_PLUGINS];
const yes = () => true;
const proofs = { recordsReady: yes, carrierReady: yes, allSent: yes, listIsLocal: yes, carrierRunning: yes };
const conf = ".obsidian/", plugins = conf + "community-plugins.json", keys = conf + "hotkeys.json";

function setup(ids: readonly string[] = team) {
  const files = new Map<string, string>([[plugins, JSON.stringify(["outside", ...ids, "orbit"])]]);
  const storage: Record<string, string> = {};
  const puts: string[] = [];
  let local: Kept | undefined;
  const machine = {
    config: ".obsidian", installed: () => [...ids], live: () => [] as string[], unsupported: () => false, desktop: true,
    support: { ...proofs }, busy: () => "", current: () => true,
    read: async (path: string) => files.get(path) ?? null,
    exists: async (path: string) => files.has(path) || [...files.keys()].some(key => key.startsWith(path + "/")),
    async replace(path: string, before: string, after: string, check: () => void) {
      check();
      assert.equal(files.get(path), before);
      puts.push(path);
      files.set(path, after);
    },
    async save(value: Kept) { local = structuredClone(value); },
    async saved() { return structuredClone(local); },
    local: (matches: (key: string) => boolean) => Object.fromEntries(Object.entries(storage).filter(([key]) => matches(key))), reload: () => puts.push("reload"), refreshKeys: async () => {},
  } satisfies Device;
  return { files, puts, storage, machine, start: () => new Switch(machine), list: () => JSON.parse(files.get(plugins)!) };
}

describe("a restart chooses which Orbit runs", { tags: ["transfer.plugin-takeover", "transfer.handoff-journal"] }, () => {
  for (const [name, ids] of [["Team", team], ["Personal", personal], ["both", [...new Set([...team, ...personal])]], ["partial", ["orbit-board"]]] as const) {
    it(name + ": installation leaves the old plugins alone, one whole replacement switches to Orbit", async () => {
      const d = setup(ids), old = d.start();
      assert.equal(await old.sleep(), true);
      assert.deepEqual(d.puts, []);
      await Promise.allSettled([old.take(), old.take()]);
      assert.deepEqual(d.puts, [plugins, "reload"]);
      assert.deepEqual(d.list(), ["outside", "orbit"]);
      const next = d.start();
      assert.equal(await next.sleep(), false);
      await next.awake();
      d.files.set(plugins, JSON.stringify(["outside", ...ids, "orbit"]));
      assert.equal(await d.start().sleep(), true);
    });
  }
  for (const race of ["one write", "during staging", "two writes", "list becomes shared"]) {
    it("an intervening plugin list is never overwritten: " + race, async t => {
      const { root, write } = await lab(t), d = setup(["orbit-board"]), waits: number[] = [];
      const list = () => readFile(join(root, plugins), "utf8");
      await write(plugins, d.files.get(plugins)!);
      let attempts = 0;
      const change = async () => write(plugins, JSON.stringify([...JSON.parse(await list()), "other-" + attempts]));
      if (race === "during staging") {
        const open = fs.open;
        t.mock.method(fs, "open", async (...args: Parameters<typeof open>) => {
          const handle = await open(...args);
          if (args[1] === "wx" && attempts === 1) await change();
          return handle;
        });
      }
      const gate = new Switch({
        ...d.machine,
        read: path => path === plugins ? list() : d.machine.read(path),
        async replace(path, before, after, check) {
          attempts++;
          if (race !== "during staging" && (attempts === 1 || race === "two writes")) await change();
          await replaceVaultFile(root, path, before, after, check);
        },
        async wait(ms) {
          waits.push(ms);
          assert.deepEqual(JSON.parse(await list()), ["outside", "orbit-board", "orbit", "other-1"]);
          if (race === "list becomes shared") d.machine.support.listIsLocal = () => false;
        },
      });
      const switched = race === "one write" || race === "during staging";
      if (switched) await gate.take();
      else if (race === "two writes") await assert.rejects(gate.take(), {
        name: "Refusal", says: { zh: "插件列表刚刚有变化，请再按一次。", en: "The plugin list has just changed. Press once more." },
      });
      else await assert.rejects(gate.take(), { code: "shared" });
      assert.deepEqual(waits, [300]);
      assert.equal(attempts, race === "list becomes shared" ? 1 : 2);
      assert.deepEqual(d.puts, switched ? ["reload"] : []);
      assert.deepEqual(JSON.parse(await list()), switched ? ["outside", "orbit", "other-1"]
        : ["outside", "orbit-board", "orbit", "other-1", ...race === "two writes" ? ["other-2"] : []]);
    });
  }
  it("a short write on a full disk is not a plugin list change and never retries", async t => {
    const { root, write } = await lab(t), d = setup(["orbit-board"]), original = d.files.get(plugins)!;
    await write(plugins, original);
    const open = fs.open;
    let writes = 0;
    t.mock.method(fs, "open", async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      if (args[1] === "wx") handle.writeFile = async () => {
        writes++;
        await handle.write("[");
        throw Object.assign(new Error("out of space"), { code: "ENOSPC" });
      };
      return handle;
    });
    const gate = new Switch({
      ...d.machine,
      replace: (path, before, after, check) => replaceVaultFile(root, path, before, after, check),
      async wait() { assert.fail("no retry for a failed staged save"); },
    });
    await assert.rejects(gate.take(), { code: "ENOSPC" });
    assert.equal(writes, 1);
    assert.deepEqual(d.puts, []);
    assert.equal(await readFile(join(root, plugins), "utf8"), original);
    assert.deepEqual(await fs.readdir(join(root, conf)), ["community-plugins.json"]);
  });
  for (const proof of ["carrierReady", "recordsReady", "allSent", "listIsLocal"] as const) {
    it("without " + proof + " not even a backup is written", async () => {
      const d = setup();
      d.machine.support[proof] = () => false;
      await assert.rejects(d.start().take());
      assert.equal(await d.machine.saved(), undefined);
      assert.deepEqual(d.puts, []);
    });
  }
  it("a quota refusal or a lost proof at the last check leaves the old list authoritative", async () => {
    const d = setup();
    const original = d.files.get(plugins);
    const replace = d.machine.replace;
    d.machine.replace = async () => { throw new Error("quota"); };
    await assert.rejects(d.start().take(), /quota/);
    assert.equal(d.files.get(plugins), original);
    d.machine.replace = (...args) => {
      d.machine.support.carrierReady = () => false;
      return replace(...args);
    };
    await assert.rejects(d.start().take(), { code: "preview" });
    assert.equal(d.files.get(plugins), original);
    assert.deepEqual(d.puts, []);
    assert.equal(await d.start().sleep(), true);
  });
  it("old Sync gets busy before replacement: no forced change and no pause", async () => {
    const d = setup();
    const replace = d.machine.replace;
    d.machine.replace = (...args) => {
      d.machine.busy = () => "orbit-sync";
      return replace(...args);
    };
    await assert.rejects(d.start().take(), /orbit-sync/i);
    assert.deepEqual(d.puts, []);
    assert.equal(await d.start().sleep(), true);
  });
  it("Orbit Sync busy refusal explains how to turn it off and refresh; other busy plugins keep the short message", () => {
    const syncDev = setup();
    syncDev.machine.busy = () => "Orbit Sync";
    assert.throws(() => syncDev.start().check(), (err: unknown) => {
      const says = (err as { says?: { zh: string; en: string } })?.says;
      assert.equal(says?.zh, "Orbit Sync 尚未保存或同步完毕，请稍后重试。如果一直如此，请在“设置 → 第三方插件”中关闭 Orbit Sync，再点“刷新”。");
      assert.equal(says?.en, "Orbit Sync has not finished saving or syncing. Try again shortly. If it stays like this, turn off Orbit Sync under Settings → Community plugins, then press Refresh.");
      return true;
    });
    const otherDev = setup();
    otherDev.machine.busy = () => "Obsidian";
    assert.throws(() => otherDev.start().check(), (err: unknown) => {
      const says = (err as { says?: { zh: string; en: string } })?.says;
      assert.equal(says?.zh, "Obsidian 尚未保存或同步完毕，请稍后重试。");
      assert.equal(says?.en, "Obsidian has not finished saving or syncing. Try again shortly.");
      return true;
    });
  });
  it("an incoming list, a running but unlisted plugin and an unreadable list each forbid a writer", async () => {
    const d = setup();
    d.files.set(plugins, '["orbit"]');
    assert.equal(await d.start().sleep(), false);
    d.machine.live = () => ["orbit-board"];
    assert.equal(await d.start().sleep(), true);
    d.machine.live = () => [];
    d.files.set(plugins, '["orbit-sync"]');
    assert.equal(await d.start().sleep(), true);
    d.files.set(plugins, "{");
    assert.equal(await d.start().sleep(), true);
    assert.equal(await d.start().sleep(true), false);
    d.files.delete(plugins);
    assert.equal(await d.start().sleep(true), false);
    d.files.set(plugins, "{");
    await assert.rejects(d.start().take());
    assert.deepEqual(d.puts, []);
  });
  it("Obsidian Git goes with the others at switch time, and nobody writes its timers or the old plugin data", async () => {
    const d = setup([...team, "obsidian-git"]);
    const path = conf + "plugins/obsidian-git/data.json";
    d.files.set(path, '{"autoPullInterval":10,"autoSaveInterval":10}');
    await d.start().take();
    assert.deepEqual(d.list(), ["outside", "orbit"]);
    await d.start().awake();
    assert.equal(d.files.get(path), '{"autoPullInterval":10,"autoSaveInterval":10}');
    assert.equal(d.puts.includes(path), false);
  });
  const notify = conf + "plugins/orbit-notify/data.json", split = conf + "plugins/orbit-split-explorer/data.json";
  async function openSettings(ids: readonly string[]) {
    const byModule = new Map<string, Setting[]>();
    for (const setting of [groupMinutes, settingLayout, ...systemModule.settings]) {
      const id = setting.id.split(".")[0]!;
      byModule.set(id, [...(byModule.get(id) ?? []), setting]);
    }
    const modules = [...byModule].map(([id, list]) => {
      const of = contract({ id, name: { zh: id, en: id }, fixed: true, settings: list });
      return { of, load: async () => ({ default: implement(of, () => ({})) }) };
    });
    const person = ids === team ? "linwei" : "me";
    const world = new World(24), device = new TestDevice(world, modules, person);
    const orbit = await world.finish(Orbit.open(device.host(), modules, {
      workspace: { kind: ids === team ? "team" : "solo", name: "Test" }, person, language: "en",
    }));
    const d = setup(ids);
    await d.start().take();
    return {
      ...d, world, me: orbit.me, close: () => world.finish(orbit.close()),
      awake: (pendingIdentity = false) => world.finish(d.start().awake(orbit.me, pendingIdentity)),
    };
  }

  it("first awake keeps the old team guide local and opens it only until the team chooses, including blank", async () => {
    const d = await openSettings(team);
    try {
      const file = conf + "plugins/orbit-identity/data.json", old = "帮助/" + "manual/".repeat(30) + "团队.md";
      d.files.set(file, JSON.stringify({ guidePage: old }));
      await d.awake();
      const saved = await d.machine.saved();
      assert.equal(saved?.localGuide?.path, old);
      assert.equal(d.me.get(settings, "system"), undefined);
      assert.equal(await d.start().previousGuide("other"), undefined);
      d.files.delete(file);
      const previous = await d.start().previousGuide(d.me.me);
      assert.equal(previous, old);
      const { teamGuide } = await import("../../../src/modules/system/guide/view.ts");
      const opened: string[] = [];
      const link = () => teamGuide(d.me, previous, path => path !== "Missing.md", async path => { opened.push(path); });
      await link()!.onPress();
      const choose = (value: string) => d.world.finish(d.me.call(updateSettings, { for: "team", set: { "system.guide-note": value } }));
      await choose("Shared.md");
      await link()!.onPress();
      await choose("Missing.md");
      assert.equal(link(), undefined);
      await choose("");
      assert.equal(link(), undefined);
      assert.deepEqual(opened, [old, "Shared.md"]);
      await assert.rejects(choose("../outside.md"));
    } finally { await d.close(); }
  });

  it("first awake defers completion until the identity has durable settings", async () => {
    const d = await openSettings(personal);
    try {
      d.files.set(split, '{"splitActive":false}');
      await d.awake(true);
      assert.equal((await d.machine.saved())?.sources, undefined);
      assert.equal(d.me.explain(settingLayout).from, "normal");
      await d.awake();
      assert.equal(d.me.setting(settingLayout), "single");
      assert.ok((await d.machine.saved())?.sources?.includes(split));
    } finally { await d.close(); }
  });

  for (const [why, file, bad] of [
    ["damaged split data ahead of the local off flag", split, "{damaged private data"],
    ["a non-object", notify, "[]"],
    ["a non-finite interval", notify, '{"foldMinutes":1e309}'],
    ["a guide outside the vault", conf + "plugins/orbit-identity/data.json", '{"guidePage":"../private.md"}'],
    ["an unknown layout", split, '{"layout":null}'],
    ["a non-boolean split choice", split, '{"splitActive":"false"}'],
  ] as const) {
    it("first awake retries " + why + " without committing a partial choice", async () => {
      const d = await openSettings(team);
      try {
        d.storage["split-explorer-off"] = '"1"';
        d.files.set(notify, '{"foldMinutes":75}');
        d.files.set(split, '{"layout":"lists"}');
        const original = d.files.get(file) ?? "{}";
        d.files.set(file, bad);
        await assert.rejects(d.awake(), { code: "unreadable" });
        assert.equal((await d.machine.saved())?.sources, undefined);
        assert.equal(d.me.explain(settingLayout).from, "normal");
        assert.equal(d.me.explain(groupMinutes).from, "normal");
        assert.equal(d.files.get(file), bad);
        d.files.set(file, original);
        await d.awake();
        assert.equal(d.me.setting(settingLayout), "lists");
        assert.equal(d.me.setting(groupMinutes), 75);
      } finally { await d.close(); }
    });
  }

  for (const [name, ids] of [["team-dev23", team], ["personal-0.0.12", personal]] as const) {
    it(name + " keeps the notification interval and split choice on first awake without replacing newer choices", async () => {
      for (const [saved, storage, expected, newer] of [
        [{ splitActive: false, layout: "lists" }, {}, "single"],
        [{ splitActive: true, layout: "lists" }, {}, "lists"],
        [{ layout: "panes" }, { "split-explorer-off": '"1"' }, "single"],
        [{ splitActive: false }, { "split-explorer-off": '"0"', "split-explorer-split-off": "1" }, "panes"],
        [{ splitActive: false }, {}, "lists", true],
      ] as const) {
        const d = await openSettings(ids);
        try {
          d.files.set(notify, JSON.stringify({ foldMinutes: 75 }));
          d.files.set(split, JSON.stringify(saved));
          Object.assign(d.storage, storage);
          if (newer) {
            await d.world.finish(d.me.call(updateSettings, { for: "person", set: { [groupMinutes.id]: 30 } }));
            await d.world.finish(d.me.call(updateSettings, { for: "device", set: { [settingLayout.id]: "lists" } }));
            d.files.set(notify, "{damaged private data");
            await assert.rejects(d.awake(), { code: "unreadable" });
            assert.equal((await d.machine.saved())?.sources, undefined);
            d.files.set(notify, JSON.stringify({ foldMinutes: 75 }));
          }
          await d.awake();
          assert.equal(d.me.setting(groupMinutes), newer ? 30 : 75);
          assert.equal(d.me.setting(settingLayout), expected);
          assert.equal(d.me.explain(settingLayout).from, "device");
          assert.equal(d.files.get(notify), JSON.stringify({ foldMinutes: 75 }));
          assert.equal(d.files.get(split), JSON.stringify(saved));
          assert.deepEqual(d.storage, storage);
        } finally { await d.close(); }
      }
    });
    it(name + " reads legacy settings and drafts on the first awake start only; old bytes stay", async () => {
      const d = setup(ids);
      const bundle = readStore(name + "-device-overlay");
      for (const [key, value] of bundle.files) if (key !== plugins) d.files.set(key, value.toString("utf8"));
      Object.assign(d.storage, bundle.localStorage, { "orbit-comments-drafts": "draft" });
      const initial = JSON.stringify({ "orbit-board:open-board": [], "orbit-personal:show-history": [{ modifiers: ["Shift"], key: "h" }] });
      d.files.set(keys, initial);
      await d.start().take();
      assert.equal(d.files.get(keys), initial);
      const now = d.start();
      await now.awake();
      const kept = await d.machine.saved();
      assert.ok(kept?.sources?.includes("orbit-comments-drafts"));
      assert.ok(kept?.sources?.some(path => path.startsWith(conf + "plugins/")));
      d.machine.local = () => { throw new Error("second read"); };
      await d.start().awake();
      const translated = JSON.parse(d.files.get(keys)!);
      assert.deepEqual(translated["orbit:board.open"], []);
      assert.deepEqual(translated["orbit-board:open-board"], []);
    });
  }
  it("a crash between shortcut replacement and remembering the read is idempotent on restart", async () => {
    const d = setup();
    const prior = { "orbit-board:open-board": [] };
    d.files.set(keys, JSON.stringify(prior));
    await d.start().take();
    const save = d.machine.save;
    d.machine.save = async value => {
      if (value.sources) throw new Error("quit");
      await save(value);
    };
    await assert.rejects(d.start().awake(), /quit/);
    assert.deepEqual(JSON.parse(d.files.get(keys)!), { ...prior, "orbit:board.open": [] });
    d.machine.save = save;
    const writesBefore = d.puts.length;
    await d.start().awake();
    assert.equal(d.puts.length, writesBefore);
    assert.deepEqual(JSON.parse(d.files.get(keys)!), { ...prior, "orbit:board.open": [] });
  });
  it("a real kernel lets an agent inspect and open the review dialog", async () => {
    const d = setup();
    await d.start().take();
    const next = d.start(), world = new World(24);
    let opened = 0;
    const modules = [{ of: transferModule, load: async () => ({ default: transferImpl }) }];
    const device = new TestDevice(world, modules, "linwei");
    const orbit = await world.finish(Orbit.open(device.host(), modules, {
      workspace: { kind: "team", name: "Synthetic Team" }, person: "linwei", language: "en",
      services: [offer(transferHost, { inspect: () => next.inspect(), open() { opened++; } })],
    }));
    try {
      await world.finish(orbit.still());
      const agent = orbit.as({ person: "linwei", agent: { id: "alphaino" } }, "agent");
      const view = (await world.finish(agent.call(inspect, {}))).out;
      assert.deepEqual(view.installed, team);
      const shown = (await world.finish(agent.call(openTransfer, {}))).out;
      assert.equal(shown.shown, true);
      assert.equal(opened, 1);
    } finally { await world.finish(orbit.close()); }
  });
  it("old and shared manifests use the workspace answer when the edition is ambiguous", () => {
    assert.equal(edition(["orbit-board"], true), "team");
    assert.equal(edition(["orbit-board"], false), "personal");
    assert.equal(edition([...team, ...personal], false), "mixed");
  });
  async function repository(t: Parameters<typeof lab>[0], shared = false, rules = ".obsidian/\n") {
    const { root, write, git, commit } = await lab(t);
    await write(".gitignore", rules);
    await write("Note.md", "initial");
    const head = await commit();
    const app = {
      plugins: { manifests: {}, enabledPlugins: new Set(shared ? ["orbit-sync"] : []), plugins: shared ? {
        "orbit-sync": { api: { status: () => ({ state: "synced", config: { state: "ok" } }) } },
      } : {} },
      vault: { configDir: ".obsidian", getName: () => "Vault", adapter: {
        getBasePath: () => root,
        exists: async (path: string) => path === ".git" || shared && path === "Tools/obsidian/sync.json",
        list: async (path: string) => ({ folders: shared ? ["Tools"] : [], files: path === "Tools/obsidian" ? ["Tools/obsidian/sync.json"] : [] }),
        stat: async (path: string) => shared && path === "Tools/obsidian" ? { type: "folder" } : null,
      } },
    };
    const device = transferDevice(app as never, new AbortController().signal, {});
    const inspect = () => loadTransferSupport({ details: device.readiness });
    const track = async () => {
      await git("config", "remote.origin.url", "https://example.invalid/origin");
      await git("config", "branch.main.remote", "origin");
      await git("config", "branch.main.merge", "refs/heads/main");
      await git("update-ref", "refs/remotes/origin/main", await git("rev-parse", "HEAD"));
    };
    return { git, write, head, inspect, track, device };
  }

  it("Git delivery includes unstaged edits, new notes and staged changes", async t => {
    const { git, write, inspect, track } = await repository(t);
    await track();
    assert.equal((await inspect()).allSent?.(), true);
    await write("Note.md", "unsent");
    assert.equal((await inspect()).allSent?.(), false);
    await write("Note.md", "initial");
    await write("Draft.md", "new");
    assert.equal((await inspect()).allSent?.(), false);
    await git("add", "Draft.md");
    assert.equal((await inspect()).allSent?.(), false);
  });
  for (const setting of ["precomposeUnicode", "autocrlf", "fileMode", "excludesFile"] as const) {
    it(`a clean worktree stays sent with core.${setting}`, async t => {
      const { git, write, inspect, track } = await repository(t, false, "");
      const value = setting === "excludesFile" ? ".git/extra-excludes" : setting === "fileMode" ? "false" : "true";
      await git("config", "core." + setting, value);
      if (setting === "excludesFile") {
        await write(value, ".obsidian/\n");
        await write(plugins, "[]");
      } else {
        if (setting === "fileMode") await git("update-index", "--chmod=+x", "Note.md");
        else {
          if (setting === "autocrlf") await write("Note.md", "line\r\n");
          else await write("Cafe\u0301.md", "line\n");
          await git("add", "-A");
        }
        await git("commit", "-qm", "worktree settings");
        if (setting === "autocrlf") await write("Note.md", "line\r\n");
      }
      await track();
      assert.equal(await git("--no-optional-locks", "status", "--porcelain"), "");
      const support = await inspect();
      if (setting === "excludesFile") assert.equal(support.listIsLocal?.(), true);
      assert.equal(support.allSent?.(), true);
    });
  }

  it("a solo Git vault must carry the records folder", async t => {
    const { write, inspect, track } = await repository(t);
    await track();
    await write(".gitignore", ".obsidian/\nOrbit-Ob/\n");
    assert.equal((await inspect()).carrierReady?.(), false);
  });
  it("an earlier team settings file does not share a Git-excluded plugin list", async t => {
    const { inspect, track, write, git, device } = await repository(t, true);
    await track();
    assert.equal((await device.readiness()).team, true);
    const status = await inspect();
    assert.equal(status.carrierReady?.(), true);
    assert.equal(status.listIsLocal?.(), true);
    await write(plugins, "[]");
    await git("add", "-f", plugins);
    assert.equal((await inspect()).listIsLocal?.(), false);
  });
  it("Git uses the branch's remote, allows local history and reports unsupported repositories without throwing", async t => {
    const { git, write, head, inspect, track } = await repository(t);
    const local = await inspect();
    assert.equal(local.carrierReady?.(), true);
    assert.equal(local.allSent?.(), true);
    await git("config", "remote.backup.url", "https://example.invalid/backup");
    await git("update-ref", "refs/remotes/backup/main", head);
    assert.equal((await inspect()).carrierReady?.(), false);
    await track();
    assert.equal((await inspect()).allSent?.(), true);
    await git("config", "branch.main.merge", "refs/heads/primary");
    assert.equal((await inspect()).allSent?.(), false);
    await git("update-ref", "refs/remotes/origin/primary", head);
    assert.equal((await inspect()).allSent?.(), true);
    await write(".git/shallow", head + "\n");
    const stopped = await inspect();
    assert.equal(stopped.carrierReady?.(), false);
    assert.equal(stopped.allSent?.(), false);
    assert.match(stopped.carrierProblem?.()?.en ?? "", /shallow/i);
  });

  it("an unavailable check never approves the switch or discards a missing reader", async () => {
    const readers = new Set(oldPlaces.flatMap(place => place.by ?? []));
    const guard = { zh: "保护清单", en: "Protection list" };
    const support = await loadTransferSupport({
      readers,
      details: async () => ({ team: true, git: true, sync: false, policy: false, live() { throw new Error("unavailable"); } }),
      guard: () => ({ unread: async () => [guard] }),
    });
    assert.equal(support.carrierReady?.(), false);
    assert.equal(support.allSent?.(), false);
    assert.equal(support.listIsLocal?.(), false);
    assert.deepEqual(await support.unread!(), [guard]);
    readers.delete("review.old");
    assert.deepEqual((await support.unread!()).map(item => item.en).sort(), ["Protection list", "Reviews"]);
    readers.add("review.old");
    const offline = await loadTransferSupport({ readers, details: async () => { throw new Error("unavailable"); } });
    assert.equal(offline.carrierReady?.(), false);
    assert.ok((await offline.unread!()).length);
  });

  it("the real device probe follows native Sync's queue and active plugin list filter", async () => {
    const { app, instance } = createFakeObsidianSyncApp({ allowTypes: ["unsupported"], ignoreFolders: [".obsidian"] });
    Object.assign(app, {
      plugins: { manifests: {}, plugins: {}, enabledPlugins: new Set() },
      vault: { configDir: ".obsidian", getName: () => "Solo", adapter: { exists: async () => false, stat: async () => null, list: async () => ({ folders: [], files: [] }) } },
    });
    const device = transferDevice(app as never, new AbortController().signal, {});
    const support = await loadTransferSupport({ details: device.readiness });
    assert.equal(support.carrierReady?.(), true);
    assert.equal(support.listIsLocal?.(), true);
    instance.syncing = true;
    assert.equal(support.allSent?.(), false);
    instance.syncing = false;
    instance.filter.ignoreFolders = [];
    assert.equal(support.listIsLocal?.(), false);
  });
  it("an off Orbit Sync counts as at rest and is not reported as active sync", () => {
    let state = "off";
    const app = {
      appId: "vault",
      plugins: {
        manifests: { "orbit-sync": { name: "Orbit Sync", version: "0.1.0" } },
        plugins: { "orbit-sync": { api: { status: () => ({ state }) } } },
        enabledPlugins: new Set(["orbit-sync", "orbit"]),
        loadPlugin: async () => {},
      },
      hotkeyManager: { load: async () => {} },
      workspace: { iterateAllLeaves() {} },
      vault: { configDir: ".obsidian", getName: () => "Vault", adapter: { stat: async () => null, read: async () => "", exists: async () => false } },
    };
    const dev = transferDevice(app as never, new AbortController().signal, {});
    assert.equal(dev.busy(), "");
    assert.equal(dev.oldSyncActive(), false);
    state = "synced";
    assert.equal(dev.busy(), "");
    assert.equal(dev.oldSyncActive(), true);
    state = "syncing";
    assert.equal(dev.busy(), "Orbit Sync");
    assert.equal(dev.oldSyncActive(), true);
  });
  it("defers hotkeys for unregistered commands until a later build registers them without re-reading sources", async () => {
    const d = setup();
    let registered = ["orbit:board.open"];
    const machine: Device = { ...d.machine, commands: () => registered };
    d.files.set(keys, JSON.stringify({
      "orbit-board:open-board": [{ modifiers: ["Mod"], key: "b" }],
      "orbit-sync:sync-now": [{ modifiers: ["Mod", "Alt"], key: "s" }],
    }));
    await new Switch(machine).take();
    await new Switch(machine).awake();
    let current = JSON.parse(d.files.get(keys)!);
    assert.deepEqual(current["orbit:board.open"], [{ modifiers: ["Mod"], key: "b" }]);
    assert.equal(current["orbit:sync.run"], undefined);
    assert.deepEqual((await d.machine.saved())?.pendingKeys, ["orbit-sync:sync-now"]);
    machine.local = () => { throw new Error("must not re-read localStorage"); };
    await new Switch(machine).awake();
    registered = ["orbit:board.open", "orbit:sync.run"];
    await new Switch(machine).awake();
    current = JSON.parse(d.files.get(keys)!);
    assert.deepEqual(current["orbit:sync.run"], [{ modifiers: ["Mod", "Alt"], key: "s" }]);
    assert.equal((await d.machine.saved())?.pendingKeys, undefined);
  });
  async function readiness() {
    const readers = new Set(oldPlaces.flatMap(place => place.by ?? []));
    const state = { native: "settled", legacy: "off", pending: false, sharesList: false };
    const context = { readers, details: async () => ({ team: false, sync: true, git: false, policy: false, live: () => state }) };
    const support = await loadTransferSupport(context);
    const device = setup(personal);
    const gate = new Switch({ ...device.machine, support });
    return { readers, state, support, gate, device };
  }

  it("takes a local list only with a ready carrier and checks its health again at the press", async () => {
    const { gate, state, support, device } = await readiness();
    assert.equal(support.carrierReady?.(), true);
    state.native = "unknown";
    await assert.rejects(gate.take(), /sync/i);
    assert.equal(device.puts.length, 0);
    state.native = "settled";
    await gate.take();
    assert.deepEqual(device.puts, [plugins, "reload"]);
  });
  it("names the missing kind and accepts it as soon as its owner contributes the reader", async () => {
    const { gate, readers, support } = await readiness();
    readers.delete("review.old");
    await assert.rejects(gate.verify(), /Reviews/);
    readers.add("review.old");
    assert.equal(support.recordsReady?.(), true);
    await gate.verify();
  });
  it("queued uploads block the switch until everything is sent", async () => {
    const { gate, state, support } = await readiness();
    state.pending = true;
    await assert.rejects(gate.verify(), { code: "pending" });
    state.pending = false;
    assert.equal(support.allSent?.(), true);
  });
  it("a plugin list shared with other devices blocks a switch even when sync is settled", async () => {
    const { gate, state, support } = await readiness();
    state.sharesList = true;
    await assert.rejects(gate.verify(), { code: "shared" });
    state.sharesList = false;
    assert.equal(support.listIsLocal?.(), true);
  });
  it("reports a running sync only while the current carrier is actually working or settled", async () => {
    const { state, support } = await readiness();
    state.native = "working";
    assert.equal(support.carrierRunning?.(), true);
    assert.equal(support.allSent?.(), false);
    state.native = "off";
    assert.equal(support.carrierRunning?.(), false);
    assert.equal(support.carrierReady?.(), false);
  });

  it("loads TransferSupport lazily on prepare or take, never on sleep, and keeps default preview closed", async () => {
    const d = setup();
    let prepared = 0;
    const support = await loadTransferSupport({ details: async () => ({ team: true, sync: false, git: true, policy: true }) });
    assert.equal(support.carrierReady?.(), false);
    assert.equal(support.recordsReady?.(), false);
    const machine: Device = {
      ...d.machine,
      support: {},
      prepare: async () => {
        prepared++;
        Object.assign(machine.support, support);
      },
    };
    const gate = new Switch(machine);
    assert.equal(await gate.sleep(), true);
    assert.equal(prepared, 0);
    await gate.prepare();
    assert.equal(prepared, 1);
    await assert.rejects(gate.verify(), { code: "preview" });
    Object.assign(machine.support, { carrierReady: yes, recordsReady: yes, allSent: yes, listIsLocal: yes, turn: async () => ({ is: "after", maintainers: ["linwei"] }) });
    await assert.rejects(gate.verify(), /linwei/);
    Object.assign(machine.support, { turn: async () => ({ is: "now" }), unread: async () => [{ zh: "访问规则", en: "access rules" }] });
    await assert.rejects(gate.verify(), /access rules/);
  });
  it("explains the switch in three plain sentences in both languages with real sync state and no internal jargon", () => {
    const withGit = switchSummary({ sleeping: true, activeOldCount: 10, installedCount: 10, hasGit: true, oldSyncOn: true, obsidianSyncOn: false, carrierRunning: false });
    assert.match(withGit[0], /10 个插件.*Orbit Sync.*10 个插件和 Obsidian Git.*设置 → 第三方插件/);
    assert.match(withGit[1], /10 plugins.*Orbit Sync.*10 plugins and Obsidian Git.*Settings → Community plugins/);
    assert.ok(!/dev\.23/i.test(withGit[0]) && !/dev\.23/i.test(withGit[1]));
    const syncOff = switchSummary({ sleeping: true, activeOldCount: 10, installedCount: 10, hasGit: false, oldSyncOn: false, obsidianSyncOn: false, carrierRunning: false });
    assert.ok(!/Orbit Sync/.test(syncOff[0]) && !/Orbit Sync/.test(syncOff[1]));
    assert.match(syncOff[1], /no sync running/);
    const arrived = switchSummary({ sleeping: true, activeOldCount: 0, installedCount: 10, hasGit: false, oldSyncOn: false, obsidianSyncOn: false, carrierRunning: false });
    assert.match(arrived[0], /新旧版本都不会运行/);
    assert.match(arrived[1], /Neither the old version nor the new Orbit is running/);
  });
});

describe("unsupported installations", { tags: ["transfer.legacy-personal-preflight"] }, () => {
  it("never switches 0.0.1 or a retired service", async () => {
    const d = setup();
    d.files.set("Orbit/store-v1.json", "{}");
    await assert.rejects(d.start().take(), /0\.0\.1/);
    const retired = setup(["orbit-service"]);
    assert.ok(await retired.start().sleep());
    await assert.rejects(retired.start().take(), /0\.0\.1/);
    assert.deepEqual(d.puts, []);
    assert.deepEqual(retired.puts, []);
  });
});
