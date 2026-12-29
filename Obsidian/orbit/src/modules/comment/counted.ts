import { comments, projectThread, threads, type Comment } from "../../contracts/comment.ts";
import type { Target } from "../../contracts/mention.ts";
import { did, type Counted, type CountedSource } from "../../contracts/metrics.ts";
import type { By } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";

const earlier = (a: Comment, b: Comment) => a.$.made.n - b.$.made.n || (a.comment < b.comment ? -1 : 1);
const besides = (by: By | null, people: readonly string[]) => [...new Set(people)].filter(person => by?.agent || person !== by?.person);

export const countedComments: CountedSource = {
  read(look) {
    const found: (Counted | null)[] = [], byThread = Map.groupBy(look.all(comments), row => row.thread);
    for (const threadRow of look.all(threads)) {
      const { thread, visible } = projectThread(look, threadRow, byThread.get(threadRow.thread) ?? []);
      if (!thread) continue;
      let start: Comment | undefined;
      for (const row of visible) if (!start || earlier(row, start) < 0) start = row;
      for (const row of visible) {
        const written = did("comment.written", row.$.made, row.$), began = start && start !== row ? authorOf(start.$.made) : null;
        if (!written) continue;
        const asked = besides(written.by, began ? [began.person] : []);
        found.push(asked.length ? { ...written, to: asked, bond: "reply" } : written);
        const named = row.said.names.map(one => one.target as Target | null);
        for (const person of besides(written.by, named.flatMap(one => one?.to === "person" ? [one.person] : one?.to === "everyone" ? ["everyone"] : []))) found.push({ ...written, metric: "metrics.mentions", to: [person], bond: "mention" });
        for (const one of named) if (one?.to === "agent") found.push({ ...written, metric: "metrics.mentions" });
      }
      if (thread.resolved) found.push(did("comment.resolved", look.wrote(threads, thread.thread, "resolved"), thread.$));
    }
    return found.filter(one => one !== null);
  },
};
