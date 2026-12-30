import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  checksum, listConflicts, readConflict, resolveFileConflict, type ConflictKey,
} from "../../../../src/contracts/conflict.ts";
import { showing } from "../../../../src/contracts/detail.ts";
import { syncChanged } from "../../../../src/contracts/sync.ts";
import { Refusal, type Context, type Of, type Screen, type Stay } from "../../../../src/kernel/index.ts";
import { card } from "../../../../src/modules/sync/conflict/card.ts";
import { alternatives } from "../../../../src/modules/sync/conflict/review.ts";
import { domHost } from "../../../ui/dom-host.ts";

const conflict = "conflict:meeting", path = "Notes/Plan.md";
const input = { conflict } as const;
type Comparison = Of<typeof readConflict.output>;
const by = { person: "Ada", device: "Phone", at: null };
const question = (key: ConflictKey = conflict): Comparison => readConflict.output.check({
  entry: { conflict: key, path, at: null, kind: "text", preview: "Meet Tuesday", round: "one", state: "open" },
  issue: { file: null, kind: "text", base: "Meet Monday", anchor: null,
    first: { by, words: "Meet Tuesday", copy: null, sum: "A" },
    second: { by: { ...by, person: "Bo", device: "Tablet" }, words: "Meet Wednesday", copy: null, sum: "B" },
  },
  allowed: ["first", "second", "both", "current"], current: "Meet Tuesday", picks: [], review: "shown", reason: null,
}, "");

async function stand(t: TestContext, scope: { path?: string; conflict?: ConflictKey } = input) {
  const dom = domHost(), win = dom.win, el = win.document.createElement("div");
  win.document.body.append(el);
  const end = new AbortController(), signal = end.signal, opened: string[] = [], actions: unknown[] = [];
  const model = {
    shown: [] as { item: ConflictKey; open: boolean }[], rows: [question()], read: Promise.resolve(), save: Promise.resolve(), failure: "", closed: 0, reads: 0, title: "",
  };
  const change = new Map<unknown, () => void>();
  const stay = {
    signal, me: "Ada", workspace: { kind: "team" },
    leaving: (done: () => void) => signal.addEventListener("abort", done),
    on: (event: unknown, hear: () => void) => { change.set(event, hear); return () => change.delete(event); },
    rights: () => () => {},
    async call(operation: unknown, data: { conflict: ConflictKey; offset?: number }) {
      if (operation === listConflicts) return { out: { entries: model.rows.map(row => row.entry), total: model.rows.length } };
      if (operation === readConflict) {
        model.reads++;
        const old = model.rows.find(row => row.entry.conflict === data.conflict);
        await model.read;
        if (!old) throw new Refusal("denied", "Unavailable");
        return { out: old };
      }
      assert.ok(operation === resolveFileConflict);
      actions.push(data);
      await model.save;
      if (model.failure) throw new Refusal(model.failure, "Changed since review");
      model.rows = model.rows.filter(row => row.entry.conflict !== data.conflict);
      return { out: { conflict: data.conflict, state: "chosen", changed: true } };
    },
  } as unknown as Stay;
  const screen: Screen = { signal, el, input: scope, host: dom.host,
    title: words => { model.title = words; }, close: () => { model.closed++; end.abort(); }, pressed: () => undefined };
  const ui = { here: dom.ground, notes: { show: async (name: string) => { opened.push(name); } }, open: async () => { opened.push("dialog"); } };
  const context = {
    signal, emit: (event: unknown, value: { item: ConflictKey; open: boolean }) => { assert.ok(event === showing); model.shown.push(value); },
    has: () => true, use: () => ({ ...ui, beside: async () => { opened.push("beside"); } }), defer: (stop: () => void) => signal.addEventListener("abort", stop) } as unknown as Context;
  const part = card(context);
  const settle = async () => {
    for (let i = 0; i < 4; i++) { await new Promise<void>(done => setImmediate(done)); dom.flushFrames(); }
    if (dom.errors.length) throw dom.errors[0];
  };
  const press = (label: string) => {
    const button = [...el.querySelectorAll("button")].find(item => item.getAttribute("aria-label") === label || item.textContent?.trim() === label);
    assert.ok(button, "Expected “" + label + "” in " + el.textContent?.slice(0, 450));
    button.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  };
  const draw = async () => {
    await part.gives["sync.conflicts-dialog"](screen, stay);
    await settle();
  };
  t.after(() => { end.abort(); dom.dispose(); });
  return { el, draw, model, actions, press, settle, opened, part, refresh: () => change.get(syncChanged)?.() };
}

const anonymous = { person: null, device: null, at: null };

for (const [name, first, second, inFile] of [
  ["the remote edit sorts before the local edit", "a,b\n1,3\n", "a,b\n1,4\n", "first"],
  ["only the second copy has a BOM", "hello\n", "\uFEFFhello\n", "second"],
  ["both copies have a BOM", "\uFEFFfirst\n", "\uFEFFsecond\n", "second"],
  ["only the first copy has CRLF line ends", "hello\r\n", "hello\n", "first"],
] as const) {
  test(`the file comes first without claiming authorship and the other button takes its exact bytes: ${name}`, { tags: ["sync.conflict-card"] }, async t => {
    const s = await stand(t), one = question(), encode = (words: string) => new TextEncoder().encode(words);
    const side = async (words: string) => ({ by: anonymous, words, sum: await checksum(encode(words)), copy: null });
    const issue = { ...one.issue, first: await side(first), second: await side(second) };
    const here = issue[inFile], other = inFile === "first" ? "second" : "first";
    const { current, options } = await alternatives(issue, { by: anonymous, bytes: encode(here.words), sum: here.sum }, new Map());
    s.model.rows = [{ ...one, issue, current, allowed: [...options.keys()] }];
    await s.draw();
    const halves = [...s.el.querySelectorAll(".orbit-pair-half")];
    assert.deepEqual(halves.map(half => [half.querySelector(".orbit-pair-head")?.textContent, half.querySelector("button")?.textContent]), [
      ["In the file now", "Keep what is in the file"], ["Other version", "Use the other version"],
    ]);
    for (const [index, version] of [here, issue[other]].entries()) {
      const lastLine = version.words.trim().split("\n").at(-1)!;
      assert.ok(halves[index]!.querySelector(".orbit-pair-body")!.textContent?.includes(lastLine), "the text stays with its button");
    }
    assert.deepEqual(options.get(inFile)?.bytes, encode(here.words));
    s.press("Use the other version");
    await s.settle();
    assert.deepEqual(s.actions, [{ conflict, review: "shown", take: other }]);
    assert.deepEqual(options.get(other)?.bytes, encode(issue[other].words));
  });
}

test("neither version is called current or mine when the file matches neither", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t), one = question();
  const issue = {
    ...one.issue, first: { ...one.issue.first, by: anonymous }, second: { ...one.issue.second, by: anonymous },
  };
  s.model.rows = [{ ...one, issue, current: "Edited again" }];
  await s.draw();
  assert.deepEqual([...s.el.querySelectorAll(".orbit-pair-half button")].map(button => button.textContent), ["Use this version", "Use this version"]);
  assert.doesNotMatch(s.el.textContent!, /In the file now|Use mine/);
});

test("equal copy contents remain visible alongside both file names", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t), one = question();
  s.model.rows = [{ ...one, issue: { ...one.issue,
    first: { ...one.issue.first, copy: { path: "A {copy}.md", sum: "A" }, words: "Shared text" },
    second: { ...one.issue.second, copy: { path: "B {copy}.md", sum: "B" }, words: "Shared text" },
  } }];
  await s.draw();
  assert.equal(s.el.textContent?.match(/Shared text/g)?.length, 2);
  assert.match(s.el.textContent!, /B \{copy\}\.md/);
});

test("a copy whose name has braces still shows the text differences and chooses the matching second device", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t), original = question();
  s.model.rows = [{ ...original, issue: { ...original.issue,
    first: { ...original.issue.first, copy: { path: "Plan {draft}.md", sum: "A" } },
    second: { ...original.issue.second, by: { ...by, device: "Tablet" }, copy: { path: "Plan {final}.md", sum: "B" } },
  } }];
  await s.draw();
  assert.match(s.el.textContent!, /Plan \{draft\}\.md/);
  assert.equal(s.el.querySelectorAll(".orbit-diff").length, 2);
  s.press("Use Tablet's version");
  await s.settle();
  assert.deepEqual(s.actions, [{ conflict, review: "shown", take: "second" }]);
});

test("one comparison offers whole alternatives, never a choice per hunk; repeated clicks cannot save twice", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t);
  const first = question(), middle = "\n" + "Same\n".repeat(20);
  s.model.rows = [{ ...first, issue: { ...first.issue,
    first: { ...first.issue.first, words: "Tuesday" + middle + "Noon" },
    second: { ...first.issue.second, words: "Wednesday" + middle + "Evening" },
  } }];
  await s.draw();
  assert.equal(s.el.querySelectorAll(".orbit-diff").length, 2);
  assert.equal(s.el.querySelectorAll(".orbit-diff button").length, 0);
  assert.ok(s.el.querySelector(".orbit-diff summary"));
  const hold = Promise.withResolvers<void>();
  s.model.save = hold.promise;
  s.press("Use Bo's version");
  s.press("Use my version");
  await s.settle();
  assert.deepEqual(s.actions, [{ conflict, review: "shown", take: "second" }]);
  hold.resolve();
  await s.settle();
  assert.equal(s.model.closed, 1);
});

test("two versions are equals: each stands under whose it is, with its own words and its own button, and none is filled or crossed out", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t);
  await s.draw();
  assert.equal(s.model.title, "Two versions of “Plan”");
  const read = [...s.el.querySelectorAll<HTMLElement>(".orbit-pair-half")].map(one => [
    one.querySelector(".orbit-pair-head")!.textContent, one.querySelector(".orbit-diff-text")!.textContent, [...one.querySelectorAll("mark")].map(mark => mark.textContent), [...one.querySelectorAll("button")].map(button => [button.textContent, button.dataset["tone"]]),
  ]);
  assert.deepEqual(read.map(([who]) => who).map(who => /Phone|Tablet/.exec(String(who))?.[0]), ["Phone", "Tablet"]);
  assert.deepEqual(read.map(one => one.slice(1)), [["Meet Tuesday", ["Tuesday"], [["Use my version", "quiet"]]], ["Meet Wednesday", ["Wednesday"], [["Use Bo's version", "quiet"]]]]);
  s.model.rows = [{ ...question(), issue: { ...question().issue, second: { ...question().issue.second, by: { ...by, device: "Tablet" } } } }];
  s.refresh(); await s.settle();
  s.press("Use Phone's version"); await s.settle();
  assert.deepEqual(s.actions, [{ conflict, review: "shown", take: "first" }]);
});

test("a stale answer reloads the reviewed versions and never repeats a choice by itself", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t);
  await s.draw();
  s.model.failure = "stale";
  s.model.rows = [{ ...question(), review: "fresh", allowed: ["current"], current: "Thursday" }];
  s.press("Keep both");
  await s.settle();
  assert.match(s.el.textContent!, /Changed since review|changed/i);
  assert.match(s.el.textContent!, /Thursday/);
  assert.equal(s.actions.length, 1);
  s.model.failure = "";
  s.press("Keep what is in the note now");
  await s.settle();
  assert.deepEqual(s.actions[1], { conflict, review: "fresh", take: "current" });
});

test("a slow read cannot replace a newer denial, and the denied card cannot be applied", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t);
  const hold = Promise.withResolvers<void>();
  s.model.read = hold.promise;
  await s.draw();
  assert.ok(s.el.querySelector(".orbit-loading-state"));
  s.model.read = Promise.resolve();
  s.model.rows = [{ ...question(), review: null, allowed: [], reason: { en: "No permission", zh: "没有权限" } }];
  s.refresh(); s.refresh(); s.refresh();
  await s.settle();
  hold.resolve();
  await s.settle();
  assert.equal(s.model.reads, 2);
  assert.match(s.el.textContent!, /No permission/);
  assert.doesNotMatch(s.el.textContent!, /Use my version/);
  s.press("Try again");
  await s.settle();
  assert.equal(s.model.reads, 3);
});

test("an empty inbox gives no choice; the list opens a single comparison and can return to it", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t, {});
  s.model.rows = [];
  await s.draw();
  assert.ok(s.el.querySelector(".orbit-empty-state"));
  s.model.rows = [question(), question("conflict:other")];
  s.refresh(); await s.settle();
  assert.ok(s.el.querySelector(".orbit-list"));
  assert.equal(s.model.reads, 0);
  assert.deepEqual(s.model.shown, []);
  const row = s.el.querySelector(".orbit-list [data-id]")!;
  row.dispatchEvent(new s.el.ownerDocument.defaultView!.MouseEvent("click", { bubbles: true }));
  await s.settle();
  assert.equal(s.model.reads, 1);
  assert.deepEqual(s.model.shown, [{ item: row.getAttribute("data-id"), open: true }]);
  s.press("All conflicts"); await s.settle();
  assert.deepEqual(s.model.shown.at(-1), { item: row.getAttribute("data-id"), open: false });
  assert.ok(s.el.querySelector(".orbit-list"));
});

test("open the note without resolving, and do not steal focus for an agent", { tags: ["sync.conflict-card"] }, async t => {
  const s = await stand(t);
  const reply = await s.part.operations.showConflicts(input, { by: { person: "Ada", agent: { id: "tool" } } } as Stay);
  assert.equal(reply.shown, "offered");
  assert.deepEqual(s.opened, []);
  await s.draw();
  s.press("Open note"); await s.settle();
  assert.deepEqual(s.opened, [path]);
  assert.equal(s.actions.length, 0);
});
