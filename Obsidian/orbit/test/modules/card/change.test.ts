import assert from "node:assert/strict";
import { test } from "node:test";
import { cardModule, namedLinks, updateCard } from "../../../src/contracts/card.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { change } from "../../../src/modules/card/change.ts";
import { DELTA, desk, deskWithRuns, registered } from "../docmodel/desk.ts";

const card = { of: cardModule, load: () => import("../../../src/modules/card/index.ts") };
const url = "https://example.org/read";
const link = '[Read](' + url + ' "card")';
const wide = '[Read|440](' + url + ' "card")';
const at = { path: DELTA, line: 2, url };
const open = (text: string) => desk({ [DELTA]: text }, true, [card]);

test("card.update keeps BOM, CRLF, a repeated address and an unsaved edit in one undo step", { tags: ["card.agent", "card.width"] }, async t => {
  const one = await open("\uFEFF" + link + "\r\n> " + link + "\r\n");
  t.after(() => one.close());
  const pane = one.pages.open(DELTA);
  pane.type({ from: pane.state.doc.length, to: pane.state.doc.length, insert: "pending" });
  const before = pane.steps, typed = pane.state.doc.toString();
  const result = await one.world.finish(one.orbit.me.call(updateCard, { ...at, width: 440 }));
  assert.deepEqual(result.out, { changed: true, line: 2, card: true, width: 440 });
  assert.equal(one.pages.files.get(DELTA), "\uFEFF" + link + "\r\n> " + wide + "\r\npending");
  assert.equal(pane.steps, before + 1);
  pane.undo();
  assert.equal(pane.state.doc.toString(), typed);
});

test("card.update relocates a unique link but refuses two alternatives or only fenced copies", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const one = await open("intro\nnew\n" + link);
  t.after(() => one.close());
  const call = () => one.world.finish(one.orbit.me.call(updateCard, { ...at, as: "link" }));
  assert.equal((await call()).out.line, 3);
  assert.equal(one.pages.files.get(DELTA), "intro\nnew\n[Read](" + url + ")");
  for (const tail of [link + "\n" + link, "~~~\n" + link + "\n~~~", "<!--\n" + link + "\n-->"]) {
    const text = "intro\nnew\n" + tail;
    one.pages.files.set(DELTA, text);
    await assert.rejects(call(), { code: "moved" });
    assert.equal(one.pages.files.get(DELTA), text);
  }
});

test("card.update recomputes against a pull before saving instead of overwriting a new title", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const x = "https://x.com/example/status/34";
  const xLink = wide.replace(url, x);
  const one = await open("one\n" + xLink);
  t.after(() => one.close());
  await one.world.finish(one.orbit.me.call(updateSettings, { for: "person", set: { [namedLinks.id]: true } }));
  const newer = "two\n" + xLink.replace('"card"', '"a title"');
  one.pages.meanwhile = moment => {
    if (moment !== "decided") return;
    one.pages.meanwhile = () => {};
    one.pages.outside(DELTA, newer);
  };
  await assert.rejects(one.world.finish(one.orbit.me.call(updateCard, { ...at, url: x, as: "link" })), { code: "titled" });
  assert.equal(one.pages.files.get(DELTA), newer);
  await one.world.finish(one.orbit.me.call(updateCard, { ...at, url: x, width: 520 }));
  assert.equal(one.pages.files.get(DELTA), newer.replace("440", "520"));
});

test("card.update asks for the exact menu and width inputs and needs the right to patch the note", { tags: ["card.menu", "card.respect-rules"] }, async t => {
  const { one, bounded, run } = await deskWithRuns({ [DELTA]: "intro\n" + link }, [card]);
  t.after(() => one.close());
  const editor = bounded("editor", ({ operation, input }) => operation !== updateCard || (input as { width?: number })?.width !== 440);
  assert.equal(change.may(editor.speaker, at, { as: "link" }).yes, true);
  assert.equal(change.may(editor.speaker, at, { width: 440 }).yes, false);
  const forbidden = run("blocked", [getBlocks, updateCard]);
  await assert.rejects(one.world.finish(forbidden.speaker.call(updateCard, { ...at, width: 440 })), { code: "not-allowed" });
  assert.equal(one.pages.files.get(DELTA), "intro\n" + link);
  const allowed = run("allowed", [getBlocks, updateCard, patchNote]);
  await one.world.finish(allowed.speaker.call(updateCard, { ...at, width: 440 }));
  assert.equal(one.pages.files.get(DELTA), "intro\n" + wide);
});

test("card.update keeps a web title, ignores examples and rejects unknown fields", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const titled = link.replace('"card"', "'Read the errata'");
  const text = "---\n" + link + "\n---\n\n" + titled + "\n\n$$\n" + link + "\n$$\n\n> ~~~\n> " + link + "\n> ~~~";
  const one = await open(text);
  t.after(() => one.close());
  const call = (line: number, as: "card" | "link" = "link") => one.world.finish(one.orbit.me.call(updateCard, { path: DELTA, line, as }));
  for (const n of [2, 8, 12]) await assert.rejects(call(n), { code: "no-link" });
  await assert.rejects(call(5, "card"), { code: "titled" });
  assert.equal((await call(5)).out.changed, false);
  await assert.rejects(one.world.finish(one.orbit.me.call(updateCard, { ...at, extra: true } as never)), { code: "invalid" });
  assert.equal(one.pages.files.get(DELTA), text);
});

test("a shared answer cannot use card.update to probe or edit a private note by path or key", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const path = "Private/Diary.md";
  const { one, bounded } = await deskWithRuns({ [path]: link }, [card]);
  t.after(() => one.close());
  const { file } = await registered(one, path);
  const { speaker } = bounded("writer", () => true, { at: "comment:shared" });
  for (const name of [path, file, "Absent.md"]) {
    await assert.rejects(one.world.finish(speaker.call(updateCard, { path: name, line: 1, url, as: "link" })), {
      code: "no-note", says: { en: "There is no such note.", zh: "没有这篇笔记。" },
    });
  }
  assert.equal(one.pages.files.get(path), link);
});

test("a right withdrawn after the first decision stops the pending write", { tags: ["card.respect-rules"] }, async t => {
  const { one, bounded } = await deskWithRuns({ [DELTA]: link }, [card]);
  t.after(() => one.close());
  let allowed = true;
  const { speaker } = bounded("editor", ({ operation }) => operation !== updateCard || allowed);
  one.pages.meanwhile = moment => { if (moment === "decided") allowed = false; };
  await assert.rejects(one.world.finish(speaker.call(updateCard, { ...at, line: 1, as: "link" })), { code: "not-allowed" });
  assert.equal(one.pages.files.get(DELTA), link);
});

test("two devices: a pull before saving cannot retarget a line-only switch to another address", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const first = await open("intro\n" + link), second = await open("intro\n" + link.replace(url, url + "/new"));
  t.after(() => first.close());
  t.after(() => second.close());
  await second.world.finish(second.orbit.me.call(updateCard, { path: DELTA, line: 2, width: 440 }));
  const pulled = second.pages.files.get(DELTA)!;
  first.pages.meanwhile = moment => {
    if (moment !== "decided") return;
    first.pages.meanwhile = () => {};
    first.pages.outside(DELTA, pulled);
  };
  await assert.rejects(first.world.finish(first.orbit.me.call(updateCard, { path: DELTA, line: 2, as: "other" })), { code: "moved" });
  assert.equal(first.pages.files.get(DELTA), pulled);
});

test("card.update keeps the same keyed toggle from switching twice or accepting another input", { tags: ["card.agent"] }, async t => {
  const one = await open("intro\n" + link);
  t.after(() => one.close());
  const call = (line: number) => one.world.finish(one.orbit.me.call(updateCard, { ...at, line, as: "other" }, { key: "one-click" }));
  await call(2);
  await call(2);
  assert.equal(one.pages.files.get(DELTA), "intro\n[Read](" + url + ")");
  await assert.rejects(call(1), { code: "reused" });
});
