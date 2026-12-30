import {
  copyFound, deleteSearch, forgetSearches, keepRecent, limits, recentSearches, rememberSearch, savedSearches, saveSearch, type Question,
} from "../../../contracts/search.ts";
import { undo, type Rec, type Screen, type Stay } from "../../../kernel/index.ts";
import { asWritten, Button, EmptyState, fill, h, list, pair, PlainField, popover, state, toast, type From, type Line, type Surface, type Words } from "../../../ui/index.ts";
import { chips } from "./chips.ts";
import { hasTerms } from "./field.ts";

type Saved = Rec<typeof savedSearches>;
type Recent = Rec<typeof recentSearches>;
type Entry = Saved | Recent;

const save: Words = ["保存搜索", "Save search"];
const forget: Words = ["从最近的搜索中移除", "Remove from recent searches"];
const forgetAll: Words = ["清除最近的搜索", "Clear recent searches"];

export function history(
  surface: Surface<Screen, Stay>, apply: (next: Question) => void, alert: (error: unknown) => void,
  deletedRevision: (search: Saved["search"]) => Saved["$"]["revision"] | undefined,
) {
  const { screen, stay, ground, life } = surface;
  const saved = surface.live<Saved>(savedSearches, { where: (row: Saved) => row.$.private });
  const recent = surface.live<Recent>(recentSearches);
  const remember = surface.setting(keepRecent);
  const say = (words: Words) => words[ground.host.language.value === "zh" ? 0 : 1];
  const notice = (text: Words) => toast(ground, { key: "search.kept", text });

  let event: Event | undefined;
  for (const type of ["keydown", "click", "auxclick"] as const) life.on(screen.el, type, at => { event = at; }, { capture: true });
  life.own(() => { event = undefined; });
  const opened = (ask: Question, result: Promise<boolean>, from?: From) => {
    const press = remember.peek() && screen.pressed(from?.event ?? (event?.eventPhase ? event : undefined));
    void result.then(async here => {
      if (here && press && !life.ended) await stay.call(rememberSearch, { question: ask }, { press });
    }).catch(alert);
  };

  const remove = async (row: Entry, from: From) => {
    const expect = row.$.revision;
    if ("recent" in row) {
      await stay.call(forgetSearches, { recent: row.recent }, { press: screen.pressed(from.event), expect });
      return;
    }
    const { act } = await stay.call(deleteSearch, { search: row.search }, { expect });
    const revision = deletedRevision(row.search);
    toast(ground, {
      key: row.search, text: ["已删除搜索", "Search deleted"],
      action: act && revision ? {
        label: ["撤销", "Undo"],
        onPress: async from => { await stay.call(undo, { act }, { expect: revision, press: screen.pressed(from.event) }); },
      } : undefined,
    });
  };
  const empty = (items: Readonly<Record<string, Words>>) => {
    const rows: Entry[] = [...saved.value, ...[...recent.value].reverse().sort((a, b) => (b.asked ?? "").localeCompare(a.asked ?? ""))];
    if (!rows.length) return h(EmptyState, {
      reason: ["输入要查找的词，或选择筛选条件。", "Type a word or choose a filter."], icon: "search",
    });
    const summary = (row: Entry) => [row.question.words, ...chips(row.question, items).map(one => say(one.label))].filter(Boolean).join(" · ");
    return list<Entry>({
      label: ["已存和最近的搜索", "Saved and recent searches"], place: "search.kept", rows,
      groups: [
        ...saved.value.length ? [{ id: "saved", name: pair(savedSearches.name!) }] : [],
        ...recent.value.length ? [{ id: "recent", name: pair(recentSearches.name!) }] : [],
      ],
      group: row => "search" in row ? "saved" : "recent", id: row => "search" in row ? row.search : row.recent,
      name: row => "search" in row ? row.name : summary(row),
      more: row => "search" in row && summary(row) ? asWritten(summary(row)) : null,
      facts: [], empty: ["暂无搜索记录", "No searches yet"], onOpen: row => apply(row.question),
      actions: row => [{
        id: "search.remove", icon: "search" in row ? "trash-2" : "x",
        label: "search" in row ? ["删除已存搜索", "Delete saved search"] : forget,
        onPress: from => remove(row, from).catch(alert),
      }],
    });
  };
  const saving = (current: Question) => Object.assign((from: From) => {
    const name = state(current.words.trim().slice(0, limits.name));
    return popover({ title: save, draw: finish => [
      h(PlainField, { first: true, value: name, label: ["名称", "Name"], kind: "words" }),
      h(Button, { tone: "main", label: save, onPress: async () => {
        await stay.call(saveSearch, { name: name.peek(), question: current });
        finish();
        notice(["已保存搜索", "Search saved"]);
      } }),
    ] })(from);
  }, { opens: "dialog" as const });
  const lines = (current: Question): readonly Line[] => {
    const all = recent.value;
    return [
      ...hasTerms(current) ? [{
        id: "search.save", icon: "bookmark", label: save, section: "change" as const, onPress: saving(current),
      }, {
        id: "search.copy", icon: "copy", label: ["复制结果链接", "Copy result links"] as Words, section: "share" as const, onPress: async (from: From) => {
          const { out } = await stay.call(copyFound, current, { press: screen.pressed(from.event) });
          notice(out.copied ? fill(["已复制 {count} 条链接", "Links copied: {count}"], { count: out.copied }) : ["没有可复制的结果", "No results to copy"]);
        },
      }] : [],
      ...all.length ? [{
        id: "search.forget-all", icon: "history", label: forgetAll, section: "danger" as const, onPress: async (from: From) => {
          await stay.call(forgetSearches, {}, { press: screen.pressed(from.event), expect: all.map(row => row.$.revision) });
          notice(["已清除最近的搜索", "Recent searches cleared"]);
        },
      }] : [],
    ];
  };
  return { opened, empty, lines };
}
