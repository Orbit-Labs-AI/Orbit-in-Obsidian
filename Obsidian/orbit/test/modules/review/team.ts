import {
  evaluateReview, giveBackReview, keepSeen, reviewModule, reviewSeen, updateReview, withdrawReview, type Enough, type ReviewCheckOutput, type ReviewDecision, type ReviewRequest,
} from "../../../src/contracts/review.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import { Refusal, type Context, type Day, type Eye, type Handlers, type Module, type Speaker, type Tx } from "../../../src/kernel/index.ts";
import { modules as all } from "../../../src/modules/index.ts";
import review from "../../../src/modules/review/index.ts";
import { summaryOf, standingOf } from "../../../src/modules/review/read.ts";
import { mayDo } from "../../../src/modules/review/rights.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 28, 9, minute)).toISOString(), long = "The fees are wrong in the second table.\nThe sum should be 12,400.\n\n- first quarter: 3,100\n- second quarter: 9,300\n\nPlease also name the source.";
const asks = (by: string, more: Partial<ReviewRequest> = {}): ReviewRequest => ({ id: "ask", round: 1, kind: "submit", version: "now", versionAt: 1, note: "", by, agent: null, at: at(1), ...more });
const says = (by: string, kind: ReviewDecision["kind"], more: Partial<ReviewDecision> = {}): ReviewDecision => ({ id: by + kind, round: 1, kind, version: "now", versionAt: 1, reason: "", by, at: at(9), supersedes: [], ...more });
interface Case { readonly asked: readonly string[]; readonly by?: string; readonly requests?: readonly ReviewRequest[]; readonly decisions?: readonly ReviewDecision[]; readonly enough?: Enough; readonly due?: Day; readonly maintains?: true }
const crowd = ["me", "Alexandra Konstantinopoulou-Richardson", "欧阳修文（财务与合规部）", ...Array.from({ length: 9 }, (_, n) => `Colleague Number ${n + 1}`)];

/** What a team meets, by the name of the note: `me` stands for whoever sits there. */
export const cases: Readonly<Record<string, Case>> = {
  "asked by Alice": { asked: ["me"], by: "Alice", due: "2027-01-08", requests: [asks("Alice", { note: "Please look at the fees." })] },
  "asked by her agent": { asked: ["me", "Carol"], by: "Alice", requests: [asks("Alice", { agent: "alphaino", kind: "revise" })] },
  "waits for others": { asked: ["Bob", "Carol"], by: "me", due: "2027-01-08", enough: "every", decisions: [says("Bob", "approve")] },
  "one in a crowd": { asked: crowd, by: "Alice", enough: "every", decisions: [says("me", "approve"), says(crowd[1]!, "approve")] },
  "changes requested of me": { asked: ["Bob", "Carol"], by: "me", decisions: [says("Carol", "send-back", { reason: long })] },
  "changes requested by Carol": { asked: ["me", "Carol"], by: "Alice", decisions: [says("Carol", "send-back", { reason: "The fees are wrong." })] },
  "approved by Bob": { asked: ["Bob"], by: "me", decisions: [says("Bob", "approve")] },
  "my approval lapsed": { asked: ["me", "Bob"], by: "Alice", decisions: [says("me", "approve", { version: "before" })] },
  "somebody else's page": { asked: ["Bob"], by: "Alice", decisions: [says("Bob", "approve", { version: "before" })] },
  "nobody left": { asked: [], by: "me" },
};

function answer(name: string, me: string, now: Omit<ReviewCheckOutput, "exists" | "approved" | "review" | "state" | "round" | "askedBy" | "people" | "turn" | "enough" | "due" | "can">): ReviewCheckOutput {
  const { asked, by = "me", requests = [asks(by)], decisions = [], enough = "one", due = null, maintains = false } = cases[name]!, who = (one: string) => one === "me" ? me : one;
  const mine = <S extends { readonly by: string }>(all: readonly S[]) => all.map(one => ({ ...one, by: who(one.by) }));
  const held = { requests: mine(requests), decisions: mine(decisions) }, asker = who(by), evaluation = evaluateReview(held, "now", { team: { asked: asked.map(who), enough, asker } });
  const request = evaluation.latestRequest, own = held.decisions.find(one => one.by === me);
  return {
    ...now, exists: true, approved: evaluation.state === "approved", review: `review:${now.file!.slice(5)}`, state: evaluation.state, round: evaluation.round, currentVersion: "now", approvedVersion: evaluation.approvedVersion,
    reason: evaluation.reason, note: evaluation.note, waiting: evaluation.waiting, since: evaluation.since, holding: evaluation.holding && summaryOf(evaluation.holding), others: [], revision: "r1" as ReviewCheckOutput["revision"], answered: own?.version ?? null,
    answeredText: "# Plan\n\nThe fees are 11,400.\n", currentText: "# Plan\n\nThe fees are 12,400.\n",
    ...standingOf({ ...evaluation, askedBy: request && { person: request.by, agent: request.agent }, enough, due, can: mayDo({ person: me, solo: false, maintains, writes: true }, evaluation, asker) }),
  };
}

const notYet = () => { throw new Refusal("not-yet", { zh: "这一步还没有接上。", en: "This step isn’t connected yet." }); };
const { when: _alone, ...rest } = reviewModule;
/** Orbit as a team will have it when the protected pieces of the review are in: the line and the dialog are the real ones, how a review stands is given. */
export const modules: readonly Module[] = all.map(one => one.of.id !== "review" ? one : {
  of: { ...rest, collections: [...rest.collections, reviewSeen], operations: { ...rest.operations, giveBackReview, updateReview, withdrawReview, keepSeen } },
  load: async () => ({
    default: async (context: Context, caller: Speaker): Promise<Handlers> => {
      const real = await review(context, caller);
      let register: FileRegister | undefined;
      context.defer(context.items(fileRegister, async items => { register = items[0]?.code ?? await items[0]?.load(); }));
      const nameIn = (input: { readonly path?: string; readonly review?: string }) => { const path = input.path ?? register?.about(`file:${input.review?.slice(7)}` as FileKey); return typeof path === "string" ? path : path && "path" in path ? path.path : null; };
      return {
        ...real,
        operations: {
          ...real.operations,
          checkReview: async (input: { readonly path?: string; readonly review?: string }, eye: Eye) => {
            const path = nameIn(input), name = path?.split("/").at(-1)!.replace(/\.md$/, "") ?? "", out = await (real.operations!["checkReview"] as unknown as (input: object, eye: Eye) => Promise<ReviewCheckOutput>)(input, eye);
            return cases[name] && path ? answer(name, eye.by.person, { ...out, file: out.file ?? register?.keyOf(path) ?? null, path, title: name, fileState: "here" }) : out;
          },
          keepSeen: { do: (tx: Tx, { file, version }: { readonly file: FileKey; readonly version: string }) => { if (tx.get(reviewSeen, file)) tx.change(reviewSeen, file, { version }); else tx.create(reviewSeen, { version }, { key: file }); } },
          giveBackReview: { do: notYet }, updateReview: { do: notYet }, withdrawReview: { do: notYet },
        },
      } as unknown as Handlers;
    },
  }),
} as Module);
