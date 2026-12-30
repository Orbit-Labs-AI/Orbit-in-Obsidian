import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commentModule, commentOf, comments, createComment, deleteComment, deleteThread, replyTo, resolveThread, threads,
  type ThreadKey,
} from "../../../../src/contracts/comment.ts";
import type { FieldsService } from "../../../../src/contracts/editor.ts";
import { createTask, deleteTask, tasks } from "../../../../src/contracts/task.ts";
import { Refusal, type Key, type Module } from "../../../../src/kernel/index.ts";
import { createCommentModule } from "../../../../src/modules/comment/index.ts";
import { readThread, type CommentIdentity } from "../../../../src/modules/comment/rules.ts";
import { selectionsFor } from "../../../../src/modules/comment/selections.ts";
import { drawWindow, type Around, type WindowInput } from "../../../../src/modules/comment/window/index.ts";
import type { TargetPrivacy } from "../../../../src/shared/privacy.ts";
import { state } from "../../../../src/ui/component.ts";
import { taskModules } from "../../task/fixture.ts";
import { domHost } from "../../../ui/dom-host.ts";
import { Device, World } from "../../../kit/world/world.ts";

const NOTE_KEY = "file:harbour01" as Key<"file">;

async function settle(world?: World, dom?: ReturnType<typeof domHost>) {
  for (let i = 0; i < 6; i += 1) {
    if (world) await world.run();
    dom?.flushFrames();
    await new Promise(done => setImmediate(done));
  }
  dom?.flushFrames();
}

async function arriveReply(world: World, device: Device, thread: ThreadKey, id: string, text: string) {
  await world.finish(device.orbit.store.commit({
    by: { person: "me" },
    via: "window",
    op: replyTo.id,
    do: [
      { in: comments.id, id: commentOf(id), made: true, seen: [], set: { thread, after: null, said: { text, names: [] }, reactions: {} } },
      { in: threads.id, id: thread, seen: [], set: { last: commentOf(id) } },
    ],
  }));
}

function makeFakeFields(): FieldsService {
  return () => ({
    field: () => { throw new Error("unexpected field"); },
    composer: (el: HTMLElement) => {
      const box = el.ownerDocument.createElement("div");
      box.className = "orbit-composer";
      const area = el.ownerDocument.createElement("textarea");
      box.appendChild(area);
      el.appendChild(box);
      return {
        field: { focus: () => {}, text: () => area.value, set: (v: string) => { area.value = v; } },
        get state() { return area.value ? "editing" : "empty"; },
        unload: () => box.remove(),
      } as any;
    },
    text: () => { throw new Error("unexpected text"); },
    show: (el: HTMLElement, { text }: { readonly text: string }) => {
      el.textContent = text;
      return { unload() {}, async update() {} };
    },
  }) as any;
}

function mountWindow(
  world: World,
  dom: ReturnType<typeof domHost>,
  device: Device,
  input: WindowInput,
  overrides: Partial<Around> = {},
) {
  const { win, host } = dom;
  const root = win.document.createElement("div");
  win.document.body.appendChild(root);
  const controller = new AbortController();
  const stay = device.orbit.stay(device.orbit.me, controller.signal);
  const screen = {
    el: root,
    signal: controller.signal,
    host,
    input,
    title: () => {},
    close: () => {},
    pressed: () => device.orbit.press(),
  };
  const around: Around = {
    host,
    fields: makeFakeFields(),
    asker: state(null),
    fileOf: async () => NOTE_KEY,
    about: on => on === NOTE_KEY ? { name: "Harbour", path: "Notes/Harbour.md", key: NOTE_KEY, keys: [NOTE_KEY], scope: "shared" } : null,
    privacy: () => "shared",
    same: (a, b) => a === b,
    device: device.orbit.store.device,
    trash: { comments: () => [...device.orbit.store.lookUp.deletedOf(comments)] },
    passages: { watch: (_, show) => { show([]); return () => {}; } },
    choose: async () => {},
    show: async () => {},
    release: () => {},
    picks: selectionsFor(host.keep, stay, () => "shared", (a, b) => a === b),
    snapshot: async () => null,
    versionOf: async () => null,
    ...overrides,
  };
  drawWindow(around)(screen as any, stay);
  const clickButton = async (label: string, scope: ParentNode = win.document) => {
    const btn = [...scope.querySelectorAll("button, [role=menuitem]")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    assert.ok(btn, "button " + label + " not found in: " + ((scope as HTMLElement).textContent ?? win.document.body.textContent));
    btn.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    await settle(world, dom);
  };
  const dispose = () => {
    controller.abort();
    root.remove();
  };
  return { root, clickButton, dispose };
}

test("returned thread shows quiet KeptAfterDelete line with Delete press, deleting thread asks no confirm, toast Undo clears returned state, and non-delete changed refusals omit deletion wording", {
  tags: ["comment.delete", "comment.resolve"],
}, async () => {
  const dom = domHost();
  const world = new World(51);
  const commentMod: Module = {
    of: commentModule,
    load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }),
  };
  const device = new Device(world, [commentMod], "me");
  try {
    await device.open();
    await world.finish(device.orbit.part(commentModule.id).start());
    const { me } = device.orbit;
    const made = await world.finish(me.call(createComment, { on: { item: NOTE_KEY }, text: "Check berth 4" }));
    const { thread } = made.out;

    await world.finish(me.call(deleteThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
    await arriveReply(world, device, thread, "arrive-1", "Berth 4 is free");
    await world.run();

    const win1 = mountWindow(world, dom, device, { on: NOTE_KEY, thread });
    try {
      await settle(world, dom);
      const keptEl = win1.root.querySelector(".orbit-kept-after-delete");
      assert.ok(keptEl, "returned thread must render shared KeptAfterDelete line");
      assert.match(keptEl.textContent!, /Deleted by Me at .*, kept because of a later change/);
      assert.equal([...win1.root.querySelectorAll("button")].some(b => /Keep it|保留讨论/.test(b.textContent ?? "")), false);
      const delBtn = [...keptEl.querySelectorAll("button")].find(b => b.textContent?.trim() === "Delete");
      assert.ok(delBtn, "KeptAfterDelete offers Delete as its one press");

      const setLang = (lang: "en" | "zh") => { (dom.host.language as ReturnType<typeof state<string>>).value = lang; };
      setLang("zh");
      await settle(world, dom);
      assert.match(keptEl.textContent!, /我于.*删除，因之后的修改而保留/);
      assert.ok([...keptEl.querySelectorAll("button")].some(b => b.textContent?.trim() === "删除"), "Chinese Delete press");

      setLang("en");
      await settle(world, dom);
      await win1.clickButton("Delete", keptEl);
      assert.equal(dom.win.document.querySelector('[role="alertdialog"]'), null, "Delete on KeptAfterDelete asks no confirmation");
      assert.ok(readThread(device.orbit.store.lookUp, thread).deletedThread, "thread is deleted immediately");
      assert.match(dom.win.document.body.textContent!, /Undo/);

      await win1.clickButton("Undo");
      assert.equal(readThread(device.orbit.store.lookUp, thread).deletedThread, undefined);
      assert.ok(readThread(device.orbit.store.lookUp, thread).deletedBeforeReply, "undoing the second delete restores the prior returned state");
      assert.equal(readThread(device.orbit.store.lookUp, thread).visible.length, 2);
    } finally {
      win1.dispose();
    }

    const fakeStayDevice = new Device(world, [commentMod], "me");
    await fakeStayDevice.open();
    await world.finish(fakeStayDevice.orbit.part(commentModule.id).start());
    const created2 = await world.finish(fakeStayDevice.orbit.me.call(createComment, { on: { item: NOTE_KEY }, text: "Second check" }));
    const thread2 = created2.out.thread;
    const origStay = fakeStayDevice.orbit.stay.bind(fakeStayDevice.orbit);
    let forceChanged = false;
    fakeStayDevice.orbit.stay = ((speaker, signal) => {
      const inner = origStay(speaker, signal);
      return {
        ...inner,
        call: (op: any, input: any, opts: any) => {
          if (forceChanged && (op === resolveThread || op === deleteThread)) {
            return Promise.reject(new Refusal("changed", { zh: "冲突", en: "changed" }));
          }
          return inner.call(op, input, opts);
        },
      };
    }) as typeof origStay;

    const win2 = mountWindow(world, dom, fakeStayDevice, { on: NOTE_KEY, thread: thread2 });
    try {
      await settle(world, dom);
      forceChanged = true;
      await win2.clickButton("Resolve", win2.root);
      assert.match(win2.root.textContent!, /Something new arrived; look at it first\./);
      assert.doesNotMatch(win2.root.textContent!, /before deleting/i);

      (dom.host.language as ReturnType<typeof state<string>>).value = "zh";
      await settle(world, dom);
      assert.match(win2.root.textContent!, /刚才有新内容到达，请先查看。/);
      assert.doesNotMatch(win2.root.textContent!, /是否删除/);

      (dom.host.language as ReturnType<typeof state<string>>).value = "en";
      await settle(world, dom);
      forceChanged = false;

      await win2.clickButton("More actions", win2.root.querySelector(".orbit-action-row")!);
      await win2.clickButton("Delete thread");
      assert.equal(dom.win.document.querySelector('[role="alertdialog"]'), null, "deleting a whole thread asks no confirmation");
      assert.match(dom.win.document.body.textContent!, /Undo/);

      await arriveReply(world, fakeStayDevice, thread2, "arrive-2", "Arrived while toast stands");
      await settle(world, dom);
      assert.ok(readThread(fakeStayDevice.orbit.store.lookUp, thread2).deletedBeforeReply, "thread is in returned state");

      await win2.clickButton("Undo");
      assert.equal(readThread(fakeStayDevice.orbit.store.lookUp, thread2).deletedBeforeReply, null, "toast Undo clears returned state");
      assert.equal(readThread(fakeStayDevice.orbit.store.lookUp, thread2).visible.length, 2, "new reply stays intact");
    } finally {
      win2.dispose();
      await fakeStayDevice.close();
    }
  } finally {
    await device.close();
    dom.dispose();
  }
});

test("mere note rename does not refuse toast Undo while losing write scope still refuses Undo", {
  tags: ["comment.delete", "comment.follow-note"],
}, async () => {
  const dom = domHost();
  const world = new World(52);
  let notePath = "Notes/Harbour.md";
  let scope: TargetPrivacy = "shared";
  const commentMod: Module = {
    of: commentModule,
    load: async () => ({ default: createCommentModule({ privacy: () => scope, currentPrivacy: () => scope }) }),
  };
  const device = new Device(world, [commentMod], "me");
  try {
    await device.open();
    await world.finish(device.orbit.part(commentModule.id).start());
    const { me } = device.orbit;
    const made = await world.finish(me.call(createComment, { on: { item: NOTE_KEY }, text: "Keep after rename" }));
    const { thread, comment } = made.out;

    const view = mountWindow(world, dom, device, { on: NOTE_KEY, thread }, {
      about: on => on === NOTE_KEY ? { name: "Harbour", path: notePath, key: NOTE_KEY, keys: [NOTE_KEY], scope } : null,
      privacy: () => scope,
    });
    try {
      await settle(world, dom);
      await view.clickButton("Delete comment", view.root.querySelector("[data-entry]") ?? view.root);
      assert.equal(me.get(comments, comment), undefined);

      notePath = "Notes/Harbour-Renamed.md";
      await view.clickButton("Undo");
      assert.equal(me.get(comments, comment)?.said.text, "Keep after rename", "Undo works after mere rename of shared note");

      await view.clickButton("Delete comment", view.root.querySelector("[data-entry]") ?? view.root);
      assert.equal(me.get(comments, comment), undefined);

      scope = "unknown";
      await view.clickButton("Undo");
      assert.equal(me.get(comments, comment), undefined, "Undo refuses when target becomes private/unwritable");
      assert.match(view.root.textContent!, /private or read-only/i);
    } finally {
      view.dispose();
    }
  } finally {
    await device.close();
    dom.dispose();
  }
});

test("read-only task offers no refused exits and Back names the task when opened standalone", {
  tags: ["comment.in-item", "comment.delete"],
}, async () => {
  const dom = domHost();
  const world = new World(53);
  const commentMod: Module = {
    of: commentModule,
    load: async () => ({
      default: createCommentModule(),
    }),
  };
  const device = new Device(world, [...taskModules, commentMod], "me");
  try {
    await device.open();
    await world.finish(device.orbit.part("task").start());
    await world.finish(device.orbit.part(commentModule.id).start());
    const { me } = device.orbit;
    const item = (await world.finish(me.call(createTask, { title: "Count the boats" }))).out.tasks[0]!;

    const tLive = (await world.finish(me.call(createComment, { on: { item }, text: "First on task" }))).out;
    const reply = (await world.finish(me.call(replyTo, { thread: tLive.thread, text: "Second on task" }))).out;
    await world.finish(me.call(deleteComment, { comment: reply.comment }, { expect: [me.get(comments, reply.comment)!.$.revision, me.get(threads, tLive.thread)!.$.revision] }));
    await world.finish(me.call(deleteThread, { thread: tLive.thread }, { expect: me.get(threads, tLive.thread)!.$.revision }));
    await arriveReply(world, device, tLive.thread, "arrive-task", "Back again");

    const tGone = (await world.finish(me.call(createComment, { on: { item }, text: "Deleted task thread" }))).out;
    await world.finish(me.call(deleteThread, { thread: tGone.thread }, { expect: me.get(threads, tGone.thread)!.$.revision }));
    await world.run();

    const standalone = mountWindow(world, dom, device, { thread: tLive.thread });
    try {
      await settle(world, dom);
      await standalone.clickButton("More actions", standalone.root.querySelector(".orbit-thread-foot-extra")!);
      await standalone.clickButton("All threads", dom.win.document);
      await settle(world, dom);
      assert.equal(standalone.root.querySelector(".orbit-thread-foot-extra"), null, "All threads in the foot menu returns to the list");
    } finally {
      standalone.dispose();
    }

    const standaloneZh = mountWindow(world, dom, device, { thread: tLive.thread });
    try {
      (dom.host.language as ReturnType<typeof state<string>>).value = "zh";
      await settle(world, dom);
      await standaloneZh.clickButton("更多操作", standaloneZh.root.querySelector(".orbit-thread-foot-extra")!);
      assert.ok([...dom.win.document.querySelectorAll('[role="menuitem"]')].some(b => b.textContent?.trim() === "全部讨论"), "Back named 全部讨论 in the foot menu in Chinese");
      await standaloneZh.clickButton("全部讨论", dom.win.document);
      (dom.host.language as ReturnType<typeof state<string>>).value = "en";
      await settle(world, dom);
    } finally {
      standaloneZh.dispose();
    }

    const embedded = mountWindow(world, dom, device, { on: item, thread: tLive.thread, embedded: true });
    try {
      await settle(world, dom);
      await embedded.clickButton("More actions", embedded.root.querySelector(".orbit-thread-foot-extra")!);
      assert.ok([...dom.win.document.querySelectorAll('[role="menuitem"]')].some(b => b.textContent?.trim() === "All threads"));
      await embedded.clickButton("All threads", dom.win.document);
    } finally {
      embedded.dispose();
    }

    await world.finish(me.call(deleteTask, { tasks: [item] }, { expect: me.get(tasks, item)!.$.revision }));
    await world.run();

    const deletedLive = mountWindow(world, dom, device, { thread: tLive.thread });
    try {
      await settle(world, dom);
      await deletedLive.clickButton("More actions", deletedLive.root.querySelector(".orbit-thread-foot-extra")!);
      const menuLabels = [...dom.win.document.querySelectorAll('[role="menuitem"]')].map(b => b.textContent?.trim() || b.getAttribute("aria-label"));
      assert.ok(menuLabels.includes("All threads"), "the way to all threads says the same for a task as for a note");
      const labels = [...deletedLive.root.querySelectorAll("button")].map(b => b.textContent?.trim() || b.getAttribute("aria-label")), allLabels = [...labels, ...menuLabels];
      for (const forbidden of ["Restore", "Restore thread", "Keep it", "Resolve", "Reopen", "Delete comment", "Delete thread"]) {
        assert.equal(allLabels.includes(forbidden), false, "read-only task must not offer " + forbidden);
      }
      await deletedLive.clickButton("All threads", dom.win.document);
      assert.equal(deletedLive.root.querySelector(".orbit-composer"), null, "read-only task must not render reply composer");
    } finally {
      deletedLive.dispose();
    }

    const deletedEmpty = mountWindow(world, dom, device, { on: item, thread: tGone.thread });
    try {
      await settle(world, dom);
      const labels = [...deletedEmpty.root.querySelectorAll("button")].map(b => b.textContent?.trim());
      assert.equal(labels.includes("Restore thread"), false, "read-only deleted thread EmptyState must not offer Restore thread");
    } finally {
      deletedEmpty.dispose();
    }

    const identity: CommentIdentity = {
      author: () => "me",
      byline: () => ({ you: true, name: "Me (iPad)", person: "me", agent: null }),
      mine: () => ["me"],
    };
    const withIdentity = mountWindow(world, dom, device, { on: item, thread: tLive.thread }, { identity: () => identity });
    try {
      await settle(world, dom);
      assert.match(withIdentity.root.textContent!, /Me \(iPad\)/);
    } finally {
      withIdentity.dispose();
    }
  } finally {
    await device.close();
    dom.dispose();
  }
});


test("the back sign stands in the foot menu instead of beside the facts, and long-pressing a comment opens its action menu", { timeout: 45_000, tags: ["comment.write"] }, async () => {
  const dom = domHost();
  const world = new World(57);
  const commentMod: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) };
  const device = new Device(world, [commentMod], "me");
  await device.open();
  try {
    await world.finish(device.orbit.part(commentModule.id).start());
    const made = await world.finish(device.orbit.me.call(createComment, { on: { item: NOTE_KEY }, text: "Check the berth lines" }));
    const thread = made.out.thread;
    const win = mountWindow(world, dom, device, { on: NOTE_KEY, thread });
    try {
      await settle(world, dom);
      const headTools = win.root.querySelector(".orbit-thread-head-tools")!;
      assert.ok(headTools, "thread head tools exist");
      assert.equal([...headTools.querySelectorAll("button")].some(b => /All threads|全部讨论/.test(b.textContent ?? "")), false, "no back sign beside 2 条评论 · 关于整篇笔记");
      await win.clickButton("More actions", win.root.querySelector(".orbit-thread-foot-extra")!);
      await win.clickButton("All threads", dom.win.document);
      await settle(world, dom);
      assert.equal(win.root.querySelector(".orbit-thread-foot-extra"), null, "choosing All threads in the foot menu leaves the thread view");
    } finally { win.dispose(); }

    const win2 = mountWindow(world, dom, device, { on: NOTE_KEY, thread });
    try {
      await settle(world, dom);
      const entryEl = win2.root.querySelector<HTMLElement>("[data-entry]");
      assert.ok(entryEl, "comment entry drawn");
      entryEl!.dispatchEvent(new dom.win.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
      await settle(world, dom);
      const menus = [...dom.win.document.querySelectorAll('[role="menu"]')].filter(el => (el.textContent ?? "").length > 0);
      assert.ok(menus.length > 0, "long-press on a comment opens a menu");
      const menu = menus.at(-1)!;
      const labels = [...menu.querySelectorAll('[role="menuitem"]')].map(el => (el.textContent ?? "").trim());
      assert.ok(labels.some(l => /Copy|复制/.test(l)), "menu offers Copy: " + labels.join(", "));
      assert.ok(labels.some(l => /Delete comment|删除评论/.test(l)), "menu offers Delete comment: " + labels.join(", "));
    } finally { win2.dispose(); }
  } finally { await device.close(); }
});
