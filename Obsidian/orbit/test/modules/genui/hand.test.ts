import assert from "node:assert/strict";
import { test } from "node:test";
import { fromNote } from "../../../src/modules/export/note.ts";
import { chartKind, contentsKind, numbersKind } from "../../../src/contracts/genui.ts";
import { chartCode } from "../../../src/modules/genui/chart.ts";
import { contentsCode } from "../../../src/modules/genui/contents.ts";
import { numbersCode } from "../../../src/modules/genui/numbers.ts";
import { revise } from "../../../src/modules/genui/edit.ts";
import { still } from "../../../src/shared/block/still.ts";
import { completion } from "../../../src/modules/genui/complete.ts";
import { limits } from "../../../src/shared/block/limits.ts";
import { examples } from "../../../src/modules/genui/insert.ts";
import { read, type Knows } from "../../../src/shared/block/read.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";

test("identical orbit blocks in Word use their own table and the path of the embedded note", { tags: ["component.frozen"] }, async () => {
  const section = (n: number) => `| Count |\n| --- |\n| ${n} |\n\n\`\`\`orbit\nnumbers: Birds\nshow: sum of Count\n\`\`\`\n`;
  const found: string[] = [];
  await fromNote(parse(section(2) + "\n" + section(17) + "\n![[Nested]]\n"), {
    path: "Root.md",
    note: (ref, from) => ref.target === "Nested"
      ? { key: "Folder/Nested.md", tree: parse(section(3) + "\n![[Next]]\n") }
      : { key: from.replace("Nested", "Next"), tree: parse(section(4)) },
    orbit: ({ file, at }) => {
      found.push(file + at);
      return [];
    },
  });
  assert.equal(found.length, 4);
  assert.match(found[0]!, /^Root\.md\/.+~1$/);
  assert.match(found[1]!, /^Root\.md\/.+~2$/);
  assert.match(found[2]!, /^Folder\/Nested\.md\/.+/);
  assert.match(found[3]!, /^Folder\/Next\.md\/.+/);
});

const knows: Knows = {
  kinds: [{ ...chartKind.data, ...chartCode }, { ...contentsKind.data, ...contentsCode }, { ...numbersKind.data, ...numbersCode }],
  workspace: "alone", act: () => null, acts: () => [],
};

function asking(fence: string, query: string) {
  return { fence, query, where: "orbit-fence" as const, note: "Private.md", sends: false, inside: [], signal: new AbortController().signal };
}

test("an orbit fence offers active kinds, unused keys and declared options across both languages", { tags: ["genui.complete"] }, async () => {
  let language: "en" | "zh" = "zh";
  const menu = completion(async () => knows, () => language);
  const offer = async (fence: string, query: string) => {
    const request = asking(fence, query);
    return (await menu.find(request)).map(item => {
      const row = { textContent: "", title: "" };
      menu.show(item, row as HTMLElement);
      return [row.textContent, menu.text(item, request)];
    });
  };
  assert.deepEqual(await offer("", "cha"), [["统计图", "chart: "]]);
  assert.deepEqual(await offer("统计图：本周\n", "画"), [["画成", "as: "]]);
  assert.deepEqual(await offer("chart: Birds\ntype: bars\n", "as"), []);
  language = "en";
  assert.deepEqual(await offer("chart: Birds\n", "  画成：柱"), [["Bars", "  画成：bars"]]);
  assert.deepEqual(await offer("chart: Birds\n", "type: tr"), [["Lines", "type: lines"]]);
  assert.deepEqual(await offer("contents: Index\n", "as: b"), []);
  assert.deepEqual(await offer("chart: Birds\n", "show: Private"), []);
  const teamChart = { ...knows.kinds[0]!, teamOnly: true as const };
  const solo = completion(async () => ({ ...knows, kinds: [teamChart] }), () => "zh");
  assert.deepEqual(await solo.find(asking("", "统")), []);
  assert.deepEqual(await solo.find(asking("chart: Birds\n", "as: b")), []);
});

test("completion ignores other surfaces, oversized fences and stale picks without exposing note text", { tags: ["genui.complete"] }, async () => {
  let loads = 0;
  const menu = completion(async () => { loads++; return knows; }, () => "en");
  const menuLife = new AbortController();
  const request = { ...asking("chart: Private title\n", "as: b"), signal: menuLife.signal };
  assert.deepEqual(await menu.find({ ...request, where: "note" }), []);
  assert.deepEqual(await menu.find(asking("", "x".repeat(limits.characters + 1))), []);
  assert.deepEqual(await menu.find(asking("\n".repeat(limits.lines), "cha")), []);
  assert.equal(loads, 0);
  const [item] = await menu.find(request);
  assert.ok(item);
  assert.doesNotMatch(JSON.stringify(item), /Private/);
  menuLife.abort();
  assert.equal(menu.text(item, request), "as: bars", "the editor closes the menu before inserting the live choice");
  assert.equal(menu.text(item, { ...request, query: "as: l" }), "as: l");
  assert.equal(menu.text(item, asking("numbers: Costs\n", request.query)), request.query);
  const stop = new AbortController();
  const stale = { ...request, signal: stop.signal };
  const pending = menu.find(stale);
  stop.abort();
  assert.deepEqual(await pending, []);
});

test("the slash menu uses active declarations and only shows the first working example", { tags: ["genui.insert"] }, () => {
  for (const lang of ["zh", "en"] as const) {
    assert.deepEqual(examples(knows, lang).map(row => row.kind.name), ["chart", "contents", "numbers"]);
    assert.equal(examples({ ...knows, kinds: knows.kinds.slice(1) }, lang, "统计图").length, 0);
    assert.match(examples(knows, lang, "numbers")[0]!.text, /show: rows/);
  }
});

test("the reader accepts the examples and quoted line values the skill teaches", { tags: ["genui.skill"] }, () => {
  for (const kind of knows.kinds) for (const lang of ["zh", "en"] as const) {
    for (const example of kind.examples) {
      const block = read(example[lang], knows);
      assert.deepEqual(block.findings, [], example[lang]);
    }
    for (const line of Object.values(kind.lines)) {
      for (const [, word] of line.takes.says[lang].matchAll(/\x60([^\x60]+)\x60/g)) {
        assert.ok("value" in line.takes.read(word!), word);
      }
    }
  }
});

test("edit a chart as bars, keeping unrelated lines and freezing the actual rows as Markdown", { tags: ["genui.edit", "component.to-text"] }, () => {
  const source = "chart: Birds\nshow: Count\nas: lines";
  const result = revise(source, knows, "At the beach", { as: "bars" });
  assert.equal(result.text, "chart: At the beach\nshow: Count\nas: bars");
  const block = read(result.text!, knows);
  const here = { language: "en", workspace: "alone", today: "2026-12-29", me: "ada", myAgents: [], note: "Note.md", archived: false, nameOf: String } as const;
  const table = { columns: ["Bird", "Count"], rows: [["Knot", "17"]] };
  const shown = chartCode.shows(block.values, { answer: null, table }, here, block.title);
  assert.ok(shown.parts.some(part => part.part === "chart" && part.as === "bars"));
  assert.match(still(shown, here), /\| Knot \| 17 \|/);
  assert.ok(revise(source, knows, "Birds", { as: "bogus" }).error);
});
