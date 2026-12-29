import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const note = "Notes/Harbour.md", shots = process.env["ORBIT_SHOTS_DIR"];
const session = await openOrbitApp({
  name: "mention-buttons", deadlineMs: 120_000,
  seedFiles: { [note]: "# Harbour fees\n\nAsk @AlphainO about the night rate.\n\nThe sample `@AlphainO` stays plain, as do @Bob and @everyone.\n" },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && shots + "/names-");
const card = async (selector: string, mode: string) => {
  await hand.until(mode + " marks the name", (s: string) => document.querySelectorAll(s).length === 1, selector);
  assert.equal(await hand.run((s: string) => document.querySelector(s)?.textContent, selector), "@AlphainO");
  await hand.clickOn(selector);
  await hand.until("the agent card", () => [...document.querySelectorAll('[role="dialog"]')].some(el => el.textContent?.includes("AlphainO")));
  await hand.picture(mode);
  assert.equal(await hand.run(() => document.querySelectorAll(".orbit-note-pick-action").length), 0);
  await hand.key("Escape", "Escape", 27);
};
await walk(session, hand, "Names in a note", async () => {}, [
  ["Live Preview opens one name without asking", async () => {
    await hand.run(async (path: string) => { await (window as any).app.workspace.openLinkText(path, "", false); }, note);
    await card(".markdown-source-view .orbit-mention-name", "editing");
  }],
  ["Reading view opens the same card without asking", async () => {
    await hand.run(async () => {
      const leaf = (window as any).app.workspace.activeLeaf, state = leaf.getViewState();
      await leaf.setViewState({ ...state, state: { ...state.state, mode: "preview" } });
    });
    await card(".markdown-reading-view .orbit-mention-name", "reading");
  }],
]);
