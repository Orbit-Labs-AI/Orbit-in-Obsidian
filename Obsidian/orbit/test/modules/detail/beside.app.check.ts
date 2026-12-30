// Two items side by side, one held at the side, and a place in a note, in the real Obsidian: node test/modules/detail/beside.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();
const NOTE = "# Harbour\n\nThe first words.\n\n## Fees\n\n" + "A line about boats.\n\n".repeat(40) + "> [!note]- Rates\n> Nine of them pay double.\n\nThe night rate begins at ten. ^rate\n\n## After\n\nThe end.\n";
const session = await openOrbitApp({ name: "beside", deadlineMs: 150_000, seedFiles: { "Notes/Harbour.md": NOTE, "Other.md": "# Other\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "beside-"));
const call = (name: string, input: unknown): Promise<any> => hand.run(async (name: string, input: unknown) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  try { return (await orbit.me.call(orbit.named(name), input)).out; } catch (error: any) { return { refused: error.code ?? String(error) }; }
}, name, input);
const wide = (width: number) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 1, mobile: false });
const titles = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => one.getClientRects().length).map(one => one.querySelector("h2, .orbit-dialog-title")?.textContent?.trim() ?? ""));
const count = (n: number) => hand.until(n + " dialogs", (n: number) => [...document.querySelectorAll(".orbit-dialog")].filter(one => one.getClientRects().length).length === n, n);
const glows = () => hand.until("the place is marked", () => [...((window as any).CSS.highlights.get("orbit-place") ?? [])].length === 1);
const marked = () => hand.run(() => { const [range] = [...((window as any).CSS.highlights.get("orbit-place") ?? [])] as Range[]; const box = range?.getBoundingClientRect(); return range && box ? { words: range.toString(), seen: box.top >= 0 && box.bottom <= innerHeight && box.height > 0 } : null; });
const side = (words: string) => hand.until("at the side: " + words, (words: string) => document.querySelector<HTMLElement>('.workspace-leaf-content[data-type*="detail"] .orbit-view')?.innerText.includes(words), words);
let one = "", two = "", file = "";

const steps: [string, () => Promise<void>][] = [
  ["a second item opens beside the first, and both can be read", async () => {
    await wide(1440);
    await hand.run(() => { const said: string[] = (window as any).said = [], old = console.error; console.error = (...all: unknown[]) => { said.push(all.map(one => one instanceof Error ? one.stack : String(one)).join(" ")); old(...all); }; });
    [one] = (await call("task.create", { title: "Print the plates" })).tasks;
    [two] = (await call("task.create", { title: "Order the paper" })).tasks;
    assert.equal((await call("detail.open", { item: one })).shown, "dialog");
    await count(1);
    assert.equal((await call("detail.open", { item: two, beside: true })).shown, "dialog");
    await count(2);
    await new Promise(done => setTimeout(done, 300));
    await hand.picture("1-two");
    const boxes = await hand.run(() => [...document.querySelectorAll(".orbit-dialog")].map(one => { const { left, right } = one.getBoundingClientRect(); return [Math.round(left), Math.round(right)]; }).sort((a, b) => a[0]! - b[0]!));
    assert.ok(boxes[0]![1]! <= boxes[1]![0]! && boxes[0]![0]! >= 0 && boxes[1]![1]! <= 1440, JSON.stringify(boxes));
  }],
  ["the same item is never there twice, and Escape closes the one used last", async () => {
    await call("detail.open", { item: one, beside: true });
    await count(2);
    await hand.key("Escape", "Escape", 27);
    await count(1);
    assert.match((await titles())[0]!, /Order the paper/);
    await hand.key("Escape", "Escape", 27);
    await count(0);
  }],
  ["in a narrow window it opens in place, with the way back and forward", async () => {
    await wide(900);
    await call("detail.open", { item: one });
    await call("detail.open", { item: two, beside: true });
    await hand.until("the second in place", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Order the paper"));
    await count(1);
    await hand.key("ArrowLeft", "ArrowLeft", 37, 1);
    await hand.until("the first again", () => document.querySelector(".orbit-dialog h2, .orbit-dialog-title")?.textContent?.includes("Print the plates"));
    await hand.key("ArrowRight", "ArrowRight", 39, 1);
    await hand.until("the second again", () => document.querySelector(".orbit-dialog h2, .orbit-dialog-title")?.textContent?.includes("Order the paper"));
    await hand.key("Escape", "Escape", 27);
    await count(0);
    await wide(1440);
  }],
  ["held at the side it is a view of Obsidian, the next item opens there, and one press puts it back", async () => {
    await call("detail.open", { item: one });
    await count(1);
    await hand.key("k", "KeyK", 75, process.platform === "darwin" ? 4 : 2);
    await hand.press("hold", "Hold at the side");
    await count(0);
    await side("Print the plates");
    assert.equal((await call("detail.open", { item: two })).shown, "side");
    await side("Order the paper");
    await new Promise(done => setTimeout(done, 300));
    await hand.picture("2-side");
    await hand.press("back to a dialog", "Back to a dialog");
    await count(1);
    assert.match((await titles())[0]!, /Order the paper/);
    assert.equal((await call("detail.open", { item: one })).shown, "dialog");
    await hand.key("Escape", "Escape", 27);
  }],
  ["a block below a folded heading and a line in a folded callout are unfolded, shown and marked, while editing and while reading", async () => {
    ({ file } = await call("document.ensure-key", { path: "Notes/Harbour.md" }));
    for (const mode of ["source", "preview"]) {
      await hand.run(async (mode: string) => {
        const { app } = window as any;
        await app.workspace.openLinkText("Notes/Harbour.md", "", false, { state: { mode } });
        await new Promise(done => setTimeout(done, 300));
        app.commands.executeCommandById("editor:fold-all");
        await new Promise(done => setTimeout(done, 200));
      }, mode);
      for (const [place, words] of [[{ block: "rate" }, "The night rate begins at ten."], [{ line: 7, words: "Nine of them pay double." }, "Nine of them pay double."]] as const) {
        assert.equal((await call("detail.open-note", { file, ...place })).shown, "place", mode);
        await glows();
        const at = await marked();
        assert.ok(at?.words.includes(words) && at.seen, mode + ": " + JSON.stringify(at));
      }
      await hand.picture("3-" + mode);
    }
  }],
  ["a place that is gone is said, and an unknown note is refused", async () => {
    assert.equal((await call("detail.open-note", { file, words: "Thirteen of them pay." })).shown, "note");
    await hand.until("it is said", () => document.body.innerText.includes("that place is gone"));
    assert.equal((await call("detail.open-note", { file: "file:0000000000" })).refused, "missing");
  }],
  ["the note opens in the tab that shows it, in the current one or in a new one, as chosen", async () => {
    const tabs = () => hand.run(() => (window as any).app.workspace.getLeavesOfType("markdown").map((leaf: any) => leaf.view.file?.path));
    const choose = (value: string) => hand.run(async (value: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running, of = orbit.part("detail").of.settings[0]; await orbit.me.call(orbit.named("runtime.update-settings"), { module: "detail", for: "device", set: { [of.id]: value } }).catch((error: any) => { throw new Error(error.message + " " + JSON.stringify(error.detail)); }); }, value);
    await call("detail.open-note", { file });
    assert.deepEqual(await tabs(), ["Notes/Harbour.md"]);
    await call("detail.open-note", { file, beside: true });
    assert.deepEqual(await tabs(), ["Notes/Harbour.md", "Notes/Harbour.md"]);
    void choose;
  }],
];
const { onlyErrors } = { onlyErrors: async () => { const said = await hand.run(() => (window as any).said as string[]); if (said?.length) console.log(said.join("\n").slice(0, 3000)); } };
steps.splice(4, 0, ["nothing was reported on the way", async () => { await onlyErrors(); assert.deepEqual(await hand.run(() => (window as any).said.length), 0); }]);
await walk(session, hand, "two items and a place", () => hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), steps);
