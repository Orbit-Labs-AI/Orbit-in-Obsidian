import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeFrame } from "./fakes.ts";
import { Refusal } from "../../src/kernel/index.ts";
import { NoteList } from "../../src/ui/parts/notes/notes.ts";
import { choices } from "../../src/ui/parts/people/people.ts";
import { PickerDraft } from "../../src/ui/parts/picker/draft.ts";
import { CN_HOLIDAYS, dayWords, formatDay, formatRepeat, parseNaturalDate, parseRepeat, quickDateChoices } from "../../src/ui/parts/date-field/calendar.ts";
import { DateSlip, type DateSlipSpec } from "../../src/ui/parts/date-field/date-field.ts";
import { createMatchIndex } from "../../src/shared/match/index.ts";
import { filterWorkspaceOptions, type PickerOption } from "../../src/ui/parts/picker/picker.ts";

test("natural-language dates parse Chinese and English phrases, roll forward cleanly, and reject out-of-range dates", () => {
  const base = "2026-10-05";
  assert.deepEqual(parseNaturalDate("今天", base), { value: "2026-10-05", complete: false });
  assert.deepEqual(parseNaturalDate("明天", base), { value: "2026-10-06", complete: false });
  assert.deepEqual(parseNaturalDate("下周五", base), { value: "2026-10-16", complete: false });
  assert.deepEqual(parseNaturalDate("3 天后", base), { value: "2026-10-08", complete: false });
  assert.deepEqual(parseNaturalDate("三天后", base), { value: "2026-10-08", complete: false });
  assert.deepEqual(parseNaturalDate("两周后", base), { value: "2026-10-19", complete: false });
  assert.deepEqual(parseNaturalDate("next fri", base), { value: "2026-10-16", complete: false });
  assert.deepEqual(parseNaturalDate("in 3 days", base), { value: "2026-10-08", complete: false });
  assert.deepEqual(parseNaturalDate("+2w", base), { value: "2026-10-19", complete: false });
  assert.deepEqual(parseNaturalDate("1月9日", base), { value: "2027-01-09", complete: false });
  assert.deepEqual(parseNaturalDate("2026-12-31", base), { value: "2026-12-31", complete: true });
  assert.deepEqual(parseNaturalDate("月底", base), { value: "2026-10-31", complete: false });
  assert.deepEqual(parseNaturalDate("end of next month", base), { value: "2026-11-30", complete: false });
  assert.deepEqual(parseNaturalDate("1999-12-31", base), { error: "range" });
  assert.deepEqual(parseNaturalDate("2101-01-01", base), { error: "range" });
  assert.deepEqual(parseNaturalDate("2026-02-29", base), { error: "unrecognized" });
  assert.deepEqual(parseNaturalDate("不是日期", base), { error: "unrecognized" });
  assert.equal(parseNaturalDate("   ", base), null);
});

test("Only unpublished months with Chinese holidays enabled warn by the month title", () => {
  for (const [language, notice] of [["en", "Holiday dates unavailable"], ["zh", "暂无节假日安排"]] as const) {
    for (const [savedDate, chineseHolidays, warns] of [
      ["2027-12-01", true, false], ["2028-02-01", false, false], ["2028-02-01", true, true],
    ] as const) {
      const spec: DateSlipSpec = {
        savedDate, chineseHolidays, today: savedDate, label: ["日期", "Date"], savedTime: "", savedRepeat: "weekdays",
        withTime: false, withRepeat: true, clearable: false, cues: [], onClear() {}, onCommit() {}, onClose() {},
      };
      const win = Object.assign(new EventTarget(), { document: Object.assign(new EventTarget(), { querySelector: () => null, querySelectorAll: () => [], body: { classList: { contains: () => false } } }), matchMedia: () => ({ matches: false }) });
      const slip = new DateSlip({ spec }, {
        win: { value: win, peek: () => win }, host: { ...fakeFrame(), language: { value: language }, keys: () => () => {} },
        report(error: unknown) { throw error; },
      });
      const words: string[] = [];
      function visit(node: unknown): void {
        if (Array.isArray(node)) node.forEach(visit);
        else if (typeof node === "string") words.push(node);
        else if (node && typeof node === "object" && "props" in node) visit((node.props as { children: unknown }).children);
      }
      visit(slip.render({ spec }, slip.state, slip.context));
      slip.componentWillUnmount?.();
      const title = language === "zh" ? "2028年2月" : "February 2028";
      assert.equal(words.includes(notice), warns);
      if (warns) assert.equal(words[words.indexOf(title) + 1], notice);
      if (language === "en") assert.ok(words.includes("Working days"));
    }
  }
});

test("Chinese holidays, adjusted workdays, quick-pick deduplication, and repeat rules format in both languages", () => {
  assert.equal(CN_HOLIDAYS["2026-10-01"]?.kind, "holiday");
  assert.equal(CN_HOLIDAYS["2026-10-10"]?.kind, "workday");
  assert.equal(CN_HOLIDAYS["2027-02-05"]?.kind, "holiday");
  assert.equal(CN_HOLIDAYS["2027-02-13"]?.kind, "holiday");
  assert.equal(CN_HOLIDAYS["2027-02-14"]?.kind, "workday");
  assert.equal(CN_HOLIDAYS["2027-06-09"]?.kind, "holiday");
  assert.equal(CN_HOLIDAYS["2027-09-15"]?.kind, "holiday");
  assert.equal(CN_HOLIDAYS["2027-10-01"]?.kind, "holiday");
  assert.equal(CN_HOLIDAYS["2027-10-09"]?.kind, "workday");
  const friQuicks = quickDateChoices("2026-10-09");
  assert.equal(new Set(friQuicks.map(q => q.day)).size, friQuicks.length);
  assert.deepEqual(parseRepeat("every 3 days"), { kind: "every", n: 3, unit: "days" });
  assert.deepEqual(parseRepeat("every 1 week"), { kind: "every", n: 1, unit: "weeks" });
  assert.equal(parseRepeat("every 0 days"), null);
  assert.equal(formatRepeat("every 3 days", "zh"), "每 3 天");
  assert.equal(formatRepeat("every 3 days", "en"), "Every 3 days");
  assert.equal(formatRepeat("every 1 week", "en"), "Every 1 week");
  assert.equal(formatRepeat("first Monday", "zh"), "first Monday");
  assert.equal(formatRepeat("biweekly", "zh"), "每两周");
  assert.equal(formatDay("2026-10-08", "zh", { relative: false, base: "2026-10-05" }), "10月8日周四");
  assert.equal(formatDay("2026-10-08", "en", { relative: false, base: "2026-10-05" }), "Thu 8 Oct");
  assert.deepEqual((["zh", "en"] as const).map(language => formatDay("2027-01-05", language, { base: "2026-12-29" })), ["1月5日周二", "Tue 5 Jan"], "a day soon after New Year needs no year");
  assert.deepEqual((["zh", "en"] as const).map(language => formatDay("2027-08-05", language, { base: "2026-12-29" })), ["2027年8月5日周四", "Thu 5 Aug 2027"]);
});

test("a day in the list and the same day in its facts use one order, even at New Year", () => {
  const day = "2027-01-01", base = "2026-12-29";
  assert.deepEqual(dayWords(day, base), ["1月1日周五", "Fri 1 Jan"]);
  assert.deepEqual((["zh", "en"] as const).map(lang => formatDay(day, lang, { base })), dayWords(day, base));
  assert.deepEqual(dayWords("2026-09-07", base), ["9月7日", "7 Sep"]);
});

test("picker matcher finds Chinese, pinyin, typos, non-TGH names, and personal workspace filters out all colleagues and others' agents", { tags: ["ui.solo-copy-guard"] }, () => {
  const index = createMatchIndex([
    { id: "zhou", name: "周牧远", altName: "Zhou Muyuan" },
    { id: "marta", name: "Marta Okafor" },
    { id: "guide", name: "候鸟手册" },
    { id: "pei", name: "林珮瑜" },
    { id: "wu", name: "吳叡人" },
    { id: "yun", name: "贠娟" },
  ]);
  assert.equal(index.search("zmy")[0]?.id, "zhou");
  assert.equal(index.search("houniao")[0]?.id, "guide");
  assert.equal(index.search("mrata")[0]?.id, "marta");
  assert.equal(index.search("linpeiyu")[0]?.id, "pei");
  assert.equal(index.search("wurui")[0]?.id, "wu");
  assert.equal(index.search("yunjuan")[0]?.id, "yun");

  const people: readonly PickerOption[] = [
    { id: "me", label: ["沈以宁", "Shen"], person: { name: "沈以宁", kind: "me" } },
    { id: "colleague", label: ["林澈", "Lin"], person: { name: "林澈", kind: "person" } },
    { id: "my-bot", label: ["AlphainO", "AlphainO"], person: { name: "AlphainO", kind: "agent" } },
    { id: "other-bot", label: ["林的助手", "Lin's bot"], person: { name: "林的助手", kind: "agent", behalf: "林澈" } },
    { id: "broken-bot", label: ["未配置", "Unresolved"], person: { name: "未配置", kind: "agent", unresolved: true } },
  ];
  assert.deepEqual(filterWorkspaceOptions(people, "people", "personal", false).map(o => o.id), ["me", "my-bot", "broken-bot"]);
  assert.deepEqual(filterWorkspaceOptions(people, "people", "personal", true).map(o => o.id), ["me", "my-bot"]);
  assert.deepEqual(filterWorkspaceOptions(people, "people", "team", true).map(o => o.id), ["me", "colleague", "my-bot", "other-bot"]);
});

test("any order of ticks keeps a missing member until explicitly unticked and sends one change in tick order", { tags: ["ui.members-picker"] }, async () => {
  function *orders(length: number): Generator<string[]> {
    if (!length) { yield []; return; }
    for (const before of orders(length - 1)) for (const id of ["a", "b", "c", "none"]) yield [...before, id];
  }
  const event = new Event("click");
  for (const order of orders(4)) {
    const calls: unknown[] = [];
    const draft = new PickerDraft({ selected: ["old", "a"], multiple: true, missing: new Set(["old"]), nobody: "none",
      apply: (change, press) => { assert.ok(press === event); calls.push(change); } });
    for (const id of order) {
      draft.pick(id);
      assert.ok(draft.ids.peek().has("old"));
    }
    assert.equal(calls.length, 0);
    draft.pick("old");
    const chosen = [...draft.ids.peek()];
    assert.ok(await draft.finish(event));
    assert.deepEqual(calls, [{ add: chosen.filter(id => id !== "a"), remove: chosen.includes("a") ? ["old"] : ["old", "a"] }]);
  }
});

test("a refusal preserves the ticks and its reason, prevents overlapping writes and retries as one act", { tags: ["ui.members-picker"] }, async () => {
  const calls: unknown[] = [], event = new Event("click"), reason = { zh: "已锁定", en: "Locked" };
  const draft = new PickerDraft({ selected: [], multiple: true, most: 3, apply: async change => {
    calls.push(change);
    if (calls.length === 1) throw new Refusal("forbidden", reason);
  } });
  for (const id of ["c", "b", "a", "d"]) draft.pick(id);
  const first = draft.finish(event);
  draft.pick("a");
  assert.equal(await draft.finish(event), false);
  assert.equal(await first, false);
  assert.deepEqual(draft.error.peek(), [reason.zh, reason.en]);
  assert.deepEqual([...draft.ids.peek()], ["c", "b", "a"]);
  assert.ok(await draft.finish(event));
  assert.deepEqual(calls, Array(2).fill({ add: ["c", "b", "a"], remove: [] }));
});

test("notes are read in bounded batches, searched beyond the first 150 and checked again at apply", { tags: ["ui.field-pickers"] }, () => {
  let read = 0;
  const latest = { path: "Shore/候鸟手册.md", changed: 8000, also: ["East flyway"] };
  function *files() {
    yield { path: "Archive/Last spring.md", changed: 9000 };
    for (; read < 1024; read++) yield { path: "Log/" + read + ".md", changed: read };
    yield latest;
  }
  const list = new NoteList(files(), { label: { zh: "关联笔记", en: "Link notes" }, linked: () => [], onApply: () => assert.fail() });
  const first = list.find("");
  assert.equal(first.next().value?.rows.length, 150);
  assert.ok(read < 1024);
  const alias = [...list.find("East flyway")].at(-1)!;
  assert.equal(alias.rows[0]?.id, latest.path);
  const all = [...list.find("")].at(-1)!;
  assert.deepEqual([all.total, all.capped, all.rows.length, all.rows[0]?.id], [1025, true, 150, latest.path]);
  const id = latest.path;
  latest.path = "Orbit/Hidden.md";
  assert.throws(() => list.apply([id], new Event("click")), Refusal);
});

test("solo shows only my agents, never names or clears hidden values, and shows nothing without agents", { tags: ["ui.solo-copy-guard", "ui.member-picker"] }, async () => {
  const me = { value: "me", name: "Me", face: { kind: "me" } } as const;
  const calls: unknown[] = [];
  const list = choices({
    label: { zh: "给 Agent", en: "Give to an agent" }, takes: "one",
    people: () => [me,
      { value: "mei", name: "Mei", face: { kind: "person" } },
      { value: "other", name: "Private", face: { kind: "agent", of: "Mei" } },
      { value: "mine", name: "Mine", face: { kind: "agent" } },
    ],
    chosen: () => ["old", "other", "me"], nameOf: () => { throw new Error("A hidden name was read"); },
    onApply: change => calls.push(change),
  }, "solo")!;
  assert.deepEqual(list.options.map(one => one.label[1]), ["Mine"]);
  list.draft.pick(list.options[0]!.id);
  assert.ok(await list.draft.finish(new Event("click")));
  assert.deepEqual(calls, [{ add: ["mine"], remove: [] }]);
  assert.ok(!choices({ label: { zh: "给 Agent", en: "Give to an agent" }, takes: "one", people: () => [me],
    chosen: () => [], nameOf: String, onApply: () => assert.fail() }, "solo"));
});

test("a member with a delivery note is still selectable", { tags: ["ui.member-picker"] }, async () => {
  const changes: unknown[] = [];
  const list = choices({
    label: { zh: "收件人", en: "Recipients" }, takes: "several",
    people: () => [{ value: "gh-lin", name: "Lin", face: { kind: "person" }, note: { zh: "确认后就能收到。", en: "Delivered after confirmation." } }],
    chosen: () => [], nameOf: String, onApply: change => changes.push(change),
  }, "team")!;
  const option = list.options[0]!;
  assert.deepEqual(option.note, ["确认后就能收到。", "Delivered after confirmation."]);
  assert.equal(option.refused, undefined);
  list.draft.pick(option.id);
  assert.ok(await list.draft.finish(new Event("keydown")));
  assert.deepEqual(changes, [{ add: ["gh-lin"], remove: [] }]);
});

test("a single choice replaces, clears only through Unassigned and keeps the slip on false", { tags: ["ui.member-picker"] }, async () => {
  const calls: unknown[] = [], event = new Event("keydown");
  const draft = new PickerDraft({ selected: ["a"], multiple: false, nobody: "none",
    apply: change => { calls.push(change); return false; } });
  draft.pick("b");
  assert.equal(await draft.finish(event), false);
  assert.ok(draft.error.peek());
  draft.pick("none");
  assert.equal(await draft.finish(event), false);
  assert.deepEqual(calls, [{ add: ["b"], remove: ["a"] }, { add: [], remove: ["a"] }]);
});
