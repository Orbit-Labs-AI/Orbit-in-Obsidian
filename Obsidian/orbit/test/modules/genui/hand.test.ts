import assert from "node:assert/strict";
import { test } from "node:test";
import { fromNote } from "../../../src/modules/export/note.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";

test("identical orbit blocks in Word use their own table and the path of the embedded note", { tags: ["component.frozen"] }, async () => {
  const section = (n: number) => `| Count |\n| --- |\n| ${n} |\n\n\`\`\`orbit\nnumbers: Birds\nshow: sum of Count\n\`\`\`\n`;
  const found: string[] = [];
  await fromNote(parse(section(2) + "\n" + section(17) + "\n![[Nested]]\n"), {
    path: "Root.md",
    note: () => ({ key: "Folder/Nested.md", tree: parse(section(3)) }),
    orbit: ({ file, at }) => {
      found.push(file + at);
      return [];
    },
  });
  assert.equal(found.length, 3);
  assert.match(found[0]!, /^Root\.md\/.+~1$/);
  assert.match(found[1]!, /^Root\.md\/.+~2$/);
  assert.match(found[2]!, /^Folder\/Nested\.md\/.+/);
});
