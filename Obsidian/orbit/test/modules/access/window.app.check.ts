import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();
const session = await openOrbitApp({ name: "access-window", deadlineMs: 140_000, seedFiles: { "Finance/Budget.md": "# Budget\n\nFirst draft.\n" } });
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const hand = new Hand(send, shots && join(shots, "access-"));
const ready = () => hand.until("Orbit is ready", () => (window as any).app.plugins.plugins.orbit?.running?.orbit);
const open = async (path: string) => {
  await hand.run(async (path: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("access.open"), { path });
  }, path);
  await hand.until("the permission rows", () => document.querySelector('[role="dialog"] [role="button"]'));
};
const rows = () => hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"] .orbit-property-list-line')].filter(line => line.getClientRects().length > 0).map(line =>
  line.querySelector("dt")!.innerText.trim() + " | " + (line.querySelector<HTMLElement>("dd [role=button] > span:nth-of-type(2), dd > .orbit-property-list-part")?.innerText.trim() ?? "")));
const holds = (label: string, row: string) => hand.until(label, (row: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"] .orbit-property-list-line')].some(line =>
  line.innerText.replace(/\s+/g, " ").trim() === row), row);
const turn = async (label: string) => {
  await hand.run(() => document.querySelector<HTMLElement>('[role="dialog"] [role="button"]')?.focus());
  await hand.key("Enter", "Enter", 13);
  await hand.press("pick an editable word", label);
};
const picture = async (name: string, width: number, lang: "zh" | "en") => {
  await send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: width === 390 });
  await hand.run((lang: string) => { (window as any).app.plugins.plugins.orbit.shell.host.language.value = lang; }, lang);
  await hand.until("dialog fits", () => {
    const box = document.querySelector<HTMLElement>('[role="dialog"]');
    return box && box.clientWidth && box.scrollWidth <= box.clientWidth + 1 && box.getBoundingClientRect().right <= window.innerWidth + 1;
  });
  await hand.until("the title uses the current language", (title: string) => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes(title),
    name === "solo" ? (lang === "zh" ? "编辑权限" : "Editing permissions") : (lang === "zh" ? "谁能修改" : "Who can edit"));
  await hand.picture(name + "-" + width + "-" + lang);
};
const close = async () => {
  await hand.key("Escape", "Escape", 27);
  await hand.until("the permission dialog closed", () => !document.querySelector('[role="dialog"]'));
  await send("Emulation.clearDeviceMetricsOverride");
};
await walk(session, hand, "access-window", ready, [
  ["a person alone sees just the lock and agents and can change a word from the keyboard", async () => {
    await open("Finance/Budget.md");
    const initial = await hand.run(() => document.querySelector<HTMLElement>('[role="dialog"]')!.innerText);
    assert.match(initial, /Editing permissions for “Budget”/);
    assert.deepEqual(await rows(), ["Lock | Unlocked", "My agents | May edit"]);
    assert.doesNotMatch(initial, /Finance\/|\.md|colleague|ask to edit|owner|team|member|maintainer/i);
    await turn("Lock");
    await hand.until("the note is locked", () => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes("Locked"));
    await holds("agent policy is described as applying only after unlock", "My agents May edit once unlocked");
    await picture("solo", 1100, "en");
    await picture("solo", 390, "zh");
    await turn("解锁");
    await hand.until("unlocked before changing workspaces", () => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes("未锁定"));
    await close();
  }],
  ["a maintainer closes a folder in three actions and losing that role immediately removes the controls", async () => {
    await hand.run(async () => {
      const { plugins, vault: { adapter } } = (window as any).app, before = plugins.plugins.orbit;
      await adapter.mkdir("Collaboration/team");
      await plugins.disablePlugin("orbit");
      await before.close();
      let current: any;
      Object.defineProperty(plugins.plugins, "orbit", {
        configurable: true, enumerable: true, get: () => current,
        set: next => { if (next) next.setup.workspace = { kind: "team", name: "Crew" }; current = next; },
      });
      await plugins.enablePlugin("orbit");
    });
    await hand.until("a team vault", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
    await hand.run(async () => {
      const plugin = (window as any).app.plugins.plugins.orbit, { orbit } = plugin.running;
      plugin.shell.host.language.value = "en";
      const team = await orbit.me.call(orbit.named("guard.team-status"), {});
      if (team.out?.verified !== true) await orbit.me.call(orbit.named("guard.begin-team"), { folder: "" }, { press: orbit.press() });
      await orbit.still();
    });
    await hand.until("the maintainer is verified", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.role() === "maintainer");
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.update"), { for: "team", set: { "guard.private-folder": "", "access.enforce-rules": true } }, { press: orbit.press() });
    });
    await open("Finance");
    await turn("Only whoever is in charge");
    await hand.until("the folder has a rule", () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const places = orbit.part("access").of.collections.find((one: { id: string }) => one.id === "access.places");
      return [...orbit.me.all(places)].some((one: any) => one.path === "Finance" && one.edits === "owners");
    });
    assert.deepEqual(await rows(), ["Can edit | Only whoever is in charge", "People in charge | Not set"]);
    await picture("team", 1100, "en");
    await hand.run(() => { (window as any).app.plugins.plugins.orbit.running.orbit.setRole(null); });
    await hand.until("read-only reason", () => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes("maintainer"));
    await picture("member", 390, "zh");
    const member = await hand.run(() => document.querySelector<HTMLElement>('[role="dialog"]')!.innerText);
    assert.match(member, /谁能修改“Finance”/);
    assert.match(member, /只有维护者\s*目前没有负责人。/);
    assert.equal(member.split("维护者").length, 2);
    await close();
  }],
]);
