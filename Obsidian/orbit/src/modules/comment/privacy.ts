import { commentRefusals, comments, readThread, threads, visibleThread, type CommentKey, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import { Refusal, type Act, type By, type Eye, type Key, type Tx } from "../../kernel/index.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";
import { canRestoreComment, checkDeleteRight, checkDeleteThreadRight, type AuthorCredit, type DeleteRefusal } from "./rules.ts";

export type PrivacyCheck = (target: Key, eye: Eye) => TargetPrivacy | Promise<TargetPrivacy>;
export type Destination = { readonly on: Key; readonly private: boolean };

export function matchesScope(scope: TargetPrivacy, row: Thread): boolean {
  return scope === (row.$.private ? "private" : "shared");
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

export function destinations(creditOf: (by: By) => AuthorCredit, privacy?: PrivacyCheck, current?: (on: Key, includeGone?: boolean) => TargetPrivacy) {
  const check = async (on: Key, eye: Eye, row?: Thread): Promise<Destination> => {
    const scope = await privacy?.(on, eye);
    if (!scope || scope === "unknown" || row && !matchesScope(scope, row)) refused();
    return { on, private: scope === "private" };
  };

  const verify = (plan: Destination | null, on: Key, row?: Thread): Destination => {
    if (!plan || plan.on !== on || row && plan.private !== row.$.private) refused();
    if (current && current(on) !== (plan.private ? "private" : "shared")) refused();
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
    verify(await check(on, eye, row), on, row);
    const credit = creditOf(eye.by);
    if (live) allowDelete(checkDeleteRight(live, eye.by, credit));
    else if (comment && !canRestoreComment(comment, eye.by, credit)) throw new Refusal("not-yours", commentRefusals["not-yours"]);
    if (change && Object.entries(change.set).some(([field, value]) => field.startsWith("covered/") && value === null)) {
      allowDelete(checkDeleteThreadRight(row, readThread(eye, row.thread).visible, eye.by, credit));
    }
  };

  const onThread = <I extends { readonly thread: ThreadKey }, O = void>(
    work: (tx: Tx, input: I, row: Thread) => O,
    onMissing?: (tx: Tx, input: I) => void,
    includeHidden = false,
  ) => ({
    checkUndo,
    async look(input: I, eye: Eye): Promise<Destination | null> {
      const row = eye.get(threads, input.thread);
      return row ? check(destinationOf(row), eye, row) : null;
    },
    do(tx: Tx, input: I, plan: Destination | null): O {
      const live = includeHidden ? tx.get(threads, input.thread) : visibleThread(tx, input.thread);
      if (!live) {
        onMissing?.(tx, input);
        throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" }, { in: threads.id, id: input.thread });
      }
      verify(plan, destinationOf(live), live);
      return work(tx, input, live);
    },
  });

  const onThreadSync = <I extends { readonly thread: ThreadKey }, O = void>(
    work: (tx: Tx, input: I, row: Thread) => O,
    onMissing?: (tx: Tx, input: I) => void,
    includeHidden = false,
  ) => ({
    checkUndo,
    do(tx: Tx, input: I): O {
      const live = includeHidden ? tx.get(threads, input.thread) : visibleThread(tx, input.thread);
      if (!live) {
        onMissing?.(tx, input);
        throw new Refusal("missing", { zh: "找不到这段讨论", en: "Thread not found" }, { in: threads.id, id: input.thread });
      }
      const on = destinationOf(live);
      const resolved = current ? current(on, !includeHidden) : privacy?.(on, tx.visible as Eye);
      const scope = typeof resolved === "string" ? resolved : "unknown";
      if (scope === "unknown" || !matchesScope(scope, live)) refused();
      return work(tx, input, live);
    },
  });

  return { check, checkUndo, onThread, onThreadSync, verify };
}
