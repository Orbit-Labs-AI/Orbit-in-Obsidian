import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";

const session = await openOrbitApp({ name: "card-hand", deadlineMs: 150_000, seedFiles: { "Reading.md": "# Reading\n\n\n\nEnd\n" } });
await installWith(session.pluginDir, "../../test/modules/card/hand-sample.ts", "supplied", true);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), process.env.ORBIT_GATE_OUT && join(process.env.ORBIT_GATE_OUT, "hand-"));
const ready = () => hand.until("card module", () => (window as any).app.plugins.plugins.orbit?.running);
const address = "https://example.org/guide", box = ".cm-content .orbit-card-box", edge = box + " .orbit-card-edge-end";
const see = (selector: string) => hand.until(selector, selector => document.querySelector(selector), selector);
const text = () => hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.getValue());
const click = (selector: string) => hand.run(selector => document.querySelector<HTMLElement>(selector)!.click(), selector);
const choose = async (name: string) => {
  await click(box + " .orbit-card-menu button");
  await hand.press(name, name);
};
const enabled = (on: boolean) => hand.run(async on => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("runtime.switch-module"), { module: "card", on, for: "device" }, { press: orbit.press() });
}, on);
const undo = () => hand.run(() => { (window as any).app.workspace.activeLeaf.view.editor.undo(); });
const steps: [string, () => Promise<void>][] = [
  ["paste into a real note and load from the offline fixture", async () => {
    await hand.run(async address => {
      const { app } = window as any;
      const plugin = app.plugins.plugins.orbit;
      plugin.shell.host.language.value = "en";
      const { orbit } = plugin.running;
      await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "card.fetch-online": false, "card.width": 420 } });
      app.workspace.leftSplit.collapse();
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getFileByPath("Reading.md"), { state: { mode: "source", source: false } });
      const cm = leaf.view.editor.cm;
      cm.dispatch({ selection: { anchor: cm.state.doc.line(3).from } });
      cm.focus();
      const data = new DataTransfer();
      data.setData("text/plain", address);
      cm.contentDOM.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, address);
    await see(box);
    assert.ok((await text()).includes(' "card")'));
    await hand.run(() => { (window as any).app.workspace.activeLeaf.view.editor.setCursor({ line: 0, ch: 0 }); });
    await see(box + " .orbit-card-action button");
    await hand.clickOn(box + " .orbit-card-action button");
    await hand.until("loaded", () => document.body.innerText.includes("Field guide 1"));
    assert.equal(await hand.run(() => (window as any).handSample.fetches), 1);
  }],
  ["drag, undo and use the menu on the original address", async () => {
    await see(edge);
    const before = await text();
    const { x, y } = await hand.run(selector => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, edge);
    for (const [type, dx] of [["mousePressed", 0], ["mouseMoved", 40], ["mouseReleased", 40]] as const) {
      await session.host.cdp!.send("Input.dispatchMouseEvent", { type, x: x + dx, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    }
    await hand.until("width saved", () => /\|460\]/.test((window as any).app.workspace.activeLeaf.view.editor.getValue()));
    await undo();
    assert.equal(await text(), before);
    await choose("Copy address");
    await hand.until("copied", value => (window as any).handSample.copied === value, address);
    await choose("Refresh");
    await hand.until("renewed", () => document.body.innerText.includes("Field guide 2"));
    await choose("Change to short link");
    await hand.until("back to link", () => !(window as any).app.workspace.activeLeaf.view.editor.getValue().includes(' "card"'));
    await undo();
    assert.equal(await text(), before);
  }],
  ["no handle for a reader; switching off restores the original link", async () => {
    await enabled(false);
    await hand.until("no card", selector => !document.querySelector(selector), box);
    await hand.run(() => { (window as any).handSample.locked = true; });
    await enabled(true);
    await see(box);
    assert.equal(await hand.run(selector => !!document.querySelector(selector), edge), false);
    await hand.run(() => { (window as any).handSample.locked = false; });
  }],
];
for (const [form, width, height] of [["computer", 1180, 820], ["tablet", 820, 1180], ["phone", 390, 844]] as const) {
  steps.push([form, async () => {
    await enabled(false);
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await hand.run(form => { (window as any).handSample.form = form; }, form);
    await enabled(true);
    await see(box);
    if (form !== "phone") await see(edge);
    for (const language of ["zh", "en"]) for (const theme of ["light", "dark"]) {
      await hand.run((language, theme) => {
        const { app } = window as any;
        app.plugins.plugins.orbit.shell.host.language.value = language;
        app.changeTheme(theme === "light" ? "moonstone" : "obsidian");
      }, language, theme);
      await hand.until("theme", theme => document.body.classList.contains("theme-" + theme), theme);
      if (form !== "phone") await see(edge);
      const result = await hand.run((selector, edge) => {
        const el = document.querySelector(selector)!;
        return { fits: el.getBoundingClientRect().width <= el.parentElement!.clientWidth + 1, handle: document.querySelector(edge)?.getBoundingClientRect().width ?? 0 };
      }, box, edge);
      assert.ok(result.fits);
      assert.equal(result.handle, form === "phone" ? 0 : form === "tablet" ? 44 : 12);
      await hand.run((selector, form, language) => {
        const card = document.querySelector<HTMLElement>(selector)!;
        if (form === "phone") card.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
        else if (language === "zh") card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        else card.dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true }));
      }, box, form, language);
      await hand.until("localized card actions", word => [...document.querySelectorAll('[role="menuitem"]')].some(el => el.textContent?.includes(word)), language === "zh" ? "复制网址" : "Copy address");
      await hand.picture(form + "-" + language + "-" + theme);
      await hand.key("Escape", "Escape", 27);
      await hand.until("menu closed", () => !document.querySelector('[role="menuitem"]'));
    }
  }]);
}
await walk(session, hand, "card-hand", ready, steps);
