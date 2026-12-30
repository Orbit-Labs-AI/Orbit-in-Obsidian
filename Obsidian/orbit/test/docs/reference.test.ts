import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { boldSites, pairSites } from "../../scripts/docs/pairs.ts";
import { runDocsCheck } from "../../scripts/docs.ts";
import {
  checkDeclaredNames,
  checkReferenceStale,
  generateReference,
  syncReference,
} from "../../scripts/docs/reference.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");

function createFixtureRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "orbit-docs-ref-"));
  mkdirSync(join(dir, "Obsidian/orbit/src/contracts"), { recursive: true });
  mkdirSync(join(dir, "Obsidian/orbit/src/kernel/store"), { recursive: true });
  mkdirSync(join(dir, "Obsidian/orbit/src/modules/demo"), { recursive: true });
  mkdirSync(join(dir, "Obsidian/orbit/src/modules/ops"), { recursive: true });
  mkdirSync(join(dir, "Obsidian/orbit/registry/old"), { recursive: true });
  mkdirSync(join(dir, "Obsidian/orbit/scripts/settings"), { recursive: true });
  mkdirSync(join(dir, "docs/guide"), { recursive: true });
  mkdirSync(join(dir, "docs/wiki"), { recursive: true });

  writeFileSync(
    join(dir, "Obsidian/orbit/registry/modules.jsonl"),
    [
      JSON.stringify({
        id: "demo",
        zh: "示例",
        en: "Demo",
        duty: "Demonstrates tasks and settings.",
        zhDuty: "演示任务与设置。",
        zone: "work",
        wave: "1",
        needs: [],
        shown: true,
      }),
      JSON.stringify({
        id: "ops",
        zh: "操作",
        en: "Operations",
        duty: "Runs declared actions.",
        zhDuty: "执行声明的操作。",
        zone: "core",
        wave: "1",
        needs: [],
        shown: false,
      }),
      JSON.stringify({
        id: "config",
        zh: "设置",
        en: "Settings",
        duty: "Holds settings.",
        zhDuty: "管理设置。",
        zone: "ui",
        wave: "1",
        needs: [],
        shown: true,
      }),
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/registry/words.jsonl"),
    [
      JSON.stringify({
        id: "task",
        zh: "任务",
        en: "Task",
        means: "One piece of work to finish.",
        zhMeans: "一件需要完成的工作。",
        module: "demo",
        not: ["Todo item", "待办事项"],
        shown: true,
      }),
      JSON.stringify({
        id: "member",
        zh: "成员",
        en: "Member",
        means: "A person in a team space.",
        zhMeans: "团队空间里的人。",
        module: "demo",
        not: ["Teammate"],
        shown: true,
        teamOnly: true,
      }),
      JSON.stringify({
        id: "operation",
        zh: "操作",
        en: "Operation",
        means: "One declared action.",
        zhMeans: "一次声明好的动作。",
        module: "ops",
        not: [],
        shown: false,
      }),
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/registry/old/demo.jsonl"),
    JSON.stringify({ old: "work/demo.legacy-run", to: "demo.run" }) + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/kernel/store/schema.ts"),
    [
      'export type Reason = "invalid" | "missing" | "ask-first" | "off";',
      'export const privateRead = () => new Refusal("missing", { en: "The record is not here.", zh: "找不到这条记录。" });',
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/kernel/gate.ts"),
    [
      'const a = new Refusal("ask-first", "a personal confirmation is required");',
      'const b = new Refusal("plan-changed", { en: "The plan changed.", zh: "方案已变更。" });',
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/kernel/own.ts"),
    [
      "export const undo = {",
      '  kind: "operation", id: "ops.undo", feature: "ops.undo", does: "write", agent: "may", writes: [],',
      '  name: { en: "Undo", zh: "撤销" }, what: { en: "Undoes a change.", zh: "撤销一次修改。" },',
      '  input: { json: { type: "object", properties: { act: { type: "string", maxLength: 100 } }, required: ["act"] }, fields: { act: { json: { type: "string", maxLength: 100 } } } },',
      '  output: { json: { type: "null" } },',
      "};",
      "export const updateSettings = {",
      '  kind: "operation", id: "config.update", feature: "config.unified", does: "write", agent: "asks", writes: [],',
      '  name: { en: "Change settings", zh: "修改设置" }, what: { en: "Updates setting values.", zh: "更新设置值。" },',
      '  input: { json: { type: "object", properties: {}, required: [] }, fields: {} },',
      '  output: { json: { type: "null" } },',
      "};",
      "export const own = {",
      '  id: "orbit", fixed: true, words: { en: "Orbit", zh: "Orbit" },',
      "  operations: { undo, updateSettings },",
      "};",
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/contracts/demo.ts"),
    [
      "const runOp = {",
      '  kind: "operation", id: "demo.run", feature: "demo.run", does: "write", agent: "asks", shown: true, inNotes: true, writes: [],',
      '  name: { en: "Run demo", zh: "运行示例" },',
      '  what: { en: "Runs the demo with data imported from dev.12.", zh: "使用从旧版导入的数据运行示例。" },',
      '  when: { device: "computer" },',
      '  replaces: ["team/orbit-demo/operation/demo.old-run"],',
      "  input: {",
      '    json: { type: "object", properties: { title: { type: "string", maxLength: 80 }, dry: { type: "boolean" } }, required: ["title"] },',
      "    fields: {",
      '      title: { json: { type: "string", maxLength: 80 }, says: { en: "Title of the run", zh: "本次运行的标题" } },',
      '      dry: { json: { type: "boolean" }, optional: true },',
      "    },",
      "  },",
      "  output: {",
      '    json: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },',
      '    fields: { ok: { json: { type: "boolean" }, says: { en: "Whether it finished", zh: "是否已完成" } } },',
      "  },",
      '  refuses: { "demo-busy": { en: "Another run is active.", zh: "已有运行正在进行。" } },',
      '  example: { input: { title: "First" }, output: { ok: true } },',
      "};",
      "const autoRun = {",
      '  kind: "setting", id: "demo.auto-run", feature: "demo.plain-auto",',
      '  name: { en: "Run automatically", zh: "自动运行" },',
      '  what: { en: "Starts a run when a note opens.", zh: "打开笔记时自动开始运行。" },',
      '  type: { json: { type: "boolean" } }, normal: false, for: "device", level: "main",',
      '  replaces: [{ key: "team/orbit-demo/setting/autoRun" }],',
      "  says: {",
      '    on: { en: "This device {runs automatically} when a note opens.", zh: "打开笔记时，这台设备{自动运行}。" },',
      '    off: { en: "This device {waits for you} before running.", zh: "打开笔记时，这台设备{等你手动开始}。" },',
      "  },",
      "};",
      "export const demo = {",
      '  id: "demo", name: { en: "Demo", zh: "示例" },',
      '  what: { en: "Runs small demonstrations in a vault.", zh: "在仓库中运行小型演示。" },',
      "  operations: { runOp },",
      "  settings: [autoRun],",
      '  collections: [{ id: "demo.notes", feature: "demo.run", name: { en: "Notes", zh: "笔记" } }],',
      '  events: [{ id: "demo.created", feature: "demo.run", name: { en: "Created", zh: "已创建" } }],',
      "  gives: [",
      '    { kind: "command", id: "demo.run", feature: "demo.run", to: { id: "ways" }, replaces: ["team/orbit-demo/command/old-run"], data: { kind: "command", invokes: runOp, hotkey: "Mod+Shift+D" } },',
      "  ],",
      "  platforms: {",
      '    "demo.run": { mobile: { en: "Opens as a sheet on phones and tablets.", zh: "在手机和平板上以底部抽屉打开。" } },',
      "  },",
      '  skill: { en: "Call demo.run when asked to demonstrate.", zh: "被要求演示时调用 demo.run。" },',
      "};",
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/contracts/config.ts"),
    [
      "const open = {",
      '  kind: "operation", id: "config.open", feature: "config.unified", does: "read", agent: "may",',
      '  name: { en: "Open settings", zh: "打开设置" }, what: { en: "Opens Orbit settings.", zh: "打开 Orbit 设置。" },',
      '  input: { json: { type: "object", properties: {}, required: [] }, fields: {} },',
      '  output: { json: { type: "null" } },',
      "};",
      "export const config = {",
      '  id: "config", fixed: true, name: { en: "Settings", zh: "设置" },',
      '  what: { en: "One place for settings.", zh: "所有设置的统一入口。" },',
      "  operations: { open },",
      '  skill: { en: "Use config.open and config.update.", zh: "使用 config.open 和 config.update。" },',
      "};",
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/modules/index.ts"),
    [
      'import { config } from "../contracts/config.ts";',
      'import { demo } from "../contracts/demo.ts";',
      "export const modules = [{ of: config }, { of: demo }];",
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/modules/demo/features.ts"),
    [
      "export const features = [",
      '  { id: "demo.run", en: "Run a demo", zh: "运行演示", what: "Runs the demo.", platforms: { mobile: "another way: opens as a sheet" } },',
      '  { id: "demo.plain-auto", en: "Auto run", zh: "自动运行", what: "Runs automatically.", platforms: "all" },',
      '  { id: "demo.desktop-only", en: "Desktop tool", zh: "桌面工具", what: "Needs a desktop shell.", platforms: { phone: "no: phones cannot start external programs" } },',
      '  { id: "demo.tablet-panel", en: "Tablet panel", zh: "平板面板", what: "Opens over the list.", platforms: { tablet: "another way: below 768 px it opens over the list" }, platformsZh: { tablet: "宽度低于 768 px 时覆盖在列表上方打开" } },',
      '  { id: "demo.unsaid", en: "Unstated feature", zh: "未声明平台的特性", what: "Not yet audited." },',
      '  { id: "demo.plain-unbacked", en: "Quiet helper", zh: "静默辅助", what: "Builder text only.", platforms: "all" },',
      "];",
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/src/modules/ops/features.ts"),
    'export const features = [{ id: "ops.undo", en: "Undo", zh: "撤销", what: "Undoes a change.", platforms: "all" }];\n',
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/scripts/settings/register.jsonl"),
    JSON.stringify({
      id: "demo.delay",
      feature: "demo.run",
      for: "person",
      level: "advanced",
      type: { kind: "whole", min: 0, max: 60, unit: { en: "seconds", zh: "秒" } },
      normal: 5,
      name: { en: "Delay before run", zh: "运行前等待时间" },
      what: { en: "How long to wait before starting.", zh: "开始前等待多久。" },
      says: {
        none: { en: "Starts {at once}.", zh: "{立即}开始。" },
        some: { en: "Waits {<n|second|seconds>} before starting.", zh: "开始前等待 {<n> 秒}。" },
      },
      words: [{ en: "delay wait", zh: "延迟 等待" }],
      replaces: [{ edition: "team", plugin: "orbit-demo", key: "delaySec" }],
      fromOld: "Copied directly.",
      page: "general",
      group: "basics",
    }) + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/scripts/settings/commands.jsonl"),
    [
      JSON.stringify({
        id: "demo.run",
        name: { en: "Run demo", zh: "运行示例" },
        replaces: ["team/orbit-demo/command/old-run"],
      }),
      JSON.stringify({
        old: "team/orbit-demo/command/retired-cmd",
        fate: "dropped",
        says: { en: "Replaced by the toolbar button.", zh: "已由工具栏按钮替代。" },
      }),
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "Obsidian/orbit/scripts/settings/dropped.csv"),
    [
      "edition,plugin,key,reason,old_value_fate,source",
      "team,orbit-demo,legacyFlag,dead,Ignored.,Obsidian/orbit-demo/src/plugin.js:1",
    ].join("\n") + "\n",
  );

  writeFileSync(
    join(dir, "docs/guide/pages.json"),
    JSON.stringify({
      groups: [{ id: "work", for: "everybody", en: "Work", zh: "工作" }],
      top: { everybody: ["demo"], team: ["demo"], maintainer: ["demo"] },
      pages: [
        {
          id: "demo",
          group: "work",
          en: "Demo guide",
          zh: "示例指南",
          question: { en: "How do I run a demo?", zh: "怎样运行示例？" },
          lines: 20,
          old: [],
          sections: [
            { id: "run", en: "Run it", zh: "运行", for: "everybody", from: [], owns: ["demo.run"] },
          ],
        },
      ],
      plain: [
        { why: "Self-explanatory.", features: ["demo.plain-auto", "demo.plain-unbacked"] },
      ],
    }, null, 2) + "\n",
  );

  writeFileSync(
    join(dir, "docs/guide/demo.md"),
    "# Demo guide\n\nEnglish | [简体中文](demo.zh-CN.md)\n\nUse `demo.run` or see [Demo](demo.md).\n",
  );
  writeFileSync(
    join(dir, "docs/guide/demo.zh-CN.md"),
    "# 示例指南\n\n[English](demo.md) | 简体中文\n\n使用 `demo.run` 或查看[示例](demo.zh-CN.md)。\n",
  );
  writeFileSync(
    join(dir, "docs/wiki/demo.md"),
    "# Demo wiki\n\nCall `demo.run`, set `demo.auto-run`, watch `demo.created`, keep `demo.notes`, and read `demo.plain-auto`.\n",
  );

  return dir;
}

describe("reference generator and stale/name checks", () => {
  it("generates deterministic bilingual reference pages from declarations without guessing missing text", async () => {
    const dir = createFixtureRepo();
    try {
      const first = await generateReference(dir);
      const second = await generateReference(dir);
      assert.deepEqual([...first.files.entries()], [...second.files.entries()]);

      const expectedPages = [
        "docs/reference/README.md",
        "docs/reference/README.zh-CN.md",
        "docs/reference/platforms.md",
        "docs/reference/platforms.zh-CN.md",
        "docs/reference/errors.md",
        "docs/reference/errors.zh-CN.md",
        "docs/reference/renamed.md",
        "docs/reference/renamed.zh-CN.md",
        "docs/reference/words.md",
        "docs/reference/words.zh-CN.md",
        "docs/reference/demo.md",
        "docs/reference/demo.zh-CN.md",
        "docs/reference/ops.md",
        "docs/reference/ops.zh-CN.md",
        "docs/reference/config.md",
        "docs/reference/config.zh-CN.md",
      ];
      for (const page of expectedPages) {
        assert.ok(first.files.has(page), `missing generated page ${page}`);
      }

      const fileList = [...first.files.keys()].sort();
      assert.deepEqual(pairSites(fileList, f => first.files.get(f)!), []);
      for (const [file, content] of first.files) {
        assert.deepEqual(boldSites(file, content), [], `boldSites failed on ${file}`);
      }

      const demoEn = first.files.get("docs/reference/demo.md")!;
      const demoZh = first.files.get("docs/reference/demo.zh-CN.md")!;
      assert.match(demoEn, /data imported from dev\.12\./);
      assert.match(demoZh, /使用从旧版（dev\.12）导入的数据运行示例。/);
      assert.match(demoEn, /Mod\+Shift\+D/);
      assert.match(demoEn, /This device runs automatically when a note opens\./);
      assert.match(demoZh, /打开笔记时，这台设备自动运行。/);
      assert.match(demoEn, /Waits 5 seconds before starting\./);
      assert.match(demoZh, /开始前等待 5 秒。/);
      assert.match(demoEn, /demo-busy/);
      assert.match(demoEn, /Another run is active\./);
      assert.match(demoZh, /已有运行正在进行。/);
      assert.match(demoEn, /"title": "First"/);
      assert.match(demoEn, /demo\.plain-auto/);
      assert.doesNotMatch(demoEn, /Builder text only/);
      assert.ok(first.missing.plainFeaturesWithoutDeclaration.includes("demo.plain-unbacked"));
      assert.ok(first.missing.operationFieldsWithoutSays.includes("demo.run input.dry"));
      assert.ok(first.missing.platformsUnsaidByModule.get("demo")?.includes("demo.unsaid"));
      assert.ok(first.missing.platformSentencesMissingZh.some(x => x.startsWith("demo.desktop-only")));
      assert.ok(first.missing.kernelRefusalsWithoutBilingualText.includes("invalid"));

      const platEn = first.files.get("docs/reference/platforms.md")!;
      const platZh = first.files.get("docs/reference/platforms.zh-CN.md")!;
      assert.match(platEn, /Opens as a sheet on phones and tablets\./);
      assert.match(platZh, /在手机和平板上以底部抽屉打开。/);
      assert.match(platEn, /below 768 px it opens over the list/);
      assert.match(platZh, /宽度低于 768 px 时覆盖在列表上方打开/);
      assert.ok(!first.missing.platformSentencesMissingZh.some(x => x.startsWith("demo.tablet-panel")));
      assert.match(platEn, /phones cannot start external programs/);
      assert.doesNotMatch(platZh, /phones cannot start external programs/);
      assert.match(demoEn, /\| `demo\.run` \| Run demo \|/);
      assert.match(demoZh, /\| `demo\.run` \| 运行示例 \|/);

      const errEn = first.files.get("docs/reference/errors.md")!;
      const errZh = first.files.get("docs/reference/errors.zh-CN.md")!;
      assert.match(errEn, /The record is not here\./);
      assert.match(errZh, /找不到这条记录。/);
      assert.match(errEn, /Confirm the proposed action in Orbit before it runs\./);
      assert.match(errZh, /请先在 Orbit 中确认要执行的操作。/);
      assert.match(demoZh, /本人，或经确认后的 Agent/);
      assert.match(errEn, /demo-busy/);

      const renEn = first.files.get("docs/reference/renamed.md")!;
      assert.match(renEn, /team\/orbit-demo\/operation\/demo\.old-run/);
      assert.match(renEn, /team\/orbit-demo\/command\/old-run/);
      assert.match(renEn, /team\/orbit-demo\/command\/retired-cmd/);
      assert.match(renEn, /team\/orbit-demo\/setting\/autoRun/);
      assert.match(renEn, /work\/demo\.legacy-run/);
      assert.match(renEn, /legacyFlag/);

      const wordsEn = first.files.get("docs/reference/words.md")!;
      const wordsZh = first.files.get("docs/reference/words.zh-CN.md")!;
      assert.match(wordsEn, /One piece of work to finish\./);
      assert.match(wordsZh, /一件需要完成的工作。/);
      assert.match(wordsEn, /Todo item/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("detects stale files after a changed setting, missing partner, extra file, and repairs via syncReference", async () => {
    const dir = createFixtureRepo();
    try {
      const staleBefore = await checkReferenceStale(dir);
      assert.ok(staleBefore.length > 0);

      const synced = await syncReference(dir);
      assert.ok(synced.written.length >= 16);
      assert.deepEqual(await checkReferenceStale(dir), []);

      const regPath = join(dir, "Obsidian/orbit/scripts/settings/register.jsonl");
      writeFileSync(regPath, readFileSync(regPath, "utf8").replace('"normal":5', '"normal":10'));
      const settingFaults = await checkReferenceStale(dir);
      assert.ok(settingFaults.some(f => f.file === "docs/reference/demo.md" && /stale|differs/i.test(f.message)));
      assert.ok(settingFaults.some(f => f.file === "docs/reference/demo.zh-CN.md" && /stale|differs/i.test(f.message)));

      await syncReference(dir);
      assert.deepEqual(await checkReferenceStale(dir), []);

      const demoContractPath = join(dir, "Obsidian/orbit/src/contracts/demo.ts");
      writeFileSync(demoContractPath, readFileSync(demoContractPath, "utf8").replace("normal: false", "normal: true"));
      const contractSettingFaults = await checkReferenceStale(dir);
      assert.ok(contractSettingFaults.some(f => f.file === "docs/reference/demo.md" && /stale|differs/i.test(f.message)));
      assert.ok(contractSettingFaults.some(f => f.file === "docs/reference/demo.zh-CN.md" && /stale|differs/i.test(f.message)));

      await syncReference(dir);
      assert.deepEqual(await checkReferenceStale(dir), []);
      unlinkSync(join(dir, "docs/reference/platforms.zh-CN.md"));
      const missingPartnerFaults = await checkReferenceStale(dir);
      assert.ok(
        missingPartnerFaults.some(f => f.file === "docs/reference/platforms.zh-CN.md" && /missing/i.test(f.message)),
      );


      writeFileSync(join(dir, "docs/reference/stray.md"), "# Stray\n");
      const extraFaults = await checkReferenceStale(dir);
      assert.ok(extraFaults.some(f => f.file === "docs/reference/stray.md" && /unexpected|extra|stale/i.test(f.message)));

      const cleaned = await syncReference(dir);
      assert.ok(cleaned.removed.includes("docs/reference/stray.md"));
      assert.deepEqual(await checkReferenceStale(dir), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("finds planted wrong names in module notes (ui-90) and guides", async () => {
    const dir = createFixtureRepo();
    try {
      await syncReference(dir);
      assert.deepEqual(await checkDeclaredNames(dir), []);


      const configPath = join(dir, "Obsidian/orbit/src/contracts/config.ts");
      writeFileSync(
        configPath,
        readFileSync(configPath, "utf8").replace(
          "Use config.open and config.update.",
          "Ask config.list or config.explain first, then use config.update.",
        ).replace(
          "使用 config.open 和 config.update。",
          "先用 config.list 或 config.explain，再用 config.update。",
        ),
      );
      const ui90Faults = await checkDeclaredNames(dir);
      assert.ok(ui90Faults.some(f => f.message.includes("config.list")), JSON.stringify(ui90Faults));
      assert.ok(ui90Faults.some(f => f.message.includes("config.explain")), JSON.stringify(ui90Faults));
      const normal = await runDocsCheck(dir, { checkGit: false });
      assert.ok(normal.faults.some(f => f.message.includes("config.list")));
      assert.ok(normal.faults.some(f => f.message.includes("config.explain")));
      const fullStale = await checkReferenceStale(dir);
      assert.ok(fullStale.some(f => f.message.includes("config.list")));


      writeFileSync(
        join(dir, "docs/guide/demo.md"),
        "# Demo guide\n\nEnglish | [简体中文](demo.zh-CN.md)\n\nCall `demo.ghost-op` or `config.missing-setting`.\n",
      );
      const guideFaults = await checkDeclaredNames(dir);
      assert.ok(guideFaults.some(f => f.file === "docs/guide/demo.md" && f.message.includes("demo.ghost-op")));
      assert.ok(guideFaults.some(f => f.file === "docs/guide/demo.md" && f.message.includes("config.missing-setting")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts declared events, collections and features in wiki pages and still reports invented names", async () => {
    const dir = createFixtureRepo();
    try {
      assert.deepEqual(await checkDeclaredNames(dir), []);
      const wiki = join(dir, "docs/wiki/demo.md");
      writeFileSync(wiki, readFileSync(wiki, "utf8").replace("watch `demo.created`", "watch `demo.ghost-event`").replace("keep `demo.notes`", "keep `demo.ghost-collection`").replace("read `demo.plain-auto`", "read `demo.ghost-feature`"));
      const faults = await checkDeclaredNames(dir);
      for (const id of ["demo.ghost-event", "demo.ghost-collection", "demo.ghost-feature"]) {
        assert.ok(faults.some(fault => fault.file === "docs/wiki/demo.md" && fault.message.includes(id)), JSON.stringify(faults));
      }
      for (const id of ["demo.created", "demo.notes", "demo.plain-auto", "demo.run", "demo.auto-run"]) {
        assert.ok(!faults.some(fault => fault.message.includes(id)), id + " " + JSON.stringify(faults));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lists for agents only operations, and marks those that only a person may call", async () => {
    const dir = createFixtureRepo();
    try {
      const contract = join(dir, "Obsidian/orbit/src/contracts/demo.ts"), wiki = join(dir, "docs/wiki/demo.md"), start = readFileSync(wiki, "utf8");
      const table = (heading: string, row: string) => writeFileSync(wiki, start + "\n### " + heading + "\n\n| To do | Operation |\n| --- | --- |\n" + row + "\n");
      const found = async () => (await checkDeclaredNames(dir)).filter(fault => fault.file === "docs/wiki/demo.md").map(fault => fault.message);
      table("What an agent can do", "| Run it | `demo.run` |");
      assert.deepEqual(await found(), []);
      table("What an agent can do", "| Run it | `demo.plain-auto` |");
      assert.equal((await found()).length, 1);
      writeFileSync(contract, readFileSync(contract, "utf8").replace('id: "demo.run", feature: "demo.run", does: "write", agent: "asks"', 'id: "demo.run", feature: "demo.run", does: "write", agent: "never"'));
      for (const [heading, plain, marked] of [["What an agent can do", "| Run it |", "| Run it (person only) |"], ["Agent 能做什么", "| 运行 |", "| 运行（仅本人） |"]] as const) {
        table(heading, plain + " `demo.run` |");
        assert.ok((await found()).some(message => message.includes("only a person may call it")), heading);
        table(heading, marked + " `demo.run` |");
        assert.deepEqual(await found(), []);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lets a contract land before its module and holds its skill to the declarations once the package has it", async () => {
    const dir = createFixtureRepo();
    try {
      writeFileSync(
        join(dir, "Obsidian/orbit/src/contracts/later.ts"),
        'export const later = { id: "later", name: { en: "Later", zh: "以后" }, what: { en: "Comes later.", zh: "以后再来。" }, operations: {}, skill: { en: "Use later.list.", zh: "使用 later.list。" } };\n',
      );
      assert.deepEqual(await checkDeclaredNames(dir), []);

      const index = join(dir, "Obsidian/orbit/src/modules/index.ts");
      writeFileSync(
        index,
        'import { later } from "../contracts/later.ts";\n' + readFileSync(index, "utf8").replace("{ of: demo }", "{ of: demo }, { of: later }"),
      );
      assert.ok((await checkDeclaredNames(dir)).some(f => f.message.includes("later.list")));

      writeFileSync(
        join(dir, "Obsidian/orbit/src/contracts/later.ts"),
        'const listLater = { id: "later.list", feature: "later.list", does: "read", agent: "may", name: { en: "List", zh: "列出" }, what: { en: "Lists.", zh: "列出。" } };\n'
        + 'export const later = { id: "later", name: { en: "Later", zh: "以后" }, what: { en: "Comes later.", zh: "以后再来。" }, operations: {}, skill: { en: "Use later.list.", zh: "使用 later.list。" } };\n'
        + 'export const toBuild = { next: { operations: { listLater } } };\n',
      );
      assert.deepEqual(await checkDeclaredNames(dir), []);

      writeFileSync(
        join(dir, "Obsidian/orbit/src/contracts/later.ts"),
        'const listLater = { id: "later.list", feature: "later.list", does: "read", agent: "may", name: { en: "List", zh: "列出" }, what: { en: "Lists.", zh: "列出。" } };\n'
        + 'export const later = { id: "later", name: { en: "Later", zh: "以后" }, what: { en: "Comes later.", zh: "以后再来。" }, operations: {}, skill: { en: "Use later.list and later.ghost.", zh: "使用 later.list 和 later.ghost。" } };\n'
        + 'export const toBuild = { next: { operations: { listLater } } };\n',
      );
      const partialFaults = await checkDeclaredNames(dir);
      assert.ok(partialFaults.some(f => f.message.includes("later.ghost")), JSON.stringify(partialFaults));
      assert.ok(!partialFaults.some(f => f.message.includes("later.list")), JSON.stringify(partialFaults));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks declared names on every landing and stale reference pages only for release", async () => {
    const dir = createFixtureRepo();
    try {
      await syncReference(dir);
      unlinkSync(join(dir, "docs/reference/demo.md"));
      const guide = join(dir, "docs/guide/demo.md");
      writeFileSync(guide, readFileSync(guide, "utf8").replace("demo.run", "demo.ghost-op"));

      const normal = await runDocsCheck(dir, { checkGit: false });
      assert.ok(normal.faults.some(f => f.file === "docs/guide/demo.md" && f.message.includes("demo.ghost-op")));
      assert.ok(!normal.faults.some(f => f.file.startsWith("docs/reference/")));
      const release = await runDocsCheck(dir, { checkGit: false, release: true });
      assert.ok(release.faults.some(f => f.file === "docs/reference/demo.md"));
      assert.ok(release.faults.some(f => f.message.includes("demo.ghost-op")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("generates paired, well-formed repository pages and validates the declared names", async () => {
    const gen = await generateReference(repoRoot);
    const fileList = [...gen.files.keys()].sort();
    assert.ok(fileList.includes("docs/reference/README.md"));
    assert.ok(fileList.includes("docs/reference/platforms.md"));
    assert.ok(fileList.includes("docs/reference/errors.md"));
    assert.ok(fileList.includes("docs/reference/renamed.md"));
    assert.ok(fileList.includes("docs/reference/words.md"));
    for (const [file, label] of [["notify.md", "Automatic only"], ["notify.zh-CN.md", "仅限自动运行"]] as const) {
      const section = gen.files.get(`docs/reference/${file}`)!.split("`notify.track-notes`")[1]!.split("\n### ")[0]!;
      assert.ok(section.split("\n").some(line => line.startsWith("| ") && line.includes(label)), file);
    }
    assert.deepEqual(pairSites(fileList, f => gen.files.get(f)!), []);
    assert.deepEqual(gen.missing.kernelRefusalsWithoutBilingualText, []);
    for (const file of ["docs/reference/errors.md", "docs/reference/errors.zh-CN.md"]) {
      const kernel = gen.files.get(file)!.split("\n## ")[1]!;
      assert.match(kernel, /`ask-first`/);
      assert.doesNotMatch(kernel, /^\| [^|]+ \|\s*—?\s*\|/m, file);
    }
    for (const [file, content] of gen.files) {
      if (file.endsWith(".zh-CN.md")) assert.doesNotMatch(content, /智能体/, file);
      assert.deepEqual(boldSites(file, content), [], `boldSites failed on ${file}`);
      let expectedCols = 0;
      for (const [idx, line] of content.split("\n").entries()) {
        if (!line.startsWith("|")) { expectedCols = 0; continue; }
        const cols = line.slice(1, -1).split(/(?<!\\)\|/).length;
        if (expectedCols === 0) expectedCols = cols;
        else assert.equal(cols, expectedCols, `table column mismatch at ${file}:${idx + 1}`);
      }
    }
    const res = await runDocsCheck(repoRoot, { checkGit: false });
    assert.deepEqual(res.faults, []);

    assert.deepEqual(gen.missing.platformSentencesMissingZh, []);
    const tableReasons = (content: string) => {
      const map = new Map<string, string>();
      for (const line of content.split("\n")) {
        if (!line.startsWith("| `")) continue;
        const cols = line.slice(1, -1).split(/(?<!\\)\|/).map(c => c.trim());
        if (cols.length === 5) map.set(cols[0]!, cols[4]!);
      }
      return map;
    };
    const enReasons = tableReasons(gen.files.get("docs/reference/platforms.md")!);
    const zhReasons = tableReasons(gen.files.get("docs/reference/platforms.zh-CN.md")!);
    assert.ok(enReasons.size > 0);
    for (const [id, why] of enReasons) {
      assert.notEqual(why, "—", `English platforms reason missing for ${id}`);
      assert.equal(zhReasons.has(id), true, `missing Chinese platforms row for ${id}`);
      assert.notEqual(zhReasons.get(id), "—", `Chinese platforms reason missing for ${id}`);
    }
  });

  it("includes every declared operation, command and setting in both reference languages", async () => {
    const { splitModule } = await import("../../src/contracts/split.ts");
    const { layoutModule } = await import("../../src/contracts/layout.ts");
    const { decisionModule } = await import("../../src/contracts/decision.ts");
    type DeclaredContract = {
      readonly operations?: Readonly<Record<string, { readonly id: string }>>;
      readonly settings?: readonly { readonly id: string }[] | Readonly<Record<string, { readonly id: string }>>;
      readonly gives?: readonly { readonly id: string; readonly kind?: string; readonly data?: { readonly kind?: string } | null }[];
    };
    const declared = (contract: DeclaredContract) => {
      const ops = Object.values(contract.operations ?? {}).map(op => op.id).sort();
      const sets = (Array.isArray(contract.settings) ? contract.settings : Object.values(contract.settings ?? {}))
        .map(s => s.id).sort();
      const cmds = (contract.gives ?? [])
        .filter(g => (g.kind ?? g.data?.kind) === "command")
        .map(g => g.id).sort();
      return { ops, sets, cmds };
    };
    const gen = await generateReference(repoRoot);
    const split = declared(splitModule as DeclaredContract);
    assert.equal(split.ops.length, 38);
    assert.equal(split.cmds.length, 13);
    assert.equal(split.sets.length, 12);
    const layout = declared(layoutModule as DeclaredContract);
    assert.ok(layout.cmds.includes("layout.open-offers"));
    const decision = declared(decisionModule as DeclaredContract);
    assert.ok(decision.ops.includes("decision.set-tie-breaker"));
    for (const [modId, items] of [["split", split], ["layout", layout], ["decision", decision]] as const) {
      const en = gen.files.get(`docs/reference/${modId}.md`)!;
      const zh = gen.files.get(`docs/reference/${modId}.zh-CN.md`)!;
      for (const id of [...items.ops, ...items.cmds, ...items.sets]) {
        assert.ok(en.includes(`\`${id}\``), `${modId}.md misses ${id}`);
        assert.ok(zh.includes(`\`${id}\``), `${modId}.zh-CN.md misses ${id}`);
      }
    }
  });
});
