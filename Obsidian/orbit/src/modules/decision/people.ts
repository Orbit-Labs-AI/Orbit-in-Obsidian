import { decisions } from "../../contracts/decision.ts";
import { tasks } from "../../contracts/task.ts";
import type { Context, Stay } from "../../kernel/index.ts";
import { personNames, type PersonNames } from "../../ui/index.ts";
import { breakerOf, known, ownerOf, type Who } from "./poll.ts";

export interface People extends PersonNames {
  /** Whoever is named in a decision or a task that this person can see. */
  known(stay: Stay): readonly string[];
}

export const people = (context: Context, who?: Who): People => ({
  ...personNames(context),
  known(stay) {
    const found = new Set([stay.me]);
    for (const row of stay.all(decisions)) for (const one of [ownerOf(row, who), breakerOf(row, who), ...row.voters, ...Object.keys(row.ballots)]) found.add(one);
    for (const { assignees } of stay.all(tasks)) for (const one of assignees) if (one.to === "person") found.add(one.person);
    return [...found].filter(known);
  },
});
