import { fileKinds, question, type Question } from "../../../contracts/search.ts";
import { asWritten, Button, Checkbox, fill, FilterChip, h, pair, Picker, PlainField, popover, state, type Words } from "../../../ui/index.ts";

type Names = Readonly<Record<string, Words>>;
type Changed = NonNullable<Question["changed"]>;

const named = (options: Readonly<Record<string, { zh: string; en: string }>>): Names =>
  Object.fromEntries(Object.entries(options).map(([id, label]) => [id, pair(label)]));
const files = named(fileKinds), orders = named(question.fields.order.options!);
const fileGroup: Words = ["文件", "Files"], itemGroup: Words = ["条目", "Items"];
const match: Words = ["区分大小写", "Match case"], reverse: Words = ["反向排列", "Reverse order"];
const recent = {
  today: ["今天", "Today"], yesterday: ["昨天", "Yesterday"], "this-week": ["本周", "This week"],
  "this-month": ["本月", "This month"], "this-year": ["今年", "This year"],
} as const;

function when(changed: Changed): Words {
  if ("ref" in changed) return changed.ref === "last-days"
    ? fill(["最近 {n} 天", changed.days === 1 ? "Last 1 day" : "Last {n} days"], { n: changed.days }) : recent[changed.ref];
  if (changed.from && changed.to) return asWritten(`${changed.from} – ${changed.to}`);
  return changed.from ? fill(["自 {day} 起", "Since {day}"], { day: changed.from })
    : fill(["截至 {day}", "Through {day}"], { day: changed.to! });
}

export function chips(ask: Question, items: Names) {
  const result: { label: Words; without: Question }[] = [];
  const { kinds = [], ...rest } = ask;
  for (const kind of kinds) {
    const left = kinds.filter(other => other !== kind);
    result.push({ label: items[kind] ?? files[kind] ?? asWritten(kind), without: left.length ? { ...rest, kinds: left } : rest });
  }
  const add = (key: keyof Omit<Question, "words" | "kinds">, label: Words) => {
    const without = { ...ask };
    delete without[key];
    result.push({ label, without });
  };
  if (ask.path) add("path", fill(["在 {path} 中", "In {path}"], { path: ask.path }));
  if (ask.changed) add("changed", when(ask.changed));
  if (ask.matchCase) add("matchCase", match);
  if (ask.order && ask.order !== "fit") add("order", orders[ask.order]!);
  if (ask.reverse) add("reverse", reverse);
  if (ask.hops) add("hops", fill(["再走 {n} 步", "{n} steps on"], { n: ask.hops }));
  return result;
}

export function filters(ask: Question, items: Names, apply: (next: Question) => void) {
  const title: Words = ["筛选和排序", "Filter and sort"];
  const options = (names: Names) => Object.entries(names).map(([id, label]) => ({ id, label }));
  const kindOptions = [
    ...Object.entries(files).map(([id, label]) => ({ id, label, group: fileGroup })),
    ...Object.entries(items).map(([id, label]) => ({ id, label, group: itemGroup })),
  ];
  const open = popover({ title, draw: close => {
    const dates: Record<string, Changed> = {
      ...Object.fromEntries(Object.keys(recent).map(ref => [ref, { ref }])),
      week: { ref: "last-days", days: 7 }, month: { ref: "last-days", days: 30 },
    };
    let current = "";
    if (ask.changed) {
      current = Object.keys(dates).find(id => JSON.stringify(dates[id]) === JSON.stringify(ask.changed)) ?? "other";
      if (current === "other") dates.other = ask.changed;
    }
    const kinds = state([...(ask.kinds ?? [])]), path = state(ask.path ?? ""), changed = state(current);
    const order = state<string>(ask.order ?? "fit"), back = state(!!ask.reverse), exact = state(!!ask.matchCase), hops = state(String(ask.hops ?? ""));
    const use = () => {
      const time = dates[changed.peek()], sort = order.peek() as NonNullable<Question["order"]>;
      apply({
        words: ask.words, ...kinds.peek().length && { kinds: kinds.peek() },
        ...path.peek().trim() && { path: path.peek().trim() }, ...time && { changed: time },
        ...sort !== "fit" && { order: sort }, ...back.peek() && { reverse: true }, ...exact.peek() && { matchCase: true },
        ...hops.peek() && { hops: Number(hops.peek()) },
      });
      close();
    };
    return [
      h(Picker, { label: ["类型", "Kind"], placeholder: ["所有类型", "All kinds"], options: kindOptions, multiple: true, selected: kinds }),
      h(PlainField, { label: ["文件夹或文件", "Folder or file"], kind: "path", value: path, clearable: true }),
      h(Picker, {
        label: ["修改时间", "Changed"], placeholder: ["不限时间", "Any time"], clearable: true, value: changed,
        options: Object.entries(dates).map(([id, time]) => ({ id, label: when(time) })),
      }),
      h(Picker, { label: ["排序", "Sort"], value: order, options: options(orders) }),
      h(Checkbox, { label: reverse, checked: back }), h(Checkbox, { label: match, checked: exact }),
      h(Picker, {
        label: ["从结果再往外走", "Go on from the finds"], placeholder: ["不走", "None"], clearable: true, value: hops,
        options: [{ id: "1", label: ["一步", "One step"] }, { id: "2", label: ["两步", "Two steps"] }],
      }),
      h(Button, { label: ["应用", "Apply"], onPress: use, tone: "main" }),
    ];
  } });
  const active = chips(ask, items);
  return {
    tool: { id: "search.filter", icon: "list-filter", label: title, count: active.length || undefined, onPress: open },
    counts: active.map(({ label, without }) => h(FilterChip, { label, onRemove: () => apply(without) })),
  };
}
