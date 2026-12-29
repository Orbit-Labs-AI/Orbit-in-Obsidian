import { scores } from "../../../contracts/metrics.ts";
import { pair, BarChart, fill, h, type Words } from "../../../ui/index.ts";
import { points } from "./days.ts";
import type { Widget } from "../widget.ts";
import { changeOf } from "../words.ts";

const name = ({ name }: typeof scores.team[number]): Words => pair(name);

export function members(label: (person: string) => Words, show: (person: string) => void): Widget {
  return {
    id: "members", title: ["成员活跃度", "Member activity"], advanced: true, wide: 4,
    about: ["团队允许按成员查看。每个人从加入或首次有记录那天起计入，安静的日子也算。Agent 不单列。点按姓名查看这一人的统计。", "The team allows member statistics. A person counts from joining or the first record, including quiet days. Agents have no separate row. Press a name to inspect that person’s figures."],
    needs: { metrics: [], also: ["people"] },
    draw({ shown }) {
      const bars = (shown.people ?? []).flatMap(one => {
        if (!one.counted || one.score === null) return [];
        const parts = scores.team.map(part => ({ id: part.id, name: name(part), value: one.parts.find(p => p.id === part.id)?.points ?? 0 }));
        const who = label(one.person);
        return [{
          id: one.person, label: one.before === null ? who : fill(["{who}，{change}", "{who}, {change}"], { who, change: changeOf(one.score, one.before, shown) }),
          value: one.score, parts,
        }];
      });
      return h(BarChart, { title: ["按各自参与的时间计算", "Based on each person’s time in the team"], unit: points, bars, onPick: bar => show(bar.id) });
    },
    rows: ({ shown }) => [
      [["成员", "Member"], ["从哪天起", "Since"], ["活跃度", "Score"], ["上期", "Previous"], ...scores.team.map(name)],
      ...(shown.people ?? []).map(one => [label(one.person), one.since, one.score, one.before, ...scores.team.map(part => one.parts.find(p => p.id === part.id)?.points ?? null)]),
    ],
  };
}
