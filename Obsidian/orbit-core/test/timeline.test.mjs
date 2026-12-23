import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeDom, makeObsidian, loadCore, elementsIn } from "./helpers/kit-timeline-diff-dom.mjs";

const { memberError } = loadCore("runtime/error-text.js");

function setup({ elementCostMs = 0 } = {}) {
  const dom = makeDom({ elementCostMs });
  const obsidian = makeObsidian();
  const host = dom.doc.createElement("div");
  dom.doc.body.appendChild(host);
  const scopes = [];
  const app = { scope: {}, keymap: { pushScope: scope => scopes.push(scope), popScope: scope => scopes.splice(scopes.indexOf(scope), 1) }, workspace: { activeEditor: null } };
  const module = loadCore("ui/timeline.js", { obsidian: obsidian.module });
  const view = new obsidian.module.Component();
  view.load();
  return { ...dom, host, app, scopes, view, module, obsidian };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const entriesOf = thread => [...thread.el.children].filter(node => node.localName === "li");
const keysOf = thread => entriesOf(thread).map(item => item.dataset.key);
const comment = (key, text, sig = text) => ({ key, sig, head: key, meta: ["2 小时前"], body: text });

function typeInto(composer, text, Event) {
  const input = composer.editor.input;
  input.value = text;
  input.dispatchEvent(new Event("input"));
}

describe("orbit-core ui/timeline: entries", () => {
  it("draws an entry on one grid row: lead, a head with name, meta and named hover actions, and a body", () => {
    const { doc, host, module } = setup();
    const thread = module.timeline(host, { label: "对话" });
    const avatar = doc.createElement("span");
    avatar.className = "orbit-person";
    let copied = null;
    const handle = thread.add({ key: "c1", lead: avatar, head: "bob", meta: ["评论于 2 小时前", "已编辑"], body: "第一行\n第二行", actions: [{ icon: "link", label: "复制链接", action: "copy", onClick: (event, entry) => { copied = entry.key; } }] });
    const item = handle.el;
    assert.equal(thread.el.localName, "ol");
    assert.equal(thread.el.getAttribute("aria-label"), "对话");
    assert.deepEqual([...item.children].map(child => child.className), ["orbit-ui-entry-lead", "orbit-ui-entry-main"]);
    assert.equal(item.querySelector(".orbit-ui-entry-lead").firstChild, avatar);
    assert.equal(item.querySelector("strong.orbit-ui-entry-name").textContent, "bob");
    assert.deepEqual([...item.querySelector(".orbit-ui-entry-meta").children].map(child => child.textContent), ["评论于 2 小时前", "已编辑"]);
    assert.equal(item.querySelector(".orbit-ui-entry-text").textContent, "第一行\n第二行");
    const action = item.querySelector(".orbit-ui-action-bar[data-reveal='hover'] button[data-action='copy']");
    assert.equal(action.getAttribute("aria-label"), "复制链接");
    action.click();
    assert.equal(copied, "c1");
    thread.dispose();
  });

  it("puts outside text in the DOM only as text nodes: markup and script-looking input create no element", () => {
    const { host, module, stats } = setup();
    const thread = module.timeline(host);
    const hostile = "<script>alert(1)</script><img src=x onerror=alert(2)><b>bold</b>";
    const handle = thread.add({ key: "x", head: "<i>name</i>", meta: ["<a href='javascript:alert(3)'>time</a>"], body: hostile });
    assert.equal(stats.htmlWrites, 0);
    for (const tag of ["script", "img", "b", "i", "a"]) assert.equal(stats.created.get(tag) || 0, 0, `no <${tag}> may be created`);
    assert.equal(handle.el.querySelector(".orbit-ui-entry-name").textContent, "<i>name</i>");
    assert.equal(handle.el.querySelector(".orbit-ui-entry-meta").textContent, "<a href='javascript:alert(3)'>time</a>");
    assert.equal(handle.el.querySelector(".orbit-ui-entry-body").textContent, hostile);
    assert.ok(elementsIn(handle.el).every(element => ["div", "span", "strong", "p", "button", "svg"].includes(element.localName)));
    thread.dispose();
  });

  it("renders a Markdown body only through the safe Markdown path, which escapes raw HTML before the renderer sees it", async () => {
    const { host, module, obsidian, clock, view } = setup();
    const thread = module.timeline(host);
    const handle = thread.add({ key: "m", head: "bob", markdown: { text: "Hi <script>alert(1)</script> **there**", app: {}, component: view } });
    await clock.drain();
    assert.equal(obsidian.rendered.length, 1);
    assert.ok(obsidian.rendered[0].includes("&lt;script>"));
    assert.ok(!obsidian.rendered[0].includes("<script>"));
    assert.equal(handle.el.querySelector(".orbit-ui-entry-body > p").textContent, obsidian.rendered[0]);
    thread.dispose();
  });

  it("never lets an older Markdown render overwrite a newer body", async () => {
    const { host, module, clock, view } = setup();
    const thread = module.timeline(host);
    const handle = thread.add({ key: "m", markdown: { text: "old **text**", app: {}, component: view } });
    handle.set({ key: "m", body: "new text" });
    await clock.drain();
    assert.equal(handle.el.querySelector(".orbit-ui-entry-body").textContent, "new text");
    thread.dispose();
  });

  it("draws an event as one line whose name is not bold, with its mark in the lead", () => {
    const { doc, host, module } = setup();
    const thread = module.timeline(host);
    const mark = doc.createElement("span");
    mark.className = "orbit-ui-kind";
    const handle = thread.add({ key: "e1", event: true, lead: mark, head: "bob merged this", meta: ["昨天"] });
    assert.ok(handle.el.classList.contains("is-event"));
    assert.equal(handle.el.querySelector(".orbit-ui-entry-name").localName, "span");
    assert.equal(handle.el.querySelector(".orbit-ui-entry-body").hidden, true);
    thread.dispose();
  });

  it("marks pending and failed entries through the loading kit: failed shows the message with Retry and Edit beside it", async () => {
    const { host, module, clock } = setup();
    const thread = module.timeline(host);
    const handle = thread.add({ key: "p", head: "bob", body: "hello" });
    handle.setState("pending");
    assert.ok(handle.el.classList.contains("orbit-ui-optimistic") && handle.el.classList.contains("is-pending"));
    assert.equal(handle.el.querySelector(".orbit-ui-mark-pending").textContent, "正在保存…");
    const calls = [];
    handle.setState("failed", { message: "GitHub 无法访问。", retry: entry => { calls.push(["retry", entry.key]); }, edit: entry => calls.push(["edit", entry.key]) });
    assert.ok(handle.el.classList.contains("is-failed") && !handle.el.classList.contains("is-pending"));
    const mark = handle.el.querySelector(".orbit-ui-mark-failed");
    assert.equal(mark.getAttribute("role"), "alert");
    assert.equal(mark.querySelector(".orbit-ui-mark-failed-text").textContent, "GitHub 无法访问。");
    mark.querySelector("button[data-action='edit']").click();
    mark.querySelector("button[data-action='retry']").click();
    await clock.drain();
    assert.deepEqual(calls, [["edit", "p"], ["retry", "p"]]);
    handle.setState("");
    assert.equal(handle.el.querySelector(".orbit-ui-mark-failed, .orbit-ui-mark-pending, [data-action='edit']"), null);
    assert.ok(!handle.el.classList.contains("orbit-ui-optimistic"));
    thread.dispose();
  });

  it("removes only its own Edit button when the state changes, never an action of the caller with the same name", () => {
    const { host, module } = setup();
    const thread = module.timeline(host);
    const handle = thread.add({ key: "c", head: "bob", body: "x", actions: [{ icon: "pencil", label: "编辑评论", action: "edit" }] });
    handle.setState("failed", { edit: () => {}, retry: () => {} });
    assert.equal(handle.el.querySelectorAll("[data-action='edit']").length, 2);
    handle.setState("");
    const left = [...handle.el.querySelectorAll("[data-action='edit']")];
    assert.equal(left.length, 1);
    assert.equal(left[0].getAttribute("aria-label"), "编辑评论");
    thread.dispose();
  });

  it("entry() appends to a plain list element as well as to a timeline", () => {
    const { doc, host, module } = setup();
    const list = doc.createElement("ol");
    list.className = "orbit-ui-timeline";
    host.appendChild(list);
    const handle = module.entry(list, { key: "a", head: "solo", body: "text" });
    assert.equal(list.firstChild, handle.el);
    const thread = module.timeline(host);
    const keyed = module.entry(thread, { key: "b", head: "keyed" });
    assert.equal(thread.get("b"), keyed);
    thread.dispose();
  });
});

describe("orbit-core ui/timeline: keyed updates", () => {
  it("does no DOM work for a set() whose keys and sigs did not change", () => {
    const { host, module, stats } = setup();
    const thread = module.timeline(host);
    const items = [comment("a", "one"), comment("b", "two"), comment("c", "three")];
    thread.set(items);
    const created = [...stats.created.values()].reduce((sum, count) => sum + count, 0);
    const moves = [];
    const insert = thread.el.insertBefore.bind(thread.el);
    thread.el.insertBefore = (node, reference) => { moves.push(node); return insert(node, reference); };
    thread.set(items.map(item => ({ ...item })));
    assert.equal([...stats.created.values()].reduce((sum, count) => sum + count, 0), created);
    assert.equal(moves.length, 0);
    thread.dispose();
  });

  it("updates a changed entry in place, removes a gone one, adds a new one and keeps the given order", () => {
    const { host, module } = setup();
    const thread = module.timeline(host);
    thread.set([comment("a", "one"), comment("b", "two"), comment("c", "three")]);
    const nodeB = thread.get("b").el, nodeC = thread.get("c").el;
    thread.set([comment("c", "three"), comment("b", "TWO"), comment("d", "four")]);
    assert.deepEqual(keysOf(thread), ["c", "b", "d"]);
    assert.equal(thread.get("b").el, nodeB);
    assert.equal(thread.get("c").el, nodeC);
    assert.equal(nodeB.querySelector(".orbit-ui-entry-text").textContent, "TWO");
    assert.equal(thread.get("a"), null);
    assert.equal(thread.size, 3);
    thread.dispose();
  });

  it("builds at most firstPaint entries synchronously and the rest in slices after the frame", async () => {
    const { host, module, clock } = setup({ elementCostMs: 0.2 });
    const thread = module.timeline(host, { firstPaint: 10 });
    const items = Array.from({ length: 80 }, (_, index) => comment(`k${index}`, `text ${index}`));
    const done = thread.set(items);
    assert.equal(entriesOf(thread).length, 10);
    let frames = 0;
    while (entriesOf(thread).length < 80 && frames < 200) { await clock.frame(); frames++; }
    assert.ok(frames > 2, "the rest took several frames");
    assert.deepEqual(keysOf(thread), items.map(item => item.key));
    assert.deepEqual(await done, { done: true, completed: 80 });
    thread.dispose();
  });

  it("lets a newer set() abort the slices of the older one", async () => {
    const { host, module, clock } = setup({ elementCostMs: 0.2 });
    const thread = module.timeline(host, { firstPaint: 5 });
    const first = thread.set(Array.from({ length: 60 }, (_, index) => comment(`old${index}`, "x")));
    const second = thread.set([comment("new", "y")]);
    await clock.drain();
    assert.deepEqual(keysOf(thread), ["new"]);
    assert.equal((await first).done, false);
    assert.equal((await second).done, true);
    thread.dispose();
  });

  it("fades in entries that arrive after the first fill through the kit's reveal, and not the first fill", async () => {
    const { host, module, clock } = setup();
    const thread = module.timeline(host);
    thread.set([comment("a", "one")]);
    assert.equal(thread.get("a").el.classList.contains("orbit-ui-reveal"), false);
    thread.set([comment("a", "one"), comment("b", "two")]);
    assert.equal(thread.get("b").el.classList.contains("orbit-ui-reveal"), true);
    await clock.drain();
    assert.equal(thread.get("b").el.classList.contains("orbit-ui-reveal"), false);
    thread.dispose();
  });

  it("keeps optimistic entries through set() until they settle, and settle() re-keys them so the real entry reuses the node", () => {
    const { host, module, stats } = setup();
    const thread = module.timeline(host);
    thread.set([comment("a", "one")]);
    const pending = thread.add({ head: "me", body: "draft", state: "pending" });
    assert.match(pending.key, /^pending:/);
    thread.set([comment("a", "one")]);
    assert.deepEqual(keysOf(thread), ["a", pending.key]);
    const settled = thread.settle(pending, comment("c9", "draft"));
    assert.equal(settled, pending);
    assert.equal(pending.key, "c9");
    assert.equal(pending.state, "");
    const created = stats.created.get("li");
    thread.set([comment("a", "one"), comment("c9", "draft")]);
    assert.equal(stats.created.get("li"), created);
    assert.deepEqual(keysOf(thread), ["a", "c9"]);
    thread.dispose();
  });

  it("drops the optimistic copy when the real entry arrived before the write settled", () => {
    const { host, module } = setup();
    const thread = module.timeline(host);
    const pending = thread.add({ head: "me", body: "draft", state: "pending" });
    thread.set([comment("c9", "draft")]);
    const real = thread.get("c9");
    assert.equal(thread.settle(pending, comment("c9", "draft")), real);
    assert.equal(pending.removed, true);
    assert.deepEqual(keysOf(thread), ["c9"]);
    thread.dispose();
  });

  it("keeps at most one listener on a long-lived signal of the caller, however often set() runs", async () => {
    const { host, module, clock } = setup();
    const thread = module.timeline(host, { firstPaint: 2 });
    const controller = new AbortController(), signal = controller.signal;
    let live = 0;
    const add = signal.addEventListener.bind(signal), drop = signal.removeEventListener.bind(signal);
    signal.addEventListener = (type, listener, options) => { live++; add(type, listener, options); };
    signal.removeEventListener = (type, listener, options) => { live--; drop(type, listener, options); };
    for (let round = 0; round < 20; round++) thread.set(Array.from({ length: 5 }, (_, index) => comment(`r${round}-${index}`, "x")), { signal });
    await clock.drain();
    assert.ok(live <= 1, `${live} listeners are left on the caller's signal`);
    controller.abort();
    await clock.drain();
    thread.dispose();
  });

  it("leaves no frame, timer, observer or listener behind once disposed, even mid-slices", async () => {
    const { host, module, clock, leftovers } = setup({ elementCostMs: 0.2 });
    const thread = module.timeline(host, { firstPaint: 4 });
    thread.set([comment("a", "1")]);
    thread.set(Array.from({ length: 50 }, (_, index) => comment(`k${index}`, "x")));
    await clock.frame();
    thread.dispose();
    assert.equal(leftovers().timers, 0);
    await clock.drain();
    assert.deepEqual(leftovers(), { documentListeners: 0, windowListeners: 0, observers: 0, frames: 0, timers: 0 });
    assert.equal(host.querySelector("ol.orbit-ui-timeline"), null);
  });

  it("reads no layout while it builds entries", async () => {
    const { doc, host, module, clock, stats } = setup();
    const before = stats.layoutReads;
    const thread = module.timeline(host, { firstPaint: 3 });
    thread.set(Array.from({ length: 12 }, (_, index) => ({ ...comment(`k${index}`, "text"), event: index % 4 === 0, lead: doc.createElement("span"), actions: [{ icon: "link", label: "复制链接", action: "copy" }] })));
    await clock.drain();
    assert.equal(stats.layoutReads, before);
    thread.dispose();
  });

  it("asks for the timeline kit layer, which carries this module's stylesheet", () => {
    const { doc, host, module } = setup();
    module.timeline(host).dispose();
    const layer = doc.head.querySelector("style[data-orbit-kit='timeline']");
    assert.ok(layer);
    assert.match(layer.textContent, /\.orbit-ui-entry-lead/);
    assert.match(layer.textContent, /\.orbit-ui-composer-foot/);
  });
});

describe("orbit-core ui/timeline: the layers name no class of a suite, because Orbit in Obsidian Personal ships them", () => {
  it("the timeline and diff layers style kit classes only; an avatar from a suite is sized by that suite's own layer", () => {
    for (const file of ["timeline.css", "diff-view.css"]) {
      const css = readFileSync(new URL(`../styles/${file}`, import.meta.url), "utf8");
      const foreign = [...new Set([...css.matchAll(/\.(orbit-[\w-]+)/g)].map(match => match[1]).filter(name => !name.startsWith("orbit-ui-")))];
      assert.deepEqual(foreign, [], file);
    }
  });
});

describe("orbit-core ui/timeline: composer", () => {
  function composerSetup(options = {}, base = setup()) {
    const thread = options.timeline === false ? null : base.module.timeline(base.host);
    const writes = [];
    const composer = base.module.composer(base.host, {
      app: base.app,
      component: base.view,
      placeholder: "在 GitHub 上回复…",
      submit: { label: "评论", action: "comment" },
      timeline: thread,
      pendingEntry: (action, text) => ({ head: "me", body: text }),
      onSubmit: (action, text, { signal }) => {
        const write = deferred();
        writes.push({ action, text, signal, ...write });
        return write.promise;
      },
      ...options,
    });
    return { ...base, thread, composer, writes };
  }

  it("edits on the live editor with the field hook, and shows Cancel only while there is text", () => {
    const { composer, Event } = composerSetup();
    const cancel = composer.el.querySelector("button[data-action='cancel']");
    const send = composer.el.querySelector("button[data-action='comment']");
    assert.equal(composer.editor.el.dataset.field, "body");
    assert.equal(composer.editor.input.dataset.field, "body");
    assert.equal(composer.editor.input.placeholder, "在 GitHub 上回复…");
    assert.equal(cancel.hidden, true);
    assert.equal(send.getAttribute("aria-disabled"), "true");
    assert.ok(send.querySelector("kbd.orbit-ui-kbd"));
    typeInto(composer, "hello", Event);
    assert.equal(cancel.hidden, false);
    assert.equal(send.getAttribute("aria-disabled"), "false");
    cancel.click();
    assert.equal(composer.value, "");
    assert.equal(cancel.hidden, true);
    composer.dispose();
  });

  it("submits through runBusy: the control is pressed at once, a second submit is refused, and the control is released after the write", async () => {
    const { composer, writes, clock, Event } = composerSetup({ timeline: false });
    const send = composer.el.querySelector("button[data-action='comment']");
    typeInto(composer, "first", Event);
    send.click();
    assert.ok(send.classList.contains("is-pressed"));
    assert.equal(send.getAttribute("aria-disabled"), "true");
    assert.equal(await composer.submit(), false);
    await clock.frame();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].text, "first");
    writes[0].resolve();
    await clock.drain();
    assert.ok(!send.classList.contains("is-pressed"));
    assert.equal(composer.value, "");
    assert.equal(send.getAttribute("aria-disabled"), "true");
    composer.dispose();
  });

  it("submits the primary action with Mod+Enter from the editor", async () => {
    const { composer, writes, clock, Event } = composerSetup();
    typeInto(composer, "from the keyboard", Event);
    composer.editor.input.dispatchEvent(new Event("keydown", { key: "Enter", metaKey: true }));
    await clock.frame();
    assert.deepEqual(writes.map(write => [write.action, write.text]), [["comment", "from the keyboard"]]);
    writes[0].resolve();
    await clock.drain();
    composer.dispose();
  });

  it("shows a post at once as a pending entry, clears the editor and keeps its focus, and settles the entry with the real key", async () => {
    const { doc, composer, thread, writes, clock, Event } = composerSetup();
    typeInto(composer, "looks good", Event);
    composer.el.querySelector("button[data-action='comment']").click();
    const [pending] = entriesOf(thread);
    assert.ok(pending.classList.contains("is-pending"));
    assert.equal(pending.querySelector(".orbit-ui-entry-text").textContent, "looks good");
    assert.equal(composer.value, "");
    assert.equal(doc.activeElement, composer.editor.input);
    await clock.frame();
    writes[0].resolve({ key: "c42", sig: "1", head: "me", body: "looks good" });
    await clock.drain();
    assert.deepEqual(keysOf(thread), ["c42"]);
    assert.ok(!thread.get("c42").el.classList.contains("is-pending"));
    thread.set([{ key: "c42", sig: "1", head: "me", body: "looks good" }]);
    assert.equal(entriesOf(thread)[0], pending);
    composer.dispose();
    thread.dispose();
  });

  it("turns a failed post's entry failed with the error: Retry posts the same text again, Edit restores the text", async () => {
    const { composer, thread, writes, clock, Event } = composerSetup();
    typeInto(composer, "please fix", Event);
    composer.el.querySelector("button[data-action='comment']").click();
    await clock.frame();
    writes[0].reject(memberError("GitHub 无法访问。"));
    await clock.drain();
    const [failed] = entriesOf(thread);
    assert.ok(failed.classList.contains("is-failed"));
    assert.equal(failed.querySelector(".orbit-ui-mark-failed-text").textContent, "GitHub 无法访问。");
    failed.querySelector("button[data-action='retry']").click();
    await clock.frame();
    assert.equal(writes.length, 2);
    assert.equal(writes[1].text, "please fix");
    assert.ok(failed.classList.contains("is-pending"));
    writes[1].reject(memberError("还是不行。"));
    await clock.drain();
    typeInto(composer, "a new draft", Event);
    failed.querySelector("button[data-action='edit']").click();
    assert.equal(composer.value, "please fix\n\na new draft");
    assert.equal(entriesOf(thread).length, 0);
    composer.dispose();
    thread.dispose();
  });

  it("says a timed-out post may still arrive, and settles its entry if the answer comes late", async () => {
    const { composer, thread, writes, clock, Event } = composerSetup({ deadlineMs: 1000 });
    typeInto(composer, "slow network", Event);
    composer.el.querySelector("button[data-action='comment']").click();
    await clock.advance(1000);
    const [entryNode] = entriesOf(thread);
    assert.ok(entryNode.classList.contains("is-failed"));
    assert.equal(entryNode.querySelector(".orbit-ui-mark-failed-text").textContent, "长时间没有回应，可能已经发出。重试前请先确认。");
    assert.equal(writes[0].signal.aborted, true);
    writes[0].resolve({ key: "late", head: "me", body: "slow network" });
    await clock.drain();
    assert.deepEqual(keysOf(thread), ["late"]);
    assert.ok(!entryNode.classList.contains("is-failed"));
    composer.dispose();
    thread.dispose();
  });

  it("asks the confirm gate before anything shows: a refusal keeps the text, shows no entry and writes nothing", async () => {
    const asked = [];
    let answer = false;
    const { composer, thread, writes, clock, Event } = composerSetup({ confirm: async (action, text, anchor) => { asked.push([action, text, anchor.dataset.action]); return answer; } });
    typeInto(composer, "are you sure", Event);
    composer.el.querySelector("button[data-action='comment']").click();
    await clock.drain();
    assert.deepEqual(asked, [["comment", "are you sure", "comment"]]);
    assert.equal(entriesOf(thread).length, 0);
    assert.equal(writes.length, 0);
    assert.equal(composer.value, "are you sure");
    answer = true;
    composer.el.querySelector("button[data-action='comment']").click();
    await clock.drain();
    assert.equal(writes.length, 1);
    assert.equal(entriesOf(thread).length, 1);
    writes[0].resolve();
    await clock.drain();
    composer.dispose();
    thread.dispose();
  });

  it("counts a confirm gate that throws as a refusal: nothing is written and the text stays", async () => {
    const { composer, thread, writes, clock, Event } = composerSetup({ confirm: () => { throw new Error("the dialog failed"); } });
    typeInto(composer, "keep this", Event);
    assert.equal(await composer.submit(), false);
    await clock.drain();
    assert.equal(writes.length, 0);
    assert.equal(entriesOf(thread).length, 0);
    assert.equal(composer.value, "keep this");
    composer.dispose();
    thread.dispose();
  });

  it("refuses an action that needs text while the editor is empty, and moves the focus to the editor", async () => {
    const { doc, composer, writes, clock } = composerSetup();
    composer.el.querySelector("button[data-action='comment']").click();
    await clock.drain();
    assert.equal(writes.length, 0);
    assert.equal(doc.activeElement, composer.editor.input);
    composer.dispose();
  });

  it("offers the secondary actions in a kit menu, disabling those that need text while the editor is empty", async () => {
    const { doc, composer, writes, clock, leftovers, thread } = composerSetup({
      more: [{ label: "通过", action: "approve", needsText: false }, { label: "要求修改", action: "changes" }],
      moreLabel: "审阅",
    });
    const trigger = composer.el.querySelector("button[data-action='more']");
    assert.equal(trigger.getAttribute("aria-haspopup"), "menu");
    trigger.click();
    const menu = doc.body.querySelector(".orbit-ui-overlay[data-kind='menu']");
    assert.ok(menu);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(menu.querySelector("button[data-action='changes']").disabled, true);
    const approve = menu.querySelector("button[data-action='approve']");
    assert.equal(approve.getAttribute("role"), "menuitem");
    approve.click();
    assert.equal(doc.body.querySelector(".orbit-ui-overlay"), null);
    await clock.frame();
    assert.deepEqual(writes.map(write => [write.action, write.text]), [["approve", ""]]);
    writes[0].resolve();
    await clock.drain();
    composer.dispose();
    thread.dispose();
    assert.equal(leftovers().documentListeners, 0);
  });

  it("without a timeline locks the editor during the write, then keeps the text and shows the error when it fails", async () => {
    const { composer, writes, clock, Event } = composerSetup({ timeline: false });
    typeInto(composer, "keep me", Event);
    composer.el.querySelector("button[data-action='comment']").click();
    assert.equal(composer.editor.disabled, true);
    await clock.frame();
    writes[0].reject(memberError("没有网络。"));
    await clock.drain();
    assert.equal(composer.editor.disabled, false);
    assert.equal(composer.value, "keep me");
    const status = composer.el.querySelector(".orbit-ui-status-line");
    assert.equal(status.getAttribute("role"), "status");
    assert.equal(status.dataset.tone, "error");
    assert.equal(status.textContent, "没有网络。");
    composer.dispose();
  });

  function draftStorage(base, { refuseWrites = false } = {}) {
    const stored = new Map();
    const app = {
      ...base.app,
      loadLocalStorage: key => (stored.has(key) ? JSON.parse(stored.get(key)) : null),
      saveLocalStorage: (key, value) => {
        if (refuseWrites) throw new Error("The storage is full.");
        if (value === null || value === undefined) stored.delete(key);
        else stored.set(key, JSON.stringify(value));
      },
    };
    const draftOf = key => (stored.has(`orbit-ui-draft:${key}`) ? JSON.parse(stored.get(`orbit-ui-draft:${key}`)).text : null);
    return { app, stored, draftOf };
  }

  it("keeps an unsent draft on the device per draftKey, and the draft comes back when the item opens again", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const key = "orbit-projects:pull:acme/site#12";
    const first = composerSetup({ app, draftKey: key }, base);
    typeInto(first.composer, "half a thought", base.Event);
    assert.equal(draftOf(key), null);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(draftOf(key), "half a thought");
    typeInto(first.composer, "half a thought, finished", base.Event);
    first.composer.dispose();
    assert.equal(draftOf(key), "half a thought, finished");
    const again = composerSetup({ app, draftKey: key, value: "the caller's text" }, base);
    assert.equal(again.composer.value, "half a thought, finished");
    const other = composerSetup({ app, draftKey: "orbit-projects:pull:acme/site#13", value: "the caller's text" }, base);
    assert.equal(other.composer.value, "the caller's text");
    again.composer.dispose();
    other.composer.dispose();
    assert.deepEqual(base.leftovers(), { documentListeners: 0, windowListeners: 0, observers: 0, frames: 0, timers: 0 });
  });

  it("a sent post takes its draft away, and an emptied editor keeps no draft", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const { composer, writes } = composerSetup({ app, draftKey: "orbit-test:thread:1" }, base);
    typeInto(composer, "send me", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(draftOf("orbit-test:thread:1"), "send me");
    composer.el.querySelector("button[data-action='comment']").click();
    await base.clock.frame();
    writes[0].resolve({ key: "c1", head: "me", body: "send me" });
    await base.clock.drain();
    assert.equal(draftOf("orbit-test:thread:1"), null);
    typeInto(composer, "   ", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(draftOf("orbit-test:thread:1"), null);
    composer.dispose();
  });

  const SLOW_MS = 15000;
  const press = composer => composer.el.querySelector("button[data-action='comment']").click();
  const statusOf = composer => composer.el.querySelector(".orbit-ui-status-line")?.textContent || "";
  function replyBox(base, { app, draftKey, ...options }) {
    return composerSetup({ timeline: false, pendingEntry: null, app, draftKey, ...options }, base);
  }

  it("two panels continue the same saved reply after either panel is rebuilt", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const open = () => replyBox(base, { app, draftKey: "item" }).composer;
    const left = open(), right = open();
    typeInto(left, "first line", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(right.value, "first line");
    typeInto(right, right.value + " and the rest", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(left.value, "first line and the rest");
    left.dispose();
    const reopened = open();
    assert.equal(reopened.value, right.value);
    right.el.querySelector("button[data-action='cancel']").click();
    assert.equal(reopened.value, "");
    right.dispose();
    await base.clock.frame();
    base.doc.querySelector(".orbit-ui-toast [data-action='toast-action']").click();
    assert.equal(reopened.value, "first line and the rest");
    reopened.dispose();
    assert.equal(draftOf("item"), "first line and the rest");
    await base.clock.drain();
    assert.deepEqual(base.leftovers(), { documentListeners: 0, windowListeners: 0, observers: 0, frames: 0, timers: 0 });
  });

  it("overlapping edits of a reply survive closing the panels in either order", async () => {
    for (const order of [["left", "right"], ["right", "left"]]) {
      const base = setup();
      const { app, draftOf } = draftStorage(base);
      const open = () => replyBox(base, { app, draftKey: "item" }).composer;
      const panels = { left: open(), right: open() };
      for (const name of order) typeInto(panels[name], name, base.Event);
      panels[order[0]].dispose();
      assert.equal(panels[order[1]].value, order[1], "do not replace unsaved edits");
      panels[order[1]].dispose();
      const reopened = open();
      assert.equal(draftOf("item"), order.join("\n\n"));
      assert.equal(reopened.value, order.join("\n\n"));
      reopened.dispose();
      await base.clock.drain();
      assert.equal(base.leftovers().timers, 0);
    }
  });

  it("a refused draft write cannot replace the other panel or duplicate its reply on retry", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const left = replyBox(base, { app, draftKey: "item" }).composer;
    const right = replyBox(base, { app, draftKey: "item" }).composer;
    left.set("one");
    right.set("two");
    assert.equal(left.saveDraft(), true);
    const save = app.saveLocalStorage;
    app.saveLocalStorage = () => {};
    assert.equal(right.saveDraft(), false);
    assert.equal(left.value, "one");
    assert.equal(right.value, "one\n\ntwo");
    app.saveLocalStorage = save;
    assert.equal(right.saveDraft(), true);
    assert.equal(draftOf("item"), "one\n\ntwo");
    assert.equal(left.value, right.value);
    left.dispose();
    right.dispose();
    await base.clock.drain();
  });

  it("the other panel's draft cannot interrupt text composition", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const left = replyBox(base, { app, draftKey: "item" }).composer;
    const right = replyBox(base, { app, draftKey: "item" }).composer;
    const input = right.editor.input;
    input.dispatchEvent(new base.Event("compositionstart"));
    typeInto(left, "first", base.Event);
    left.dispose();
    assert.equal(right.value, "");
    typeInto(right, "shuru", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(right.value, "shuru");
    input.dispatchEvent(new base.Event("compositionend"));
    typeInto(right, "输入", base.Event);
    right.dispose();
    assert.equal(draftOf("item"), "first\n\n输入");
    await base.clock.drain();
  });

  it("a focused reply is not overwritten and a combined draft is never sent without review", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const left = replyBox(base, { app, draftKey: "item" });
    const right = replyBox(base, { app, draftKey: "item" });
    right.composer.focus();
    typeInto(left.composer, "first", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(right.composer.value, "");
    typeInto(right.composer, "second", base.Event);
    const attempt = right.composer.submit();
    await base.clock.frame();
    assert.equal(right.writes.length, 0);
    assert.equal(await attempt, false);
    assert.equal(right.composer.value, "first\n\nsecond");
    assert.equal(left.composer.value, right.composer.value);
    assert.equal(draftOf("item"), right.composer.value);
    assert.equal(base.doc.querySelector(".orbit-ui-toast-text")?.textContent, "两个面板都改了草稿，已保留两份内容，请检查后再发送。");
    left.composer.dispose();
    right.composer.dispose();
    await base.clock.drain();
  });

  it("a post is on the device as a draft before it leaves, and stays there until it is answered", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const { composer, writes } = replyBox(base, { app, draftKey: "item" });
    typeInto(composer, "on its way", base.Event);
    press(composer);
    await base.clock.frame();
    assert.equal(writes.length, 1);
    assert.equal(draftOf("item"), "on its way");
    await base.clock.advance(SLOW_MS * 4);
    assert.equal(draftOf("item"), "on its way");
    writes[0].resolve({ id: 1 });
    await base.clock.drain();
    assert.deepEqual([composer.value, draftOf("item"), statusOf(composer)], ["", null, ""]);
    composer.dispose();
  });

  it("a post that takes long is still being sent, not failed: the composer says so, lets the member write on and refuses a second one", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const { composer, writes } = replyBox(base, { app, draftKey: "item" });
    typeInto(composer, "slow network", base.Event);
    press(composer);
    await base.clock.advance(SLOW_MS - 1);
    assert.equal(composer.editor.disabled, true);
    await base.clock.advance(1);
    assert.equal(composer.editor.disabled, false);
    assert.equal(statusOf(composer), "仍在发送。收到结果之前，文字会留在这里。");
    assert.equal(writes[0].signal.aborted, false);
    assert.equal(await composer.submit(), false);
    assert.equal(writes.length, 1);
    typeInto(composer, "slow network, and one more thought", base.Event);
    writes[0].resolve({ id: 1 });
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(composer.value, "slow network, and one more thought", "text changed since is never erased");
    assert.equal(statusOf(composer), "已发送。之后改动的内容留在这里。");
    assert.equal(draftOf("item"), "slow network, and one more thought");
    composer.dispose();
  });

  it("a panel that is rebuilt while its post is on the way knows about it, and a late success clears its editor and the saved draft", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const first = replyBox(base, { app, draftKey: "item" });
    typeInto(first.composer, "sent before the panel was rebuilt", base.Event);
    press(first.composer);
    await base.clock.advance(2000);
    first.composer.dispose();
    const again = replyBox(base, { app, draftKey: "item" }), other = replyBox(base, { app, draftKey: "another item", value: "untouched" });
    assert.equal(again.composer.value, "sent before the panel was rebuilt");
    assert.equal(statusOf(again.composer), "仍在发送。收到结果之前，文字会留在这里。");
    assert.equal(again.composer.editor.disabled, false);
    assert.equal(await again.composer.submit(), false);
    assert.equal(again.writes.length, 0, "the same text never leaves twice");
    await base.clock.advance(SLOW_MS);
    first.writes[0].resolve({ id: 1 });
    await base.clock.drain();
    assert.deepEqual([again.composer.value, again.composer.editor.disabled, draftOf("item"), statusOf(again.composer)], ["", false, null, ""]);
    assert.deepEqual([other.composer.value, other.composer.editor.disabled], ["untouched", false]);
    typeInto(again.composer, "the next one", base.Event);
    press(again.composer);
    await base.clock.frame();
    assert.equal(again.writes.length, 1);
    again.writes[0].resolve({ id: 2 });
    await base.clock.drain();
    again.composer.dispose();
    other.composer.dispose();
    assert.deepEqual(base.leftovers(), { documentListeners: 0, windowListeners: 0, observers: 0, frames: 0, timers: 0 });
  });

  it("an overlapping reply does not absorb the other panel's outgoing post", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const first = replyBox(base, { app, draftKey: "item" });
    const second = replyBox(base, { app, draftKey: "item" });
    typeInto(first.composer, "outgoing", base.Event);
    typeInto(second.composer, "next reply", base.Event);
    press(first.composer);
    await base.clock.frame();
    second.composer.dispose();
    first.writes[0].resolve({ id: 1 });
    await base.clock.drain();
    first.composer.dispose();
    assert.equal(draftOf("item"), "next reply");
  });

  it("a sent reply clears its own editor without deleting a newer draft saved by another panel", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const first = replyBox(base, { app, draftKey: "item" });
    typeInto(first.composer, "sent", base.Event);
    press(first.composer);
    await base.clock.advance(SLOW_MS);
    const second = replyBox(base, { app, draftKey: "item" });
    typeInto(second.composer, "second draft", base.Event);
    second.composer.dispose();
    assert.equal(draftOf("item"), "second draft");
    first.writes[0].resolve({ id: 1 });
    await base.clock.drain();
    assert.equal(first.composer.value, "");
    first.composer.dispose();
    assert.equal(draftOf("item"), "second draft");
  });

  it("a post that succeeds after the panel closed takes only the draft it sent, not a newer one", async () => {
    for (const newer of [false, true]) {
      const base = setup();
      const { app, draftOf } = draftStorage(base);
      const { composer, writes } = replyBox(base, { app, draftKey: "item" });
      typeInto(composer, "closed too early", base.Event);
      press(composer);
      await base.clock.advance(SLOW_MS);
      if (newer) typeInto(composer, "a newer text", base.Event);
      composer.dispose();
      writes[0].resolve({ id: 1 });
      await base.clock.drain();
      assert.equal(draftOf("item"), newer ? "a newer text" : null);
    }
  });

  it("a post that is refused, or answered with false, keeps its text and its draft, also when the panel closed or was rebuilt meanwhile", async () => {
    for (const rebuilt of [false, true]) for (const [settle, message] of [[write => write.reject(memberError("GitHub 拒绝了这条评论。")), "GitHub 拒绝了这条评论。"], [write => write.resolve(false), ""]]) {
      const base = setup();
      const { app, draftOf } = draftStorage(base);
      const first = replyBox(base, { app, draftKey: "item" });
      typeInto(first.composer, "please keep me", base.Event);
      press(first.composer);
      await base.clock.advance(SLOW_MS);
      if (rebuilt) first.composer.dispose();
      const shown = rebuilt ? replyBox(base, { app, draftKey: "item" }) : first;
      settle(first.writes[0]);
      await base.clock.drain();
      assert.deepEqual([shown.composer.value, shown.composer.editor.disabled, draftOf("item"), statusOf(shown.composer)], ["please keep me", false, "please keep me", message]);
      press(shown.composer);
      await base.clock.frame();
      assert.equal(first.writes.length + (rebuilt ? shown.writes.length : 0), 2, "it can be sent again");
      shown.composer.dispose();
    }
  });

  it("a post that fails with a system error says only that it was not sent, and diagnostics get the message", async () => {
    const base = setup(), records = [];
    base.win.app = { orbitDiagnostics: { push: record => records.push(record) } };
    const { composer, writes } = composerSetup({ timeline: false, pendingEntry: null }, base);
    typeInto(composer, "keep me", base.Event);
    press(composer);
    await base.clock.frame();
    writes[0].reject(Object.assign(new Error("ECONNRESET: socket hang up"), { code: "ECONNRESET", errno: -54, syscall: "read" }));
    await base.clock.drain();
    assert.deepEqual([statusOf(composer), composer.value], ["发送失败。", "keep me"]);
    assert.deepEqual(records.map(record => [record.event, record.data.error.message]), [["composer.send-failed", "ECONNRESET: socket hang up"]]);
    composer.dispose();
  });

  it("a wrapped failure while posting never exposes a private path and leaves the draft intact", async () => {
    const base = setup(), records = [];
    base.win.app = { orbitDiagnostics: { push: record => records.push(record) } };
    const { composer, writes } = composerSetup({ timeline: false, pendingEntry: null }, base);
    typeInto(composer, "unsent draft", base.Event);
    press(composer);
    await base.clock.frame();
    const message = "Upload failed at /home/reader/客户/draft.md";
    writes[0].reject(new Error(message));
    await base.clock.drain();
    assert.deepEqual([statusOf(composer), composer.value], ["发送失败。", "unsent draft"]);
    assert.deepEqual(records.map(record => [record.event, record.data.error.message]), [["composer.send-failed", message]]);
    composer.dispose();
  });

  it("text that arrives while the member confirms, such as the link of a picture still being saved, is neither sent nor erased", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base), answer = deferred();
    const { composer, writes } = replyBox(base, { app, draftKey: "item", confirm: () => answer.promise });
    typeInto(composer, "look at this", base.Event);
    press(composer);
    await base.clock.drain();
    composer.editor.setValue("look at this\n![[Pasted image.png]]");
    answer.resolve(true);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(writes.length, 0);
    assert.equal(composer.value, "look at this\n![[Pasted image.png]]");
    assert.equal(composer.editor.disabled, false);
    assert.equal(statusOf(composer), "确认期间内容有变化，所以没有发送。请检查后重新发送。");
    composer.dispose();
    assert.equal(draftOf("item"), "look at this\n![[Pasted image.png]]");
  });

  it("Cancel discards the draft and offers Undo in a toast, which brings the text back before whatever was typed since", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    let cancelled = 0;
    const { composer } = composerSetup({ app, draftKey: "orbit-test:thread:2", onCancel: () => { cancelled += 1; } }, base);
    typeInto(composer, "keep this?", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    composer.el.querySelector("button[data-action='cancel']").click();
    assert.equal(composer.value, "");
    assert.equal(cancelled, 1);
    assert.equal(draftOf("orbit-test:thread:2"), null);
    await base.clock.frame();
    const toast = base.doc.querySelector(".orbit-ui-toast");
    assert.equal(toast.querySelector(".orbit-ui-toast-text").textContent, "草稿已丢弃。");
    const undo = toast.querySelector("[data-action='toast-action']");
    assert.equal(undo.textContent, "撤销");
    typeInto(composer, "new words", base.Event);
    undo.click();
    assert.equal(composer.value, "keep this?\n\nnew words");
    assert.equal(draftOf("orbit-test:thread:2"), "keep this?\n\nnew words");
    composer.dispose();
    await base.clock.drain();
    assert.equal(base.doc.querySelector(".orbit-ui-toast"), null);
  });

  it("Undo after the composer closed still keeps the draft for the next time the item opens", async () => {
    const base = setup();
    const { app, draftOf } = draftStorage(base);
    const { composer } = composerSetup({ app, draftKey: "orbit-test:thread:3" }, base);
    typeInto(composer, "closed too soon", base.Event);
    composer.el.querySelector("button[data-action='cancel']").click();
    composer.dispose();
    const live = composerSetup({ app, draftKey: "orbit-test:thread:3" }, base);
    await base.clock.frame();
    base.doc.querySelector(".orbit-ui-toast [data-action='toast-action']").click();
    assert.equal(draftOf("orbit-test:thread:3"), "closed too soon");
    assert.equal(live.composer.value, "closed too soon");
    live.composer.dispose();
    const reopened = composerSetup({ app, draftKey: "orbit-test:thread:3" }, base);
    assert.equal(reopened.composer.value, "closed too soon");
    reopened.composer.dispose();
  });

  it("a draft that the storage refuses is reported to diagnostics and the editor keeps its text", async () => {
    const base = setup();
    const pushed = [];
    base.win.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
    const { app } = draftStorage(base, { refuseWrites: true });
    const { composer } = composerSetup({ app, draftKey: "orbit-test:thread:4" }, base);
    typeInto(composer, "still here", base.Event);
    await base.clock.advance(base.module.COMPOSER_DRAFT_SAVE_MS);
    assert.equal(composer.value, "still here");
    assert.deepEqual(pushed.map(record => [record.event, record.data.error.message]), [[base.module.COMPOSER_DRAFT_FAILED_EVENT, "The storage is full."]]);
    composer.dispose();
  });

  it("releases the editor and its component on dispose, leaves nothing behind, and still settles a post that was in flight", async () => {
    const { host, composer, thread, writes, clock, view, leftovers, scopes, Event } = composerSetup();
    typeInto(composer, "in flight", Event);
    composer.el.querySelector("button[data-action='comment']").click();
    await clock.frame();
    composer.dispose();
    assert.equal(host.querySelector(".orbit-ui-composer"), null);
    assert.equal(view._children.length, 0);
    writes[0].resolve({ key: "done", head: "me", body: "in flight" });
    await clock.drain();
    assert.deepEqual(keysOf(thread), ["done"]);
    thread.dispose();
    assert.deepEqual(leftovers(), { documentListeners: 0, windowListeners: 0, observers: 0, frames: 0, timers: 0 });
    assert.equal(scopes.length, 0);
  });
});
