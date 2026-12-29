import { commentRefusals, comments, threads, visibleThread, type CommentKey, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import { isItem, itemScope, writable, type Discussions } from "./items.ts";
import { Refusal, type Act, type Eye, type Key, type Look, type Tx } from "../../kernel/index.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";
import type { DeleteRefusal } from "./rules.ts";

export type DiscussionChange = "content" | "visibility";
export type CurrentPrivacy = (target: Key, change?: DiscussionChange, eye?: Look) => TargetPrivacy;
export type PrivacyCheck = (target: Key, eye: Eye, change?: DiscussionChange) => TargetPrivacy | Promise<TargetPrivacy>;
export type Destination = { readonly on: Key; readonly private: boolean; readonly resolveAll?: boolean };

export function matchesScope(scope: TargetPrivacy, row: Thread, change: DiscussionChange = "content"): boolean {
  if (scope === (row.$.private ? "private" : "shared")) return true;
  return change === "visibility" && scope === "private" && !row.$.private && row.on.startsWith("file:");
}

function refused(): never {
  throw new Refusal("private", commentRefusals.private);
}

function destinationOf(row: Thread): Key {
  if (!row.on || row.$.open.some(issue => "field" in issue && issue.field === "on")) refused();
  return row.on;
}

export function allowDelete(problem: DeleteRefusal | null) {
  if (problem) throw new Refusal(problem, commentRefusals[problem]);
}

export function destinations(items: Discussions, privacy?: PrivacyCheck, current?: CurrentPrivacy, change: DiscussionChange = "content") {
  const check = async (on: Key, eye: Eye, row?: Thread): Promise<Destination> => {
    const scope = isItem(on) ? itemScope(writable(await items.ask(on, eye))) : await privacy?.(on, eye, change);
    if (!scope || scope === "unknown" || row && !matchesScope(scope, row, change)) refused();
    return { on, private: scope === "private" };
  };

  const verify = (plan: Destination | null, on: Key, eye: Look, row?: Thread): Destination => {
    if (!plan || plan.on !== on) refused();
    const scope = plan.private ? "private" : "shared";
    if (row && !matchesScope(scope, row, change)) refused();
    if (isItem(on)) {
      const talk = writable(items.current(on, eye));
      if (itemScope(talk) !== scope) refused();
      return { ...plan, resolveAll: talk.resolveAll === true };
    } else if (current && current(on, change, eye) !== scope) refused();
    return plan;
  };

  const checkUndo = async (act: Act, eye: Eye) => {
    const change = act.do.find(c => c.in === threads.id);
    const id = act.do.find(c => c.in === comments.id)?.id as CommentKey | undefined;
    const live = id && eye.get(comments, id);
    const comment = live ?? (id && eye.deleted(comments, id));
    const thread = (change?.id as ThreadKey | undefined) ?? comment?.thread;
    const row = thread && (eye.get(threads, thread) ?? eye.deleted(threads, thread));
    if (!row || id && (!comment || comment.thread !== row.thread || comment.$.private !== row.$.private)) refused();
    const on = destinationOf(row);
    const plan = await check(on, eye, row);
    if (!isItem(on)) verify(plan, on, eye, row);
  };

  const onThread = <I extends { readonly thread: ThreadKey }, O = void>(
    work: (tx: Tx, input: I, row: Thread, place: Destination) => O,
    onMissing?: (tx: Tx, input: I) => void,
    includeHidden = false,
  ) => ({
    checkUndo,
    ...change === "visibility" && current ? {} : {
      async look(input: I, eye: Eye): Promise<Destination | null> {
        const row = eye.get(threads, input.thread);
        return row ? check(destinationOf(row), eye, row) : null;
      },
    },
    do(tx: Tx, input: I, plan: Destination | null): O {
      const live = includeHidden ? tx.get(threads, input.thread) : visibleThread(tx, input.thread);
      if (!live) {
        onMissing?.(tx, input);
        throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" }, { in: threads.id, id: input.thread });
      }
      const on = destinationOf(live);
      if (change === "visibility" && current) {
        const privacy = isItem(on) ? itemScope(writable(items.current(on, tx.visible))) : current(on, change, tx.visible);
        if (!matchesScope(privacy, live, change)) refused();
        return work(tx, input, live, { on, private: privacy === "private" });
      }
      return work(tx, input, live, verify(plan, on, tx.visible, live));
    },
  });

  return { check, checkUndo, onThread, verify };
}
