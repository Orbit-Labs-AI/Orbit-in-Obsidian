import { strict as assert } from "node:assert";
import { test } from "node:test";
import { find, limits, type FindInput } from "../../../src/contracts/search.ts";
import type { FromIndex, NamedFile } from "../../../src/shared/search/types.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";
import { World } from "../../kit/world/world.ts";
import { noVectors } from "../../kit/vectors.ts";

test("scoreOf orders name above heading above text above metadata-only", { tags: ["search.order"] }, () => {
  const byName = sheetOf("Sediment.md", "Unrelated body text.", () => null);
  const byHeading = sheetOf("Report.md", "# Sediment Core\n\nOther body.", () => null);
  const byText = sheetOf("Notes.md", "# Intro\n\n" + "sediment ".repeat(30), () => null);
  const byTag = sheetOf("Tagged.md", "---\ntags: [sediment]\n---\nOther.", () => null);

  const q = readQuestion("sediment", false);
  const sName = scoreOf(byName, q.test(byName, () => [])!);
  const sHeading = scoreOf(byHeading, q.test(byHeading, () => [])!);
  const sText = scoreOf(byText, q.test(byText, () => [])!);
  const sMeta = scoreOf(byTag, { title: [], text: [] });

  assert.ok(sName > sHeading, `name (${sName}) > heading (${sHeading})`);
  assert.ok(sHeading > sText, `heading (${sHeading}) > text (${sText})`);
  assert.ok(sText > sMeta, `text (${sText}) > meta (${sMeta})`);
});

test("scoreOf rewards exact title over prefix over substring, more distinct words, and closer matches", { tags: ["search.order"] }, () => {
  const exact = sheetOf("Delta.md", "", () => null);
  const prefix = sheetOf("Delta Plan.md", "", () => null);
  const sub = sheetOf("My Delta Plan.md", "", () => null);
  const qName = readQuestion("delta", false);
  assert.ok(scoreOf(exact, qName.test(exact, () => [])!) > scoreOf(prefix, qName.test(prefix, () => [])!));
  assert.ok(scoreOf(prefix, qName.test(prefix, () => [])!) > scoreOf(sub, qName.test(sub, () => [])!));

  const twoWords = sheetOf("Two.md", "river and red", () => null);
  const oneWordMany = sheetOf("One.md", "river ".repeat(20), () => null);
  const qOr = readQuestion("river OR red", false);
  assert.ok(scoreOf(twoWords, qOr.test(twoWords, () => [])!) > scoreOf(oneWordMany, qOr.test(oneWordMany, () => [])!));

  const close = sheetOf("Close.md", "river red shore", () => null);
  const far = sheetOf("Far.md", "river " + "filler ".repeat(120) + "\n\n" + "red shore", () => null);
  const qAnd = readQuestion("river red", false);
  assert.ok(scoreOf(close, qAnd.test(close, () => [])!) > scoreOf(far, qAnd.test(far, () => [])!));

  const tieA = sheetOf("A.md", "Alpha paragraph.\n\nUnique signal.", () => null);
  const tieB = sheetOf("B.md", "Unique signal.\n\nBeta paragraph.", () => null);
  const qTie = readQuestion("signal", false);
  assert.equal(scoreOf(tieA, qTie.test(tieA, () => [])!), scoreOf(tieB, qTie.test(tieB, () => [])!));
});

test("createIndex combines scoreOf with last changed and path ties deterministically across orders", { tags: ["search.order"] }, async () => {
  const entries: { meta: NamedFile; text: string }[] = [
    { meta: { path: "z/Same.md", changed: 200, created: 10, bytes: 10 }, text: "plain signal here" },
    { meta: { path: "a/Same.md", changed: 200, created: 30, bytes: 10 }, text: "plain signal here" },
    { meta: { path: "m/Newer.md", changed: 300, created: 20, bytes: 10 }, text: "plain signal here" },
    { meta: { path: "h/Heading.md", changed: 50, created: 40, bytes: 10 }, text: "# signal heading" },
    { meta: { path: "n/Signal.md", changed: 10, created: 5, bytes: 10 }, text: "body without word" },
  ];

  async function run(list: typeof entries, input: FindInput) {
    const world = new World();
    const events: FromIndex[] = [];
    const post = createIndex({ store: noVectors(),
      readQuestion, sheetOf, placesOf, nameFit, scoreOf,
      now: () => world.now, later: (ms, fn) => world.later(ms, fn),
      send(event) {
        if (event.is === "found") find.output.check(event.answer, "search.find");
        events.push(event);
      },
    });
    post({ do: "hold", room: 100_000, ahead: false });
    post({ do: "files", files: list.map(e => e.meta), gone: [] });
    for (const e of list) post({ do: "text", ...e.meta, text: e.text });
    post({ do: "ask", ask: 1, input, today: "2026-12-29", set: null, limits });
    await world.run();
    const last = events.filter(e => e.is === "found").at(-1)!;
    assert.ok(last.is === "found" && last.last);
    return last.answer.found.map(f => f.file);
  }

  const forward = await run(entries, { words: "signal" });
  const reversedInput = await run([...entries].reverse(), { words: "signal" });
  assert.deepEqual(forward, ["n/Signal.md", "h/Heading.md", "m/Newer.md", "a/Same.md", "z/Same.md"]);
  assert.deepEqual(reversedInput, forward);

  assert.deepEqual(await run(entries, { words: "signal", order: "fit", reverse: true }), [...forward].reverse());
  assert.deepEqual(await run(entries, { words: "signal", order: "changed" }), ["m/Newer.md", "a/Same.md", "z/Same.md", "h/Heading.md", "n/Signal.md"]);
  assert.deepEqual(await run(entries, { words: "signal", order: "created" }), ["h/Heading.md", "a/Same.md", "m/Newer.md", "z/Same.md", "n/Signal.md"]);
  assert.deepEqual(await run(entries, { words: "signal", order: "name" }), ["h/Heading.md", "m/Newer.md", "a/Same.md", "z/Same.md", "n/Signal.md"]);
});
