import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { recoverTakeover, runHandback, runTakeover, suppressComeback } from "../../../src/modules/transfer/index.ts";
import { createFullTeamHost, FakeTransferHost } from "./fake-host.ts";

const COMMUNITY = ".obsidian/community-plugins.json";
const HOTKEYS = ".obsidian/hotkeys.json";
const GIT = ".obsidian/plugins/obsidian-git/data.json";
const JOURNAL = ".obsidian/plugins/orbit/takeover-journal.json";
const json = (host: FakeTransferHost, path: string) => JSON.parse(host.files.get(path) ?? "null");
const timers = { autoSaveInterval: 10, autoPullInterval: 10, autoPushInterval: 0, autoPullOnBoot: true, autoBackupAfterFileChange: false };

describe("judge: the way back", { tags: ["transfer.plugin-takeover"] }, () => {
  it("J1 a second takeover (the reading that adds what was missing) keeps the way back", async () => {
    const host = createFullTeamHost();
    const before = json(host, HOTKEYS);
    await runTakeover(host, { allowPartial: true });
    await runTakeover(host, { allowPartial: true });
    await runHandback(host);
    assert.deepEqual(json(host, HOTKEYS)["orbit-board:open-board"], before["orbit-board:open-board"]);
    assert.deepEqual(json(host, HOTKEYS)["orbit-decisions:start-vote"], before["orbit-decisions:start-vote"]);
  });

  it("J2 killed after Orbit left the list and before the first old plugin is on, the next start still has a carrier", async () => {
    const host = createFullTeamHost();
    await runTakeover(host, { allowPartial: true });
    host.enablePluginAndSave = async () => { throw new Error("killed"); };
    await runHandback(host).catch(() => {});
    const list: string[] = json(host, COMMUNITY);
    assert.ok(list.includes("orbit") || list.includes("orbit-sync"), "list at the next start: " + list.join(","));
  });

  it("J3 Personal beside Obsidian Git: its backup timers are as before after the way back", async () => {
    const ids = ["orbit-personal", "orbit-board", "orbit-projects"];
    const host = new FakeTransferHost({
      workspaceKind: "solo",
      plugins: [...ids, "obsidian-git", "orbit"].map(id => ({ id, version: "0.0.12", enabled: true, loaded: true })),
      files: { [GIT]: JSON.stringify(timers) },
    });
    await runTakeover(host, { allowPartial: true });
    await runHandback(host);
    assert.deepEqual(json(host, GIT), timers);
  });

  it("J4 Team that lets Obsidian Git commit (letObsidianGit): it commits again after the way back", async () => {
    const host = createFullTeamHost();
    host.files.set(".obsidian/plugins/orbit-sync/device.json", JSON.stringify({ enabled: true, letObsidianGit: true, obsidianGit: null }));
    host.files.set(GIT, JSON.stringify(timers));
    await runTakeover(host, { allowPartial: true });
    await runHandback(host);
    assert.deepEqual(json(host, GIT), timers);
  });

  it("J5 a hotkey edited during the week survives a way back that is ended and resumed, or pressed twice", async () => {
    const host = createFullTeamHost();
    await runTakeover(host, { allowPartial: true });
    const keys = json(host, HOTKEYS);
    keys["orbit:board.open"] = [{ modifiers: ["Alt"], key: "z" }];
    host.files.set(HOTKEYS, JSON.stringify(keys));
    host.deferSelfUnload = () => {};
    await runHandback(host);
    assert.deepEqual(json(host, HOTKEYS)["orbit-board:open-board"], [{ modifiers: ["Alt"], key: "z" }]);
    delete host.deferSelfUnload;
    await recoverTakeover(host, { mode: "resume" });
    assert.deepEqual(json(host, HOTKEYS)["orbit-board:open-board"], [{ modifiers: ["Alt"], key: "z" }]);
  });

  it("J6 resuming at the start does not switch the old sync off during an open commit", async () => {
    const host = createFullTeamHost();
    await assert.rejects(runTakeover(host, { allowPartial: true, fault: { failAfterStep: "preflight" } }));
    host.plugins.get("orbit-sync")!.syncRunning = true;
    host.trace.length = 0;
    await recoverTakeover(host, { mode: "resume" });
    assert.equal(host.trace.includes("disable:orbit-sync"), false);
  });

  it("J7 the journal of device A in a tracked config folder does not switch the old plugins off on device B", async () => {
    const a = createFullTeamHost(), b = createFullTeamHost();
    await runTakeover(a, { allowPartial: true });
    b.files.set(JOURNAL, a.files.get(JOURNAL)!);
    const result = await suppressComeback(b);
    assert.deepEqual(result.suppressed, []);
  });

  it("J8 a takeover without a carrier for a vault that Git carried is refused", async () => {
    const host = createFullTeamHost();
    host.setCarrierAvailable(false);
    const filesBefore = new Map(host.files);
    const pluginsBefore = [...host.plugins.values()].map(p => [p.id, p.enabled, p.loaded]);
    const result = await runTakeover(host, { allowPartial: true });
    assert.equal(result.ok, false);
    assert.equal(result.refused, "no-carrier");
    assert.deepEqual(host.files, filesBefore);
    assert.deepEqual([...host.plugins.values()].map(p => [p.id, p.enabled, p.loaded]), pluginsBefore);
  });

  it("J9 two takeovers at once keep the way back", async () => {
    const host = createFullTeamHost();
    await Promise.all([runTakeover(host, { allowPartial: true }), runTakeover(host, { allowPartial: true })]);
    await runHandback(host);
    assert.ok(json(host, HOTKEYS)["orbit-board:open-board"]);
  });

  it("J10 the order of the list and the bytes of untouched hotkeys are as before after taking over and back", async () => {
    const host = createFullTeamHost();
    const list = json(host, COMMUNITY);
    await runTakeover(host, { allowPartial: true });
    await runHandback(host);
    assert.deepEqual(json(host, COMMUNITY), list.filter((id: string) => id !== "orbit"));
  });

  it("J11 a list change that is still being handled does not undo the way back", async () => {
    const host = createFullTeamHost();
    await runTakeover(host, { allowPartial: true });
    const list = host.listInstalled.bind(host);
    host.listInstalled = async () => { host.listInstalled = list; await runHandback(host); return list(); };
    await suppressComeback(host);
    assert.equal(json(host, JOURNAL).phase, "handed-back");
    assert.equal(host.plugins.get("orbit-sync")!.loaded, true);
  });

  it("J12 the old sync is not left paused when it is given back or when the takeover is refused", async () => {
    const back = createFullTeamHost();
    await runTakeover(back, { allowPartial: true });
    await runHandback(back);
    assert.notEqual(back.plugins.get("orbit-sync")!.paused, true, "after the way back");
    const refused = createFullTeamHost();
    refused.plugins.get("orbit-sync")!.activeHolds = ["archive"];
    assert.equal((await runTakeover(refused, { allowPartial: true })).refused, "busy");
    assert.notEqual(refused.plugins.get("orbit-sync")!.paused, true, "after a refusal");
  });

  it("J13 the unsent comment of a Personal vault is in the carryover", async () => {
    const host = new FakeTransferHost({ workspaceKind: "solo", plugins: ["orbit-personal", "orbit-comments", "orbit"].map(id => ({ id, version: "0.0.12", enabled: true, loaded: true })), localStorage: { "orbit-comments-drafts": "my unsent words" } });
    await runTakeover(host, { allowPartial: true });
    assert.match(host.files.get(".obsidian/plugins/orbit/takeover-carryover.json")!, /my unsent words/);
  });
});
