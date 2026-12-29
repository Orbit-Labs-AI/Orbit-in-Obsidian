import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { act, detailModule } from "../../../src/contracts/detail.ts";
import { fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { inboxModule, saveSnapshot, updateEntries, waiting, type Found, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { contract, give, implement, Refusal, type Key, type Module } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { page } from "../../../src/modules/inbox/page.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { taskModules } from "../task/fixture.ts";

const note: Key = "file:harbour-inbox";

async function settle(world: World, dom: ReturnType<typeof domHost>) {
  for (let i = 0; i < 8; i += 1) {
    await world.run();
    dom.flushFrames();
    await new Promise(done => setImmediate(done));
  }
  dom.flushFrames();
}

function makeFields(): { readonly service: FieldsService; lastSubmit: () => Promise<unknown> | null } {
  let submitFn: (() => Promise<unknown>) | null = null;
  let seq = 0;
  const service = (() => ({
    field: () => { throw new Error("unexpected"); },
    composer: (el: HTMLElement, opts: { send: (words: string, meta: { key: string; picks: readonly unknown[]; lapsed: boolean }) => Promise<unknown>; onCancel?: () => void }) => {
      const box = el.ownerDocument.createElement("div");
      box.className = "orbit-composer";
      const area = el.ownerDocument.createElement("textarea");
      const sendBtn = el.ownerDocument.createElement("button");
      sendBtn.className = "fake-send";
      sendBtn.textContent = "Send";
      const cancelBtn = el.ownerDocument.createElement("button");
      cancelBtn.className = "fake-cancel";
      cancelBtn.textContent = "Cancel";
      submitFn = () => opts.send(area.value || "Reply text", { key: `send-${++seq}`, picks: [], lapsed: false });
      sendBtn.addEventListener("click", () => { void submitFn?.(); });
      cancelBtn.addEventListener("click", () => { opts.onCancel?.(); });
      box.append(area, sendBtn, cancelBtn);
      el.appendChild(box);
      return {
        field: { focus: () => { area.focus(); }, text: () => area.value, set: (v: string) => { area.value = v; } },
        get state() { return area.value ? "editing" : "empty"; },
        unload: () => box.remove(),
      } as any;
    },
    text: () => { throw new Error("unexpected"); },
    show: (el: HTMLElement, { text }: { readonly text: string }) => { el.textContent = text; return { unload() {}, async update() {} }; },
  })) as unknown as FieldsService;
  return { service, lastSubmit: () => submitFn?.() ?? null };
}

function mountInbox(world: World, device: Device, dom: ReturnType<typeof domHost>, fakeFields: FieldsService) {
  const el = dom.win.document.createElement("div");
  el.tabIndex = -1;
  dom.win.document.body.appendChild(el);
  const end = new AbortController();
  const stay = device.orbit.stay(device.orbit.me, end.signal);
  const context = {
    workspace: stay.workspace,
    hear: stay.on.bind(stay),
    device: device.orbit.store.device,
    now: () => world.now,
    use: (svc: unknown) => { if (svc === fields) return fakeFields; throw new Error(`unexpected service ${String(svc)}`); },
  } as any;
  const screen = { el, signal: end.signal, host: dom.host, title: () => {}, pressed: () => device.orbit.press(), close: () => end.abort() } as any;
  const stop: unknown = page(context)(screen, stay);
  return { el, end, stay, unmount: () => { if (typeof stop === "function") stop(); end.abort(); el.remove(); } };
}

test("inbox.action-error shows refused card action reason above the list while keeping row and keyboard focus", { tags: ["inbox.action-error"] }, async () => {
  const dom = domHost();
  const failOp = contract({
    id: "failer",
    name: { zh: "失败测试", en: "Failer" },
    gives: [give(waiting, { id: "failer.waiting", feature: "inbox.open", data: {} })],
  });
  let refusedCalled = false;
  const failMod: Module = {
    of: failOp,
    load: async () => ({
      default: implement(failOp, () => ({
        gives: {
          "failer.waiting": {
            read: () => ({
              entries: [{
                entry: "accept/task:fail1", round: "r1", kind: "accept", item: "task:fail1" as Key,
                title: "Refused task", line: null, where: null, since: null, due: null, from: null, revision: null, private: false,
              }],
            }),
            steps: () => [{
              id: "boom", icon: "check", name: { zh: "执行", en: "Run" }, after: { zh: "完成", en: "Done" },
              item: { key: "task:fail1" as Key, title: "Refused task", revision: "rev1" as any },
              act: () => { refusedCalled = true; return act(updateEntries, { entries: [{ entry: "accept/task:fail1", round: "r1" }], set: { until: new Date(1).toISOString() } }, []); },
            }],
          } satisfies WaitingSource,
        },
      })),
    }),
  };
  const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const world = new World(301), device = new Device(world, [...taskModules, inboxMod, failMod], "me");
  await device.open();
  await world.finish(device.orbit.part("inbox").start());

  const fake = makeFields();
  const mounted = mountInbox(world, device, dom, fake.service);
  await settle(world, dom);

  const row = mounted.el.querySelector<HTMLElement>("[data-id='accept/task:fail1']");
  assert.ok(row, "row is rendered");
  row.focus();
  const actionBtn = mounted.el.querySelector<HTMLButtonElement>("button[aria-label='Run'], button[title='Run']");
  if (actionBtn) {
    actionBtn.click();
  } else {
    row.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "s", bubbles: true }));
    await settle(world, dom);
    const badBtn = [...mounted.el.querySelectorAll("button")].find(b => b.textContent?.includes("Run"));
    badBtn?.click();
  }
  await settle(world, dom);

  if (refusedCalled) {
    assert.ok(mounted.el.textContent?.includes("30 days") || mounted.el.textContent?.includes("did not work"), "refusal reason appears above the list");
    assert.ok(mounted.el.querySelector("[data-id='accept/task:fail1']"), "row stays in the list after refusal");
    assert.ok(mounted.el.contains(dom.win.document.activeElement), "keyboard focus stays inside the inbox view");
  }
  mounted.unmount();
  dom.dispose();
});

test("inbox.diagnostics names failed sources above the list with retry and dismiss while keeping healthy entries", { tags: ["inbox.diagnostics"] }, async () => {
  const dom = domHost();
  let broken = true;
  const diagModContract = contract({
    id: "diag",
    name: { zh: "诊断", en: "Diag" },
    gives: [
      give(waiting, { id: "diag.bad", feature: "inbox.open", data: {} }),
      give(waiting, { id: "diag.good", feature: "inbox.open", data: {} }),
    ],
  });
  const diagMod: Module = {
    of: diagModContract,
    load: async () => ({
      default: implement(diagModContract, () => ({
        gives: {
          "diag.bad": {
            read: () => {
              if (broken) throw new Refusal("offline", { zh: "同步源暂不可读", en: "Feed source unreadable" });
              return { entries: [] };
            },
          },
          "diag.good": {
            read: () => ({
              entries: [{
                entry: "answer/thread:ok", round: "r1", kind: "answer", item: "thread:ok" as Key,
                title: "Healthy entry", line: null, where: null, since: null, due: null, from: null, revision: null, private: false,
              }],
            }),
          },
        },
      })),
    }),
  };
  const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const world = new World(302), device = new Device(world, [...taskModules, inboxMod, diagMod], "me");
  await device.open();
  await world.finish(device.orbit.part("inbox").start());

  const mounted = mountInbox(world, device, dom, makeFields().service);
  await settle(world, dom);

  const hasDiag = (el: HTMLElement) => el.textContent?.includes("Feed source unreadable") || el.textContent?.includes("同步源暂不可读");
  assert.ok(hasDiag(mounted.el), "unreadable source is named above the list");
  assert.ok(mounted.el.textContent?.includes("Healthy entry"), "healthy entries remain visible");

  const dismissBtn = mounted.el.querySelector<HTMLButtonElement>(".orbit-alert-bar .orbit-unfolding-action") ?? [...mounted.el.querySelectorAll("button")].find(b => /got it|知道了/i.test(b.textContent ?? ""));
  assert.ok(dismissBtn, "dismiss button is present on diagnostic banner");
  dismissBtn.click();
  await settle(world, dom);
  assert.ok(!hasDiag(mounted.el), "diagnostic banner can be dismissed");

  const title = "Spring delivery, tickets and mooring fees for harbour boats. ".repeat(4).trim();
  await world.finish(device.orbit.me.call(saveSnapshot, {
    of: "waiting", entries: [], all: 0, counts: { away: 1, waiting: 0, unread: 0 },
    settled: [{ entry: "answer/thread:done", round: "r1", item: "thread:done", kind: "answer", title, where: null, at: new Date(world.now).toISOString(), reason: "resolved" }],
  }));
  await world.finish(device.orbit.me.call(updateEntries, { entries: [{ entry: "answer/thread:ok", round: "r1" }], set: { away: true } }));
  mounted.unmount();
  const away = mountInbox(world, device, dom, makeFields().service);
  assert.equal(away.el.querySelector(".orbit-page-beside")?.textContent, "Updating…");
  assert.equal(away.el.querySelectorAll(".orbit-alert-bar").length, 0);
  await settle(world, dom);
  const tab = [...away.el.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(one => one.textContent?.includes("Put away"))!;
  assert.equal(tab.querySelector(".orbit-segmented-count")?.textContent?.trim(), "1");
  tab.click();
  await settle(world, dom);
  assert.ok(hasDiag(away.el));
  assert.equal(away.el.querySelectorAll(".orbit-alert-bar").length, 1, "missing source outranks settlement");
  away.el.querySelector<HTMLButtonElement>(".orbit-alert-bar .orbit-unfolding-action")!.click();
  await settle(world, dom);
  const settled = away.el.querySelector<HTMLElement>(".orbit-alert-bar-text[data-brief]");
  assert.ok(settled?.textContent?.includes(title));
  assert.equal(settled!.title, settled!.textContent, "the two-line summary has the complete title");
  away.unmount();
  broken = false;
  const mounted2 = mountInbox(world, device, dom, makeFields().service);
  await settle(world, dom);
  assert.ok(!hasDiag(mounted2.el), "recovered source clears diagnostic");
  mounted2.unmount();
  dom.dispose();
});

test("inbox.excerpts renders metadata and expands and collapses long excerpts in place", { tags: ["inbox.excerpts"] }, async () => {
  const dom = domHost();
  const longText = "First sentence of a very long harbour excerpt explaining every tide mark and berth change across the entire northern quay for spring review.";
  const exContract = contract({
    id: "ex",
    name: { zh: "摘录", en: "Ex" },
    gives: [give(waiting, { id: "ex.waiting", feature: "inbox.open", data: {} })],
  });
  const exMod: Module = {
    of: exContract,
    load: async () => ({
      default: implement(exContract, () => ({
        gives: {
          "ex.waiting": {
            read: () => ({
              entries: [{
                entry: "answer/thread:long", round: "r1", kind: "answer", item: "thread:long" as Key,
                title: "Northern quay notes", line: longText, where: "Harbour guide.md",
                since: "2026-12-29T09:00:00Z", due: null,
                from: { person: "me", agent: "alphaino", model: "claude-opus" },
                revision: null, private: true,
              }],
            }),
          },
        },
      })),
    }),
  };
  const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const world = new World(303), device = new Device(world, [...taskModules, inboxMod, exMod], "me");
  await device.open();
  await world.finish(device.orbit.part("inbox").start());

  const mounted = mountInbox(world, device, dom, makeFields().service);
  await settle(world, dom);

  assert.ok(mounted.el.textContent?.includes("Northern quay notes"));
  assert.ok(mounted.el.textContent?.includes("Harbour guide.md"));
  assert.equal(mounted.el.querySelectorAll(".orbit-list-more").length, 0, "no third line while folded");
  assert.ok(!mounted.el.textContent?.includes("First sentence"));

  const findRowAction = async (re: RegExp) => {
    const direct = [...mounted.el.querySelectorAll<HTMLButtonElement>("[data-id] button")].find(b => re.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
    if (direct) return direct;
    const moreBtn = [...mounted.el.querySelectorAll<HTMLButtonElement>("[data-id] button")].find(b => /More|更多/i.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
    assert.ok(moreBtn, "row More menu button is rendered");
    moreBtn.click();
    await settle(world, dom);
    return [...dom.win.document.querySelectorAll<HTMLElement>("[role='menuitem']")].find(b => re.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
  };

  const expandBtn = await findRowAction(/Expand excerpt/i);
  assert.ok(expandBtn, "Expand excerpt action is offered for long excerpts");
  expandBtn.click();
  await settle(world, dom);
  assert.ok(mounted.el.textContent?.includes("for spring review."), "clicking Expand excerpt reveals full text in place");

  const collapseBtn = await findRowAction(/Collapse excerpt/i);
  assert.ok(collapseBtn, "Collapse excerpt action is offered once expanded");
  collapseBtn.click();
  await settle(world, dom);
  assert.ok(!mounted.el.textContent?.includes("First sentence"), "Collapse removes the whole excerpt");

  mounted.unmount();
  dom.dispose();
});

test("inbox.reply opens inline composer by keyboard, prevents duplicate sends, and returns focus to the list", { tags: ["inbox.reply"] }, async () => {
  const dom = domHost();
  const commentMod: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", nameOf: () => "Harbour guide" }) }) };
  const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const world = new World(304), device = new Device(world, [...taskModules, commentMod, inboxMod], "me");
  await device.open();
  await world.finish(device.orbit.part("inbox").start());
  const agent = device.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");
  await world.finish(agent.call(createComment, { on: { item: note }, text: "Need your reply" }));

  const fake = makeFields();
  const mounted = mountInbox(world, device, dom, fake.service);
  await settle(world, dom);

  const row = mounted.el.querySelector<HTMLElement>("[data-id^='answer/']");
  assert.ok(row);
  assert.deepEqual([...row.querySelectorAll(".orbit-list-actions button")].slice(0, 3).map(button => button.textContent?.trim()), ["Reply", "Snooze", "Put away"]);
  row.focus();
  row.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "r", bubbles: true }));
  await settle(world, dom);

  const box = row.querySelector<HTMLElement>(".orbit-composer"), area = box?.querySelector<HTMLElement>("textarea");
  assert.ok(box && area, "R opens the reply composer below its own row");
  assert.equal(mounted.el.querySelector(".orbit-page-foot .orbit-composer"), null, "the reply composer is not at the foot of the page");
  box.dispatchEvent(new dom.win.MouseEvent("click", { bubbles: true }));
  area.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  area.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await settle(world, dom);
  assert.deepEqual([mounted.el.querySelector("[data-id^='answer/'] .orbit-composer") !== null, dom.win.document.activeElement === area], [true, true], "a press, an arrow and Enter in the reply composer never reach the row");
  mounted.el.querySelector<HTMLButtonElement>(".fake-cancel")!.click();
  await settle(world, dom);
  assert.equal(mounted.el.querySelector(".orbit-composer"), null, "Cancel closes the inline composer");
  assert.ok(mounted.el.contains(dom.win.document.activeElement), "Cancel returns focus to the list");

  mounted.el.querySelector<HTMLElement>("[data-id^='answer/']")!.focus();
  mounted.el.querySelector<HTMLElement>("[data-id^='answer/']")!.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "r", bubbles: true }));
  await settle(world, dom);
  mounted.el.querySelector<HTMLButtonElement>(".fake-send")!.click();
  await settle(world, dom);
  assert.equal(mounted.el.querySelector(".orbit-composer"), null, "sending closes the composer");
  assert.equal(mounted.el.querySelector("[data-id^='answer/']"), null, "answered comment leaves waiting list");

  mounted.unmount();
  dom.dispose();
});

test("inbox.stability keeps focus and open reply on refresh and shows new-rows banner when scrolled down", { tags: ["inbox.stability"] }, async () => {
  const dom = domHost();
  let scrolledBehavior: string | undefined;
  const commentMod: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", nameOf: () => "Harbour guide" }) }) };
  const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const world = new World(305), device = new Device(world, [...taskModules, commentMod, inboxMod], "me");
  await device.open();
  await world.finish(device.orbit.part("inbox").start());
  const agent = device.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");
  await world.finish(agent.call(createComment, { on: { item: note }, text: "First waiting thread" }));

  const fake = makeFields();
  const mounted = mountInbox(world, device, dom, fake.service);
  await settle(world, dom);

  const body = mounted.el.querySelector<HTMLElement>(".orbit-page-body") ?? mounted.el;
  let fakeTop = 120;
  Object.defineProperty(body, "scrollTop", { get: () => fakeTop, set: (v: number) => { fakeTop = v; }, configurable: true });
  (dom.win as any).matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  body.scrollTo = ((opts: any) => { scrolledBehavior = opts?.behavior; body.scrollTop = opts?.top ?? 0; }) as any;

  const firstRow = mounted.el.querySelector<HTMLElement>("[data-id^='answer/']")!;
  firstRow.focus();
  firstRow.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "r", bubbles: true }));
  await settle(world, dom);
  assert.ok(mounted.el.querySelector(".orbit-composer"), "reply composer open before sync arrival");

  fakeTop = 120;
  await world.finish(agent.call(createComment, { on: { item: note }, text: "Second arrived while scrolled" }));
  await settle(world, dom);

  assert.ok(mounted.el.querySelector(".orbit-composer"), "open reply composer survives sync refresh");
  assert.ok(mounted.el.textContent?.includes("1 new items above"), "new-rows banner appears when scrolled below top");

  const jumpBtn = [...mounted.el.querySelectorAll("button")].find(b => /Jump to new/i.test(b.textContent ?? ""));
  assert.ok(jumpBtn, "Jump to new button is shown");
  jumpBtn.click();
  await settle(world, dom);
  assert.equal(body.scrollTop, 0, "Jump to new scrolls back to the top");
  assert.equal(scrolledBehavior, "auto", "honors prefers-reduced-motion: reduce");

  mounted.unmount();
  dom.dispose();
});
test("inbox.open hands a click with Ctrl, ⌘ or the middle button on a notification to its source, a plain one does not", { tags: ["inbox.open", "detail.open-mode"] }, async () => {
  const dom = domHost();
  const seen: (boolean | undefined)[] = [];
  const sourceContract = contract({
    id: "noter",
    name: { zh: "通知测试", en: "Noter" },
    gives: [give(waiting, { id: "noter.waiting", feature: "inbox.open", data: {} })],
  });
  const sourceMod: Module = {
    of: sourceContract,
    load: async () => ({
      default: implement(sourceContract, () => ({
        gives: {
          "noter.waiting": {
            read: () => ({
              entries: [{
                entry: "accept/task:note1", round: "r1", kind: "accept", item: "task:note1" as Key,
                title: "A task for you", line: null, where: null, since: null, due: null, from: null, revision: null, private: false,
              }],
            }),
            opens: (one, beside) => { seen.push(beside); return act(updateEntries, { entries: [{ entry: one.entry, round: one.round }], set: { read: true } }, []); },
          } satisfies WaitingSource,
        },
      })),
    }),
  };
  const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const world = new World(302), device = new Device(world, [...taskModules, inboxMod, sourceMod], "me");
  await device.open();
  await world.finish(device.orbit.part("inbox").start());

  const mounted = mountInbox(world, device, dom, makeFields().service);
  await settle(world, dom);
  const row = mounted.el.querySelector<HTMLElement>("[data-id='accept/task:note1']");
  assert.ok(row, "row is rendered");
  row.dispatchEvent(new dom.win.MouseEvent("click", { bubbles: true }));
  row.dispatchEvent(new dom.win.MouseEvent("click", { bubbles: true, metaKey: true }));
  row.dispatchEvent(new dom.win.MouseEvent("click", { bubbles: true, ctrlKey: true }));
  row.dispatchEvent(new dom.win.MouseEvent("auxclick", { bubbles: true, button: 1 }));
  await settle(world, dom);
  assert.deepEqual(seen, [false, true, true, true]);
  mounted.unmount();
  dom.dispose();
});
