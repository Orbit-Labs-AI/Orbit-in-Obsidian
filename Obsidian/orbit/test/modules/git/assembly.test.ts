import assert from "node:assert/strict";
import { test } from "node:test";
import {
  backupStatus,
  backUpNow,
  confirmBackup,
  gitBackup,
  gitDesk,

  listBackupHolds,
  listSavedStates,
  listWorktrees,
  openBackups,
  reviewGit,
  type GitDesk,
  type Recording,
} from "../../../src/contracts/git-backup.ts";
import { gitModule } from "../../../src/contracts/git.ts";
import { obsidianSync, type ObsidianSyncAdapter } from "../../../src/contracts/obsidian-sync.ts";
import { gitCarries } from "../../../src/contracts/sync.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { offer, settingsParts, updateSettings, type Item, type Line, type Lines, type PageData } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("assembled git module wires live backup, setup review, saved states, worktrees and opens backups page for people and agents", {
  tags: ["git.live-backup", "git.saved-states", "git.worktrees", "git.safe-stops"],
}, async t => {
  const world = new World();
  const opened: string[] = [];
  const toasts: unknown[] = [];
  const recording: Recording = {
    phase: "settled",
    cause: null,
    says: null,
    waiting: 0,
    held: 1,
    branch: "orbit/device-a",
    separate: true,
    last: { commit: "a".repeat(40), at: "2026-12-29T10:00:00.000Z" },
  };
  let confirmedVersion = "";
  const desk: GitDesk = {
    use() {},
    status: () => recording,
    async now() { return recording; },
    latest: () => null,
    async review() {
      return {
        backup: { version: "rev-1", says: { en: "Back up to origin/orbit/device-a", zh: "备份到 origin/orbit/device-a" } },
        lock: null,
        restore: null,
        ignore: null,
      };
    },
    async confirm(action, version) {
      if (action === "backup" && version === "rev-1") {
        confirmedVersion = version;
        return true;
      }
      return false;
    },
    async worktrees() {
      return {
        entries: [{ folder: "/vault", branch: "main", head: "a".repeat(40), here: true, bare: false, locked: false, prunable: false }],
        next: null,
      };
    },
    async saves() {
      return {
        entries: [{ commit: "a".repeat(40), branch: "orbit/device-a", at: "2026-12-29T10:00:00.000Z", title: "Save notes", confirmed: true }],
        next: null,
      };
    },
    async excluded() {
      return {
        entries: [{ path: "Private/secret.md", why: "private" }],
        next: null,
      };
    },
  };
  const fakeScreens = {
    here: { toast(spec: unknown) { toasts.push(spec); } },
    async open(view: { id: string }) { opened.push(view.id); },
  };
  const device = new Device(world, modules.filter(({ of }) => ["git", "sync", "obsidian-sync", "guard", "identity", "access", "config", "docmodel"].includes(of.id)));
  device.setup = () => ({
    person: "me",
    workspace: { kind: "solo", name: "Vault" },
    environment: { device: "computer" },
    services: [
      offer(gitDesk, desk),
      offer<ObsidianSyncAdapter>(obsidianSync, {
        inspect: () => ({ phase: "not-set-up", summary: { en: "No native sync.", zh: "未设置原生同步。" }, canOpenSettings: false, otherTypesOff: false, canEnableOtherTypes: false, conflictCopiesOff: false, canEnableConflictCopies: false }),
        openSettings: () => false, enableOtherTypes: () => false, enableConflictCopies: () => false, watch: () => () => {},
      }),
      offer(screens, fakeScreens as never),
      offer(surroundings, {
        app: "1.16", form: "computer", platform: "mac", system: "mac", macKeys: true, language: "en", dark: false, fontSize: 16,
        timeZone: "UTC", reducedMotion: false, online: true, carrier: null,
      }),
    ],
  });
  const orbit = await device.open();
  t.after(() => device.close());

  assert.ok(modules.some(m => m.of.id === gitModule.id));
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [gitBackup.id]: true } }));
  await world.finish(orbit.still());

  const status = (await world.finish(orbit.me.call(backupStatus, {}))).out;
  assert.equal(status.local?.branch, "orbit/device-a");
  assert.equal(status.local?.separate, true);

  const now = (await world.finish(orbit.me.call(backUpNow, {}))).out;
  assert.equal(now.phase, "settled");

  const rev = (await world.finish(orbit.me.call(reviewGit, {}))).out;
  assert.equal(rev.backup?.version, "rev-1");

  const okConfirm = (await world.finish(orbit.me.call(confirmBackup, { version: "rev-1" }, { press: orbit.press() }))).out;
  assert.equal(okConfirm.accepted, true);
  assert.equal(confirmedVersion, "rev-1");
  assert.equal(orbit.me.setting(gitCarries), false);
  let parts: readonly Item<PageData, Lines>[] = [];
  orbit.me.items(settingsParts, all => { parts = all; })();
  const line = async (id: string) => {
    const part = parts.find(one => one.id === id);
    assert.ok(part);
    let rows: readonly Line[] = [];
    const stop = (await world.finish(part.load()))(orbit.me, next => { rows = next; });
    await world.finish(orbit.still());
    stop?.();
    return rows[0];
  };
  const backup = await line("git.summary"), native = await line("obsidian-sync.state");
  assert.ok(backup?.kind === "state");
  assert.match(backup.says?.en ?? "", /orbit\/device-a/);
  assert.ok(native?.kind === "state");
  assert.doesNotMatch(native.says?.en ?? "", /Git/);

  const saves = (await world.finish(orbit.me.call(listSavedStates, {}))).out;
  assert.equal(saves.entries.length, 1);

  const wt = (await world.finish(orbit.me.call(listWorktrees, {}))).out;
  assert.equal(wt.entries[0]?.here, true);

  const holds = (await world.finish(orbit.me.call(listBackupHolds, {}))).out;
  assert.equal(holds.entries[0]?.path, "Private/secret.md");

  const personOpen = (await world.finish(orbit.me.call(openBackups, {}))).out;
  assert.equal(personOpen.shown, "here");
  assert.deepEqual(opened, ["git.backups"]);
});
