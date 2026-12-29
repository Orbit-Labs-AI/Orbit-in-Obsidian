import { bonds, type Bond } from "../../../contracts/metrics.ts";
import { fill, type Words } from "../../../ui/index.ts";
import type { Widget } from "../widget.ts";
import { lineOf, numberOf } from "../words.ts";
import { connections } from "./related.ts";

const types = Object.keys(bonds) as Bond[];
const name = (kind: Bond): Words => [bonds[kind].zh, bonds[kind].en];

export function collaboration(label: (person: string) => Words, show: ((person: string) => void) | null, explain: (says: Words) => void): Widget {
  return {
    id: "together", wide: 4, advanced: true, title: ["协作", "Collaboration"],
    about: ["每次提及、投票、共同编辑各计 1，回复或分配计 2，审阅计 3。两人在同一天编辑同一篇笔记算一次，每天最多计 5 次。Agent 不计入。", "Mentions, votes and joint edits count once, replies and assignments twice, reviews three times. Editing the same note on the same day counts once per pair, up to five times a day. Agents don’t count."],
    needs: { metrics: [], also: ["pairs"] },
    draw: ({ shown }) => connections(shown.pairs ?? [], ["一起做事的成员", "Who worked together"], ["分", "points"], (person, pair) => {
      if (show) show(person);
      else explain(lineOf(types.flatMap(kind => pair.by[kind] ? [fill(["{name} {n} 次", "{name}: {n}"], { name: name(kind), n: numberOf(pair.by[kind]!) })] : [])));
    }, label),
    rows: ({ shown }) => [
      [["成员", "Member"], ["协作成员", "Worked with"], ["分值", "Weight"], ...types.map(name)],
      ...(shown.pairs ?? []).map(pair => [label(pair.a), label(pair.b), pair.weight, ...types.map(kind => pair.by[kind] ?? 0)]),
    ],
  };
}
