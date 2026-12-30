import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const shots = process.env["ORBIT_SHOTS_DIR"];
const session = await openOrbitApp({
  name: "mention-convert", deadlineMs: 150_000, seedFiles: { "Port.md": "# Port\n\nPlease check the night rate.\n" },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && shots + "/convert-");
const open = async (source: string) => {
  await hand.run(async (source: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("mention.open-convert"), { source, words: "@Ada Check the night rate ⏫ 📅 2027-03-10" });
  }, source);
  await hand.until("title from the mention", () => {
    const el = document.querySelector<HTMLElement>('[role="dialog"] .orbit-writing-field [contenteditable][data-first]');
    return (el?.innerText ?? "").replace(/\u200b/g, "").trim() === "Check the night rate";
  });
};
await walk(session, hand, "A mention in a team", async () => {}, [
  ["review the passage and the proposed task before creating it", async () => {
    await hand.run(async () => {
      const { plugins, vault: { adapter } } = (window as any).app, before = plugins.plugins.orbit;
      await adapter.mkdir("Collaboration/team");
      await plugins.disablePlugin("orbit");
      await before.close();
      let kept: any;
      Object.defineProperty(plugins.plugins, "orbit", { configurable: true, enumerable: true, get: () => kept, set: next => {
        if (next) next.setup.workspace = { kind: "team", name: "Crew" };
        kept = next;
      } });
      await plugins.enablePlugin("orbit");
    });
    await hand.until("team ready", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
    await open("comment:first");
    await hand.press("review date", "Date, priority and project");
    await hand.until("priority", () => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes("High"));
    await hand.picture("create");
    await hand.press("create", "Create task");
    await hand.until("created", () => !document.querySelector('[role="dialog"] .orbit-writing-field [contenteditable][data-first]'));
  }],
  ["the other mention can be attached instead of creating a second task", async () => {
    await open("comment:second");
    await hand.press("attach", "Attach to a task", "left", 0);
    await hand.until("picker", () => !!document.querySelector('[role="dialog"] .orbit-picker'));
    await hand.clickOn('[role="dialog"] .orbit-picker button');
    await hand.until("available task", () => document.body.innerText.includes("Check the night rate"));
    await hand.picture("attach");
    await hand.press("choose the task", "Check the night rate");
    await hand.press("attach task", "Attach to a task");
    await hand.until("attached", () => !document.querySelector('[role="dialog"] .orbit-picker'));
    const note = await hand.run(async () => { const { vault } = (window as any).app; return vault.read(vault.getAbstractFileByPath("Port.md")); });
    assert.equal(note, "# Port\n\nPlease check the night rate.\n");
  }],
]);
