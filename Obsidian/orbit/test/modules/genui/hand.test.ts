import assert from "node:assert/strict";
import { test } from "node:test";
import { fromNote } from "../../../src/modules/export/note.ts";
import { chartKind, contentsKind, numbersKind } from "../../../src/contracts/genui.ts";
import { chartCode } from "../../../src/modules/genui/chart.ts";
import { contentsCode } from "../../../src/modules/genui/contents.ts";
import { numbersCode } from "../../../src/modules/genui/numbers.ts";
import { revise } from "../../../src/modules/genui/edit.ts";
import { still } from "../../../src/shared/block/still.ts";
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
