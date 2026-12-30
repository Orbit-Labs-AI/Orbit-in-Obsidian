import { appCheckArgs } from "../../kit/app-parts.ts";
// A passage remembered with its source, which nobody else can find, in the real Obsidian: node test/modules/memory/memory.app.check.ts [en|zh] [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import type { EntryShown } from "../../../src/contracts/memory.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const title = say("渡船时刻表", "Ferry timetable"), path = title + ".md";
const quote = say("周六的末班渡船六点出发。", "The last ferry leaves at six on Saturdays.");
const empty = say("写下一句以后还会用到的话。", "Write down something worth remembering.");
const session = await openOrbitApp({ name: "memory", deadlineMs: 90_000, seedFiles: { [path]: "# " + title + "\n\n" + quote + "\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("Memory command", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:memory.open"]);
const view = ".workspace-leaf-content[data-type='orbit-memory.page']", dialog = "[role=dialog], [role=alertdialog], .orbit-dialog";
const shows = (words: string, within = view) => hand.until(words, (within, words) =>
  [...document.querySelectorAll<HTMLElement>(within)].some(el => el.getClientRects().length && el.innerText.includes(words)), within, words);
const open = () => hand.run(() => { (window as any).app.commands.executeCommandById("orbit:memory.open"); });
const list = (scope: "mine" | "shared") => hand.run(async scope => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named("memory.list"), { scope, only: "all" })).out.entries as EntryShown[];
}, scope);

await walk(session, hand, "memory", ready, [
  ["Memory opens empty; selecting a passage offers its exact source without saving it", async () => {
    if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
    await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => { const { workspace } = (window as any).app; workspace.leftSplit.collapse(); workspace.rightSplit.collapse(); });
    await open();
    await shows(empty);
    await hand.picture("calm");
    const shown = await hand.run(async (path, quote) => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getFileByPath(path), { active: true, state: { mode: "source", source: false } });
      const { editor } = leaf.view;
      editor.focus();
      editor.setSelection({ line: 2, ch: 0 }, { line: 2, ch: quote.length });
      return (await orbit.me.call(orbit.named("memory.open-new"), { path })).out.shown;
    }, path, quote);
    assert.equal(shown, "here");
    await shows(say("记住这个", "Remember this"), dialog);
    await shows(title, dialog);
    await shows(quote, dialog);
    assert.deepEqual(await list("mine"), []);
    await hand.picture("selection");
  }],
  ["Remember keeps one private entry with the passage; another reader cannot find it by search or key", async () => {
    await hand.press("save the selection", say("记住", "Remember"));
    await hand.until("the selection was saved", () => !document.querySelector(".orbit-dialog, [role=dialog]"));
    const mine = await list("mine");
    assert.equal(mine.length, 1);
    const { entry } = mine[0]!;
    const { saved, repeated, visible, refusal } = await hand.run(async (entry, quote) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const get = orbit.named("memory.get"), reader = orbit.as({ person: "visitor" }, "window");
      const saved = (await orbit.me.call(get, { entry })).out as EntryShown;
      const repeated = (await orbit.me.call(orbit.named("memory.create"), { text: quote })).out;
      const visible = (await reader.call(orbit.named("memory.list"), { search: quote, only: "all" })).out.entries;
      const refusal = await reader.call(get, { entry }).then(() => "visible", (error: any) => error.code);
      return { saved, repeated, visible, refusal };
    }, entry, quote);
    assert.equal(saved.text, quote);
    assert.equal(saved.shared, false);
    assert.equal(saved.sources.length, 1);
    assert.equal(saved.sources[0]!.title, title);
    assert.equal(saved.sources[0]!.words, quote);
    assert.match(saved.sources[0]!.at, /^file:[^/]+\//);
    assert.deepEqual(repeated, { entry, already: true });
    assert.deepEqual(await list("shared"), []);
    assert.deepEqual(visible, []);
    assert.match(refusal, /^(missing|forbidden|private)$/);
    await open();
    await shows(quote);
    await hand.picture("populated");
  }],
  ["Forget reviews the original and its dependent summary before removing both", async () => {
    const [saved] = await list("mine");
    assert.ok(saved);
    const summary = say("周六六点前要到码头。", "Arrive at the pier before six on Saturdays.");
    await hand.run(async (entry, quote, summary) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("memory.create"), { text: summary, sources: [{ at: entry, title: quote, words: quote }] });
    }, saved.entry, quote, summary);
    await shows(summary);
    await hand.run((view, entry) => {
      const row = [...document.querySelectorAll<HTMLElement>(view + " [data-id]")].find(one => one.dataset.id === entry);
      if (!row) throw new Error("The remembered entry has no row");
      row.focus();
    }, view, saved.entry);
    await hand.key("Delete", "Delete", 46);
    await shows(say("忘掉这 2 条记忆？", "Forget these 2 memories?"), dialog);
    await shows(quote, dialog);
    await shows(summary, dialog);
    assert.equal((await list("mine")).length, 2);
    await hand.picture("review-forget");
    await hand.press("confirm forgetting", say("忘掉", "Forget"));
    await shows(empty);
    assert.deepEqual(await list("mine"), []);
    assert.equal(await hand.run(async entry => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return orbit.me.call(orbit.named("memory.get"), { entry }).then(() => "visible", (error: any) => error.code);
    }, saved.entry), "missing");
    await hand.picture("forgotten");
  }],
]);
