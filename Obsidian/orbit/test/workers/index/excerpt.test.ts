import { strict as assert } from "node:assert";
import { test } from "node:test";
import { docmodelModule, getBlocks } from "../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { find, limits, type FindInput } from "../../../src/contracts/search.ts";
import { files, offer, pages } from "../../../src/kernel/index.ts";
import { hash } from "../../../src/shared/markdown/units.ts";
import type { FromIndex, NamedFile, ToIndex } from "../../../src/shared/search/types.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";
import { Device, World } from "../../kit/world/world.ts";
import { MemoryPages } from "../../modules/docmodel/pages.ts";
import { noVectors } from "../../kit/vectors.ts";

test("placesOf strips Markdown signs, keeps marks aligned, builds heading breadcrumbs and bounds length", { tags: ["search.excerpts"] }, () => {
  const text = [
    "# **Delta** Project",
    "",
    "## *Sediment* Layer",
    "",
    "See **core** samples in [[Atlas|the map]] and [report](https://example.com) with `core` and ==core==. ^kept",
    "",
    "| Hole | Core |",
    "| --- | --- |",
    "| 3 | **whole** core |",
  ].join("\n");
  const sheet = sheetOf("Projects/Delta.md", text, () => "Atlas.md");
  const fit = readQuestion("core", false).test(sheet, () => [])!;
  assert.ok(fit);
  const { version, places } = placesOf(sheet, fit, 5);
  assert.equal(version, hash(text, 10));
  assert.ok(places.length >= 2);

  const para = places[0]!;
  assert.equal(para.in, "text");
  assert.deepEqual(para.under, ["Delta Project", "Sediment Layer"]);
  assert.ok(!para.excerpt.includes("**") && !para.excerpt.includes("[[") && !para.excerpt.includes("^kept") && !para.excerpt.includes("=="));
  assert.equal(para.marks.length, 3);
  for (const mark of para.marks) {
    assert.equal(para.excerpt.slice(mark.from, mark.to).toLowerCase(), "core");
  }

  const row = places.find(p => p.in === "table")!;
  assert.ok(row && row.at);
  assert.ok(!row.excerpt.includes("|") && !row.excerpt.includes("**"));
  assert.equal(row.excerpt.slice(row.marks[0]!.from, row.marks[0]!.to).toLowerCase(), "core");
});

test("placesOf handles hidden wikilink targets, long blocks with surrogate pairs, heading under-stack and name matches", { tags: ["search.excerpts"] }, () => {
  const longPrefix = "🚆 ".repeat(150);
  const longSuffix = " 𠀀".repeat(150);
  const text = [
    "# Top",
    "",
    "## Middle",
    "",
    "### Leaf",
    "",
    "See [[Atlas|the map]] here.",
    "",
    longPrefix + "target word" + longSuffix,
  ].join("\n");
  const sheet = sheetOf("Long.md", text, () => "Atlas.md");

  const headingFit = readQuestion("heading:Middle", false).test(sheet, () => [])!;
  const headingRes = placesOf(sheet, headingFit, 3);
  assert.equal(headingRes.places[0]!.in, "heading");
  assert.deepEqual(headingRes.places[0]!.under, ["Top"]);

  const linkFit = readQuestion("Atlas", false).test(sheet, () => [])!;
  const linkRes = placesOf(sheet, linkFit, 3);
  assert.equal(linkRes.places[0]!.excerpt, "See the map here.");
  assert.equal(linkRes.places[0]!.excerpt.slice(linkRes.places[0]!.marks[0]!.from, linkRes.places[0]!.marks[0]!.to), "the map");

  const longFit = readQuestion('"target word"', false).test(sheet, () => [])!;
  const longRes = placesOf(sheet, longFit, 3);
  const p = longRes.places[0]!;
  assert.ok(p.excerpt.length <= limits.excerpt);
  assert.equal(p.excerpt.slice(p.marks[0]!.from, p.marks[0]!.to), "target word");
  assert.equal(p.excerpt.isWellFormed(), true);

  const twoWindowText = "alpha " + "filler ".repeat(120) + "alpha";
  const twoWindowSheet = sheetOf("Wide.md", twoWindowText, () => null);
  const twoWindowFit = readQuestion("alpha", false).test(twoWindowSheet, () => [])!;
  const twoWindowRes = placesOf(twoWindowSheet, twoWindowFit, 4);
  assert.equal(twoWindowRes.places.length, 2);
  assert.equal(twoWindowRes.places[0]!.excerpt.slice(twoWindowRes.places[0]!.marks[0]!.from, twoWindowRes.places[0]!.marks[0]!.to), "alpha");
  assert.equal(twoWindowRes.places[1]!.excerpt.slice(twoWindowRes.places[1]!.marks[0]!.from, twoWindowRes.places[1]!.marks[0]!.to), "alpha");

  const nameOnly = placesOf(sheet, { title: [{ from: 0, to: 4 }], text: [] }, 3);
  assert.equal(nameOnly.places.length, 1);
  assert.equal(nameOnly.places[0]!.in, "name");
  assert.equal(nameOnly.places[0]!.at, null);
  assert.equal(nameOnly.places[0]!.excerpt.slice(0, 4), "Long");

  assert.deepEqual(placesOf(sheet, { title: [], text: [] }, 3).places, []);
});

test("every find of a synthetic vault is read back by docmodel.get, including table rows, twins, CRLF/BOM and edits", { tags: ["search.excerpts"] }, async () => {
  const vaultFiles = new Map<string, string>([
    ["Projects/Delta.md", [
      "---",
      "status: Open",
      "aliases: [Cape]",
      "---",
      "# Delta",
      "",
      "The coast retreats each year.",
      "",
      "## Sediment",
      "",
      "The **core** is ready for review.",
      "",
      "| Hole | Core |",
      "| --- | --- |",
      "| 3 | whole core |",
      "",
      "- [ ] Collect core sample",
      "  - [x] Label nested core tube",
      "",
      "> [!note] Core notice",
      "> Quoted core detail.",
      "",
      "```txt",
      "core in fence",
      "```",
      "",
      "Repeated core line.",
      "",
      "Repeated core line.",
      "",
      "A line with a name and core. ^named",
      "",
      "[^1]: Footnote with core detail.",
    ].join("\n")],
    ["Windows/CRLF.md", "\uFEFF# Windows\r\n\r\nFirst CRLF core line.\r\n\r\nSecond CRLF core line.\r\n"],
  ]);

  const notes = new MemoryPages();
  for (const [path, text] of vaultFiles) notes.files.set(path, text);
  const info = (path: string) => ({ path, bytes: notes.files.get(path)!.length, changed: 100, folder: false });
  const modules = [
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  ];
  class Desk extends Device {
    override setup() {
      const base = super.setup();
      return {
        ...base,
        services: [
          ...(base.services ?? []),
          offer(files, {
            all: () => [...notes.files.keys()].map(info),
            get: path => notes.files.has(path) ? info(path) : undefined,
            read: async path => notes.files.get(path)!,
            bytes: async () => new Uint8Array(),
            write: async () => false,
            move: async () => false,
            trash: async () => {},
          }),
          offer(pages, notes),
        ],
      };
    }
  }

  const world = new World();
  const orbit = await new Desk(world, modules, "ada").open();
  const readBlock = (input: { file: string; at?: string; since?: string }) =>
    world.finish(orbit.as({ person: "ada", agent: { id: "alphaino" } }, "tool").call(getBlocks, input).then(({ out }) => out));

  const events: FromIndex[] = [];
  const post = createIndex({ store: noVectors(),
    readQuestion, sheetOf, placesOf, nameFit, scoreOf,
    now: () => world.now, later: (ms, fn) => world.later(ms, fn),
    send(event) {
      if (event.is === "found") find.output.check(event.answer, "search.find");
      events.push(event);
    },
  });
  post({ do: "hold", room: 1_000_000, ahead: false });
  const metas: NamedFile[] = [...vaultFiles.entries()].map(([path, text], i) => ({ path, changed: 100 + i, bytes: text.length, created: 50 }));
  post({ do: "files", files: metas, gone: [] });
  for (const meta of metas) post({ do: "text", ...meta, text: vaultFiles.get(meta.path)! });
  const input: FindInput = { words: "core", places: 20 };
  post({ do: "ask", ask: 1, input, today: "2026-12-29", set: null, limits });
  await world.run();

  const last = events.filter(e => e.is === "found").at(-1);
  assert.ok(last && last.is === "found" && last.last);
  assert.equal(last.answer.found.length, 2);

  let checkedPlaces = 0;
  for (const entry of last.answer.found) {
    assert.ok(entry.file && entry.version);
    for (const place of entry.places) {
      if (place.at === null) continue;
      checkedPlaces++;
      const res = await readBlock({ file: entry.file, at: place.at, since: entry.version });
      assert.ok(res.blocks.length >= 1, `expected block for ${entry.file} ${place.at}`);
      assert.match(res.blocks[0]!.text, /core/i, `block at ${place.at} must contain core`);
    }
  }
  assert.ok(checkedPlaces >= 11, `expected at least 11 places verified against docmodel.get, got ${checkedPlaces}`);

  const fmFit = readQuestion("content:Cape", false).test(sheetOf("Projects/Delta.md", vaultFiles.get("Projects/Delta.md")!, () => null), () => [])!;
  const fmPlaces = placesOf(sheetOf("Projects/Delta.md", vaultFiles.get("Projects/Delta.md")!, () => null), fmFit, 3);
  assert.ok(fmPlaces.places.length === 1 && fmPlaces.places[0]!.at);
  const fmRead = await readBlock({ file: "Projects/Delta.md", at: fmPlaces.places[0]!.at!, since: fmPlaces.version });
  assert.match(fmRead.blocks[0]!.text, /Cape/);

  const delta = last.answer.found.find(f => f.file === "Projects/Delta.md")!;
  const namedPlace = delta.places.find(p => p.excerpt.includes("A line with a name"))!;
  const readyPlace = delta.places.find(p => p.excerpt.includes("ready for review"))!;
  notes.files.set("Projects/Delta.md", vaultFiles.get("Projects/Delta.md")!.replace("The coast", "Inserted line.\n\nThe coast"));
  for (const place of [readyPlace, namedPlace]) {
    const outcome = await readBlock({ file: "Projects/Delta.md", at: place.at!, since: delta.version! })
      .then(({ blocks }) => blocks[0]!.text, (error: { code?: string }) => error.code ?? "error");
    assert.ok(["stale", "unsure", "gone"].includes(outcome) || /core/i.test(outcome), outcome);
  }
});
