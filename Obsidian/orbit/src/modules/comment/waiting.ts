import { comments, openThread, projectThread, threads, type ThreadKey } from "../../contracts/comment.ts";
import { act } from "../../contracts/detail.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import type { Eye, Key, Watch } from "../../kernel/index.ts";
import { authorOf, samePerson, writtenAt } from "../../shared/author.ts";
import { matchesScope, type PrivacyCheck } from "./privacy.ts";
import { standingOf } from "./rules.ts";
import { replyIn } from "./window/sending.ts";

export type NameOfTarget = (on: Key, eye: Eye) => string | null | Promise<string | null>;
const start = (words: string, most: number) => { const all = Array.from(words.replace(/\s+/g, " ").trim()); return all.length > most ? all.slice(0, most - 1).join("") + "…" : all.join(""); };
const means = (target: unknown, me: string) => {
  const { to, person } = (target ?? {}) as { readonly to?: unknown; readonly person?: unknown };
  return to === "everyone" || to === "person" && person === me;
};

export const waitingThreads = (context: Pick<Watch, "me" | "workspace">, nameOf: NameOfTarget = () => null, privacy?: PrivacyCheck): WaitingSource => ({
  async read(look: Eye) {
    const { me } = context, solo = context.workspace.kind === "solo";
    const byThread = Map.groupBy(look.all(comments), row => row.thread);
    const found: Found[] = [];
    for (const current of look.all(threads)) {
      const { thread, visible } = projectThread(look, current, byThread.get(current.thread) ?? []);
      if (!thread || standingOf(thread).is === "resolved") continue;
      const row = visible.at(-1), author = row && authorOf(row.$.made), agent = author?.agent?.id ?? null;
      if (!row || !author || !agent && (solo || samePerson(row.$.made, me))) continue;
      if (!solo && !visible.some(one => {
        const writer = authorOf(one.$.made);
        return writer && (writer.person === me || one.said.names.some(name => means(name.target, me)));
      })) continue;
      const scope = privacy ? await privacy(thread.on, look) : undefined;
      if (scope !== undefined && !matchesScope(scope, thread)) continue;
      const where = await nameOf(thread.on, look), said = start(row.said.text, limits.title);
      found.push({
        entry: `answer/${thread.thread}`, round: row.comment, kind: !agent && row.said.names.some(name => means(name.target, me)) ? "mention" : "answer",
        item: thread.thread, title: said, line: null, where: where ?? (look.nameOf(thread.on) === thread.on ? null : look.nameOf(thread.on)),
        since: writtenAt(row.$.made), due: null, from: { person: author.person, agent, ...author.agent?.model ? { model: author.agent.model } : {} }, revision: thread.$.revision,
        private: !privacy || Boolean(thread.$.private) || Boolean(row.$.private) || scope !== "shared",
      });
    }
    return { entries: found };
  },
  opens: ({ item }) => act(openThread, { thread: item as ThreadKey }, []),
  reply: ({ item }, stay) => replyIn(stay, item as ThreadKey),
});
