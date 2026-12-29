import { attempts, keepAttempt, refusals, settleAttempt, type Account, type ActRefusal, type AttemptKey } from "../../contracts/forge-act.ts";
import { digest, Refusal, type Eye, type Json, type Of, type Reach, type Speaker, type Write } from "../../kernel/index.ts";

/** What became of one request that changes something. Only `unsure` leaves open whether GitHub did it. */
export type Reply<T = unknown> =
  | { readonly is: "done"; readonly data: T; readonly link?: string }
  | { readonly is: "refused"; readonly why: Exclude<ActRefusal, "unsure">; readonly says?: string; readonly until?: number }
  | { readonly is: "unsure" };

/** One account's way to GitHub, which ends with the account. `get` always asks GitHub, never a copy. */
export interface Line {
  readonly account: Account;
  readonly base?: string;
  get(path: string, signal: AbortSignal, background?: boolean): Promise<Reply>;
  send(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body: Json, signal: AbortSignal): Promise<Reply>;
  graph(query: string, variables: Json, signal: AbortSignal, background?: boolean): Promise<Reply>;
}
type Turn = Eye & Speaker & { readonly key: string };

export interface Act<I, O, M extends Json = Json> {
  /**
   * Reads what is on GitHub now, in this order. Given `before`, it first searches for what the earlier attempt may have done
   * and refuses with `unsure` when that search could not be finished. Then it refuses with `changed` when something is no
   * longer what the person confirmed. `done`: it is there. `go`: it isn't, and this is how a later attempt will recognize it.
   */
  look(input: I, line: Line, before: M | null, turn: Turn): Promise<{ readonly done: O } | { readonly go: M }>;
  /** Several steps note each one with `keep` before the next, so that a later attempt goes on from there. */
  send(input: I, line: Line, mark: M, turn: Turn, keep: (mark: M) => Promise<void>): Promise<Reply<O>>;
}

export const refuse = (why: ActRefusal, { says, ...more }: { readonly says?: string; readonly until?: number; readonly now?: Json } = {}): Refusal => {
  const { zh, en } = refusals[why];
  return new Refusal(why, { zh: says ? zh + " " + says : zh, en: says ? en + " " + says : en }, more);
};
/** The answer of a read inside an act. Without one nothing has been sent, so it is right to say so. */
export function answered<T>(reply: Reply<T>): T {
  if (reply.is === "done") return reply.data;
  throw reply.is === "unsure" ? refuse("offline") : refuse(reply.why, reply);
}
/** The same press on the same thing is the same act: a second click, a retry and a call after a crash meet its first answer. */
export const keyOf = (operation: { readonly id: string }, input: unknown, ...seen: readonly Json[]): string => operation.id + "/" + digest(JSON.stringify([input, ...seen]));

export const doings: { readonly keepAttempt: Write<Of<typeof keepAttempt.input>, void, never>; readonly settleAttempt: Write<Of<typeof settleAttempt.input>, void, never> } = {
  keepAttempt(tx, { attempt, mark }) {
    if (tx.get(attempts, attempt)) tx.change(attempts, attempt, { mark });
    else tx.create(attempts, { begun: tx.now, mark }, { key: attempt });
  },
  settleAttempt(tx, { attempt }) { tx.delete(attempts, attempt); },
};

/**
 * Runs an act so that it happens once. Before the first request that changes anything, this device notes what was there. Whoever
 * comes with the same key again, after a crash, a silence or a refusal, looks on GitHub first and sends only what isn't there.
 */
export const once = <I extends { readonly account: Account }, O, M extends Json = Json>(
  lineOf: (account: Account, verify?: () => void) => Promise<Line>, act: Act<I, O, M>,
  check?: (input: I, eye: Eye) => () => void,
): Reach<I, O, never> => ({
  async run(input, turn) {
    const attempt: AttemptKey = `attempt:${digest(turn.key)}`, noted = () => turn.get(attempts, attempt);
    const keep = async (mark: M): Promise<void> => { await turn.call(keepAttempt, { attempt, mark }); };
    const settle = async (): Promise<void> => {
      const row = noted();
      if (row) await turn.call(settleAttempt, { attempt }, { expect: row.$.revision });
    };
    const line = await lineOf(input.account, check?.(input, turn)), found = await act.look(input, line, (noted()?.mark ?? null) as M | null, turn);
    let done = "done" in found ? found : undefined;
    if ("go" in found) {
      await keep(found.go);
      turn.signal.throwIfAborted();
      const reply = await act.send(input, line, found.go, turn, keep);
      if (reply.is === "refused") { await settle(); throw refuse(reply.why, reply); }
      if (reply.is === "done") done = { done: reply.data };
      else {
        const again = await act.look(input, line, noted()!.mark as M, turn).catch(() => null);
        if (!again || !("done" in again)) throw refuse("unsure");
        done = again;
      }
    }
    try { await settle(); } catch {}
    return done!.done;
  },
});
