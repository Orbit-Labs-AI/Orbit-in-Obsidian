import assert from "node:assert/strict";
import { join as pathOf } from "node:path";
import type { App } from "obsidian";
import { join } from "../../../src/contracts/identity.ts";
import type { Orbit } from "../../../src/kernel/index.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { deliver } from "../identity/deliver.ts";
import { Seat } from "../identity/seats.ts";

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
    const pad = await Seat.at("Tablet", { team: true, form: "tablet" });
    try {
      await pad.press(join, { name: "Lin" });
      await hand.run(async () => {
        const { orbit } = (window as WindowWithOrbit).app.plugins.plugins.orbit.running;
        orbit.setRole("maintainer");
        await orbit.me.call(orbit.named("config.update"), { for: "team", set: { "guard.private-folder": "Private" } }, { press: orbit.press() });
        await orbit.me.call(orbit.named("identity.join"), { name: "Ada" }, { press: orbit.press() });
      });
      await deliver(hand, pad);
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
      await hand.until("comment is shown", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Lin"));
      await hand.picture("comment");
      await hand.key("Escape", "Escape", 27);
    } finally { await pad.orbit.close(); }
  }],
  ["a new mention in a shared note reaches Inbox without asking an agent", async () => {
    await hand.run(async path => {
      const { app } = window as WindowWithOrbit;
      await app.vault.adapter.write(path, "# Harbour\n\n@Ada please check the night rate.\n");
      app.commands.executeCommandById("orbit:inbox.open");
    }, note);
    await hand.until("the named passage", () => document.querySelector('.workspace-leaf-content[data-type="orbit-inbox.main"] [role=row][data-id^="mention/"]')?.textContent?.includes("please check the night rate"));
    await hand.picture("waiting");
  }],
]);
