import { automationDialog, automations, automationsPart, runs, skips, startOf, turnOff, type Automation, type Run } from "../../contracts/flow.ts";
import type { Line, Lines, Words } from "../../kernel/index.ts";

const SHOWN = 90;
const short = (text: string) => { const line = text.trim().replace(/\s+/g, " "); return line.length > SHOWN ? `${line.slice(0, SHOWN - 1)}…` : line; };

/** The sentence a person reads: what happens, then what the agent is asked. */
export function sentenceOf({ when, ask }: Pick<Automation, "when" | "ask">): Words {
  const name = startOf(when)?.name ?? { zh: when, en: when };
  return { zh: `${name.zh}：请 AlphainO “${short(ask)}”`, en: `${name.en}: ask AlphainO “${short(ask)}”` };
}
export function stateOf({ agreed }: Pick<Automation, "agreed">, last: Pick<Run, "state" | "why"> | undefined): Words {
  if (!agreed) return { zh: "已关闭", en: "Off" };
  if (last?.state !== "skipped" || !last.why) return { zh: "已开启", en: "On" };
  return { zh: `已开启，上次没有执行：${skips[last.why].zh}`, en: `On, but skipped last time: ${skips[last.why].en}` };
}

export function linesOf(all: readonly Automation[], ran: readonly Run[]): readonly Line[] {
  const add = { opens: automationDialog, input: {}, name: { zh: "添加自动化", en: "Add an automation" }, icon: "plus" };
  if (!all.length) return [{
    kind: "says", id: "flow.none", says: { zh: "某件事发生时，AlphainO 可以自动处理。{add}", en: "AlphainO can act by itself when something happens. {add}" },
    places: { add: { words: { zh: "添加第一条", en: "Add the first one" }, act: add } },
  }];
  return [
    ...all.map((one): Line => ({
      kind: "item", id: one.automation, icon: automationsPart.icon, name: sentenceOf(one),
      beside: stateOf(one, ran.filter(run => run.automation === one.automation).toSorted((a, b) => a.at < b.at ? 1 : -1)[0]),
      opens: { opens: automationDialog, input: { automation: one.automation } },
      ...one.agreed && { acts: [{ by: turnOff, input: { automation: one.automation } }] },
    })),
    { kind: "act", id: "flow.add", act: add },
  ];
}

export const drawPage: Lines = (stay, show) => {
  let all: readonly Automation[] = [], ran: readonly Run[] = [];
  const tell = () => show(linesOf(all, ran));
  const stops = [stay.live(automations, {}, rows => { all = rows; tell(); }), stay.live(runs, {}, rows => { ran = rows; tell(); })];
  return () => { for (const stop of stops) stop(); };
};
