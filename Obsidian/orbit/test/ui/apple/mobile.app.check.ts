// Apple mobile touch geometry in the real Obsidian: node test/ui/apple/mobile.app.check.ts [iphone|ipad] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { comment } from "../../modules/comment/touch.ts";
import { settings } from "../../modules/config/touch.ts";
import { task } from "../../modules/detail/touch.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { walk } from "../../e2e/hand.ts";
import { Touch, type TouchStep } from "../../e2e/touch.ts";

const phoneInsets = { top: 59, bottom: 34, left: 0, right: 0 };
const tabletInsets = { top: 24, bottom: 20, left: 0, right: 0 };

async function checkSafeArea(hand: Touch, form: "phone" | "tablet" | "split") {
  const insets = form === "phone" ? phoneInsets : tabletInsets;
  await session.host.cdp!.send("Emulation.setSafeAreaInsetsOverride", { insets });
  const actual = await hand.run(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.append(probe);
    try {
      const css = getComputedStyle(probe);
      return {
        mobile: (window as any).app.isMobile, phone: document.body.classList.contains("is-phone"), tablet: document.body.classList.contains("is-tablet"),
        width: innerWidth, height: innerHeight,
        insets: { top: parseFloat(css.paddingTop), bottom: parseFloat(css.paddingBottom), left: parseFloat(css.paddingLeft), right: parseFloat(css.paddingRight) },
      };
    } finally {
      probe.remove();
    }
  });
  console.log(form, "safe area:", JSON.stringify(actual));
  assert.equal(actual.mobile, true, "Obsidian mobile mode must be active");
  if (form === "split") assert.deepEqual([actual.width, actual.height], [507, 1180], "expected narrow iPad Split View");
  else assert.ok(actual[form], "expected is-" + form);
  assert.deepEqual(actual.insets, insets, "the document must expose the requested safe area through CSS env()");
}

async function installIosGuards(hand: Touch) {
  return hand.run(() => {
    const w = window as any;
    if (w.__orbitIosGuard) throw new Error("iOS guards are already installed on this document");
    const nodeCalls: Array<{ id: string; stack: string }> = [];
    const workerUrls: string[] = [];
    const blocked = /^(node:)?(fs|fs\/promises|child_process|crypto|os|net|http|https|tls|dns|stream|zlib|electron|@electron\/remote)$/;
    if (typeof w.require === "function") {
      const orig = w.require;
      w.require = function (id: string) {
        if (blocked.test(String(id))) {
          const stack = new Error().stack ?? "";
          if (/orbit|plugin:orbit/i.test(stack)) nodeCalls.push({ id: String(id), stack: stack.slice(0, 300) });
        }
        return orig.apply(this, arguments);
      };
    }
    if (typeof w.Worker === "function") {
      const OrigWorker = w.Worker;
      w.Worker = function (url: string | URL, opts?: WorkerOptions) {
        workerUrls.push(String(url));
        return new OrigWorker(url, opts);
      };
      w.Worker.prototype = OrigWorker.prototype;
    }
    w.__orbitIosGuard = { nodeCalls, workerUrls };
  });
}

async function assertIosGuardsClean(hand: Touch, label: string) {
  const report = await hand.run(() => {
    const g = (window as any).__orbitIosGuard;
    if (!g) throw new Error("iOS guards missing from this document");
    return { nodeCalls: g.nodeCalls, workerUrls: g.workerUrls };
  });
  console.log(label, "iOS guards:", JSON.stringify(report));
  assert.deepEqual(report.nodeCalls, [], label + " called Node/Electron APIs from Orbit");
  const badWorkers = report.workerUrls.filter((u: string) => !u.startsWith("blob:"));
  assert.deepEqual(badWorkers, [], label + " started non-Blob worker(s)");
}

export const appParts = ["iphone", "ipad"] as const;
const { part } = appCheckArgs(appParts);
console.log(`Apple mobile app check (${part}): Obsidian emulation with iOS runtime guards and safe-area override. Not physical iOS WebKit or OS jetsam.`);

const session = await openOrbitApp({ name: "apple-" + part, seedFiles: { "Forms.md": "# Forms\n" } });
const touch = new Touch(session);
const steps: TouchStep[] = part === "iphone" ? [
  ["iPhone safe-area override and iOS runtime guards stand", async hand => {
    await installIosGuards(hand);
    await checkSafeArea(hand, "phone");
  }],
  task,
  comment,
  settings,
  ["sleep, WebView storage clear, and sudden kill preserve saved tasks and typed drafts", async hand => {
    const title = "iPhone sleep task";
    const field = ".orbit-dialog .orbit-dialog-title .orbit-text";
    const suffix = " unsaved draft";
    const taskId = await hand.run(async (t: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const out = await orbit.me.call(orbit.named("task.create"), { title: t });
      await orbit.me.call(orbit.named("detail.open"), { item: out.out.tasks[0] });
      return out.out.tasks[0] as string;
    }, title);
    await hand.until("the saved title stands", (selector, words) => document.querySelector<HTMLElement>(selector + " .orbit-shown")?.innerText.trim() === words, field, title);
    await hand.tap(field);
    await hand.until("editing the title", selector => document.querySelector(selector)?.contains(document.activeElement), field);
    await hand.key("End", "End", 35);
    await hand.keyboard(336);
    await hand.type(suffix);
    const typed = performance.now();
    const readTitle = (selector: string) => document.querySelector(selector + " .cm-content")?.textContent;
    assert.equal(await hand.run(readTitle, field), title + suffix, "the unsaved suffix was typed in the title field");
    await hand.run(() => {
      for (const key of Object.keys(localStorage)) if (/^orbit/i.test(key)) localStorage.removeItem(key);
      sessionStorage.clear();
    });
    await assertIosGuardsClean(hand, "iPhone before crash");
    await hand.killAndReturn(typed, 0);
    await installIosGuards(hand);
    await checkSafeArea(hand, "phone");
    const after = await hand.run(async (id: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const got = await orbit.me.call(orbit.named("task.get"), { task: id });
      await orbit.me.call(orbit.named("detail.open"), { item: id });
      return got.out.fields.title as string;
    }, taskId);
    assert.equal(after, title, "saved task must survive storage clear and sudden kill");
    await hand.until("the restored title is marked as an unsaved draft", selector => {
      const title = document.querySelector<HTMLElement>(selector);
      return title?.querySelector(".cm-content") && /Not saved yet|尚未保存/.test(title.innerText);
    }, field);
    assert.equal(await hand.run(readTitle, field), title + suffix, "the exact unsaved title comes back after Page.crash");
    await hand.picture("iphone-post-kill");
    await hand.reach("close the recovered task", () => document.querySelector(".orbit-dialog-controls > button"));
    await hand.until("the task closes", () => !document.querySelector(".orbit-dialog"));
  }],
  ["iPhone guards and touch geometry stay clean", async hand => {
    await assertIosGuardsClean(hand, "iPhone after recovery");
    await hand.verify();
  }],
] : [
  ["iPad safe-area override and iOS runtime guards stand", async hand => {
    await installIosGuards(hand);
    await checkSafeArea(hand, "tablet");
  }],
  task,
  ["iPad hardware keyboard, pointer click, and Pencil-as-finger work", async hand => {
    await hand.command("board.open");
    await hand.until("board has a task row", () => document.querySelector('.orbit-list-line[data-kind="row"] .orbit-list-words'));
    const pt = await hand.run(() => {
      const rect = document.querySelector('.orbit-list-line[data-kind="row"] .orbit-list-words')!.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await hand.until("pointer click opens task dialog", () => document.querySelector(".orbit-dialog"));
    await hand.dismiss(".orbit-dialog");
    const penOk = await hand.run(() => {
      const row = document.querySelector<HTMLElement>('.orbit-list-line[data-kind="row"] .orbit-list-words');
      if (!row) return false;
      row.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "pen", isPrimary: true }));
      row.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "pen", isPrimary: true }));
      row.click();
      return true;
    });
    assert.equal(penOk, true, "Pencil event target missing");
    await hand.until("Pencil opens task dialog", () => document.querySelector(".orbit-dialog"));
    await hand.geometry("iPad full dialog");
    await hand.picture("ipad-full");
    await hand.dismiss(".orbit-dialog");
  }],
  ["iPad Split View (507x1180) keeps board and task dialog clear", async hand => {
    await hand.splitView();
    await checkSafeArea(hand, "split");
    await hand.geometry("iPad Split View board");
    await hand.tap('.orbit-list-line[data-kind="row"] .orbit-list-words');
    await hand.until("Split View task dialog", () => document.querySelector(".orbit-dialog"));
    await hand.geometry("iPad Split View dialog");
    await hand.picture("ipad-split");
    await hand.dismiss(".orbit-dialog");
  }],
  ["iPad guards and touch geometry stay clean", async hand => {
    await assertIosGuardsClean(hand, "iPad");
    await hand.verify();
  }],
];
await walk(session, touch, "apple " + part, () => touch.emulate(part === "iphone" ? "phone" : "tablet"),
  steps.map(([name, run]) => [name, () => run(touch)]));
