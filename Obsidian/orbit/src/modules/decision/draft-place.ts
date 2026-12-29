import { decisions, type Decision } from "../../contracts/decision.ts";
import { openItem } from "../../contracts/detail.ts";
import type { DraftKey, DraftPlaceCode } from "../../contracts/editor.ts";
import { digest, Refusal, type Context, type Stay } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { poll, showPoll } from "./poll.ts";
import { turn } from "./proposal.ts";
import { links } from "./read.ts";

export function decisionDraftPlace(context: Context): DraftPlaceCode {
  let liveStay: Stay | undefined;
  const speaker = () => (liveStay ??= context.has(screens) ? context.use(screens).stay(context.signal) : undefined) ?? context.own;
  context.defer(() => { liveStay = undefined; });

  const parse = (parts: DraftKey) => {
    if (parts[0] !== "decision") return null;
    if (parts.length === 2 && parts[1]) return { prefix: parts[1], kind: "reason" as const };
    if (parts.length === 3 && parts[1] && parts[2] === "own") return { prefix: parts[1], kind: "own" as const };
    return null;
  };

  const find = (prefix: string): { readonly row: Decision; readonly all: readonly Decision[] } | null => {
    const all = [...context.all(decisions)];
    for (const row of all) {
      if (digest(JSON.stringify([context.me, context.workspace.name, row.key])) === prefix) return { row, all };
    }
    return null;
  };

  return {
    name(parts) {
      const parsed = parse(parts);
      if (!parsed) return undefined;
      const found = find(parsed.prefix);
      if (!found || found.row.$.open.some(one => one.is === "unreadable" || one.is === "incomplete")) return { zh: "决策", en: "Decision" };
      const title = found.row.question.trim();
      if (!title) return { zh: "决策", en: "Decision" };
      if (parsed.kind === "own") return { zh: `投票 · ${title}`, en: `Vote in ${title}` };
      return { zh: `理由 · ${title}`, en: `Reason in ${title}` };
    },
    async open(parts) {
      const parsed = parse(parts);
      if (!parsed) return false;
      const found = find(parsed.prefix);
      if (!found) return false;
      const { row, all } = found;
      if (row.$.open.some(one => one.is === "unreadable" || one.is === "incomplete")) return false;
      const frozen = row.archived || links(all).has(row.key) || row.$.open.some(one => one.is === "other-value");
      if (frozen) return false;
      const team = context.workspace.kind === "team";
      const now = team ? poll(row, context, context.now()) : null;
      const info = now && showPoll(row, now, context.me, true);
      if (parsed.kind === "own") {
        if (!info?.canVote || !row.own) return false;
      } else {
        const deciding = turn(row, now, context.me);
        const owner = !info || info.owner === context.me;
        const carries = owner && now?.state === "decided" && now.count.decidedBy === "votes";
        if (!deciding && !carries) return false;
      }
      try {
        await speaker().call(openItem, { item: row.key, at: parsed.kind === "own" ? "options/own" : "options/reason" });
        return true;
      } catch (error) {
        if (error instanceof Refusal) return false;
        throw error;
      }
    },
  };
}
