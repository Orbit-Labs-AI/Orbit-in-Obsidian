import { strict as assert } from "node:assert";
import { resolve as resolvePath } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import { buildWorkers } from "../../../scripts/build.ts";
import { readYaml } from "../../../src/shared/markdown/yaml.ts";
import { blockKinds } from "../../../src/shared/search/types.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";

test("the isolated index validates properties without shipping editor diagnostics", async () => {
  const root = resolvePath(import.meta.dirname, "../../..");
  const { metafile } = await buildWorkers(root, ["src/workers/index.ts"]);
  const inputs = metafile!.outputs["workers/index.js"]!.inputs;
  assert.ok(inputs["src/workers/index/note.ts"]!.bytesInOutput > 0);
  for (const file of ["yaml-errors", "yaml-read"]) {
    assert.equal(inputs[`src/shared/markdown/${file}.ts`]?.bytesInOutput ?? 0, 0, file);
  }
});

test("meaning and ranking leave sheet matching in the index worker", async () => {
  const { metafile } = await build({
    absWorkingDir: resolvePath(import.meta.dirname, "../../.."),
    entryPoints: ["src/modules/search/meaning.ts", "src/modules/search/rank.ts"],
    bundle: true, outdir: "out", write: false, metafile: true, platform: "browser", external: ["obsidian", "node:*"],
  });
  for (const { inputs } of Object.values(metafile.outputs)) {
    assert.equal(inputs["src/shared/search/words.ts"]?.bytesInOutput ?? 0, 0);
  }
});

test("index properties follow the editor's YAML validation, including alias and depth limits", () => {
  for (const body of [
    "a: &value [first, second]\nb: *value", "a: true\nb: false\nc: 0\nd: null", "a: {x: [1, false]}",
    "a: &loop [*loop]", "a: *unknown", "a: one\na: two", "a: \"unfinished", "a: !!set {value: null}",
    "a: &x value\nb: [" + Array(51).fill("*x").join(",") + "]", "a: " + "[".repeat(33) + "]".repeat(33),
    "? [one, two]\n: three", "- a\n- b", "# nothing", "a: !local value",
  ]) {
    const parsed = readYaml(body);
    const sheet = sheetOf("Index.md", `---\n${body}\n---\nBody`, () => null);
    assert.deepEqual(Object.keys(sheet.properties), parsed.ok ? parsed.keys : [], body);
  }
});

const resolve = (files: readonly string[]) => (link: string, from: string) => {
  const clean = link.split("#", 1)[0]!.toLowerCase();
  const folder = from.slice(0, from.lastIndexOf("/") + 1).toLowerCase();
  for (const candidate of [folder + clean, clean]) {
    const hit = files.find(file => {
      const low = file.toLowerCase();
      return low === candidate || low === candidate + ".md" || low.slice(low.lastIndexOf("/") + 1) === candidate || low.slice(low.lastIndexOf("/") + 1) === candidate + ".md";
    });
    if (hit) return hit;
  }
  return null;
};

test("sheetOf derives title and path for notes, attachments and empty paths", () => {
  const note = sheetOf("Harbor/North.md", "# Title\n", () => null);
  assert.equal(note.title, "North");
  assert.equal(note.path, "Harbor/North.md");

  const upper = sheetOf("Notes/Report.MD", "Body", () => null);
  assert.equal(upper.title, "Report");

  const pdf = sheetOf("Attachments/Survey 2025.pdf", "", () => null);
  assert.equal(pdf.title, "Survey 2025.pdf");
  assert.equal(pdf.path, "Attachments/Survey 2025.pdf");
  assert.equal(pdf.blocks.from.length, 0);

  const item = sheetOf("", "Task body", () => null);
  assert.equal(item.title, "");
  assert.equal(item.path, null);

  const crlf = sheetOf("Win/Note.md", "\uFEFF---\r\nalias: SingleAlias\r\ntags: \"alpha, #beta/sub\"\r\n---\r\nSee [Ref][r1]\r\n\r\n[r1]: Target.md\r\n", resolve(["Target.md"]));
  assert.deepEqual(crlf.aliases, ["SingleAlias"]);
  assert.deepEqual(crlf.tags.slice().sort(), ["alpha", "beta/sub"]);
  assert.deepEqual(crlf.links, ["Target.md"]);
});

test("sheetOf extracts frontmatter properties, aliases, inline and YAML tags, and skips code tags", () => {
  const text = [
    "---",
    "status: Open",
    "score: 12",
    "tags:",
    "  - water",
    "  - \"#coast/bay\"",
    "aliases: [Cape, 北方计划]",
    "empty:",
    "blank: \"\"",
    "none: []",
    "related: \"[[Atlas|Map]]\"",
    "---",
    "# Heading #in-heading",
    "",
    "Body #tide/low and `#in-code` and [[Target#sec|shown]] and [Ref](Other.md#top) and [Web](https://example.com).",
    "",
    "```ts",
    "#in-fence",
    "```",
    "",
    "| Col | Val |",
    "| --- | --- |",
    "| #in-cell | [[MissingNote]] |",
  ].join("\n");

  const sheet = sheetOf("Harbor/North.md", text, resolve(["Harbor/North.md", "Atlas.md", "Other.md"]));
  assert.deepEqual(sheet.aliases, ["Cape", "北方计划"]);
  assert.deepEqual(sheet.properties.status, ["Open"]);
  assert.deepEqual(sheet.properties.score, ["12"]);
  assert.equal(sheet.properties.empty, null);
  assert.deepEqual(sheet.properties.blank, [""]);
  assert.deepEqual(sheet.properties.none, []);
  assert.deepEqual(sheet.tags.slice().sort(), ["coast/bay", "in-cell", "in-heading", "tide/low", "water"]);
  assert.deepEqual(sheet.links.slice().sort(), ["Atlas.md", "MissingNote", "Other.md", "Target"]);
});

test("sheetOf handles malformed YAML and non-overlapping sorted blocks across tasks, tables, callouts and code", () => {
  const broken = "---\n: [unclosed\n---\n# Still parsed\n\n- [ ] Open item\n  - [x] Done subitem\n\n> [!note] Callout title\n> Inside callout\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```\ncode\n```\n";
  const sheet = sheetOf("Broken.md", broken, () => null);
  assert.deepEqual(sheet.properties, {});
  assert.deepEqual(sheet.aliases, []);
  const kinds = Array.from(sheet.blocks.kind, k => blockKinds[k]);
  assert.ok(kinds.includes("heading"));
  assert.ok(kinds.includes("todo"));
  assert.ok(kinds.includes("done"));
  assert.ok(kinds.includes("table"));
  assert.ok(kinds.includes("code"));
  for (let i = 1; i < sheet.blocks.from.length; i++) {
    assert.ok(sheet.blocks.from[i]! >= sheet.blocks.from[i - 1]!, "blocks must be sorted by from");
    assert.ok(sheet.blocks.from[i]! >= sheet.blocks.to[i - 1]!, "unit blocks must not overlap");
  }
});

test("sheetOf feeds readQuestion to match Obsidian search behavior on synthetic notes", { tags: ["search.operators"] }, () => {
  const rawNotes: readonly [string, string][] = [
    ["Harbor/North.md", "---\nstatus: Open\nscore: 12\ntags: [water, coast/bay]\naliases: [Cape]\nempty:\n---\n# Green point\n\nRiver red mud\nBlue shore #tide/low\n\n- [ ] Sample delta\n- [x] Sketch bridge\n\n## Spring\n\nThin ice [[Atlas]]\n"],
    ["Harbor/South.md", "---\nstatus: Closed\nscore: 7\naliases: []\nempty: \"\"\n---\n# Brown point\n\nriver Blue red\n\nMud banks\n\n- [x] sample delta\n- [ ] Sketch dock\n\n## Winter\n\nLow flow #tide\n"],
    ["Log.md", "# Green\n\nriver\n\n## Second\n\nred and blue\n`#tide`\n\n```\n#water\nriver codeword\n```\n\n- [ ] ship atlas\n"],
    ["Atlas.md", "---\nstatus: In progress\nscore: 17\nempty: []\n---\n# 北方\n\n红色河流\n蓝色海岸\nthe \"quoted\" text\n#海洋\n"],
    ["Plain.md", "# Lone heading\n\nstone\n"],
  ];
  const paths = rawNotes.map(([p]) => p);
  const sheets = rawNotes.map(([p, t]) => sheetOf(p, t, resolve(paths)));
  const linked = (path: string) => sheets.find(s => s.path === path)?.links ?? [];
  const check = (query: string, expected: string) => {
    const q = readQuestion(query, false);
    assert.equal(q.wrong, null, query);
    const got = sheets.filter(s => q.test(s, linked)).map(s => s.title[0]).sort().join("");
    assert.equal(got, expected, query);
  };

  check("river red", "LNS");
  check("Cape", "N");
  check("block:(river blue)", "NS");
  check("block:(river mud)", "N");
  check("section:(Green blue)", "N");
  check("section:(river Winter)", "");
  check("task-todo:Sample", "N");
  check("task-done:sample", "S");
  check("task:(bridge Sample)", "");
  check("tag:#tide", "NS");
  check("tag:#water", "N");
  check("tag:#coast", "N");
  check("tag:#海洋", "A");
  check("[empty:null]", "N");
  check('[empty:""]', "");
  check("[score:>10]", "AN");
  check("heading:Green", "LN");
  check("links:Atlas", "N");
  check('linked-from:"Harbor/North.md"', "A");
});
