import assert from "node:assert/strict";
import { test } from "node:test";
import { activityModule, openActivity } from "../../../src/contracts/activity.ts";
import { inboxModule, openInbox } from "../../../src/contracts/inbox.ts";
import { resendMentions } from "../../../src/contracts/mention.ts";
import { checkBanners, confirmTest, notifyModule, openSystemSettings, testBanner } from "../../../src/contracts/notify.ts";
import { banners, type Banner, type Banners, type BannerState } from "../../../src/contracts/services.ts";
import { offer, type Setup } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

async function desk(os?: "mac" | "windows" | "linux") {
  const world = new World(112), shown: Banner[] = [], actions: string[] = [];
  const service = {
    os, state: "undecided" as BannerState, inFront: true, accepted: true,
    async ask() { actions.push("ask"); this.state = "allowed"; return this.state; },
    async show(banner: Banner) { actions.push("test"); if (this.accepted) shown.push(banner); return this.accepted; },
    ...os !== "linux" && { openSettings: async () => { actions.push("settings"); } },
  };
  class Computer extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, environment: { device: os ? "computer" : "phone" }, language: "en", services: [...base.services!, ...os ? [offer(banners, service as Banners)] : []] };
    }
  }
  const device = new Computer(world, [{ of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") }]);
  const orbit = await device.open();
  const run = () => world.finish(orbit.me.call(testBanner, {}, { press: orbit.press() }));
  const check = async () => (await world.finish(orbit.me.call(checkBanners, {}))).out;
  const confirm = (seen: boolean) => world.finish(orbit.me.call(confirmTest, { seen }, { press: orbit.press() }));
  return { device, world, orbit, service, actions, shown, run, check, confirm };
}

test("notify.banner-test: the test asks only after a press and a submission alone does not mean seen", { tags: ["notify.banner-test"] }, async () => {
  const { device, service, check, confirm, run, actions, shown, orbit, world } = await desk("mac");
  assert.equal((await check()).state, "undecided");
  await assert.rejects(world.finish(orbit.me.call(testBanner, {})), { code: "person-only" });
  const agent = orbit.as({ person: device.person, agent: { id: "alpha" } }, "agent");
  assert.equal((await world.finish(agent.call(checkBanners, {}))).out.inbox, false);
  await assert.rejects(world.finish(agent.call(testBanner, {})), { code: "person-only" });
  assert.deepEqual(actions, []);
  await run();
  assert.deepEqual(actions, ["ask", "test"]);
  assert.equal((await check()).state, "sent");
  await confirm(false);
  const missed = await check();
  assert.equal(missed.state, "missed");
  assert.match(missed.helps!, /System Settings.*Focus/);
  await run();
  shown.at(-1)!.pressed();
  await world.run();
  assert.equal((await check()).state, "seen");
  service.state = "blocked";
  assert.equal((await check()).state, "blocked");
  await device.close();
});

test("notify.retry-native: an accepted retry clears a refusal; only a person may open system settings", { tags: ["notify.retry-native"] }, async () => {
  const { check, service, actions, run, orbit, world, device, confirm } = await desk("windows");
  service.state = "allowed";
  assert.equal((await check()).state, "untried");
  service.accepted = false;
  await run();
  assert.equal((await check()).state, "refused");
  assert.match((await check()).helps!, /Notifications.*Do not disturb/);
  await world.finish(orbit.me.call(openSystemSettings, {}, { press: orbit.press() }));
  assert.deepEqual(actions, ["test", "settings"]);
  service.accepted = true;
  await run();
  assert.equal((await check()).state, "sent");
  await confirm(true);
  assert.equal((await check()).state, "seen");
  await device.close();
});

test("notify.enable-native: on Linux name the system setting; without banners explain the in-app alternative", { tags: ["notify.enable-native"] }, async () => {
  const linux = await desk("linux");
  linux.service.state = "blocked";
  assert.match((await linux.check()).helps!, /notification settings/);
  await linux.device.close();
  const mobile = await desk();
  assert.equal((await mobile.check()).state, "none");
  assert.match((await mobile.check()).says, /inside Obsidian/);
  await mobile.device.close();
});

test("notify.commands: unified inbox, activity and test banner commands replace legacy ones; resend is team-only", { tags: ["notify.commands"] }, () => {
  const commands = [...(notifyModule.gives ?? []), ...(inboxModule.gives ?? []), ...(activityModule.gives ?? [])].filter(g => g.kind === "command");
  const byId = new Map(commands.map(c => [c.id, c]));
  assert.ok(byId.has(openInbox.id));
  assert.ok(byId.has(openActivity.id));
  assert.ok(byId.has(testBanner.id));
  const replaced = new Set(commands.flatMap(c => c.replaces ?? []));
  for (const old of [
    "team/orbit-notify/command/open-inbox", "personal/orbit-notify/command/open-inbox",
    "team/orbit-notify/command/open-bulletin", "personal/orbit-notify/command/open-activity",
    "team/orbit-notify/command/send-test-banner", "personal/orbit-notify/command/send-test-banner",
    "team/orbit-notify/command/request-permission", "team/orbit-notify/command/retry-banners",
    "team/orbit-notify/command/mark-all-read", "personal/orbit-notify/command/mark-notices-read",
  ]) assert.ok(replaced.has(old), old);
  assert.deepEqual(resendMentions.when, { workspace: "team" });
});
