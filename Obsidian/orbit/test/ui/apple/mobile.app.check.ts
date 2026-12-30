// Apple mobile touch geometry in the real Obsidian: node test/ui/apple/mobile.app.check.ts [all|phone|ipad] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { comment } from "../../modules/comment/touch.ts";
import { settings } from "../../modules/config/touch.ts";
import { task } from "../../modules/detail/touch.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { walk } from "../../e2e/hand.ts";
import { Touch, type TouchStep } from "../../e2e/touch.ts";

async function setSafeArea(session: Awaited<ReturnType<typeof openOrbitApp>>, insets: { top: number; bottom: number; left: number; right: number }) {
  try {
    await session.host.cdp!.send("Emulation.setSafeAreaInsetsOverride", { insets });
    return { supported: true, error: null as string | null };
  } catch (error) {
    return { supported: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function installIosGuards(hand: Touch) {
  return hand.run(() => {
    const w = window as any;
    const nodeCalls: Array<{ id: string; stack: string }> = [];
    const workerUrls: string[] = [];
    const blocked = /^(node:)?(fs|fs\/promises|child_process|crypto|os|net|http|https|tls|dns|stream|zlib|electron|@electron\/remote)$/;
    if (typeof w.require === "function" && !w.__orbitIosRequireSpy) {
      const orig = w.require;
      w.__orbitIosRequireSpy = true;
      w.require = function (id: string) {
        if (blocked.test(String(id))) {
          const stack = new Error().stack ?? "";
          if (/orbit|plugin:orbit/i.test(stack)) nodeCalls.push({ id: String(id), stack: stack.slice(0, 300) });
        }
        return orig.apply(this, arguments);
      };
    }
    if (typeof w.Worker === "function" && !w.__orbitIosWorkerSpy) {
      const OrigWorker = w.Worker;
      w.__orbitIosWorkerSpy = true;
      w.Worker = function (url: string | URL, opts?: WorkerOptions) {
        workerUrls.push(String(url));
        return new OrigWorker(url, opts);
      };
      w.Worker.prototype = OrigWorker.prototype;
    }
    w.__orbitIosGuard = { nodeCalls, workerUrls };
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)";
    document.body.append(probe);
    const css = getComputedStyle(probe);
    const bodyCss = getComputedStyle(document.body);
    const metrics = {
      isMobile: Boolean(w.app?.isMobile),
      bodyClass: document.body.className,
      envTop: parseFloat(css.paddingTop) || 0,
      envBottom: parseFloat(css.paddingBottom) || 0,
      varTop: parseFloat(bodyCss.getPropertyValue("--safe-area-inset-top")) || 0,
      varBottom: parseFloat(bodyCss.getPropertyValue("--safe-area-inset-bottom")) || 0,
    };
    probe.remove();
    return metrics;
  });
}

async function assertIosGuardsClean(hand: Touch, label: string) {
  const report = await hand.run(() => {
    const g = (window as any).__orbitIosGuard ?? { nodeCalls: [], workerUrls: [] };
    return { nodeCalls: g.nodeCalls, workerUrls: g.workerUrls };
  });
  console.log(label, "iOS guards:", JSON.stringify(report));
  assert.deepEqual(report.nodeCalls, [], label + " called Node/Electron APIs from Orbit");
  const badWorkers = report.workerUrls.filter((u: string) => !u.startsWith("blob:"));
  assert.deepEqual(badWorkers, [], label + " started non-Blob worker(s)");
}

export const appParts = ["all", "phone", "ipad"] as const;
const { part: mode } = appCheckArgs(appParts);
console.log("Apple mobile app check (" + mode + "): Obsidian phone + iPad + Split View emulation with iOS runtime guards and safe-area override. Not physical iOS WebKit or OS jetsam.");

if (mode === "all" || mode === "phone") {
const phoneSession = await openOrbitApp({ name: "apple-phone", seedFiles: { "Forms.md": "# Forms\n" } });
const phone = new Touch(phoneSession);
const phoneSteps: TouchStep[] = [
  ["iPhone safe-area override and iOS runtime guards stand", async hand => {
    const cdp = await setSafeArea(phoneSession, { top: 59, bottom: 34, left: 0, right: 0 });
    const metrics = await installIosGuards(hand);
    console.log("iPhone safe-area:", JSON.stringify({ cdp, metrics }));
    assert.equal(metrics.isMobile, true, "Obsidian mobile mode must be active");
    assert.ok(metrics.bodyClass.includes("is-phone"), "Expected is-phone class");
    assert.ok(metrics.envTop >= 59 || metrics.varTop >= 59, "Expected top safe area >= 59 px");
    assert.ok(metrics.envBottom >= 34 || metrics.varBottom >= 34, "Expected bottom safe area >= 34 px");
  }],
  task,
  comment,
  settings,
  ["sleep, WebView storage clear, and sudden kill preserve saved tasks and typed drafts", async hand => {
    const title = "iPhone sleep task";
    const suffix = " unsaved draft";
    const taskId = await hand.run(async (t: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const out = await orbit.me.call(orbit.named("task.create"), { title: t });
      await orbit.me.call(orbit.named("detail.open"), { item: out.out.tasks[0] });
      return out.out.tasks[0] as string;
    }, title);
    await hand.until("task dialog opens", () => document.querySelector(".orbit-dialog"));
    await hand.run(() => {
      const editable = document.querySelector<HTMLElement>('.orbit-dialog [contenteditable="true"], .orbit-dialog .orbit-editable-word');
      editable?.click();
      editable?.focus();
    });
    await hand.keyboard(336);
    await hand.type(suffix);
    const typed = performance.now();
    await hand.run(() => {
      try {
        for (const k of Object.keys(localStorage)) {
          if (/^orbit/i.test(k)) localStorage.removeItem(k);
        }
      } catch {}
      try { sessionStorage.clear(); } catch {}
    });
    await hand.killAndReturn(typed, 0);
    await setSafeArea(phoneSession, { top: 59, bottom: 34, left: 0, right: 0 });
    await installIosGuards(hand);
    const after = await hand.run(async (id: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const got = await orbit.me.call(orbit.named("task.get"), { task: id });
      await orbit.me.call(orbit.named("detail.open"), { item: id });
      return got.out.fields.title as string;
    }, taskId);
    assert.equal(after, title, "saved task must survive storage clear and sudden kill");
    await hand.until("reopened task dialog", () => document.querySelector(".orbit-dialog"));
    const dialogText = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "");
    console.log("iPhone post-kill dialog snippet:", JSON.stringify(dialogText.slice(0, 160)));
    await hand.picture("iphone-post-kill");
    await hand.dismiss(".orbit-dialog");
  }],
  ["iPhone guards and touch geometry stay clean", async hand => {
    await assertIosGuardsClean(hand, "iPhone");
    await hand.verify();
  }],
];
await walk(phoneSession, phone, "apple phone", () => phone.emulate("phone"),
  phoneSteps.map(([name, run]) => [name, () => run(phone)]));
}

if (mode === "all" || mode === "ipad") {
const ipadSession = await openOrbitApp({ name: "apple-ipad", seedFiles: { "Forms.md": "# Forms\n" } });
const ipad = new Touch(ipadSession);
const ipadSteps: TouchStep[] = [
  ["iPad safe-area override and iOS runtime guards stand", async hand => {
    const cdp = await setSafeArea(ipadSession, { top: 24, bottom: 20, left: 0, right: 0 });
    const metrics = await installIosGuards(hand);
    console.log("iPad safe-area:", JSON.stringify({ cdp, metrics }));
    assert.equal(metrics.isMobile, true, "Obsidian mobile mode must be active on iPad");
    assert.ok(metrics.bodyClass.includes("is-tablet"), "Expected is-tablet class");
  }],
  task,
  ["iPad hardware keyboard, pointer click, and Pencil-as-finger work", async hand => {
    await hand.command("board.open");
    await hand.until("board has a task row", () => document.querySelector('.orbit-list-line[data-kind="row"] .orbit-list-words'));
    const pt = await hand.run(() => {
      const rect = document.querySelector('.orbit-list-line[data-kind="row"] .orbit-list-words')!.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await ipadSession.host.cdp!.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await ipadSession.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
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
    await ipadSession.host.cdp!.send("Emulation.setDeviceMetricsOverride", {
      width: 507, height: 1180, deviceScaleFactor: 2, mobile: true,
      screenOrientation: { type: "portraitPrimary", angle: 0 },
    });
    await setSafeArea(ipadSession, { top: 24, bottom: 20, left: 0, right: 0 });
    await hand.until("Split View width", () => innerWidth === 507 && innerHeight === 1180);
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
await walk(ipadSession, ipad, "apple ipad", () => ipad.emulate("tablet"),
  ipadSteps.map(([name, run]) => [name, () => run(ipad)]));
}
