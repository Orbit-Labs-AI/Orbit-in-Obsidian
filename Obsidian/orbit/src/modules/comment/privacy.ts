import { commentRefusals, threads, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import { Refusal, type Act, type Eye, type Key, type Tx } from "../../kernel/index.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";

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

export function destinations(privacy?: PrivacyCheck, current?: (on: Key) => TargetPrivacy) {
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
    const row = change && eye.get(threads, change.id as ThreadKey);
    if (!row) refused();
    await check(destinationOf(row), eye, row);
  };

  const onThread = <I extends { readonly thread: ThreadKey }, O = void>(
    work: (tx: Tx, input: I, row: Thread) => O,
    onMissing?: (tx: Tx, input: I) => void,
  ) => ({
    checkUndo,
    async look(input: I, eye: Eye): Promise<Destination | null> {
      const row = eye.get(threads, input.thread);
      return row ? check(destinationOf(row), eye, row) : null;
    },
    do(tx: Tx, input: I, plan: Destination | null): O {
      const row = tx.get(threads, input.thread);
      if (!row) onMissing?.(tx, input);
      const live = row ?? tx.need(threads, input.thread);
      verify(plan, destinationOf(live), live);
      return work(tx, input, live);
    },
  });

  return { check, checkUndo, onThread, verify };
}
