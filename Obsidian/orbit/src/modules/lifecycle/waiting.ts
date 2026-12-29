import { inboxModule, limits, markOf, marks, ring, type WaitingSource } from "../../contracts/inbox.ts";
import { moves } from "../../contracts/lifecycle.ts";
import { digest, type Eye } from "../../kernel/index.ts";
import { candidates, operationsToCheck, providers, type Check } from "./finds.ts";

const entry = "lifecycle:settle";

function roundFor(look: Eye, keys: string[], since: string | null, alone: boolean, personal: boolean) {
  const { person, agent } = look.by;
  const mark = look.get(marks, markOf(person, null, entry, alone, personal));
  const own = agent ? look.get(marks, markOf(person, agent.id, entry, alone, personal)) : mark;
  const last = mark?.awayMark?.round ?? own?.readMark?.round ?? mark?.round;
  const current = keys.sort().join(",");
  if (last?.startsWith("set:")) {
    const previous = new Set(last.slice(4).split(","));
    if (keys.every(key => previous.has(key))) return last;
  }
  if (last?.startsWith("many:")) {
    const [, count, latest] = last.split(":");
    if (keys.length < Number(count) && Date.parse(since ?? "") <= Number(latest)) return last;
  }
  return current.length + 4 <= limits.round ? "set:" + current
    : "many:" + keys.length + ":" + (since ? Date.parse(since) : 0) + ":" + digest(current);
}

export function waitingForItems(check: Check): WaitingSource {
  const { context } = check;
  return {
    async read(look) {
      if (!check.ready()) return { entries: [] };
      const items = candidates(check, look, await providers(check));
      const { issues, next } = operationsToCheck(context, look);
      let since: string | null = null;
      const keys = items.map(({ module, id, linked }) => {
        const acts = linked.map(({ source }) => {
          const { act, at } = source.$.last;
          if (at && (!since || at > since)) since = at;
          return act;
        });
        return digest(JSON.stringify([module, id, acts.sort()]));
      });
      for (const issue of issues) {
        keys.push(digest(JSON.stringify([issue.of, issue.ticket])));
      }
      if (!keys.length) return { entries: [], next };
      const count = keys.length;
      const personal = items.some(item => item.private) || issues.some(issue => issue.ticket && look.get(moves, issue.ticket)?.$.private);
      const round = roundFor(look, keys, since, context.workspace.kind === "solo", personal);
      return {
        entries: [{
          entry, item: entry, round, private: personal, kind: "settle", since,
          title: context.say({ en: count === 1 ? "1 item needs your decision" : `${count} items need your decision`, zh: `有 ${count} 项需要你决定` }),
          line: context.say({ en: "Check items without a note, interrupted moves, and archived files past their retention period.", zh: "查看失去笔记的条目、中断的移动和超过保留期的归档文件。" }),
          where: null, due: null, from: null, revision: null,
        }],
        next,
      };
    },
  };
}

export function wakeInbox(check: Check) {
  const { context } = check;
  if (!check.ready() || !context.isOn(inboxModule)) return;
  context.work.once("refresh-inbox", "soon", async caller => {
    await caller.call(ring, { at: new Date(context.now()).toISOString() });
  });
}
