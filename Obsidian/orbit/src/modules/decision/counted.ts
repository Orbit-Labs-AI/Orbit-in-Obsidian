import { decisions, standing } from "../../contracts/decision.ts";
import { did, type Counted, type CountedSource } from "../../contracts/metrics.ts";
import { links, stateOf } from "./read.ts";

export const countedDecisions: CountedSource = {
  read(look) {
    const found: (Counted | null)[] = [];
    for (const row of look.all(decisions)) {
      found.push(did("decision.started", row.$.made, row.$));
      if (standing(row)) found.push(did("decision.decided", look.wrote(decisions, row.key, "outcome"), row.$));
    }
    return found.filter(one => one !== null);
  },
  now(look) {
    const next = links(look.all(decisions));
    let open = 0;
    for (const row of look.all(decisions)) if (!row.archived && stateOf(row, next.has(row.key)) === "open") open += 1;
    return [{ metric: "decision.open", n: open }];
  },
};
