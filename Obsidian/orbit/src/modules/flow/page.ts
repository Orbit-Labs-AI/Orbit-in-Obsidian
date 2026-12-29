import { automationDialog, automations, isOn, runs, skips, startOf, type Automation, type Run } from "../../contracts/flow.ts";
import type { Line, Lines, Words } from "../../kernel/index.ts";

const SHOWN = 90;
const short = (text: string) => { const line = text.trim().replace(/\s+/g, " "); return line.length > SHOWN ? `${line.slice(0, SHOWN - 1)}…` : line; };

/** The sentence a person reads: what happens, then what the agent is asked. */
export function sentenceOf({ when, ask }: Pick<Automation, "when" | "ask">): Words {
  const name = startOf(when)?.name ?? { zh: when, en: when };
  return { zh: `${name.zh}：请 AlphainO “${short(ask)}”`, en: `${name.en}: ask AlphainO “${short(ask)}”` };
}
export function stateOf(one: Automation, me: string, last?: Pick<Run, "state" | "why">): Words {
  if (!isOn(one, me)) return { zh: "已关闭", en: "Off" };
  if (last?.state !== "skipped" || !last.why) return { zh: "已开启", en: "On" };
  return { zh: `已开启，上次没有执行：${skips[last.why].zh}`, en: `On, but skipped last time: ${skips[last.why].en}` };
}

export function linesOf(all: readonly Automation[], me: string, ran: readonly Run[]): readonly Line[] {
  return [
    {
      kind: "row", id: "flow.add", name: { zh: "自动化", en: "Automations" },
      what: { zh: "选择一件事和一段要求；这件事发生时，AlphainO 按要求自动处理。每条自动化可以单独修改或停用。", en: "Choose an event and write a request; AlphainO carries it out whenever that event happens. Each automation can be changed or turned off on its own." },
      control: { words: { zh: "添加", en: "Add" }, act: { opens: automationDialog, input: {}, name: { zh: "添加自动化", en: "Add an automation" } } },
    },
    ...all.map((one): Line => ({
      kind: "item", id: one.automation, name: sentenceOf(one),
      beside: stateOf(one, me, ran.filter(run => run.automation === one.automation).toSorted((a, b) => a.at < b.at ? 1 : -1)[0]),
      acts: [{ opens: automationDialog, input: { automation: one.automation }, name: { zh: "修改", en: "Change" }, icon: "pencil" }],
    })),
  ];
}

export const drawPage: Lines = (stay, show) => {
  let all: readonly Automation[] = [], ran: readonly Run[] = [];
  const tell = () => show(linesOf(all, stay.me, ran));
  const stops = [stay.live(automations, {}, rows => { all = rows; tell(); }), stay.live(runs, {}, rows => { ran = rows; tell(); })];
  return () => { for (const stop of stops) stop(); };
};
