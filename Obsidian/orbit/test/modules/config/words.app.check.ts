import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { installWith, walk } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";

const session = await openOrbitApp({ name: "unsent-words", deadlineMs: 200_000 });
const hand = new Touch(session);
const field = ".orbit-popover input.orbit-plain-field-input, .orbit-dialog input.orbit-text-field-input, .orbit-dialog .orbit-plain-field input[data-first], .orbit-dialog .orbit-writing-field [contenteditable][data-first]";
const pick = `(selector => {
  const visible = one => one.getClientRects().length > 0;
  const marked = [...document.querySelectorAll("[data-field-check]")].find(visible);
  if (marked) return marked.matches("input, textarea, [contenteditable='true']") ? marked : marked.querySelector("input.orbit-plain-field-input");
  return [...document.querySelectorAll(selector)].filter(visible).at(-1) ?? null;
})`;
const read = () => hand.run((selector: string, pickSource: string) => {
  const found = (0, eval)(`(${pickSource})`)(selector) as HTMLElement | null;
  if (!found?.isContentEditable) return (found as HTMLInputElement | null)?.value;
  const shown = found.cloneNode(true) as HTMLElement;
  for (const hint of shown.querySelectorAll(".cm-placeholder")) hint.remove();
  return shown.innerText.replace(/[\u200b\n]/g, "");
}, field, pick);
const places = ["dialog", "decision", "list", "setting"] as const;
type Place = typeof places[number];
const open = async (place: Place) => {
  await hand.run(async place => {
    const { app, openWordDialog } = window as any, plugin = app.plugins.plugins.orbit, { orbit } = plugin.running;
    const call = async (id: string, input: object) => (await orbit.me.call(orbit.named(id), input)).out;
    if (place === "dialog") openWordDialog(plugin.shell.host);
    else if (place === "decision") {
      let item = (await call("decision.list", {})).decisions[0]?.key;
      if (!item) item = (await call("decision.create", { question: "Which paper?" })).decisions[0];
      await call("detail.open", { item });
    } else {
      app.setting.open();
      const tab = app.setting.pluginTabs.find((tab: any) => tab.id === "orbit");
      app.setting.openPagePath("orbit", place === "list" ? ["files"] : ["general"], true);
    }
  }, place);
  if (place === "list") await hand.run(() => {
    const tab = (window as any).app.setting.pluginTabs.find((tab: any) => tab.id === "orbit");
    const fold = tab?.renderedItems.flatMap((group: any) => group.children ?? []).find((row: any) => row.def.id === "files.advanced")?.settingEl.querySelector("button.orbit-setting-fold") as HTMLElement | null;
    if (fold && fold.getAttribute("aria-expanded") !== "true") fold.click();
  });
  if (place === "setting" || place === "list") {
    const id = place === "setting" ? "layout.text-width-default" : "document.excluded-folders";
    await hand.until(id, id => {
      const tab = (window as any).app.setting.pluginTabs.find((tab: any) => tab.id === "orbit");
      const row = tab?.renderedItems.flatMap((group: any) => group.children ?? []).find((row: any) => row.def.id === id);
      const control = row?.settingEl.querySelector(id === "layout.text-width-default" ? "input.orbit-plain-field-input" : ".orbit-setting-row-control") as HTMLElement | null;
      if (!control?.getClientRects().length) return false;
      document.querySelectorAll("[data-field-check]").forEach(one => one.removeAttribute("data-field-check"));
      control.dataset.fieldCheck = "";
      control.scrollIntoView({ block: "center" });
      return true;
    }, id);
  } else await hand.run(() => { document.querySelectorAll("[data-field-check]").forEach(one => one.removeAttribute("data-field-check")); });
  await hand.until(place, selector => {
    const visible = (one: Element) => one.getClientRects().length > 0;
    return [...document.querySelectorAll<HTMLElement>(selector)].some(visible) || [...document.querySelectorAll<HTMLElement>("[data-field-check]")].some(marked => visible(marked) && (marked.matches("input, textarea, [contenteditable='true']") || Boolean(marked.querySelector("input.orbit-plain-field-input"))));
  }, field);
  await hand.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
};

const steps: [string, () => Promise<void>][] = [];
for (const age of [0, 50, 300]) for (const place of places) {
  steps.push([`${place}: killed after ${age}ms`, async () => {
    await hand.run(() => { (window as any).app.setting.close(); });
    await open(place);
    const summary = () => hand.run(async place => {
      if (place === "setting") {
        const at = document.querySelector<HTMLElement>('.orbit-status-item[data-status-id="layout.text-width-status"]');
        return at ? at.getAttribute("aria-label") || at.innerText : null;
      }
      if (place === "list") return [...document.querySelectorAll<HTMLElement>("[data-field-check] .orbit-setting-list-editor-entry .orbit-setting-list-editor-text")].map(one => one.innerText).join("\n");
      if (place === "decision") {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return JSON.stringify((await orbit.me.call(orbit.named("decision.list"), {})).out.decisions[0].options);
      }
      return null;
    }, place);
    const stored = await summary();
    const before = await read(), typed = place === "setting" ? String(900 + age) : age === 300 ? "候鸟手册-" + place : place + "-" + age;
    await hand.run((selector: string, pickSource: string) => {
      const input = (0, eval)(`(${pickSource})`)(selector) as HTMLElement;
      input.focus();
      if (input.isContentEditable) getSelection()!.selectAllChildren(input); else (input as HTMLInputElement).select();
    }, field, pick);
    if (age === 300 && place !== "setting") {
      await session.host.cdp!.send("Input.imeSetComposition", { text: typed, selectionStart: typed.length, selectionEnd: typed.length });
    } else await hand.type(typed);
    const at = performance.now();
    assert.equal(await read(), typed);
    if (age === 300) await hand.run(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await hand.killAndReturn(at, age);
    await open(place);
    const restored = await read();
    assert.equal(await summary(), stored, "restoring a field must not change what is applied");
    console.log(place, age, { before, typed, restored });
    if (age || restored !== before) assert.equal(restored, typed);
    if (restored === typed) {
      await hand.until("restored words are marked unsaved", () => /未保存|没有保存|not saved/i.test(document.body.innerText));
      if (age === 300) await hand.picture("recovered-" + place);
    }
    if (place === "dialog" || place === "decision") {
      await hand.reach("Close", () => document.querySelector(".orbit-dialog-controls > button:last-of-type"));
      await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"));
    } else {
      await hand.run(() => (window as any).app.setting.close());
      await hand.until("settings closed", () => !document.querySelector(".orbit-popover"));
    }
  }]);
}
await installWith(session.pluginDir, "../../test/modules/config/word-dialog.ts", "modules", true);
await walk(session, hand, "plain drafts", () => hand.emulate("phone"), steps, /failed to read JSON \.obsidian\//);
