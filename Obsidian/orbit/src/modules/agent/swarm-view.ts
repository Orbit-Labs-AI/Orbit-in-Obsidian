import { isActive, reasons, requestsBy, states } from "../../contracts/agent.ts";
import { listParts, programKinds, stopPart, type CostRecord, type ProgramKind, type SwarmPartRow } from "../../contracts/crew.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { Refusal, type Draw, type Of } from "../../kernel/index.ts";
import { ActionRow, Button, Disclosure, asWritten, fill, h, mount, sentence, state, type Child, type From, type Host, type Words } from "../../ui/index.ts";

type Summary = Of<typeof listParts.output>;
type Row = Summary["parts"][number] | SwarmPartRow;
const costOf = (cost: CostRecord | null | undefined): Words | null => {
  if (!cost || cost.amount === null) return null;
  const amount = [cost.amount, cost.currency].filter(value => value !== null).join(" ");
  return cost.source === "estimated" ? [`约 ${amount}`, `about ${amount}`] : asWritten(amount);
};
const written = ({ zh, en }: { zh: string; en: string }): Words => [zh, en];

export function partRows(rows: readonly Row[], total: CostRecord | null, stop: (part: Row["part"]) => (from: From) => Promise<void>, folded = true): Child {
  if (!rows.length) return null;
  const cost = costOf(total), title = fill(["Swarm · {n} 项", rows.length === 1 ? "1 subtask" : "{n} subtasks"], { n: rows.length });
  const summary: Words = cost ? [`${title[0]} · ${cost[0]}`, `${title[1]} · ${cost[1]}`] : title;
  const draw = () => rows.map(row => {
    const doing = isActive(row.state), agent = Object.hasOwn(programKinds, row.agent) ? written(programKinds[row.agent as ProgramKind]) : asWritten(row.agent);
    const now = doing && row.activity ? asWritten(row.activity) : written(row.why ? reasons[row.why] : states[row.state]);
    const said = "result" in row && row.result ? asWritten(row.result) : null, paid = costOf(row.cost);
    return h(ActionRow, { key: row.part, label: agent },
      sentence(["{agent} · {task}", "{agent} · {task}"], { agent, task: row.title }),
      sentence(["{now}", "{now}"], { now }, "side"),
      said && sentence(["{said}", "{said}"], { said }, "side"),
      paid && sentence(["{paid}", "{paid}"], { paid }, "side"),
      doing && h(Button, { label: ["停止", "Stop"], icon: "circle-stop", onPress: stop(row.part) }));
  });
  return folded && !rows.some(row => isActive(row.state))
    ? h(Disclosure, { key: rows[0]!.root, place: "agent.swarm", label: summary, folds: [{ id: "parts", says: summary, draw }] })
    : [cost && sentence(["{summary}", "{summary}"], { summary }, "side"), ...draw()];
}

export const drawSwarm = (host: () => Host): Draw => (screen, stay) => {
  const { request: root } = screen.input as { request: RequestKey };
  mount(host(), screen, stay, ({ watch }) => {
    const problem = state<Words | null>(null);
    const summary = watch<Summary | null>(show => stay.answer(listParts, { root }, show, error => { problem.value = error instanceof Refusal ? written(error.says) : ["无法读取 Swarm 进度。", "Cannot read Swarm progress."]; }), null);
    const stop = (part?: Row["part"]) => async ({ event }: From): Promise<void> => {
      problem.value = null;
      try {
        if (part) await stay.call(stopPart, { part }, { press: screen.pressed(event) });
        else await requestsBy(stay, () => screen.pressed(event)).stop(root);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        problem.value = written(error.says);
      }
    };
    return () => {
      const data = summary.value;
      return [
        problem.value && sentence(["{why}", "{why}"], { why: problem.value }, "side"),
        data?.active ? h(Button, { label: ["全部停止", "Stop all"], icon: "circle-stop", onPress: stop() }) : null,
        data && (data.parts.length ? partRows(data.parts, data.totalCost, stop, false) : sentence(["这个请求没有 Swarm 子任务。", "This request has no Swarm subtasks."], {}, "side")),
      ];
    };
  });
};
