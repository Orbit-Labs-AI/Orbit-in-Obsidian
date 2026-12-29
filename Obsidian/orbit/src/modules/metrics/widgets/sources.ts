import { writers, type Writer } from "../../../contracts/metrics.ts";
import type { Day } from "../../../kernel/index.ts";
import { pair, BarChart, h, type BarPart, type ChartTone, type Words } from "../../../ui/index.ts";
import { eachDay, type Seen, type Widget } from "../widget.ts";
import { dateColumn } from "./days.ts";
import { dayOf } from "../words.ts";
import { categories } from "../writing.ts";

const tones: Record<Writer, ChartTone> = { own: "here", agent: "ai", outside: "ink", bulk: "soft" };
export function writerNames(own: boolean) {
  return categories.map(([id]): Words => {
    const name = own ? writers[id].alone : writers[id];
    return pair(name);
  });
}

export function stack(names: readonly Words[], values: readonly (number | null)[]) {
  const parts: BarPart[] = categories.map(([id], i) => ({ id, name: names[i]!, value: values[i] ?? 0, tone: tones[id] }));
  return { value: parts.reduce((sum, part) => sum + part.value, 0), parts };
}

function daily({ period }: Seen) {
  const values = categories.map(([, id]) => eachDay(period, id));
  return (period.days ?? []).map((date, i) => ({ date, numbers: values.map(series => series[i] ?? null) }));
}

export function sources(own: boolean): Widget {
  const names = writerNames(own);
  return {
    id: "sources", title: ["写作来源", "Writing sources"], wide: 4,
    needs: { metrics: categories.map(([, id]) => id), also: ["days"] },
    about: own
      ? ["在编辑器里输入、粘贴和点按 Orbit 写入的字算作我写的。Agent 写入单列。其他程序的修改归为外部写入，单篇一次增加或删除超过 200 字的单列为批量写入。同步过来的修改只补没有其他统计的日期。属性不算。", "Typing, pasting and changes made by pressing a button count as yours. Agent changes count separately. Other programs count as outside, or as bulk when one change adds or removes more than 200 words in a note. Changes arriving by sync fill only otherwise unrecorded days. Properties don’t count."]
      : ["Git 里标明编辑器写入的归作者，标明 Agent 辅助的归 Agent。来源不明时，单篇一次增删都不超过 200 字的算作者写入，更大的算批量写入。设备和 Git 都统计到同一篇笔记时，同一天同一作者只取修改较多的一份。", "Git credits editor changes to their authors and assisted changes to agents. An unmarked edit counts for its author unless it adds or removes more than 200 words in one note, in which case it counts as bulk. When devices and Git both report a note, only the larger change per author and day counts."],
    draw(seen) {
      const bars = daily(seen).flatMap(({ date, numbers }) => numbers.every(n => n === null) ? [] : [
        { id: date, date, label: dayOf(date), ...stack(names, numbers) },
      ]);
      return h(BarChart, { title: ["每天写入的字数", "Words added each day"], unit: ["字", "words"], orientation: "vertical", bars,
        ...seen.day && { selected: seen.day }, onPick: bar => { if (bar.date) seen.choose(bar.date as Day); } });
    },
    rows: seen => [[dateColumn, ...names], ...daily(seen).map(({ date, numbers }) => [date, ...numbers])],
  };
}
