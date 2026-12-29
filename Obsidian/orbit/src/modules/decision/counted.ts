import { decisions } from "../../contracts/decision.ts";
import { did, type Counted, type CountedSource } from "../../contracts/metrics.ts";
import type { Context, Moment } from "../../kernel/index.ts";
import { poll, settled } from "./poll.ts";
import { links } from "./read.ts";

export const countedDecisions = ({ workspace, now }: Pick<Context, "workspace" | "now">): CountedSource => {
  const team = workspace.kind === "team";
  return {
    read(look) {
      const found: (Counted | null)[] = [], at = now();
      for (const row of look.all(decisions)) {
        found.push(did("decision.started", row.$.made, row.$));
        const current = team ? poll(row, look, at) : null;
        const outcome = current ? current.outcome : settled(row, look, at, false);
        if (current) for (const { voter, at } of current.count.tally.ballots) {
          found.push({ metric: "decision.voted", at, by: { person: voter }, ...row.$.private && { private: true },
            ...current.owner && current.owner !== voter && { to: [current.owner], bond: "vote" } });
        }
        if (outcome && outcome === row.outcome) found.push(did("decision.decided", look.wrote(decisions, row.key, "outcome"), row.$));
        else if (outcome) found.push({ metric: "decision.decided", at: current!.closes as Moment, by: null, ...row.$.private && { private: true as const } });
      }
      return found.filter(one => one !== null);
    },
    now(look) {
      const next = links(look.all(decisions)), at = now();
      let open = 0;
      for (const row of look.all(decisions)) if (!row.archived && !next.has(row.key) && !settled(row, look, at, team)) open += 1;
      return [{ metric: "decision.open", n: open }];
    },
  };
};
