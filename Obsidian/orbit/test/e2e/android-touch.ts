import assert from "node:assert/strict";
import { Cdp } from "../../../orbit-collab-core/e2e/host.mjs";
import { Hand, pastFirstPage } from "./hand.ts";
import { Touch, type TouchStep } from "./touch.ts";
import type { AndroidSession } from "./android.ts";

export class AndroidTouch extends Touch {
  readonly #device: AndroidSession;

  constructor(session: AndroidSession) {
    super(session);
    this.#device = session;
  }

  override async picture(name: string) { this.#device.picture(name); }

  override async command(name: string) {
    await super.command(name);
    if (name !== "config.open") return;
    const pages = await this.#device.pages();
    console.log("Android settings targets", pages.map(p => p.url));
    const settings = pages.find(page => /#sheet:/i.test(page.url));
    if (settings) await this.#device.host.attach(settings, { native: true });
  }

  override async swipe(selector: string, xDistance: number, yDistance: number) {
    const { x, y } = await this.point(selector, s => document.querySelector(s), selector);
    const scale = await this.run(() => devicePixelRatio);
    const coords = [x, y, x + xDistance, y + yDistance].map(n => Math.round(n * scale));
    this.#device.shell("input swipe " + coords.join(" ") + " 300");
  }

  override async turn() {
    const landscape = await this.run(() => innerWidth > innerHeight);
    this.#device.shell("wm user-rotation lock " + (landscape ? 0 : 1));
    await this.until("Android rotated", before => (innerWidth > innerHeight) !== before, landscape);
    await this.device();
  }

  override async keyboard(height: number) {
    const shown = () => /mInputShown=true/.test(this.#device.shell("dumpsys input_method"));
    if (!height && shown()) this.#device.shell("input keyevent KEYCODE_BACK");
    await this.until("Android keyboard " + (height ? "opens" : "closes"), wanted => {
      const inset = parseFloat(getComputedStyle(document.body).getPropertyValue("--keyboard-height"));
      return (inset > 0) === wanted;
    }, height > 0);
    if (shown() !== Boolean(height)) throw Error("System keyboard disagrees with the reported inset");
    if (height) this.dialog("keyboard-" + ++this.#keyboards);
  }

  dialog(name: string) {
    this.#device.picture(name);
    const covered = this.#device.ui().match(/content-desc="(Expand left sidebar|Expand right sidebar|Show tab overview|Open quick switcher|New note)"/);
    assert.ok(!covered, "Native Obsidian control above the dialog: " + covered?.[1]);
  }

  #keyboards = 0;
}

const menu = '.orbit-menu-list:is([role="menu"], [role="listbox"])';

export function androidSteps(device: AndroidSession, hand: AndroidTouch): TouchStep[] {
  const tasks = async (title: string, wipe: boolean) => {
    await hand.run(async title => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const saved = await orbit.me.call(orbit.named("task.create"), { title });
      if (!saved.out?.tasks?.length) throw Error("Task was not acknowledged");
    }, title);
    await device.restart(wipe);
    await pastFirstPage(hand);
    const titles = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const list = await orbit.me.call(orbit.named("task.list"), { in: "all" });
      return list.out.tasks.map((item: { title: string }) => item.title) as string[];
    });
    for (const name of wipe ? ["Saved before background", title] : [title]) {
      assert.equal(titles.filter(t => t === name).length, 1, "Exactly one copy of " + name);
    }
  };

  const back = async (sidebar: boolean, gesture: boolean) => {
    const label = (sidebar ? "sidebar" : "main") + (gesture ? "-swipe" : "-key");
    await hand.run(async (title, side) => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Forms.md"));
      const result = await orbit.me.call(orbit.named("task.create"), { title, subtasks: [{ title: title + " child" }] });
      if (!side) {
        await orbit.me.call(orbit.named("detail.open"), { item: result.out.tasks[0] });
        return;
      }
      const leaf = app.workspace.getRightLeaf(false);
      await leaf.setViewState({ type: "orbit-board", active: true });
      await app.workspace.revealLeaf(leaf);
      app.workspace.rightSplit.expand();
    }, label, sidebar);
    if (sidebar) {
      const page = await Cdp.connect((await device.target(true)).webSocketDebuggerUrl);
      try {
        const side = new Hand((method, params) => page.send(method, params));
        await side.reach("list in right drawer", () => document.querySelector('.orbit-page button[role="radio"]:has([data-words="List"])'));
        await side.reach("task in right drawer", title => [...document.querySelectorAll(".orbit-list-words")].find(el => el.textContent?.trim() === title), label);
      } finally { page.close(); }
    }
    const titleIs = (title: string) => document.querySelector<HTMLElement>(".orbit-dialog-title")?.innerText.trim().endsWith(title);
    await hand.until("parent task", titleIs, label);
    await hand.visible("title", ".orbit-dialog-title");
    await hand.target("Close", ".orbit-dialog-controls > button:last-child");
    hand.dialog(label + "-parent");
    await hand.reach("subtask", text => [...document.querySelectorAll(".orbit-dialog *")].reverse().find(el => el.textContent?.trim() === text), label + " child");
    await hand.until("child task", titleIs, label + " child");
    await hand.press("add menu", "Add");
    await hand.until("menu", selector => !!document.querySelector(selector), menu);
    const go = () => device.shell(gesture ? "input swipe 1 1020 720 1020 320" : "input keyevent KEYCODE_BACK");
    go();
    await hand.until("menu closed", selector => !document.querySelector(selector), menu);
    assert.ok(await hand.run(titleIs, label + " child"));
    go();
    await hand.until("child closed", titleIs, label);
    go();
    await hand.until("parent closed", () => !document.querySelector(".orbit-dialog"));
    await hand.until("back at the note", () => (window as any).app.workspace.getActiveFile()?.path === "Forms.md");
    device.picture(label + "-note");
  };

  return [
    ...[false, true].flatMap(side => [false, true].map((gesture): TouchStep => [
      (gesture ? "Edge swipe" : "Back key") + " closes just the menu, subtask and task over the note" + (side ? " from the right drawer" : ""),
      async () => {
        try { await back(side, gesture); }
        catch (error) {
          device.picture("back-" + (side ? "side" : "main") + (gesture ? "-edge" : "-key"));
          await device.restart(false);
          await pastFirstPage(hand);
          throw error;
        }
      },
    ])),
    ["Android offers the synthetic note for sharing without sending it", async () => {
      await hand.run(async () => {
        const { app } = window as any;
        for (const leaf of app.workspace.getLeavesOfType("orbit-board")) leaf.detach();
        app.workspace.rightSplit.collapse();
        await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Forms.md"));
      });
      assert.ok(device.tap(device.ui(), 'content-desc="More options"'), "Android note menu");
      await hand.reach("Share file in the note menu", () => [...document.querySelectorAll(".menu-item")].find(el => el.textContent?.trim() === "Share"));
      const xml = device.ui();
      device.picture("share");
      assert.match(xml, /com.android.intentresolver|android:id\/chooser/);
      device.shell("input keyevent KEYCODE_BACK");
    }],
    ["Android background kill preserves the task", () => tasks("Saved before background", false)],
    ["Android kill at acknowledgement and WebView storage loss preserve both tasks", () => tasks("Saved before wipe", true)],
  ];
}
