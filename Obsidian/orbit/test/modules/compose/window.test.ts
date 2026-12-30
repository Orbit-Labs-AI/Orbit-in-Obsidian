import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { signal, type Signal } from "@preact/signals";
import { openCompose, originalDialog } from "../../../src/contracts/compose.ts";
import { dialogs, offer, Refusal, ways, type Draw, type Of, type Stay } from "../../../src/kernel/index.ts";
import type { Journal } from "../../../src/modules/compose/journal.ts";
import type { Picked } from "../../../src/modules/compose/menu.ts";
import { windowFor } from "../../../src/modules/compose/window.ts";
import { blockEmbedAt } from "../../../src/shared/markdown/link-line.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { domHost } from "../../ui/dom-host.ts";
import { goes, linesOf, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { onEngine, registered } from "../docmodel/desk.ts";
import { pagePrivacy } from "../../../src/contracts/document.ts";
import { MoveDesk, old, target } from "./desk.ts";

const texts: Record<string, string> = {
  "Plans/Long.md": "# Long\n\n" + Array.from({ length: 30 }, (_, i) => `## Part ${i + 1}\n\nThe words of part ${i + 1}.\n`).join("\n"),
  "Notes/One.md": "# One\n\nFirst.\n",
  "Notes/Two.md": "# Two\n\nSecond.\n",
  "Notes/Three.md": "# Three\n\nThird.\n",
  "Notes/Four.md": "# Four\n\nFourth.\n",
  "Notes/Five.md": "# Five\n\nFifth.\n",
};
const five = ["Notes/One.md", "Notes/Two.md", "Notes/Three.md", "Notes/Four.md", "Notes/Five.md"];
const choices = Object.keys(texts).map(path => ({ path, changed: 1 }));

async function open(t: TestContext, input: object, language: "en" | "zh", picked: Picked | null = null) {
  const dom = domHost();
  t.after(() => dom.dispose());
  (dom.host.language as Signal<"en" | "zh">).value = language;
  Object.assign(dom.host, { notes: () => choices });
  const stop = new AbortController();
  let title = "";
  const ui = { host: dom.host, note: signal(null), notes: { picked: () => picked, caret: () => null } } as unknown as Screens;
  const journal = {
    context: { use: () => ui, own: { all: () => [] } },
    read: async (path: string) => ({ path, text: texts[path], version: "one" }),
  } as unknown as Journal;
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const frame = { el, host: dom.host, signal: stop.signal, input, title: (words: string) => { title = words; }, close: () => stop.abort(), pressed: () => undefined };
  const stay = { signal: stop.signal, leaving: () => {}, call: () => { throw new Error("the dialog is only opened here"); } } as unknown as Stay;
  await windowFor(journal)(frame, stay);
  await new Promise(done => setTimeout(done, 20));
  dom.flushFrames();
  return { el, title: () => title };
}

test("with nothing to move, show or split the reason is said and no dialog opens", { tags: ["compose.choose"] }, async t => {
  const opened: string[] = [];
  let caret: number | null = null;
  const ui = {
    whenAttached: () => () => {}, note: signal(null), notes: { picked: () => null, caret: () => caret }, stay: () => desk.orbit.me,
    open: async (_: unknown, input: Of<typeof openCompose.input>) => { opened.push(input.as); },
  } as unknown as Screens;
  class Shown extends MoveDesk {
    override setup() { const base = super.setup(); return { ...base, services: [...base.services!, offer(screens, ui)] }; }
  }
  const desk = await new Shown().begin({ [old]: "First words.\n\n\nLast words.\n" });
  t.after(() => desk.close());
  const ask = (as: Of<typeof openCompose.input>["as"]) => desk.finish(desk.orbit.me.call(openCompose, { as, path: old }));
  for (const at of [null, 13]) {
    caret = at;
    await assert.rejects(ask("move"), { code: "empty", message: /put the cursor in the paragraph/ });
    await assert.rejects(ask("show"), { code: "empty" });
  }
  await assert.rejects(ask("split"), { code: "no-headings", message: /no headings/ });
  assert.deepEqual(opened, []);
  caret = 2;
  for (const as of ["move", "show", "join"] as const) await ask(as);
  assert.deepEqual(opened, ["move", "show", "join"]);
});

test("the split dialog names the number of chosen sections in its one act", { tags: ["compose.choose"] }, async t => {
  for (const [language, words] of [["en", "Split into 30 notes"], ["zh", "拆成 30 篇笔记"]] as const) {
    const { el } = await open(t, { as: "split", path: "Plans/Long.md" }, language);
    assert.equal(el.querySelector(".orbit-setting-sheet-act [data-tone=main]")?.textContent?.trim(), words);
    assert.equal(el.querySelectorAll("button[data-tone=main]").length, 1);
  }
});

test("the join dialog keeps the chosen order above the picker, removes by its verb and names the number in its one act", { tags: ["compose.choose"] }, async t => {
  for (const [language, act, remove] of [["en", "Join 5 notes", "Remove"], ["zh", "合并 5 篇笔记", "移出"]] as const) {
    const { el } = await open(t, { as: "join", paths: five }, language);
    assert.equal(el.querySelector(".orbit-setting-sheet-act [data-tone=main]")?.textContent?.trim(), act);
    assert.equal(el.querySelectorAll("button[data-tone=main]").length, 1);
    const named = (one: Element) => one.getAttribute("aria-label") || one.textContent?.trim() || "";
    const buttons = [...el.querySelectorAll("button")].map(named);
    assert.equal(buttons.filter(text => text === remove).length, 5);
    assert.deepEqual(buttons.filter(text => text.endsWith(".md")), []);
    assert.deepEqual([...el.querySelectorAll(".orbit-action-row > .orbit-sentence-pattern")].map(one => one.textContent), five);
    const inOrder = [...el.querySelectorAll(".orbit-setting-sheet button, .orbit-setting-sheet input")].map(one => one.tagName + ":" + named(one));
    assert.ok(inOrder.lastIndexOf("BUTTON:" + remove) < inOrder.findIndex(name => name.startsWith("INPUT")), "every chosen note stands above the search of the picker");
    const atEnd = [...el.querySelectorAll<HTMLElement>(".orbit-action-row-end > button")].filter(one => named(one) === remove);
    assert.equal(atEnd.length, 5, "every remove act stands at the right end of its row");
  }
});

test("the join picker leaves out the notes already in the join order", { tags: ["compose.choose"] }, async t => {
  const { el } = await open(t, { as: "join", paths: ["Notes/One.md"] }, "en");
  const offered = () => [...el.querySelectorAll<HTMLElement>(".orbit-picker-list-option")].map(one => one.textContent ?? "");
  assert.ok(offered().some(one => one.includes("Two")), "other notes are offered");
  assert.ok(!offered().some(one => one.includes("One")), "a note already in the join order is not offered");
});

test("the show dialog asks in which note a block is shown and offers a live embed", { tags: ["compose.choose"] }, async t => {
  const text = texts["Notes/One.md"]!;
  for (const [language, title, live, gone] of [["en", "Show in which note?", "Live embed", "Live reference"], ["zh", "显示到哪篇笔记？", "实时嵌入", "实时引用"]] as const) {
    const { el, title: shown } = await open(t, { as: "show", path: "Notes/One.md" }, language, { path: "Notes/One.md", text, spans: [{ from: 0, to: text.length }] });
    assert.equal(shown(), title);
    assert.ok(el.textContent?.includes(live));
    assert.ok(!el.textContent?.includes(gone));
  }
});

const hostText = "Before.\n\n![[Source#^coast]]\n\nAfter.\n";
const original = "Title.\n\nA **wave**. ^coast\n\nEnd.\n";

async function editing(t: TestContext, language: "en" | "zh" = "en", notes: Record<string, string> = { [old]: original, [target]: hostText }) {
  const desk = await new MoveDesk().begin(notes);
  t.after(() => desk.close());
  const dom = domHost(), stop = new AbortController();
  t.after(() => { stop.abort(); dom.dispose(); });
  (dom.host.language as Signal<"en" | "zh">).value = language;
  const el = dom.win.document.body.appendChild(dom.win.document.createElement("div"));
  const { orbit } = desk;
  let entries: readonly AnyWay[] = [];
  t.after(orbit.me.items(ways, all => { entries = all; }));
  const offers: Offers = {
    orbit, dialogs: [{ module: "compose", what: originalDialog }],
    open: async ({ what }, input) => {
      let draw: Draw | undefined;
      t.after(orbit.me.items(dialogs, all => { draw = all.find(entry => entry.id === what.id)?.code; }));
      assert.ok(draw);
      const frame = { el, host: dom.host, input, signal: stop.signal, title: () => {}, close: () => stop.abort(), pressed: () => undefined };
      await draw(frame, orbit.me);
    },
  };
  const reading = notes[target]!;
  const at = blockEmbedAt(reading, reading.indexOf("![["));
  assert.ok(at);
  const menu = linesOf(offers, entries, "editor-embed", { file: target, at }, async (way, about) => {
    const go = goes(offers, way, about);
    if (go instanceof Refusal) throw go;
    await go(undefined);
  });
  const edit = menu.find(line => line.label[1] === "Edit original…");
  assert.ok(edit, "The menu at a live embed must offer Edit original…");
  const open = async () => {
    await desk.world.finish(Promise.resolve(edit.onPress({ event: new Event("click") } as never)));
    dom.flushFrames();
    const field = el.querySelector("textarea");
    assert.ok(field);
    return field;
  };
  const press = async (label: string) => {
    const button = [...el.querySelectorAll("button")].find(one => one.textContent?.trim() === label);
    assert.ok(button, label);
    button.click();
    await desk.world.run();
    dom.flushFrames();
  };
  const type = (field: HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
  };
  return { desk, el, open, press, type, stop, errors: dom.errors };
}

test("Edit original at a live embed saves the chosen source block and leaves the surrounding note alone", { tags: ["compose.edit-through"] }, async t => {
  const { desk, el, open, press, type, stop } = await editing(t);
  const field = await open();
  assert.match(el.textContent!, /Source\.md#\^coast/);
  assert.equal(field.value, "A **wave**.");
  type(field, "Two **waves**.");
  await press("Save original");
  assert.equal(stop.signal.aborted, true);
  assert.equal(desk.texts()[old], original.replace("A **wave**.", "Two **waves**."));
  assert.equal(desk.texts()[target], hostText);
  const { works } = await desk.list();
  assert.deepEqual(works.map(row => row.does), ["edit"]);
  await desk.undo(works[0]!.work);
  assert.equal(desk.texts()[old], original);
});

test("cancelling a live edit leaves both notes untouched and records no edit", { tags: ["compose.edit-through"] }, async t => {
  const { desk, open, press, type, stop } = await editing(t, "zh");
  type(await open(), "还没想好。");
  await press("取消");
  assert.equal(stop.signal.aborted, true);
  assert.deepEqual(desk.texts(), { [old]: original, [target]: hostText });
  assert.equal((await desk.list()).works.length, 0);
});

test("a snapshot, inline embed, quote, fenced example or whole-note embed never gets the edit action", { tags: ["compose.edit-through"] }, () => {
  for (const text of ["> [!quote] [[Source]] · 2026-12-30\n> A **wave**.", "Here: ![[Source#^coast]]", "> ![[Source#^coast]]", "```md\n![[Source#^coast]]\n```", "![[Source]]", "[[Source#^coast]]"]) {
    assert.equal(blockEmbedAt(text, text.indexOf("[[")), null, text);
  }
});

test("an unresolved live embed cannot open an editor or change the host", { tags: ["compose.edit-through"] }, async t => {
  const { desk, el, open } = await editing(t);
  desk.pages.files.delete(old);
  await assert.rejects(open(), { code: "no-note" });
  assert.equal(el.querySelectorAll("textarea").length, 0);
  assert.equal(desk.texts()[target], hostText);
});

for (const refused of ["changed source", "changed host", "read-only source"] as const) {
  test(`a ${refused} leaves unsaved words in the editor and neither note is overwritten`, { tags: ["compose.edit-through"] }, async t => {
    const { desk, open, press, type, stop, errors } = await editing(t);
    if (refused === "read-only source") onEngine(desk, {
      excluded: () => false, keep: async () => {},
      check: path => { if (path === old) throw new Refusal("forbidden", { zh: "只读", en: "Read only" }); },
    });
    const live = refused === "changed source" ? desk.pages.open(old) : null;
    live?.type({ from: 8, to: 9, insert: "One" });
    const field = await open();
    if (live) assert.equal(field.value, "One **wave**.");
    type(field, "My **unsaved** words.");
    live?.type({ from: 0, to: 0, insert: "New opening.\n\n" });
    if (refused === "changed host") desk.pages.files.set(target, hostText + "Added elsewhere.\n");
    const before = desk.texts();
    await press("Save original");
    assert.equal(stop.signal.aborted, false);
    assert.equal(field.isConnected, true);
    assert.equal(field.value, "My **unsaved** words.");
    assert.equal(field.readOnly, false);
    assert.deepEqual(desk.texts(), before);
    if (live) assert.equal(live.text, "New opening.\n\n" + original.replace("A **wave", "One **wave"));
    assert.equal((errors[0] as Refusal)?.code, refused === "read-only source" ? "forbidden" : "changed");
  });
}

test("a shared embed must not turn a private note into an editable original", { tags: ["compose.edit-through"] }, async t => {
  const path = "Private/Source.md";
  const notes = { [path]: original, [target]: hostText.replace("Source#", "Private/Source#") };
  assert.equal(pagePrivacy({ kind: "solo" }, path), "private");
  assert.equal(pagePrivacy({ kind: "solo" }, target), "shared");
  const { desk, open, press, type, el } = await editing(t, "en", notes);
  const field = await open().catch((error: unknown) => {
    assert.ok(error instanceof Refusal);
    return null;
  });
  if (field) {
    type(field, "Changed from the shared note.");
    await press("Save original");
  }
  assert.deepEqual(desk.texts(), notes);
  assert.equal(el.querySelectorAll("textarea").length, 0);
});

test("after a rename, another note at the same path with the same text is not the original", { tags: ["compose.edit-through"] }, async t => {
  const { desk, open, press, type, stop } = await editing(t);
  const first = await registered(desk, old);
  const field = await open();
  type(field, "Only for the first note.");
  await desk.move(old, "Archive/Source.md");
  desk.pages.files.set(old, original);
  await desk.fileChanged(old, "created");
  const second = await registered(desk, old);
  assert.notEqual(first.file, second.file);
  const before = desk.texts();
  await press("Save original");
  assert.deepEqual(desk.texts(), before);
  assert.equal(stop.signal.aborted, false);
  assert.equal(field.value, "Only for the first note.");
});

test("a missing source after typing leaves the draft editable and a retry uses the same version", { tags: ["compose.edit-through"] }, async t => {
  const { desk, open, press, type, stop } = await editing(t, "zh");
  const field = await open();
  type(field, "别丢这一句。");
  desk.pages.files.delete(old);
  await press("保存原文");
  assert.equal(stop.signal.aborted, false);
  assert.equal(field.value, "别丢这一句。");
  assert.equal(field.readOnly, false);
  assert.deepEqual(desk.texts(), { [target]: hostText });
  desk.pages.files.set(old, original.replace("A **wave**.", "Different."));
  const before = desk.texts();
  type(field, "再添一句。");
  await press("保存原文");
  assert.equal(field.value, "再添一句。");
  assert.equal(stop.signal.aborted, false);
  assert.deepEqual(desk.texts(), before);
});

test("a source block named twice cannot be opened for editing", { tags: ["compose.edit-through"] }, async t => {
  const { desk, open } = await editing(t);
  desk.pages.files.set(old, original + "\nAnother block. ^coast\n");
  const before = desk.texts();
  await assert.rejects(open(), { code: "unsure" });
  assert.deepEqual(desk.texts(), before);
});

test("saving an untouched original reports no conflict and leaves no edit to undo", { tags: ["compose.edit-through"] }, async t => {
  const { desk, el, open, press, errors } = await editing(t);
  await open();
  const save = [...el.querySelectorAll("button")].find(button => button.textContent?.trim().startsWith("Save original"));
  assert.ok(save);
  if (!save.disabled && save.getAttribute("aria-disabled") !== "true") await press("Save original");
  assert.deepEqual(errors.map(error => (error as Refusal).code), []);
  assert.equal((await desk.list()).works.length, 0);
  assert.deepEqual(desk.texts(), { [old]: original, [target]: hostText });
});

for (const changed of [old, target]) {
  test(`a second device changing ${changed} during save leaves the editor open`, { tags: ["compose.edit-through"] }, async t => {
    const { desk, open, press, type, stop } = await editing(t);
    const field = await open();
    type(field, "Not for another reader.");
    const remote = changed === old ? original.replace("A **wave**.", "Another wave.") : hostText.replace("Source#", "Other#");
    desk.pages.meanwhile = (moment, path) => {
      if (moment !== "decided" || path !== old) return;
      desk.pages.meanwhile = () => {};
      desk.pages.outside(changed, remote);
    };
    await press("Save original");
    assert.equal(desk.texts()[changed], remote);
    assert.equal(desk.texts()[old], changed === old ? remote : original);
    assert.equal(stop.signal.aborted, false);
    assert.equal(field.value, "Not for another reader.");
    assert.equal(field.readOnly, false);
  });
}

test("an unsaved same-length redirect in an open host invalidates the pending write", { tags: ["compose.edit-through"] }, async t => {
  const { desk, open, press, type, stop } = await editing(t, "en", { [old]: original, [target]: hostText, "Remote.md": original });
  const pane = desk.pages.open(target);
  const field = await open();
  type(field, "Keep this in the editor.");
  const at = hostText.indexOf("Source");
  desk.pages.meanwhile = (moment, path) => {
    if (moment !== "decided" || path !== old) return;
    desk.pages.meanwhile = () => {};
    pane.type({ from: at, to: at + "Source".length, insert: "Remote" });
  };
  await press("Save original");
  assert.equal(pane.text, hostText.replace("Source", "Remote"));
  assert.deepEqual(desk.texts(), { [old]: original, [target]: hostText, "Remote.md": original });
  assert.equal(stop.signal.aborted, false);
  assert.equal(field.value, "Keep this in the editor.");
  assert.equal(field.readOnly, false);
});

test("losing the source registration at the final file check preserves the draft", { tags: ["compose.edit-through"] }, async t => {
  const { desk, open, press, type, stop } = await editing(t);
  const source = await registered(desk, old);
  const field = await open();
  type(field, "Do not commit to a different identity.");
  desk.pages.meanwhile = (moment, path) => {
    if (moment !== "decided" || path !== old) return;
    desk.pages.meanwhile = () => {};
    source.hide();
  };
  await press("Save original");
  assert.equal(stop.signal.aborted, false);
  assert.equal(field.value, "Do not commit to a different identity.");
  assert.equal(field.readOnly, false);
  assert.deepEqual(desk.texts(), { [old]: original, [target]: hostText });
});

for (const keyed of [false, true]) {
  test(`a replacement ${keyed ? "with" : "without"} a new key cannot take a draft opened before registration`, { tags: ["compose.edit-through"] }, async t => {
    const { desk, open, press, type, stop } = await editing(t);
    const field = await open();
    type(field, "Still for the original.");
    await desk.move(old, "Archive/Source.md");
    desk.pages.files.set(old, original);
    await desk.fileChanged(old, "created");
    if (keyed) await registered(desk, old);
    const before = desk.texts();
    await press("Save original");
    assert.deepEqual(desk.texts(), before);
    assert.equal(stop.signal.aborted, false);
    assert.equal(field.value, "Still for the original.");
    assert.equal(field.readOnly, false);
  });
}
