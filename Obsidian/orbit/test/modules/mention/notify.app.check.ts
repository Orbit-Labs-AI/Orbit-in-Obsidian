import assert from "node:assert/strict";
import { join as pathOf } from "node:path";
import type { App, TFile } from "obsidian";
import type { Orbit } from "../../../src/kernel/index.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

type WindowWithOrbit = typeof window & {
  app: App & {
    commands: { executeCommandById(id: string): boolean };
    plugins: { plugins: { orbit: { running: { orbit: Orbit } } } };
  };
}

const shots = process.env.ORBIT_SHOTS_DIR, note = "Harbour.md", initial = "# Harbour\n\nCheck the fee with @Lin and @Lin.\n";
const session = await openOrbitApp({
  name: "mention-notify", deadlineMs: 120_000,
  seedFiles: { "Collaboration/team/marker.json": "{}", [note]: initial },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && pathOf(shots, "mention-notify-"));
const ready = () => hand.until("team workspace", () => (window as WindowWithOrbit).app?.plugins?.plugins?.orbit?.running?.orbit?.me.workspace.kind === "team");

await walk(session, hand, "team mention", ready, [
  ["sending the page again names Lin once in a whole-note comment and leaves the Markdown unchanged", async () => {
    await hand.run(async () => {
      const { orbit } = (window as WindowWithOrbit).app.plugins.plugins.orbit.running;
      await orbit.part("orbit").start();
      await orbit.still();
      const team = await orbit.me.call(orbit.named("guard.team-status"), {});
      if (team.out?.verified !== true) await orbit.me.call(orbit.named("guard.begin-team"), { folder: "" }, { press: orbit.press() });
      await orbit.still();
    });
    await hand.until("the maintainer is verified", () => (window as WindowWithOrbit).app.plugins.plugins.orbit.running.orbit.me.role() === "maintainer");
    await hand.run(async () => {
      const { orbit } = (window as WindowWithOrbit).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("identity.join"), { name: "Ada" }, { press: orbit.press() });
      await orbit.me.call(orbit.named("identity.create-member"), { members: [{ name: "Lin" }] }, { press: orbit.press() });
      await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "comment.show-in-margin": false } }, { press: orbit.press() });
      await orbit.still();
    });
    await hand.until("Lin is on the team list", () => {
      const { orbit } = (window as WindowWithOrbit).app.plugins.plugins.orbit.running;
      const people = (orbit.part("identity").of.collections ?? []).find(one => one.id === "identity.people")!;
      return [...orbit.me.all(people)].some(row => row.name === "Lin");
    });
    await hand.run(async path => {
      const { app } = window as WindowWithOrbit;
      await app.workspace.openLinkText(path, "");
      await app.plugins.plugins.orbit.running.orbit.still();
    }, note);
    await hand.until("active note", path => (window as WindowWithOrbit).app.workspace.getActiveFile()?.path === path, note);
    const sent = await hand.run(() => (window as WindowWithOrbit).app.commands.executeCommandById("orbit:mention.resend"));
    assert.ok(sent, "the note command is available");
    await hand.until("one comment for Lin", async path => {
      const { orbit } = (window as WindowWithOrbit).app.plugins.plugins.orbit.running;
      const { out } = await orbit.me.call(orbit.named("comment.list"), { on: [path] });
      return out.all === 1 && out.threads[0].first.start === "@Lin";
    }, note);
    assert.equal(await hand.run(path => (window as WindowWithOrbit).app.vault.adapter.read(path), note), initial);
    await hand.run(async path => {
      const { orbit } = (window as WindowWithOrbit).app.plugins.plugins.orbit.running;
      const { out } = await orbit.me.call(orbit.named("comment.list"), { on: [path] });
      await orbit.me.call(orbit.named("comment.open"), { thread: out.threads[0].thread });
    }, note);
    await hand.until("comment is shown", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Lin"));
    await hand.picture("comment");
    await hand.key("Escape", "Escape", 27);
    await hand.until("the comment dialog is closed", () => !document.querySelector(".orbit-dialog"));
  }],
  ["a new mention in a shared note reaches Inbox without asking an agent", async () => {
    await hand.run(async path => {
      const { app } = window as WindowWithOrbit;
      const file = app.vault.getAbstractFileByPath(path);
      if (!file) throw new Error("Harbour note is missing");
      await app.vault.modify(file as TFile, "# Harbour\n\n@Ada please check the night rate.\n");
      app.commands.executeCommandById("orbit:inbox.open");
    }, note);
    await hand.until("the named passage", () => document.querySelector('.workspace-leaf-content[data-type="orbit-inbox.main"] [role=row][data-id^="mention/"]')?.textContent?.includes("please check the night rate"));
    await hand.picture("waiting");
  }],
]);
