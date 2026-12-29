import { oldMoveWriter, oldOutcomeWriter, type moves, type outcomes } from "../../contracts/lifecycle.ts";
import type { OldKind } from "../../contracts/old-records.ts";
import { earlierActions, lifecycleIssue, lifecyclePath as accepts } from "../../contracts/old-lifecycle.ts";
import { Refusal } from "../../kernel/index.ts";
import { earlierChecks } from "../../shared/old-documents.ts";

export const oldOutcomes: OldKind<typeof outcomes> = {
  writer: oldOutcomeWriter, feature: oldOutcomeWriter.team.feature, accepts,
  async *read(source) {
    for await (const one of earlierActions(source, earlierChecks)) if ("key" in one) yield {
      key: one.key, private: one.private,
      record: { ...one.record, values: { state: "applied", destination: one.to, left: [], back: [] } },
    };
  },
};

export function oldMoves(proof: (path: string) => Promise<string>): OldKind<typeof moves> {
  return {
    writer: oldMoveWriter, feature: oldMoveWriter.team.feature, accepts,
    async *read(source) {
      for await (const one of earlierActions(source, earlierChecks)) {
        if (!("key" in one)) { yield one; continue; }
        const { path, to, entry } = one;
        let evidence = "";
        if (to) try { evidence = await proof(to); } catch (error) {
          if (!(error instanceof Refusal) || error.code !== "outdated") throw error;
          yield lifecycleIssue(entry.source);
          continue;
        }
        yield { key: one.key, private: one.private, record: { ...one.record, values: {
          action: entry.action === "archive" ? "archive" : "delete", path, destination: to, folder: false, evidence,
          along: [], taken: entry.taken, ...(to && { file: source.file(to, entry.at) }),
        } } };
      }
    },
  };
}
