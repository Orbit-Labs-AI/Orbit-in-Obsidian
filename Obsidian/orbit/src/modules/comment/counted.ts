import { comments, threads, type Comment, type ThreadKey } from "../../contracts/comment.ts";
import type { Target } from "../../contracts/mention.ts";
import { did, type Counted, type CountedSource } from "../../contracts/metrics.ts";
import type { By } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";

const earlier = (a: Comment, b: Comment) => a.$.made.n - b.$.made.n || (a.comment < b.comment ? -1 : 1);
const besides = (by: By | null, people: readonly string[]) => [...new Set(people)].filter(person => by?.agent || person !== by?.person);

export const countedComments: CountedSource = {
  read(look) {
    const found: (Counted | null)[] = [], rows = [...look.all(comments)], first = new Map<ThreadKey, Comment>();
    for (const row of rows) {
      const known = row.thread && first.get(row.thread);
      if (row.thread && (!known || earlier(row, known) < 0)) first.set(row.thread, row);
    }
    for (const row of rows) {
      const written = did("comment.written", row.$.made, row.$), start = row.thread ? first.get(row.thread) : undefined, began = start && start !== row ? authorOf(start.$.made) : null;
      if (!written) continue;
      const asked = besides(written.by, began ? [began.person] : []);
      found.push(asked.length ? { ...written, to: asked, bond: "reply" } : written);
      const named = row.said.names.map(one => one.target as Target | null);
      for (const person of besides(written.by, named.flatMap(one => one?.to === "person" ? [one.person] : one?.to === "everyone" ? ["everyone"] : []))) found.push({ ...written, metric: "metrics.mentions", to: [person], bond: "mention" });
      for (const one of named) if (one?.to === "agent") found.push({ ...written, metric: "metrics.mentions" });
    }
    for (const row of look.all(threads)) if (row.resolved) found.push(did("comment.resolved", look.wrote(threads, row.thread, "resolved"), row.$));
    return found.filter(one => one !== null);
  },
};
