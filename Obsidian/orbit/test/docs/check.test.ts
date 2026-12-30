import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import type { Feature, FeatureId, ModuleEntry, WordEntry } from "../../scripts/registry/types.ts";
import { buildPagesLineMap, checkPages, renderSheet, renderTables } from "../../scripts/docs/pages.ts";
import { checkGuide } from "../../scripts/docs/guide.ts";
import { checkEntries, MARK_END, MARK_START, renderEntrySection, syncEntries } from "../../scripts/docs/entries.ts";
import { generatePreviewHandout } from "../../scripts/docs/handout.ts";
import { collectInterfaceLabels, extractLabelsFromSource } from "../../scripts/docs/labels.ts";
import { boldSites, isChinese, pairOf, pairSites, pictureSites, proseDriftSites } from "../../scripts/docs/pairs.ts";
import { checkGuideValues, syncGuideValues } from "../../scripts/docs/values.ts";
import { loadGitBase, loadRepoDocsContext, runDocsCheck } from "../../scripts/docs.ts";
import type { LabelPair, PageEntry, PagesBook, SectionEntry } from "../../scripts/docs/types.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");

const mod = (id: string, shown = true): ModuleEntry => ({
  id, zh: id, en: id, duty: id, zhDuty: id, zone: "work", wave: "1", shown,
});
const feat = (id: FeatureId, more: Partial<Feature> = {}): Feature => ({
  id, en: "Name of " + id, zh: "名称", what: "Does it.", ...more,
});
const sec = (id: string, owns: readonly string[], more: Partial<SectionEntry> = {}): SectionEntry => ({
  id, en: "Section " + id, zh: "小节" + id, for: "everybody", from: [], owns, ...more,
});
const pg = (id: string, group: string, sections: readonly SectionEntry[], more: Partial<PageEntry> = {}): PageEntry => ({
  id, group, en: "Page " + id, zh: "页面" + id,
  question: { en: "How " + id + "?", zh: "怎样" + id + "？" },
  lines: 20, old: [], sections, ...more,
});

const TEAM_WORD: WordEntry = {
  id: "member", en: "Member", zh: "成员", not: ["Teammate"],
  means: "A member", zhMeans: "团队成员", module: "identity", shown: true, teamOnly: true,
};

function makeGoodPagesInput() {
  const book: PagesBook = {
    groups: [
      { id: "work", for: "everybody", en: "Work", zh: "工作" },
      { id: "team", for: "team", en: "Together", zh: "一起" },
      { id: "lead", for: "maintainer", en: "Look after it", zh: "照看" },
    ],
    top: {
      everybody: ["one", "two", "three"],
      team: ["one", "share", "two"],
      maintainer: ["care", "one", "share"],
    },
    pages: [
      pg("one", "work", [sec("a", ["task.make"]), sec("b", ["store.keep"], { see: ["two#a"] })], { old: ["tasks"] }),
      pg("two", "work", [sec("a", [], { from: ["flow"] })]),
      pg("three", "work", [sec("a", [])]),
      pg("share", "team", [sec("a", ["task.give", "task.make"], { for: "team" })], { adds: ["one"] }),
      pg("care", "lead", [sec("a", [], { for: "maintainer" })], { adds: ["share"] }),
    ],
    plain: [{ why: "It works by itself.", features: ["task.quiet"] }],
  };
  return {
    modules: [mod("task"), mod("flow"), mod("store", false)],
    lists: new Map<string, Feature[]>([
      ["task", [
        feat("task.make"),
        feat("task.quiet"),
        feat("task.give", { solo: "hidden" }),
        feat("task.rare", { level: "advanced" }),
        { ...feat("task.gone"), fate: "drop" } as Feature,
      ]],
      ["store", [feat("store.keep")]],
    ]),
    words: [TEAM_WORD],
    old: ["tasks"],
    loaded: new Set(["task"]),
    written: new Set(["one"]),
    book,
  };
}

function makeGuideFixture() {
  const book: PagesBook = {
    groups: [
      { id: "work", for: "everybody", en: "Work", zh: "工作" },
      { id: "team", for: "team", en: "Team", zh: "团队" },
      { id: "lead", for: "maintainer", en: "Care", zh: "维护" },
    ],
    top: {
      everybody: ["tasks", "other", "third"],
      team: ["share", "tasks", "other"],
      maintainer: ["care", "share", "tasks"],
    },
    pages: [
      {
        id: "tasks",
        group: "work",
        en: "Keep track of tasks",
        zh: "管理任务",
        question: { en: "How do I track tasks?", zh: "怎样管理任务？" },
        lines: 30,
        old: [],
        walked: "a9fef3178",
        sections: [
          { id: "write", en: "Write a task", zh: "写任务", for: "everybody", from: [], owns: ["task.make"] },
          { id: "more", en: "Change a task", zh: "改任务", for: "everybody", from: [], owns: ["task.edit"] },
        ],
      },
      pg("other", "work", [sec("a", [])]),
      pg("third", "work", [sec("a", [])]),
      pg("share", "team", [sec("a", [], { for: "team" })], { adds: ["tasks"] }),
      pg("care", "lead", [sec("a", [], { for: "maintainer" })], { adds: ["share"] }),
    ],
    plain: [],
  };
  const files: Record<string, string> = {
    "docs/guide/tasks.md": [
      "# Keep track of tasks",
      "",
      "English | [简体中文](tasks.zh-CN.md)",
      "",
      "Intro paragraph.",
      "",
      "## Write a task",
      "",
      "Press **Create** to save.",
      "",
      "See [Change a task](#change-a-task) or [other](other.md).",
      "",
      "## Change a task",
      "",
      "Press **Done** when finished.",
      "",
    ].join("\n"),
    "docs/guide/tasks.zh-CN.md": [
      "# 管理任务",
      "",
      "[English](tasks.md) | 简体中文",
      "",
      "开头说明。",
      "",
      "## 写任务",
      "",
      "点**新建**保存。",
      "",
      "见[改任务](#改任务)或[其他](other.zh-CN.md)。",
      "",
      "## 改任务",
      "",
      "做完后点**完成**。",
      "",
    ].join("\n"),
    "docs/guide/other.md": "# Page other\n\nEnglish | [简体中文](other.zh-CN.md)\n\n## Section a\n\nDone.\n",
    "docs/guide/other.zh-CN.md": "# 页面other\n\n[English](other.md) | 简体中文\n\n## 小节a\n\n完成。\n",
  };
  const labels: LabelPair[] = [
    { en: "Create", zh: "新建", module: "detail" },
    { en: "Done", zh: "完成", module: "task" },
    { en: "Export", zh: "导出", module: "export" },
  ];
  const needsByModule = new Map<string, readonly string[]>([["task", ["detail"]]]);
  return { book, files, labels, needsByModule, words: [TEAM_WORD] };
}

describe("docs/guide/pages.json rules (checkPages)", () => {
  it("passes a whole valid manifest and counts only main features of shown modules", () => {
    const res = checkPages(makeGoodPagesInput());
    assert.deepEqual(res.faults, []);
    assert.deepEqual(res.warnings, []);
    assert.deepEqual(res.counted, { owned: 2, plain: 1 });
  });

  const at = (all: ReturnType<typeof makeGoodPagesInput>, id: string) =>
    all.book.pages.find(p => p.id === id) as unknown as {
      id: string; en: string; zh: string; adds?: string[]; old: string[]; walked?: string;
      question: { en: string; zh: string };
      sections: { id: string; en: string; zh: string; for: string; from: string[]; owns: string[]; see?: string[] }[];
    };

  const planted: Record<string, [((all: ReturnType<typeof makeGoodPagesInput>) => void), RegExp]> = {
    "a main feature without an owner (loaded module)": [
      all => all.lists.get("task")!.push(feat("task.new")),
      /^task\.new: has no owner and isn't plain$/,
    ],
    "two owners for one reader": [
      all => at(all, "two").sections[0]!.owns.push("task.make"),
      /two#a: task\.make is owned by one#a already/,
    ],
    "a feature that is plain and owned": [
      all => (all.book.plain[0]!.features as string[]).push("task.make"),
      /task\.make: is plain, but one#a owns it/,
    ],
    "plain without a reason": [
      all => { (all.book.plain[0] as { why: string }).why = " "; },
      /a reason is missing/,
    ],
    "plain twice": [
      all => (all.book.plain[0]!.features as string[]).push("task.quiet"),
      /task\.quiet stands twice/,
    ],
    "a feature that doesn't exist": [
      all => at(all, "one").sections[0]!.owns.push("task.nope"),
      /one#a: no feature "task\.nope"/,
    ],
    "a dropped feature": [
      all => at(all, "one").sections[0]!.owns.push("task.gone"),
      /no feature "task\.gone"/,
    ],
    "a team feature on a page for everybody": [
      all => { at(all, "one").sections[0]!.owns.push("task.give"); at(all, "share").sections[0]!.owns.shift(); },
      /task\.give doesn't exist for somebody alone/,
    ],
    "a team feature that nobody owns": [
      all => { at(all, "share").sections[0]!.owns.shift(); },
      /^task\.give: has no owner/,
    ],
    "a team page owning a difference without adding to common page": [
      all => { at(all, "share").adds = ["two"]; },
      /share#a: adds to task\.make, but its page doesn't add to one/,
    ],
    "a team page that adds to nothing": [
      all => { delete at(all, "care").adds; },
      /care: to which page/,
    ],
    "a word of the team in a heading": [
      all => { at(all, "one").sections[0]!.en = "Ask a member"; },
      /one#a: "Member" belongs to a team/i,
    ],
    "a word that isn't ours": [
      all => { at(all, "share").en = "Ask a teammate"; },
      /share: "Teammate" is not our word/i,
    ],
    "a link that leads somebody alone to the team": [
      all => { at(all, "one").sections[1]!.see = ["share#a"]; },
      /one#b: leads somebody to share#a/,
    ],
    "a dead see link": [
      all => { at(all, "one").sections[1]!.see = ["two#z"]; },
      /links to "two#z"/,
    ],
    "a missing language": [
      all => { at(all, "one").question.zh = ""; },
      /one, question: a language is missing/,
    ],
    "English in place of Chinese": [
      all => { at(all, "one").zh = "Page"; },
      /one: the Chinese text holds no Chinese/,
    ],
    "two sections with one heading": [
      all => { at(all, "one").sections[1]!.en = "Section a"; },
      /two sections have one heading/,
    ],
    "a section for somebody else than its page": [
      all => { at(all, "one").sections[0]!.for = "team"; },
      /one#a: is for team, but its page is for everybody/,
    ],
    "a page ID that stands twice": [
      all => { at(all, "two").id = "one"; },
      /one: the ID .* stands twice/,
    ],
    "an unknown module": [
      all => { at(all, "two").sections[0]!.from = ["flaw"]; },
      /no module "flaw"/,
    ],
    "a shown module that no section waits for": [
      all => { all.modules.push(mod("memory")); },
      /memory: no section is waiting/,
    ],
    "an old page that nobody takes over": [
      all => { at(all, "one").old = []; },
      /tasks: no page takes this old page over/,
    ],
    "a top page not for this reader": [
      all => { (all.book.top.everybody as string[])[0] = "share"; },
      /share is no page for everybody/,
    ],
    "an unwritten page with a walked commit": [
      all => { at(all, "two").walked = "a9fef3178"; },
      /two: has a walked commit, but the page is not written yet/,
    ],
  };

  for (const [name, [plant, expected]] of Object.entries(planted)) {
    it("refuses " + name, () => {
      const all = makeGoodPagesInput();
      plant(all);
      const messages = checkPages(all).faults.map(f => f.message);
      assert.ok(messages.some(m => expected.test(m)), JSON.stringify(messages));
    });
  }

  it("prints unowned features of unloaded modules as warnings, and refuses them with --release", () => {
    const all = makeGoodPagesInput();
    all.lists.set("flow", [feat("flow.rule")]);
    const normal = checkPages(all);
    assert.deepEqual(normal.faults, []);
    assert.ok(normal.warnings.some(w => /flow\.rule: has no owner/.test(w.message)));

    const rel = checkPages({ ...all, release: true });
    assert.ok(rel.faults.some(f => /flow\.rule: has no owner/.test(f.message)));
  });

  it("renders writer sheets, tables, and locates JSON line numbers", () => {
    const all = makeGoodPagesInput();
    all.lists.get("task")![0] = feat("task.make", { solo: "changed: only my agents" });
    const { features } = checkPages(all);
    const s = renderSheet(all.book.pages[0]!, all.book, { features, loaded: all.loaded, open: new Set(["store.keep"]) });
    assert.match(s, /Alone: only my agents\./);
    assert.match(s, /store\.keep .*NOT DECLARED IN THE PACKAGE/);
    assert.match(renderTables(all.book, all.loaded).get("everybody")!, /\| `two` .*\*Section a\*/);
    const jsonText = JSON.stringify(all.book, null, 2);
    const lineOf = buildPagesLineMap(jsonText);
    assert.ok(lineOf("one#a") > lineOf("one"));
  });
});

describe("guide page checks (rules 1 to 5 and section 5)", () => {
  it("accepts a clean bilingual guide page (including CRLF Windows line endings)", () => {
    const fx = makeGuideFixture();
    const crlfFiles = Object.fromEntries(
      Object.entries(fx.files).map(([k, v]) => [k, v.replaceAll("\n", "\r\n")]),
    );
    const res = checkGuide({
      rootDir: repoRoot,
      book: fx.book,
      guideFiles: Object.keys(crlfFiles),
      readFile: f => crlfFiles[f]!,
      exists: f => f in crlfFiles,
      words: fx.words,
      labels: fx.labels,
      needsByModule: fx.needsByModule,
    });
    assert.deepEqual(res.faults, []);
  });

  it("refuses a missing partner file", () => {
    const fx = makeGuideFixture();
    delete fx.files["docs/guide/other.zh-CN.md"];
    const res = checkGuide({
      rootDir: repoRoot,
      book: fx.book,
      guideFiles: Object.keys(fx.files),
      readFile: f => fx.files[f]!,
      exists: f => f in fx.files,
      words: fx.words,
      labels: fx.labels,
      needsByModule: fx.needsByModule,
    });
    assert.ok(res.faults.some(f => /missing docs\/guide\/other\.zh-CN\.md/.test(f.message)));
  });

  it("refuses dead links to missing files, unwritten pages, and missing headings", () => {
    const fx = makeGuideFixture();
    fx.files["docs/guide/tasks.md"] = fx.files["docs/guide/tasks.md"]!
      .replace("[Change a task](#change-a-task)", "[Missing](#not-a-heading)")
      .replace("[other](other.md)", "[unwritten](third.md)");
    const res = checkGuide({
      rootDir: repoRoot,
      book: fx.book,
      guideFiles: Object.keys(fx.files),
      readFile: f => fx.files[f]!,
      exists: f => f in fx.files,
      words: fx.words,
      labels: fx.labels,
      needsByModule: fx.needsByModule,
    });
    assert.ok(res.faults.some(f => /dead heading anchor "#not-a-heading"/.test(f.message)));
    assert.ok(res.faults.some(f => /dead link "third\.md"/.test(f.message) && /not written yet/.test(f.fix)));
  });

  it("refuses a heading not in pages.json and a feature ID HTML comment", () => {
    const fx = makeGuideFixture();
    fx.files["docs/guide/tasks.md"] = fx.files["docs/guide/tasks.md"]!
      .replace("## Change a task", "## Invented heading\n\n<!-- task.edit -->");
    fx.files["docs/guide/tasks.zh-CN.md"] = fx.files["docs/guide/tasks.zh-CN.md"]!
      .replace("## 改任务", "## 编造标题\n\n<!-- task.edit -->");
    const res = checkGuide({
      rootDir: repoRoot,
      book: fx.book,
      guideFiles: Object.keys(fx.files),
      readFile: f => fx.files[f]!,
      exists: f => f in fx.files,
      words: fx.words,
      labels: fx.labels,
      needsByModule: fx.needsByModule,
    });
    assert.ok(res.faults.some(f => /not in docs\/guide\/pages\.json/.test(f.message)));
    assert.ok(res.faults.some(f => /HTML comment found/.test(f.message)));
  });

  it("refuses a team word or a link to a team page in a page for everybody", () => {
    const fx = makeGuideFixture();
    fx.files["docs/guide/tasks.md"] = fx.files["docs/guide/tasks.md"]!
      .replace("Intro paragraph.", "Ask a member, or see [share](share.md).");
    fx.files["docs/guide/tasks.zh-CN.md"] = fx.files["docs/guide/tasks.zh-CN.md"]!
      .replace("开头说明。", "问一位成员，或见[共享](share.zh-CN.md)。");
    fx.files["docs/guide/share.md"] = "# Page share\n\nEnglish | [简体中文](share.zh-CN.md)\n\n## Section a\n\nTeam.\n";
    fx.files["docs/guide/share.zh-CN.md"] = "# 页面share\n\n[English](share.md) | 简体中文\n\n## 小节a\n\n团队。\n";
    const res = checkGuide({
      rootDir: repoRoot,
      book: fx.book,
      guideFiles: Object.keys(fx.files),
      readFile: f => fx.files[f]!,
      exists: f => f in fx.files,
      words: fx.words,
      labels: fx.labels,
      needsByModule: fx.needsByModule,
    });
    assert.ok(res.faults.some(f => /team-only word/.test(f.message)));
    assert.ok(res.faults.some(f => /solo page links to team page/.test(f.message)));
  });

  it("refuses a bold name that is not in the interface or belongs to an unowned module", () => {
    const fx = makeGuideFixture();
    fx.files["docs/guide/tasks.md"] = fx.files["docs/guide/tasks.md"]!
      .replace("**Create**", "**Ghost button**")
      .replace("**Done**", "**Export**");
    fx.files["docs/guide/tasks.zh-CN.md"] = fx.files["docs/guide/tasks.zh-CN.md"]!
      .replace("**新建**", "**幽灵按钮**")
      .replace("**完成**", "**导出**");
    const res = checkGuide({
      rootDir: repoRoot,
      book: fx.book,
      guideFiles: Object.keys(fx.files),
      readFile: f => fx.files[f]!,
      exists: f => f in fx.files,
      words: fx.words,
      labels: fx.labels,
      needsByModule: fx.needsByModule,
    });
    assert.ok(res.faults.some(f => /bold label "Ghost button" has no matching interface label/.test(f.message)));
    assert.ok(res.faults.some(f => /bold label "Export" belongs to module export/.test(f.message)));
  });

  it("knows the module of a contract that is one of several", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbit-docs-labels-"));
    try {
      for (const folder of ["contracts", "modules/system", "modules/obsidian-sync"]) mkdirSync(join(dir, folder), { recursive: true });
      writeFileSync(join(dir, "contracts", "system-guide.ts"), `export const way = { zh: "看看第一步怎么走", en: "Take the first steps" };`);
      writeFileSync(join(dir, "contracts", "obsidian-sync.ts"), `export const part = { zh: "同步设置", en: "Sync settings" };`);
      writeFileSync(join(dir, "contracts", "files.ts"), `export const own = { zh: "文件", en: "Files" };`);
      assert.deepEqual(new Map(collectInterfaceLabels(dir).labels.map(({ en, module }) => [en, module])), new Map([["Take the first steps", "system"], ["Sync settings", "obsidian-sync"], ["Files", "files"]]));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("pairs split locale dictionaries by key, never by position or across objects", () => {
    const labels = extractLabelsFromSource(
      `const WORDS = {
        zh: { fullView: "全尺寸查看", copyImage: "复制图片", extra: "其他" },
        en: { copyImage: "Copy image", fullView: "Full size" },
      };
      const MORE = { en: { extra: "Other", open: "Open" }, zh: { open: "打开" } };`,
      "ui",
    );
    assert.deepEqual(labels, [
      { zh: "全尺寸查看", en: "Full size", module: "ui" },
      { zh: "复制图片", en: "Copy image", module: "ui" },
      { zh: "打开", en: "Open", module: "ui" },
    ]);
  });

  it("extracts ZH_CATALOG, tuple, and object bilingual labels", () => {
    const extracted = extractLabelsFromSource(
      `const a = { zh: "新建", en: "Create" }; const b = { en: "Open", zh: "打开" }; const c = ["导出", "Export"]; const d = { "Save now": "立即保存" }; const e = said("手动排序", "Manual order");`,
      "export",
    );
    assert.ok(extracted.some(l => l.en === "Create" && l.zh === "新建" && l.module === "export"));
    assert.ok(extracted.some(l => l.en === "Open" && l.zh === "打开"));
    assert.ok(extracted.some(l => l.en === "Manual order" && l.zh === "手动排序"));
    assert.ok(extracted.some(l => l.en === "Export" && l.zh === "导出"));
    assert.ok(extracted.some(l => l.en === "Save now" && l.zh === "立即保存"));
  });

  it("attributes split sub-contract labels to their owning module without loosening shared contracts", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbit-docs-labels-"));
    try {
      mkdirSync(join(dir, "contracts"), { recursive: true });
      writeFileSync(
        join(dir, "contracts", "forge.ts"),
        `import { publishAs } from "./forge-publish.ts";\nimport { netErr } from "./services.ts";\nexport const forgeModule = contract({ id: "forge", needs: [] });\nvoid publishAs; void netErr;\n`,
      );
      writeFileSync(
        join(dir, "contracts", "forge-publish.ts"),
        `export const publishAs = { pull: { zh: "拉取请求", en: "Pull request" }, issue: { zh: "议题", en: "Issue" } };\nexport const checkNote = operation({ id: "forge.check-note", feature: "forge.publish-pr" });\n`,
      );
      writeFileSync(
        join(dir, "contracts", "task.ts"),
        `import { repeat } from "./repeat.ts";\nimport { netErr } from "./services.ts";\nexport const taskModule = contract({ id: "task", needs: [] });\nvoid repeat; void netErr;\n`,
      );
      writeFileSync(
        join(dir, "contracts", "repeat.ts"),
        `export const repeat = { zh: "每周重复", en: "Repeat weekly" };\n`,
      );
      writeFileSync(
        join(dir, "contracts", "services.ts"),
        `export const netErr = { zh: "网络不可用", en: "Network unavailable" };\n`,
      );
      const { labels, needsByModule } = collectInterfaceLabels(dir);
      assert.ok(labels.some(l => l.en === "Pull request" && l.zh === "拉取请求" && l.module === "forge"));
      assert.ok(labels.some(l => l.en === "Issue" && l.zh === "议题" && l.module === "forge"));
      assert.ok(labels.some(l => l.en === "Repeat weekly" && l.zh === "每周重复" && l.module === "task"));
      assert.ok(labels.some(l => l.en === "Network unavailable" && l.zh === "网络不可用" && l.module === "services"));
      assert.ok(!labels.some(l => l.module === "forge-publish"));
      assert.ok(!labels.some(l => l.module === "repeat"));

      const book: PagesBook = {
        groups: [{ id: "work", for: "everybody", en: "Work", zh: "工作" }],
        top: { everybody: ["publish", "tasks"], team: [], maintainer: [] },
        pages: [
          pg("publish", "work", [sec("a", ["forge.publish-pr"], { from: ["forge"] })]),
          pg("tasks", "work", [sec("a", ["task.make"], { from: ["task"] })]),
        ],
        plain: [],
      };
      const files: Record<string, string> = {
        "docs/guide/publish.md": "# Page publish\n\nEnglish | [简体中文](publish.zh-CN.md)\n\n## Section a\n\nChoose **Pull request** or **Issue**.\n",
        "docs/guide/publish.zh-CN.md": "# 页面publish\n\n[English](publish.md) | 简体中文\n\n## 小节a\n\n选择**拉取请求**或**议题**。\n",
        "docs/guide/tasks.md": "# Page tasks\n\nEnglish | [简体中文](tasks.zh-CN.md)\n\n## Section a\n\nChoose **Pull request**.\n",
        "docs/guide/tasks.zh-CN.md": "# 页面tasks\n\n[English](tasks.md) | 简体中文\n\n## 小节a\n\n选择**拉取请求**。\n",
      };
      const res = checkGuide({
        rootDir: repoRoot,
        book,
        guideFiles: Object.keys(files),
        readFile: f => files[f]!,
        exists: f => f in files,
        words: [],
        labels,
        needsByModule,
      });
      assert.ok(!res.faults.some(f => f.file.startsWith("docs/guide/publish")), JSON.stringify(res.faults));
      assert.ok(res.faults.some(f => f.file === "docs/guide/tasks.md" && /belongs to module forge/.test(f.message)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prints Rule 5 notices for desktop-only gestures without a touch alternative and unwalked pages", () => {
    const fx = makeGuideFixture();
    fx.files["docs/guide/tasks.md"] = fx.files["docs/guide/tasks.md"]!
      .replace("Press **Create** to save.", "Hover and right-click the card.");
    fx.files["docs/guide/tasks.zh-CN.md"] = fx.files["docs/guide/tasks.zh-CN.md"]!
      .replace("点**新建**保存。", "悬停并右键卡片。");
    const res = checkGuide({
      rootDir: repoRoot,
      book: fx.book,
      guideFiles: Object.keys(fx.files),
      readFile: f => fx.files[f]!,
      exists: f => f in fx.files,
      words: fx.words,
      labels: fx.labels,
      needsByModule: fx.needsByModule,
    });
    assert.deepEqual(res.faults, []);
    assert.ok(res.notices.some(n => /with no stated touch or second way/.test(n.message)));
    assert.ok(res.notices.some(n => n.file === "docs/guide/other.md" && /not walked yet/.test(n.message)));
  });

  it("refuses a paragraph changed in one language only against the PR base, unless Docs-one-language exempts it", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbit-docs-git-"));
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
      git("init", "-b", "main");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.invalid");
      mkdirSync(join(dir, "docs", "guide"), { recursive: true });
      const enBase = "# Keep track of tasks\n\nEnglish | [简体中文](tasks.zh-CN.md)\n\nOriginal sentence.\n";
      const zhBase = "# 管理任务\n\n[English](tasks.md) | 简体中文\n\n原来的句子。\n";
      writeFileSync(join(dir, "docs", "guide", "tasks.md"), enBase);
      writeFileSync(join(dir, "docs", "guide", "tasks.zh-CN.md"), zhBase);
      git("add", ".");
      git("commit", "-m", "docs(guide): base");
      git("checkout", "-b", "topic");

      const enChanged = enBase.replace("Original sentence.", "Updated English sentence.");
      writeFileSync(join(dir, "docs", "guide", "tasks.md"), enChanged);
      git("add", ".");
      git("commit", "-m", "docs(guide): edit English only");

      const message = join(dir, "message");
      writeFileSync(message, "docs(guide): unrelated history\n\n" + "unrelated changes\n".repeat(65_536));
      git("commit", "--allow-empty", "-F", message);
      const base = loadGitBase(dir);
      assert.ok(base);
      const baseEn = git("show", `${base.commit}:docs/guide/tasks.md`);
      const baseZh = git("show", `${base.commit}:docs/guide/tasks.zh-CN.md`);
      const curEn = readFileSync(join(dir, "docs", "guide", "tasks.md"), "utf8");
      const curZh = readFileSync(join(dir, "docs", "guide", "tasks.zh-CN.md"), "utf8");

      const drift = proseDriftSites("docs/guide/tasks.md", "docs/guide/tasks.zh-CN.md", baseEn, curEn, baseZh, curZh);
      assert.equal(drift.length, 1);
      assert.equal(drift[0]!.changedFile, "docs/guide/tasks.md");
      assert.equal(drift[0]!.changedLine, 5);

      assert.equal(base.exempt.size, 0);
      git("commit", "--allow-empty", "-m", "docs(guide): fix typo", "-m", "docs-one-language: tasks.md");
      const exempt = loadGitBase(dir)?.exempt;
      assert.ok(exempt);
      assert.deepEqual(
        proseDriftSites("docs/guide/tasks.md", "docs/guide/tasks.zh-CN.md", baseEn, curEn, baseZh, curZh, exempt),
        [],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("three entry pages, preview handout, and value markers", () => {
  it("refuses a stale README or team word in docs/README.md, and syncEntries repairs it", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbit-docs-entries-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      const fx = makeGuideFixture();
      const existing = new Set(["tasks"]);
      const stub = (title: string, link: string) =>
        `# ${title}\n\n${link}\n\n${MARK_START}\nstale\n${MARK_END}\n`;
      writeFileSync(join(dir, "docs", "README.md"), stub("Guide", "English | [简体中文](README.zh-CN.md)"));
      writeFileSync(join(dir, "docs", "README.zh-CN.md"), stub("指南", "[English](README.md) | 简体中文"));
      writeFileSync(join(dir, "docs", "team.md"), stub("Team", "English | [简体中文](team.zh-CN.md)"));
      writeFileSync(join(dir, "docs", "team.zh-CN.md"), stub("团队", "[English](team.md) | 简体中文"));
      writeFileSync(join(dir, "docs", "maintainers.md"), stub("Maintainers", "English | [简体中文](maintainers.zh-CN.md)"));
      writeFileSync(join(dir, "docs", "maintainers.zh-CN.md"), stub("维护者", "[English](maintainers.md) | 简体中文"));

      const stale = checkEntries(dir, fx.book, existing, fx.words);
      assert.ok(stale.some(f => f.file === "docs/README.md" && /stale/.test(f.message)));

      const updated = syncEntries(dir, fx.book, existing);
      assert.equal(updated.length, 6);
      assert.deepEqual(checkEntries(dir, fx.book, existing, fx.words), []);

      // Solo README lists only everybody pages that exist, never team or unwritten pages
      const soloGenerated = renderEntrySection(fx.book, existing, "everybody", "en");
      assert.match(soloGenerated, /guide\/tasks\.md/);
      assert.doesNotMatch(soloGenerated, /other\.md|share\.md|team/i);

      // Plant a team word into docs/README.md
      const soloPath = join(dir, "docs", "README.md");
      writeFileSync(soloPath, readFileSync(soloPath, "utf8") + "\nFor a member.\n");
      const zhSoloPath = join(dir, "docs", "README.zh-CN.md");
      writeFileSync(zhSoloPath, readFileSync(zhSoloPath, "utf8") + "\n给成员。\n");
      const teamFaults = checkEntries(dir, fx.book, existing, fx.words);
      assert.ok(teamFaults.some(f => f.file === "docs/README.md" && /belongs to a team/.test(f.message)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("generates a balanced preview handout from start.md and fails when a required section is missing", () => {
    const startEn = readFileSync(join(repoRoot, "docs", "guide", "start.md"), "utf8");
    const startZh = readFileSync(join(repoRoot, "docs", "guide", "start.zh-CN.md"), "utf8");
    const out = generatePreviewHandout({
      startEn,
      startZh,
      spec: {
        build: "test build 0.1.0-dev.24",
        warning: {
          en: "Preview build: keep notes in a disposable test vault.",
          zh: "测试包提醒：请仅在空测试仓库里试用。",
        },
        untried: [
          { en: "Windows and Linux installers have not been walked yet.", zh: "Windows 和 Linux 尚未完成实机走查。" },
        ],
      },
    });
    assert.match(out.en, /## Before you begin/);
    assert.match(out.en, /## Install Orbit/);
    assert.match(out.en, /## Update Orbit/);
    assert.match(out.en, /## Not yet tried on every platform/);
    assert.doesNotMatch(out.en, /## Five things to try/);
    assert.deepEqual(
      pairSites(["first-steps.md", "first-steps.zh-CN.md"], f => f === "first-steps.md" ? out.en : out.zh),
      [],
    );
    assert.deepEqual([...boldSites("first-steps.md", out.en), ...boldSites("first-steps.zh-CN.md", out.zh)], []);

    assert.throws(
      () => generatePreviewHandout({
        startEn: "# Start\n\n## Install Orbit\n",
        startZh,
        spec: { warning: { en: "w", zh: "警" }, untried: [{ en: "u", zh: "未" }] },
      }),
      /missing required section "## Before you begin"/,
    );
  });

  it("detects and repairs stale setting value markers", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbit-docs-vals-"));
    try {
      mkdirSync(join(dir, "docs", "guide"), { recursive: true });
      const rel = "docs/guide/sample.md";
      const defaults = new Map([["card.width", "420"]]);
      writeFileSync(join(dir, rel), "Width is <!-- value setting:card.width -->300<!-- end --> px.\n");
      const stale = checkGuideValues([rel], f => readFileSync(join(dir, f), "utf8"), defaults);
      assert.equal(stale.length, 1);
      assert.match(stale[0]!.message, /stale value for setting "card\.width"/);

      const updated = syncGuideValues(dir, [rel], defaults);
      assert.deepEqual(updated, [rel]);
      assert.deepEqual(checkGuideValues([rel], f => readFileSync(join(dir, f), "utf8"), defaults), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes cleanly on the repository checkout with tasks and the written guide pages", async () => {
    const res = await runDocsCheck(repoRoot, { checkGit: false });
    assert.deepEqual(res.faults, []);
    assert.ok(res.summary.written >= 6);
    assert.ok(res.summary.owned > 0);
  });

  it("compares Mermaid diagrams by nodes, edges and order and leaves shown texts out", () => {
    const en = [
      "# Page", "", "```mermaid", "sequenceDiagram", "    participant P as You", "    P->>P: Press Done", "    P-->>P: Task shows Done", "```", "",
      "```mermaid", "flowchart LR", '  A["Draft note"] --> B["Review"]', '  B --> C["Done"]', "```", "",
    ].join("\n");
    const zh = [
      "# 页面", "", "```mermaid", "sequenceDiagram", "    participant P as 你", "    P->>P: 点“完成”", "    P-->>P: 任务显示“已完成”", "```", "",
      "```mermaid", "flowchart LR", '  A["笔记草稿"] --> B["审阅"]', '  B --> C["完成"]', "```", "",
    ].join("\n");
    const sites = (left: string, right: string) => pairSites(["page.md", "page.zh-CN.md"], f => f.endsWith(".zh-CN.md") ? right : left);
    assert.deepEqual(sites(en, zh), []);
    assert.ok(sites(en, zh.replace('B --> C["完成"]', 'C --> B["完成"]')).some(site => site.key.startsWith("code:")));
    assert.ok(sites(en, zh.replace("participant P as 你", "participant Q as 你")).some(site => site.key.startsWith("code:")));
    assert.ok(sites(en, zh.replace('B --> C["完成"]', 'B --> D["完成"]\n  C --> D["完成"]')).some(site => site.key.startsWith("code:")));
    const plain = (text: string) => `# Page\n\n\`\`\`text\n${text}\n\`\`\`\n`;
    assert.ok(pairSites(["a.md", "a.zh-CN.md"], f => f.endsWith(".zh-CN.md") ? plain("中文") : plain("English")).some(site => site.key.startsWith("code:")));
  });

  it("uses the transparent gold Orbit wordmark O in both README rows and guides", () => {
    const assets = join(repoRoot, "docs/assets/readme");
    const orbit = "orbit-o.svg";
    const openingIcons = (file: string) => {
      const first = readFileSync(join(repoRoot, file), "utf8").split("</p>")[0]!;
      return [...first.matchAll(/(?:src|srcset)="[^"]*assets\/readme\/([^"]+)"/g)].map(match => match[1]);
    };
    for (const name of ["README.md", "README.zh-CN.md"]) {
      assert.deepEqual(openingIcons(name), [orbit, "alphaino-mark.svg", "obsidian-logo-gradient.svg"]);
      assert.deepEqual(openingIcons(join("docs", name)), [orbit]);
    }

    const svg = readFileSync(join(assets, orbit), "utf8");
    const path = svg.match(/<path [^>]+\/>/)?.[0];
    assert.ok(path);
    assert.equal(createHash("sha256").update(path).digest("hex"),
      "327346a2a6719366b8567589771d0e6cd8e6410974403fbe6196a9cccc1f92d5",
      "First path of Orbit Brand’s 2026-10-31 orbit-labs-wordmark-night.svg");
    assert.equal(svg.replace(path, "<path/>").trim().replace(/>\s+</g, "><"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="31.4 30.2 448 448"><defs>' +
      '<linearGradient id="o" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#f8f2e4"/><stop offset="0.55" stop-color="#e7ddc4"/>' +
      '<stop offset="1" stop-color="#d6c7a1"/></linearGradient></defs><path/></svg>',
      "Only the original champagne gradient may accompany the O on its transparent canvas");
  });

  it("paints a full opaque canvas behind every README diagram, including light fallbacks", () => {
    const assets = join(repoRoot, "docs/assets/readme");
    for (const name of readdirSync(assets).filter(file => /-(en|zh)-(light|dark)\.svg$/.test(file))) {
      const svg = readFileSync(join(assets, name), "utf8");
      const firstShape = svg.match(/<(?:rect|path|text|circle|g)\b[^>]*>/)?.[0];
      const paper = name.endsWith("-dark.svg") ? "#0d1117" : "#ffffff";
      assert.equal(firstShape, `<rect width="100%" height="100%" fill="${paper}"/>`, name);
    }
  });

  it("checks shown pictures exist, carry alt text and their other-language partner, and reports unused assets", () => {
    const pages: Record<string, string> = {
      "README.md": [
        "# Orbit",
        '<img src="docs/assets/readme/plate-overview-en.png" alt="Overview">',
        '<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/diagram-en-dark.svg"><img src="docs/assets/readme/diagram-en-light.svg" alt="Diagram"></picture>',
        "![A task](docs/guide/task-states.svg)",
        "![](docs/assets/readme/no-alt.png)",
        "![Gone](docs/assets/readme/missing-en.png)",
        "![Solo](docs/assets/readme/solo-en.png)",
        '<img src="https://img.shields.io/badge/version-0.1.0--dev.24-c4963a" alt="Version">',
        "`![Ignored](docs/assets/readme/code-only.png)`",
        "```md",
        '<img src="docs/assets/readme/code-only.png">',
        "```",
      ].join("\n"),
      "docs/wiki/README.md": [
        "# 总览",
        "![总览](../assets/readme/plate-overview-zh.png)",
        '<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/readme/diagram-zh-dark.svg"><img src="../assets/readme/diagram-zh-light.svg" alt="示意图"></picture>',
      ].join("\n"),
    };
    const assets = [
      "docs/assets/readme/plate-overview-en.png",
      "docs/assets/readme/plate-overview-zh.png",
      "docs/assets/readme/diagram-en-light.svg",
      "docs/assets/readme/diagram-en-dark.svg",
      "docs/assets/readme/diagram-zh-light.svg",
      "docs/assets/readme/diagram-zh-dark.svg",
      "docs/assets/readme/no-alt.png",
      "docs/assets/readme/solo-en.png",
      "docs/assets/readme/orphan.png",
      "docs/guide/task-states.svg",
    ];
    const found = pictureSites(Object.keys(pages), file => pages[file]!, assets, file => assets.includes(file));
    assert.deepEqual(found.map(site => site.key).sort(), [
      "missing alt text: docs/assets/readme/no-alt.png",
      "missing partner picture: docs/assets/readme/solo-zh.png",
      "missing picture: docs/assets/readme/missing-en.png",
      "unused picture",
    ]);
    assert.ok(found.some(site => site.key === "unused picture" && site.file === "docs/assets/readme/orphan.png"));
  });

  it("reads legacy page names from the archived dev.23 guides and pairs docs/wiki pages", async () => {
    const ctx = await loadRepoDocsContext(repoRoot);
    assert.ok(ctx.old.includes("tasks") && ctx.old.length >= 13);
    assert.equal(pairOf("docs/wiki/overview.md"), "docs/wiki/overview.zh-CN.md");
    assert.equal(isChinese("docs/wiki/overview.zh-CN.md"), true);
    assert.deepEqual(
      pairSites(["docs/wiki/overview.md", "docs/wiki/overview.zh-CN.md"], file => file.endsWith(".zh-CN.md") ? "# 概览\n" : "# Overview\n"),
      [],
    );
  });
});
