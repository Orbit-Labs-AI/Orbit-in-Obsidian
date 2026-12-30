import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commentLink, commentModule, comments, createComment, draftOf, replyTo, resolveThread, threads, updateComment,
  type ThreadKey,
} from "../../../../src/contracts/comment.ts";
import { openNew } from "../../../../src/contracts/detail.ts";
import { readLink } from "../../../../src/contracts/links.ts";
import type { Asker } from "../../../../src/contracts/mention.ts";
import { draftKeyToId, drafts, setDraft, type ComposerOptions, type FieldsService } from "../../../../src/contracts/editor.ts";
import type { Key, Module } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { createCommentModule } from "../../../../src/modules/comment/index.ts";
import { makeTask } from "../../../../src/modules/comment/thread/link.ts";
import type { ThreadGround } from "../../../../src/modules/comment/thread/part.ts";
import { displayModel } from "../../../../src/modules/comment/thread/ground.ts";
import type { CommentIdentity } from "../../../../src/modules/comment/rules.ts";
import { proofStandIn } from "../../../../src/shared/record-proof.ts";
import { start } from "../peers.ts";
import { reactionButton, reactionSign } from "../side-stand.ts";
import { partsOf } from "../../../../src/modules/comment/thread/parts.ts";
import { drawWindow, type Around, type WindowInput } from "../../../../src/modules/comment/window/index.ts";
import { createBox } from "../../../../src/modules/mention/box.ts";
import { selectionsFor } from "../../../../src/modules/comment/selections.ts";
import { state } from "../../../../src/ui/component.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { domHost } from "../../../ui/dom-host.ts";

test("comment bylines use catalogue spelling, never the model provider path", { tags: ["comment.authorship"] }, () => {
  const known = new Map([["provider/fast-v3", "Fast 3 (Preview)"]]);
  assert.equal(displayModel("provider/fast-v3", known), "Fast 3 (Preview)");
  assert.equal(displayModel("google/gemini-4-neon", known), "Gemini 4 Neon");
  assert.equal(displayModel("outer/inner/other_name", known), "Other Name");
});

const NOTE_KEY = "file:harbour02" as Key<"file">;

async function settle(world?: World, dom?: ReturnType<typeof domHost>) {
  for (let i = 0; i < 6; i += 1) {
    if (world) await world.run();
    dom?.flushFrames();
    await new Promise(done => setImmediate(done));
  }
  dom?.flushFrames();
}

function makeFakeFields(open?: (options: ComposerOptions) => void): FieldsService {
  return () => ({
    field: () => { throw new Error("unexpected field"); },
    composer: (el: HTMLElement, opts: ComposerOptions) => {
      open?.(opts);
      const box = el.ownerDocument.createElement("div");
      box.className = "orbit-composer";
      const area = el.ownerDocument.createElement("textarea");
      const btn = el.ownerDocument.createElement("button");
      btn.type = "button";
      btn.dataset.tone = opts.sendTone ?? "main";
      btn.textContent = opts.sendLabel ?? "Reply";
      box.appendChild(area);
      box.appendChild(btn);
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

function mountView(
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
  const dispose = () => {
    controller.abort();
    root.remove();
  };
  return { root, dispose };
}

test("thread view follows one-centre: quiet fact line above the words, quiet action row with Resolve and More below, and one accent Reply act", {
  tags: ["comment.reply", "comment.resolve", "comment.copy", "comment.delete"],
}, async () => {
  const dom = domHost();
  const world = new World(61);
  const commentMod: Module = {
    of: commentModule,
    load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }),
  };
  const device = new Device(world, [commentMod], "me");
  let chosen: unknown = null;
  try {
    await device.open();
    await world.finish(device.orbit.part(commentModule.id).start());
    const { me } = device.orbit;
    const first = (await world.finish(me.call(createComment, { on: { item: NOTE_KEY }, text: "Check the quay wall" }))).out;
    await world.finish(me.call(replyTo, { thread: first.thread, text: "Measured at low tide" }));
    await world.run();

    const view = mountView(world, dom, device, { on: NOTE_KEY, thread: first.thread }, {
      choose: async meant => { chosen = meant; },
    });
    try {
      await settle(world, dom);

      const threadEl = view.root.querySelector<HTMLElement>(".orbit-thread");
      const actionRow = view.root.querySelector<HTMLElement>(".orbit-action-row");
      assert.ok(threadEl && actionRow, "the thread and its one line of actions must render");
      assert.deepEqual([...view.root.querySelectorAll(".orbit-sentence-pattern")].map(one => one.textContent), ["2 comments · About the whole note"], "count and scope share the facts line");
      const head = threadEl.querySelector<HTMLElement>(".orbit-thread-head")!, composer = threadEl.querySelector<HTMLElement>(".orbit-composer")!;
      assert.deepEqual([...head.querySelectorAll("button")].map(b => b.textContent?.trim()), [], "no back sign beside the facts line; it stands in the foot menu");
      assert.equal(Boolean(composer.compareDocumentPosition(actionRow) & 4), true, "from the field one comes to Reply first, then to what is done with the whole thread");
      assert.equal(view.root.querySelectorAll(".orbit-alert-bar").length, 0, "open thread at rest shows no alert boxes");

      assert.equal(threadEl.contains(actionRow), true, "the quiet action row stands inside the thread footer below the words, not above");
      const streamEl = threadEl.querySelector<HTMLElement>(".orbit-thread-stream")!;
      assert.equal(
        Boolean(streamEl.compareDocumentPosition(actionRow) & 4),
        true,
        "actions stand below the words",
      );

      assert.equal(actionRow.querySelectorAll(".orbit-button").length, 0, "no purple Button controls in the thread action row");
      const visible = [...actionRow.querySelectorAll<HTMLElement>("button")].filter(one => one.dataset.words !== "folded");
      assert.deepEqual(visible.map(one => one.textContent?.trim()), ["Resolve", "More"]);
      assert.equal(view.root.querySelectorAll('[data-tone="main"]').length, 1, "only Answer/Reply carries the main accent tone");

      const more = visible.find(el => el.textContent?.trim() === "More")!;
      more.dispatchEvent(new dom.win.MouseEvent("click", { bubbles: true }));
      await settle(world, dom);
      const menuItems = [...dom.win.document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
      assert.deepEqual(menuItems.map(one => one.textContent?.trim()), ["All threads", "Add another passage", "Delete thread"]);
      const addItem = menuItems.find(el => el.textContent?.trim() === "Add another passage")!;
      addItem.dispatchEvent(new dom.win.MouseEvent("click", { bubbles: true }));
      await settle(world, dom);
      assert.deepEqual(chosen, { on: NOTE_KEY, thread: first.thread });

      await world.finish(me.call(resolveThread, { thread: first.thread }, { expect: me.get(threads, first.thread)!.$.revision }));
      await settle(world, dom);
      assert.equal(view.root.querySelectorAll(".orbit-alert-bar").length, 0, "resolved state stays in the quiet fact line without an alert frame");
      assert.match(view.root.querySelector(".orbit-sentence-pattern")!.textContent!, /This thread is resolved/);
    } finally {
      view.dispose();
    }
  } finally {
    await device.close();
    dom.dispose();
  }
});

test("an item tab already carries the count and its own main action", { tags: ["comment.in-item"] }, async t => {
  const dom = domHost(), world = new World(62);
  const device = new Device(world, [{ of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) }], "me");
  await device.open();
  t.after(async () => { await device.close(); dom.dispose(); });
  await world.finish(device.orbit.part(commentModule.id).start());
  const { thread } = (await world.finish(device.orbit.me.call(createComment, { on: { item: NOTE_KEY }, text: "Harbour fees" }))).out;
  const view = mountView(world, dom, device, { embedded: true, on: NOTE_KEY, thread });
  t.after(view.dispose);
  await settle(world, dom);
  assert.equal(view.root.querySelector(".orbit-composer button")?.getAttribute("data-tone"), "quiet");
  assert.doesNotMatch(view.root.querySelector(".orbit-thread-head")!.textContent!, /1 comment/);
});

test("late consent details scroll above sticky Reply without moving keyboard focus", { tags: ["comment.reply"] }, async t => {
  const dom = domHost(), world = new World(63);
  const device = new Device(world, [{ of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) }], "me");
  await device.open();
  t.after(async () => { await device.close(); dom.dispose(); });
  await world.finish(device.orbit.part(commentModule.id).start());
  const { thread, comment } = (await world.finish(device.orbit.me.call(createComment, { on: { item: NOTE_KEY }, text: "Harbour fees" }))).out;
  const asker = state<Asker | null>(null);
  const view = mountView(world, dom, device, { on: NOTE_KEY, thread }, { asker });
  t.after(view.dispose);
  view.root.classList.add("orbit-dialog-body");
  await settle(world, dom);
  const foot = view.root.querySelector<HTMLElement>(".orbit-thread-foot")!;
  view.root.getBoundingClientRect = () => ({ top: 300, bottom: 780 } as DOMRect);
  foot.getBoundingClientRect = () => ({ top: 600, bottom: 780, height: 180 } as DOMRect);
  Object.defineProperty(view.root, "scrollTop", { value: 0, writable: true, configurable: true });
  const field = foot.querySelector("textarea")!;
  field.focus();
  const inner = {
    unfinished: async () => [{ sending: { key: "ask", source: comment, asks: [] }, open: [{ request: "fees", names: [], to: { agent: "AlphainO" } }] }],
    line: (_asks: unknown, place: HTMLElement) => {
      place.getBoundingClientRect = () => ({ top: 620 - view.root.scrollTop, bottom: 660 - view.root.scrollTop } as DOMRect);
      return () => {};
    },
  } as unknown as Asker;
  const boxStay = { signal: new AbortController().signal, live: (_of: unknown, _query: unknown, show: (rows: readonly unknown[]) => void) => { show([]); return () => {}; } };
  asker.value = {
    ...inner,
    box: createBox(boxStay as any, inner, { host: dom.host, line: () => () => {}, scope: { termsUnder: () => new Map() }, fileOf: async () => NOTE_KEY, pressed: () => undefined, now: () => 0 } as any),
  } as unknown as Asker;
  await settle(world, dom);
  assert.match(view.root.textContent!, /not asked yet/);
  const consent = [...view.root.querySelectorAll<HTMLElement>(".orbit-thread-entry-block .orbit-native")].at(-1)!;
  assert.equal(consent.getBoundingClientRect().bottom, foot.getBoundingClientRect().top);
  assert.ok(dom.win.document.activeElement === field);
});

test("a keyboard edit keeps its base, opens earlier wordings and reaches the other reader with a reaction", {
  tags: ["comment.edit", "comment.react"],
}, async t => {
  const dom = domHost();
  const identity: CommentIdentity = {
    author: stamp => stamp.by?.person ?? null,
    proof: proofStandIn("proven"),
    byline: ({ by }) => ({ you: by?.person === "gh-ann", name: by?.person === "gh-ann" ? "Ann" : "Bo", person: by?.person ?? null, agent: null }),
  };
  const { one, two, world, meet } = await start(["gh-ann", "gh-bo"], { moduleOptions: { identity } });
  t.after(async () => { await one.device.close(); await two.device.close(); dom.dispose(); });
  const { thread, comment } = (await one.call(createComment, { on: { item: NOTE_KEY }, text: "Low tide" })).out;
  await meet();
  const reply = (await two.call(replyTo, { thread, text: "At the quay" })).out.comment;
  await meet();
  const edits: ComposerOptions[] = [];
  const view = mountView(world, dom, one.device, { on: NOTE_KEY, thread }, {
    identity, fields: makeFakeFields(options => { if (options.draft[2] === "edit") edits.push(options); }),
  });
  t.after(view.dispose);
  const entry = (id: string) => view.root.querySelector<HTMLElement>(`[data-entry="${id}"]`)!;
  const actions = async (id: string) => {
    entry(id).dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }));
    await settle(world, dom);
    return [...dom.win.document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
  };
  const edit = async () => {
    const item = (await actions(comment)).find(button => button.textContent?.trim() === "Edit");
    assert.ok(item, "my comment has Edit");
    item.click();
    await settle(world, dom);
    return edits.at(-1)!;
  };
  await settle(world, dom);
  const first = await edit();
  assert.equal(first.base?.text, "Low tide");
  assert.equal(first.sendLabel, "Save");
  assert.deepEqual(first.draft, ["comment", "gh-ann", "edit", comment]);
  const send = (options: ComposerOptions, text: string, key: string) => world.finish(options.send(text, {
    key, base: options.base, picks: [], lapsed: [], action: "send", question: "none",
  }));
  await one.call(updateComment, { comment, text: "Tide at noon @Bo", names: [{ from: 13, to: 16, target: { to: "person", person: "gh-bo" } }] }, { expect: one.comment(comment)!.$.revision });
  await settle(world, dom);
  assert.equal(edits.length, 1, "incoming words do not remount a live editor");
  const stale = await send(first, "Tide at ten", "stale-edit");
  assert.equal("changed" in stale && stale.changed.text, "Tide at noon @Bo");
  assert.equal(one.comment(comment)!.said.text, "Tide at noon @Bo");
  first.onCancel!();
  await settle(world, dom);
  const fresh = await edit();
  assert.ok("done" in await send(fresh, "Tide at two @Bo", "fresh-edit"));
  entry(comment).querySelector(".orbit-composer")!.dispatchEvent(new dom.win.Event("orbit-sent", { bubbles: true }));
  await settle(world, dom);
  const changed = [...entry(comment).querySelectorAll("button")].find(b => b.textContent?.trim() === "Edited");
  assert.ok(changed, "the changed wording links to history");
  changed.click();
  await settle(world, dom);
  assert.match(entry(comment).textContent!, /Low tide/);
  assert.equal(entry(comment).textContent!.match(/Tide at two/g)?.length, 1, "history does not repeat the current wording");
  const like = () => reactionButton(entry(reply), "Like");
  like().click();
  await settle(world, dom);
  assert.equal(like().getAttribute("aria-pressed"), "true");
  assert.equal(like().textContent?.trim(), "1");
  assert.match(like().title, /Ann|You/);
  await meet();
  assert.equal(two.comment(comment)!.said.text, "Tide at two @Bo");
  assert.deepEqual(two.comment(comment)!.said.names, [{ from: 12, to: 15, target: { to: "person", person: "gh-bo" } }]);
  assert.equal(two.comment(reply)!.reactions["gh-ann"], "like");
  assert.equal((await actions(reply)).some(button => button.textContent?.trim() === "Edit"), false);
});

test("an edit draft can be discarded, but its Undo never replaces newer words", { tags: ["comment.edit", "comment.drafts"] }, async t => {
  const dom = domHost();
  const { one, world } = await start(["me"], { extraModules: modules.filter(m => m.of.id === "editor") });
  t.after(async () => { await one.device.close(); dom.dispose(); });
  const { thread, comment } = (await one.call(createComment, { on: { item: NOTE_KEY }, text: "初稿" })).out;
  const parts = draftOf("me", { edit: comment }), draft = draftKeyToId(parts);
  const save = (text: string) => one.call(setDraft, { draft, module: "comment", parts: [...parts], text, preview: text });
  await save("保留原稿");
  const view = mountView(world, dom, one.device, { on: NOTE_KEY, thread });
  t.after(view.dispose);
  await settle(world, dom);
  view.root.querySelector("[data-entry]")!.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true }));
  await settle(world, dom);
  const byName = (selector: string, name: string) =>
    [...dom.win.document.querySelectorAll<HTMLElement>(selector)].find(b => b.textContent?.trim() === name);
  const remove = byName('[role="menu"] [role="menuitem"]', "Discard edit");
  assert.ok(remove);
  remove.click();
  await settle(world, dom);
  assert.equal(Boolean(one.device.orbit.me.get(drafts, draft)), false);
  const undo = byName(".orbit-toast button", "Undo");
  assert.ok(undo);
  await save("新的修改");
  undo.click();
  await settle(world, dom);
  assert.equal(one.device.orbit.me.get(drafts, draft)?.preview, "新的修改");
  assert.equal(one.comment(comment)?.said.text, "初稿");
});

test("a reaction nobody has given is a quiet act; given, it is a sign beside who and when, without a line of its own or a number in a personal thread", { tags: ["comment.react"] }, async t => {
  const dom = domHost();
  const { one, world } = await start(["me"]);
  t.after(async () => { await one.device.close(); dom.dispose(); });
  const { thread, comment } = (await one.call(createComment, { on: { item: NOTE_KEY }, text: "渡口" })).out;
  const view = mountView(world, dom, one.device, { on: NOTE_KEY, thread });
  t.after(view.dispose);
  await settle(world, dom);
  const signs = () => view.root.querySelectorAll(".orbit-thread-reaction").length;
  assert.equal(signs(), 0, "nothing stands there at rest");
  for (const [name, expected] of [["Like", "like"], ["Dislike", "dislike"], ["Dislike", null]] as const) {
    const press = reactionButton(view.root, name);
    press.focus();
    press.click();
    await settle(world, dom);
    assert.equal(one.comment(comment)!.reactions.me ?? null, expected);
    const sign = reactionSign(view.root, name);
    assert.equal(sign?.getAttribute("aria-pressed") ?? null, expected && "true");
    assert.doesNotMatch(sign?.textContent ?? "", /\d/);
    assert.equal(signs(), expected ? 1 : 0);
    assert.equal(view.root.querySelector(".orbit-thread-notes"), null, "no line of its own");
    assert.ok(view.root.querySelector("[data-entry]")!.contains(dom.win.document.activeElement), "the keyboard stays with the entry");
  }
});

test("partsOf offers Edit only to the author and leaves Copy available in a closed thread", {
  tags: ["comment.copy", "comment.edit", "comment.delete"],
}, async () => {
  let copied = "";
  const threadRow = {
    thread: "thread:t1" as ThreadKey,
    on: NOTE_KEY,
    anchors: [],
    resolved: null,
    last: null,
    covered: {},
    $: { revision: "r1", made: { act: "a1", n: 1, at: "2026-12-29T00:00:00Z", by: { person: "me" }, device: "dev-1" }, last: { act: "a1", n: 1, at: "2026-12-29T00:00:00Z", by: { person: "me" }, device: "dev-1" }, open: [], private: false },
  };
  const commentRow = {
    comment: "comment:c1" as const,
    thread: "thread:t1" as ThreadKey,
    after: null,
    about: null,
    said: { text: "Copy **me**", names: [] },
    reactions: {},
    $: { revision: "r2", made: { act: "a2", n: 2, at: "2026-12-29T00:01:00Z", by: { person: "me" }, device: "dev-1" }, last: { act: "a2", n: 2, at: "2026-12-29T00:01:00Z", by: { person: "me" }, device: "dev-1" }, open: [], private: false },
  };
  const canRemove = state(true);
  const closed = state<readonly [string, string] | null>(null);
  const dom = domHost();
  try {
    Object.defineProperty(dom.win.navigator, "clipboard", {
      value: { writeText: async (text: string) => { copied = text; } },
      configurable: true,
    });
    const parts = partsOf({
      around: { fileOf: async () => NOTE_KEY },
      stay: { by: { person: "me" }, workspace: { kind: "solo" }, wrote: () => commentRow.$.made, isOn: () => false } as any,
      life: {} as any,
      host: dom.host,
      ground: { ...dom.host.home, host: dom.host, view: { own: () => {}, on: () => {}, ended: false } } as any,
      fields: makeFakeFields(),
      thread: state(threadRow) as any,
      closed: closed as any,
      canRemove,
      remove: async () => {},
      credit: state({ device: "dev-1" }),
      notePath: () => "Notes/Harbour.md",
      canShare: () => false,
      author: () => ({ kind: "me", name: "Me" }),
      pressed: () => undefined,
      attempt: async work => { await work(); return true; },
    });
    const openActs = parts.flatMap(part => part.acts?.(commentRow as any) ?? []);
    assert.deepEqual(openActs.map(a => a.id), ["copy", "edit", "like", "dislike", "delete"]);
    await openActs[0]!.onPress({} as any);
    assert.equal(copied, "Copy **me**");

    closed.value = ["只读", "Read-only"];
    canRemove.value = false;
    const closedActs = parts.flatMap(part => part.acts?.(commentRow as any) ?? []);
    assert.deepEqual(closedActs.map(a => a.id), ["copy"]);
  } finally {
    dom.dispose();
  }
});

test("a second device revises my comment while the dialog is open, and every earlier wording remains readable", { tags: ["comment.edit"] }, async t => {
  const dom = domHost();
  const identity: CommentIdentity = { author: stamp => stamp.by?.person ?? null, proof: proofStandIn("proven") };
  const { one, two, world, meet } = await start(["gh-ann", "gh-ann"], { moduleOptions: { identity } });
  t.after(async () => { await one.device.close(); await two.device.close(); dom.dispose(); });
  const { thread, comment } = (await one.call(createComment, { on: { item: NOTE_KEY }, text: "Quay 0" })).out;
  await meet();
  let editor: ComposerOptions | undefined;
  const view = mountView(world, dom, one.device, { on: NOTE_KEY, thread }, {
    identity, fields: makeFakeFields(options => { if (options.draft[2] === "edit") editor = options; }),
  });
  t.after(view.dispose);
  const click = async (label: string) => {
    const control = [...dom.win.document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find(el => el.textContent?.trim() === label);
    assert.ok(control, label);
    control.click();
    await settle(world, dom);
  };
  await settle(world, dom);
  const entry = view.root.querySelector<HTMLElement>("[data-entry]")!;
  entry.focus();
  entry.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }));
  await settle(world, dom);
  await click("Edit");
  assert.ok(editor);
  const original = editor;
  for (let i = 1; i <= 7; i++) await two.call(updateComment, { comment, text: "Quay " + i }, { expect: two.comment(comment)!.$.revision });
  await meet();
  await settle(world, dom);
  assert.ok(original === editor);
  const result = await world.finish(original.send("My berth", { base: original.base, key: "my-berth", picks: [], lapsed: [], action: "send", question: "none" }));
  assert.equal("changed" in result && result.changed.text, "Quay 7");
  assert.equal(one.comment(comment)!.said.text, "Quay 7");
  original.onCancel!();
  await settle(world, dom);
  await click("Edited");
  await click("Show earlier versions");
  const text = entry.textContent!;
  for (let i = 0; i <= 7; i++) assert.equal(text.split("Quay " + i).length, 2, "Quay " + i + " appears once");
});

test("Make a task opens only a blank page with the first words and a link; stale or private text cannot leave the discussion", { tags: ["comment.copy", "comment.jump"] }, async () => {
  const dom = domHost(), world = new World(33);
  const device = new Device(world, [{ of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) }], "me");
  await device.open();
  try {
    const { me } = device.orbit;
    const { thread, comment } = (await world.finish(me.call(createComment, { on: { item: NOTE_KEY }, text: "Check **depth**\n\nAll berths" }))).out;
    const row = me.get(comments, comment)!;
    let asked = 0, share = true;
    const at = {
      host: dom.host, thread: state(me.get(threads, thread)), canShare: () => share,
      stay: {
        get: me.get, workspace: { ...me.workspace, name: "Harbour" },
        async call(operation: { id: string }, input: { by: string; with: { title: string; description: string } }) {
          asked++;
          assert.equal(operation.id, openNew.id);
          assert.equal(input.by, "task.create");
          assert.equal(input.with.title, "Check depth");
          const address = input.with.description.match(/\]\(([^)]+)\)$/u)?.[1];
          assert.ok(address);
          assert.deepEqual(readLink(commentLink, address), { thread, comment, fromLink: true });
        },
      },
    } as unknown as ThreadGround;
    await makeTask(at, row);
    share = false;
    await assert.rejects(makeTask(at, row), { code: "private" });
    share = true;
    await world.finish(me.call(updateComment, { comment, text: "Different" }, { expect: row.$.revision }));
    await assert.rejects(makeTask(at, row), { code: "changed" });
    assert.equal(asked, 1);
  } finally {
    await device.close();
    dom.dispose();
  }
});
