import type { moves, outcomes } from "../../contracts/lifecycle.ts";
import type { Rec } from "../../kernel/index.ts";

type Move = Rec<typeof moves>;
type Outcome = Rec<typeof outcomes>;

export function resolvedMembers(row: Move, result: Outcome | undefined) {
  const routes = new Map(result?.routes?.map(item => [item.path, item.to]));
  return row.along.map(item => ({ ...item, to: routes.get(item.path) ?? item.to }));
}

export function approvedFiles(row: Move, result: Outcome | undefined) {
  const along = resolvedMembers(row, result);
  return row.folder ? along : [
    { path: row.path, to: result?.destination ?? row.destination, evidence: row.evidence },
    ...along,
  ];
}
