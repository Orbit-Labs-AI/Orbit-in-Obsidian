import assert from "node:assert/strict";
import { test } from "node:test";
import { assertLocalBudget } from "../../kit/timing.ts";
import type { Json, ModuleState, Setting, SettingsPartItem } from "../../../src/contracts/config.ts";
import { entriesOf, finder, judge, partLevelOf, type Scope } from "../../../src/modules/config/finder.ts";
import { FINDS, type Trouble } from "../../../src/modules/config/finds.ts";
import { aliasesOf } from "../../../src/modules/config/sentence.ts";
import { PAGES } from "../../../src/modules/config/pages.ts";
import { loadRegisterSettings } from "./standin.ts";

const all = loadRegisterSettings(), word = (text: string) => ({ zh: text, en: text });
const modules: ModuleState[] = [...new Set([...all.map(({ id }) => id.split(".")[0]!), "board"])].map(id => ({ id, name: word("module " + id), what: word(id), state: "running", takes: [], settings: all.filter(one => one.id.startsWith(id + ".")) }));
const scope = (more: Partial<Scope["env"]> = {}): Scope => ({ env: { workspace: { kind: "solo" }, form: "computer", carrier: "git", ...more }, modules, commands: [{ id: "board.open", label: ["打开看板", "Open the board"], onPress() {} }], pages: new Set(PAGES.map(({ id }) => id)) });
const idOf = (hit: ReturnType<ReturnType<typeof finder>>["hits"][number]) => `${hit.kind}:${hit.of.id}`;
const trouble = (id: string) => FINDS.find(one => one.id === id) as Trouble;
const values = (set: Record<string, Json>) => ({ setting: (of: Setting) => (set[of.id] ?? of.normal) as never });

test("a setting is found by pinyin, by a typing mistake, by the other language and by an old name", { tags: ["config.search"] }, () => {
  const ask = finder(scope());
  assert.equal(idOf(ask("fenzhi").hits[0]!), "setting:git.branch");
  assert.equal(idOf(ask("langauge").hits[0]!), "setting:ui.language");
  assert.equal(idOf(ask("界面语言").hits[0]!), "setting:ui.language");
  assert.equal(idOf(ask("默认视图").hits[0]!), "moved:board");
  assert.equal(idOf(ask("open the board").hits[0]!), "command:board.open");
  assert.equal(idOf(ask("通知").hits[0]!), "page:notify");
  assert.deepEqual(ask("qqqqxyz"), { trouble: null, hits: [] });
});

test("a complaint leads when no name fits, and waits at the end when one does", { tags: ["config.complaints"] }, () => {
  const ask = finder(scope());
  for (const [words, id] of [["网页卡片不出来", "card.not-shown"], ["link card missing", "card.not-shown"], ["文件不见了", "split.file-missing"]] as const) {
    const { trouble } = ask(words);
    assert.deepEqual([trouble?.of.id, trouble?.leads], [id, true], words);
  }
  assert.notEqual(ask("横幅").trouble?.leads, true);
});

test("somebody alone finds nothing of a team, and a phone still finds what only a computer has", () => {
  const ids = (more: Partial<Scope["env"]>) => entriesOf(scope(more)).map(({ id }) => id);
  assert.ok(!ids({}).some(id => id === "complaint:access.cannot-edit" || id === "complaint:ui.look-changed" || id === "page:team"), "team");
  assert.ok(ids({ workspace: { kind: "team", name: "T", role: "member" } }).includes("complaint:access.cannot-edit"));
  const activity: ModuleState = { id: "activity", name: { zh: "动态", en: "Activity" }, what: word("Activity"), state: "running", takes: [] };
  const alone = finder({ ...scope(), modules: [...modules, activity] });
  for (const query of ["团队动态", "team"]) {
    const found = alone(query).hits.map(idOf);
    assert.ok(!found.includes("moved:activity-start") && !found.includes("setting:split.default-move-scope"), query);
  }
  const only = all.find(({ when }) => when?.device === "computer" && !when.workspace)!;
  assert.ok(ids({ form: "phone" }).includes("setting:" + only.id));
});

test("the first cause that holds is the answer; what was looked at before it is fine", { tags: ["config.complaints"] }, async () => {
  const cards = trouble("card.not-shown"), off = modules.map(one => one.id === "card" ? { ...one, state: "off" as const } : one);
  assert.equal((await judge(cards, off, values({}))).cause?.says.en, "This feature is off.");
  const both = await judge(cards, modules, values({ "card.show-in": "off", "card.fetch-online": false }));
  assert.deepEqual([both.cause?.fix.en, both.fine.map(({ en }) => en)], ["Show them as cards", ["The feature is on."]]);
  const second = await judge(cards, modules, values({ "card.fetch-online": false }));
  assert.deepEqual([second.cause?.fix.zh, second.fine.length], ["允许联网", 2]);
});

test("a check of the module is asked last and may name the cause; one that this package lacks is not said to have been made", { tags: ["config.complaints"] }, async () => {
  const cards = trouble("card.not-shown"), stay = values({});
  assert.deepEqual([(await judge(cards, modules, stay)).cause, (await judge(cards, modules, stay)).fine.length], [null, 3]);
  const check = async () => [{ id: "a", fine: true, says: word("fine") }, { id: "b", fine: false, says: word("refused"), fix: { operation: "card.refresh", input: {}, name: word("Again") } }];
  const found = await judge(cards, modules, { ...stay, check });
  assert.deepEqual([found.cause?.says.en, found.cause?.fix.en, found.fine.at(-1)?.en], ["refused", "Again", "fine"]);
});

test("the index stands in 20 ms with less than 200 KB of words, and a key takes less than 4 ms", t => {
  finder(scope())("warm");
  const least = (work: () => void) => Math.min(...Array.from({ length: 5 }, () => { const began = performance.now(); work(); return performance.now() - began; }));
  const built = least(() => { finder(scope()); }), ask = finder(scope());
  assertLocalBudget(t, built, 20, "settings finder index build");
  assert.ok(JSON.stringify(entriesOf(scope()).map(({ data: _, ...words }) => words)).length < 200_000);
  for (const words of ["f", "fenzhi", "网页卡片不出来", "notification sound"]) { const one = least(() => { ask(words); }); assertLocalBudget(t, one, 4, `settings finder query "${words}"`); }
});

test("the topic keeps its settings, even where the complaint is a better prefix match", () => {
  const ask = finder(scope());
  for (const query of ["link cards", "lianjie kapian", "链接 卡片", "导出", "pdf export"]) {
    const { hits, trouble } = ask(query);
    assert.notEqual(trouble?.leads, true, query);
    for (const id of query.includes("导出") || query.includes("pdf") ? ["export.replace-builtin-pdf"] : ["card.show-in", "card.fetch-online"]) {
      assert.ok(hits.map(idOf).includes("setting:" + id), query + " " + id);
    }
  }
});

test("known phrases still work inside a longer question", () => {
  const ask = finder(scope());
  for (const query of ["为什么我的网页卡片不出来", "why are my link cards not showing up", "my link cards don't appear today"]) {
    assert.equal(ask(query).trouble?.of.id, "card.not-shown", query);
  }
  for (const query of ["不想发使用数据", "stop sending telemetry", "where do I change the synced git branch?"]) {
    assert.equal(ask(query).hits[0]?.of.id, query.includes("branch") ? "git.branch" : "telemetry.send", query);
  }
});

test("Obsidian can look up an alias by full pinyin or initials, including common readings of polyphonic characters", () => {
  const aliases = (id: string) => aliasesOf(all.find(one => one.id === id)!);
  assert.ok(aliases("git.branch").includes("fenzhi"));
  assert.ok(aliases("card.show-in").includes("lianjiekapian"));
  assert.ok(aliases("card.show-in").includes("ljkp"));
  assert.ok(aliases("document.watched-folders").some(a => a.includes("wenjianjia")), "夹 -> jia");
  assert.ok(aliases("split.hidden-section").some(a => a.includes("fenqu")), "区 -> qu");
  assert.ok(aliases("git.runner").some(a => a.includes("yunxing")), "行 -> xing");
  assert.ok(aliases("card.fetch-online").some(a => a.includes("wangluo")), "络 -> luo");
});

test("English whole-sentence complaints match split phrases, Han/ASCII sentences match without spaces, and topic questions do not misfire on short words", () => {
  const ask = finder(scope());
  assert.equal(ask("why are comments missing from the margin?").trouble?.of.id, "comment.not-shown");
  assert.equal(ask("my agent does not answer when I mention it").trouble?.of.id, "agent.no-answer");
  assert.equal(ask("why are alphaino answers too long and verbose?").trouble?.of.id, "alphaino.answers-too-long");
  assert.equal(ask("why is no banner showing when I get a notification?").trouble?.of.id, "notify.no-banner");
  assert.equal(ask("my notes are not syncing to my phone").trouble?.of.id, "sync.not-arriving");
  assert.equal(ask("为什么老是连不上GitHub").trouble?.of.id, "forge.not-connected");
  const lang = ask("how do I change the language");
  assert.notEqual(lang.trouble?.of.id, "sync.not-arriving", "short words do/i must not trigger sync complaint");
  assert.ok(lang.hits.some(hit => idOf(hit) === "setting:ui.language"), "natural language question still finds ui.language");
});

test("a Chinese phrase with spaces in the register stays whole and finds its setting", () => {
  const entries = entriesOf(scope({ workspace: { kind: "team", name: "Coastal", role: "maintainer" } }));
  const sync = entries.find(one => one.id === "setting:sync.method")!;
  assert.ok(sync.oldNames?.includes("笔记没有同步到手机 怎么关掉 Git 同步"), `unsplit words in oldNames: ${JSON.stringify(sync.oldNames)}`);
  const ask = finder(scope({ workspace: { kind: "team", name: "Coastal", role: "maintainer" } }));
  assert.ok(ask("频率 拉取 间隔 轮询 延迟 耗电").hits.some(hit => idOf(hit) === "setting:git.check-interval"), JSON.stringify(ask("频率 拉取 间隔 轮询 延迟 耗电").hits.map(idOf)));
});

test("a repair starts the first missing prerequisite, not a feature which cannot start yet", async () => {
  const off = modules.map(one => one.id === "card" ? { ...one, state: "off" as const, needs: ["network"] } : one);
  const network: ModuleState = { id: "network", name: word("Network"), what: word("Network access"), state: "off", takes: ["card"] };
  const { cause } = await judge(trouble("card.not-shown"), [...off, network], values({}));
  assert.deepEqual(cause?.by, { off: "network" });
  assert.match(cause!.fix.en, /Network/);
});

test("contributed settings parts are indexed by name and words, kept on phone when computer-only, and hidden when their module is off", { tags: ["config.search"] }, () => {
  const emptyLines = () => () => {};
  const parts: SettingsPartItem[] = [
    {
      id: "tool.approvals",
      module: "tool",
      data: {
        id: "tool.approvals",
        at: "agents/starting",
        order: 10,
        name: { zh: "Agent 何时先问我", en: "When agents ask me first" },
        words: [{ zh: "权限 批准 询问", en: "permissions; approval; ask first" }],
      },
      code: emptyLines,
      load: async () => emptyLines,
    },
    {
      id: "tool.programs",
      module: "tool",
      data: {
        id: "tool.programs",
        at: "agents/runs",
        order: 10,
        name: { zh: "其他程序", en: "Other programs" },
        words: [{ zh: "MCP Claude Codex Pi", en: "MCP; Claude; Codex; Pi" }],
        when: { device: "computer" },
      },
      code: emptyLines,
      load: async () => emptyLines,
    },
  ];
  assert.deepEqual(partLevelOf(parts[0]!)?.advanced, false);
  assert.deepEqual(partLevelOf(parts[1]!)?.advanced, true);
  const ask = finder({ ...scope(), parts });
  assert.ok(ask("权限").hits.map(idOf).includes("part:tool.approvals"));
  assert.ok(ask("MCP").hits.map(idOf).includes("part:tool.programs"));
  assert.ok(ask("Claude").hits.map(idOf).includes("part:tool.programs"));
  assert.ok(entriesOf({ ...scope({ form: "phone" }), parts }).some(({ id }) => id === "part:tool.programs"));
  const withToolOff = finder({ ...scope(), modules: [...modules, { id: "tool", name: word("Tools"), what: word("Tools"), state: "off", takes: [] }], parts });
  assert.ok(!withToolOff("MCP").hits.map(idOf).includes("part:tool.programs"));
});
