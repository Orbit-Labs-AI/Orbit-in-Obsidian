import { codeOnly, type Handoff, type Why } from "../../contracts/agent.ts";
import { askProgram, programs, type ProgramModel } from "../../contracts/crew.ts";
import { processes } from "../../contracts/services.ts";
import { Refusal, type Context, type Speaker } from "../../kernel/index.ts";
import { Line, TooMuch, type Harness, type Launch, type Question, type Said } from "./harness.ts";
import type { Door } from "./orbit-bridge.ts";
import type { Starts } from "./starts.ts";

/** The moment in which a program that is stopped can cancel what it has under way with its provider. */
const LEAVES = 500;

export type Heard = Extract<Said, { readonly kind: "answered" | "failed" }>;
export interface Conversation {
  readonly handoff: Pick<Handoff, "request" | "run" | "signal" | "used">;
  readonly launch: Launch;
  readonly harness: Harness;
  readonly starts: Starts;
  /** Whether the person still lets his question go this way. */
  may(me: Speaker): boolean;
  /** Whether the program is still the one, and connected as it was, that he agreed to. */
  stands(): boolean;
  door?(signal: AbortSignal): Promise<Door | undefined>;
  readonly question: Question;
  say(text: string): void;
  offers?(models: readonly ProgramModel[]): Promise<void>;
}

/** Starts a program, hears it to its last word and ends it, also when he disconnects it meanwhile. */
export async function converse(context: Context, { handoff, launch, harness, starts, may, stands, door, question, say, offers }: Conversation): Promise<Heard> {
  const { request, run, signal } = handoff, { work, signal: open } = context, cut = new AbortController(), over = new AbortController();
  const later = (then: () => void): void => { if (open.aborted) then(); else work.after(LEAVES, `leaves:${run}`, then); };
  let line: Line | undefined;
  const unwatch = context.live(programs, {}, () => { if (!stands()) cut.abort(); });
  const life = AbortSignal.any([signal, cut.signal, over.signal]);
  starts.set(run, async () => {
    const opened = await door?.(life);
    if (!stands()) { cut.abort(); return; }
    line = new Line(stop => context.use(processes).open({ program: launch.executable, ...harness.command({ ...launch, door: opened }) }, stop), AbortSignal.any([signal, cut.signal]), later);
    await line.started();
  });
  try {
    const begins = await work.run({ lane: "now", signal }, async me => may(me) && !!await me.call(askProgram, { request, run }, { key: run, signal }));
    if (!begins || !line) return { kind: "failed", why: cut.signal.aborted ? "changed" : "rule" };
    for await (const said of harness.talk(line, launch, question)) {
      if (said.kind === "text") say(said.text);
      else if (said.kind === "usage") handoff.used(said.cost);
      else if (said.kind === "offers") await offers?.(said.models);
      else return said.kind === "failed" && cut.signal.aborted && !signal.aborted ? { kind: "failed", why: "changed" } : said;
    }
    return { kind: "failed", why: cut.signal.aborted ? "changed" : await line.ending() };
  } catch (error) {
    if (signal.aborted) return { kind: "failed", why: "interrupted" };
    if (error instanceof TooMuch) return { kind: "failed", why: "cut" };
    if (!cut.signal.aborted) report(context, error);
    return { kind: "failed", why: cut.signal.aborted ? "changed" : "program" };
  } finally {
    unwatch();
    starts.forget(run);
    line?.close();
    over.abort();
  }
}

export function report(context: Context, error: unknown): void { if (!context.signal.aborted) context.work.once("failed", "now", () => { throw codeOnly(error); }); }
/** What a refusal on the way to a program means for the run. */
export const whyRefused = (error: unknown): Why => error instanceof Refusal ? "changed" : "unavailable";
