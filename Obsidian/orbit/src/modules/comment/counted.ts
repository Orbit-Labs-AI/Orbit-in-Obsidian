import { comments, hiddenBy, orderByMade, threads, type Comment } from "../../contracts/comment.ts";
import type { Target } from "../../contracts/mention.ts";
import { did, type Counted, type CountedSource } from "../../contracts/metrics.ts";
import type { By } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";

const besides = (by: By | null, people: readonly string[]) => [...new Set(people)].filter(person => by?.agent || person !== by?.person);

export const countedComments: CountedSource = {
  read(look) {
    const found: (Counted | null)[] = [], byThread = Map.groupBy(look.all(comments), row => row.thread);
    for (const thread of look.all(threads)) {
      const visible = byThread.get(thread.thread) ?? [];
      if (hiddenBy(thread, visible)) continue;
      let start: Comment | undefined;
      for (const row of visible) if (!start || orderByMade(row, start) < 0) start = row;
      const began = authorOf(start?.$.made)?.person;
      for (const row of visible) {
        const written = did("comment.written", row.$.made, row.$);
        if (!written) continue;
        const reply = start !== row && began && (written.by?.agent || written.by?.person !== began);
        found.push(reply ? { ...written, to: [began], bond: "reply" } : written);
        if (!row.said.names.length) continue;
        const named = row.said.names.map(one => one.target as Target | null);
        for (const person of besides(written.by, named.flatMap(one => one?.to === "person" ? [one.person] : one?.to === "everyone" ? ["everyone"] : []))) found.push({ ...written, metric: "metrics.mentions", to: [person], bond: "mention" });
        for (const one of named) if (one?.to === "agent") found.push({ ...written, metric: "metrics.mentions" });
      }
      if (thread.resolved) found.push(did("comment.resolved", look.wrote(threads, thread.thread, "resolved"), thread.$));
    }
    return found.filter(one => one !== null);
  },
};
