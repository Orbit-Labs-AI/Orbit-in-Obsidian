import { patchNote } from "../../../src/contracts/docmodel.ts";
import { listChanges, runs, tidyAll } from "../../../src/contracts/property.ts";
import type { Look, RunKey, Tidied } from "../../../src/contracts/property.ts";
import { contract, implement, Refusal } from "../../../src/kernel/index.ts";
import type { Call, Context, Module, Of } from "../../../src/kernel/index.ts";
import { rules } from "../../../src/modules/property/rules.ts";
import type { Scheme } from "../../../src/modules/property/parts.ts";
import { tidy } from "../../../src/modules/property/tidy.ts";
import { World } from "../../kit/world/world.ts";
import type { Cut } from "../../kit/world/world.ts";
import { PropertyDesk } from "./desk.ts";

export const settings = { scheme: "four" as Scheme };
let context: Context;
const gate = contract({ id: "gate", guards: true, name: { en: "Gate", zh: "门" }, what: { en: "Closes notes to agents.", zh: "不让智能体改笔记。" } });

/** The real kernel, docmodel, rules and tidying over notes in memory. */
export class TidyDesk extends PropertyDesk {
  /** Notes that nobody but their owner may change. */
  readonly closed = new Set<string>();
  constructor(kind: "solo" | "team" = "solo", world = new World(), more: readonly Module[] = []) {
    const closed = new Set<string>(), guard: Module = { of: gate, load: async () => ({ default: implement(gate, () => ({ guard: { sees: () => true, may({ operation, input, by }) {
      if (operation.id === patchNote.id && by.agent && closed.has((input as { file: string }).file)) return { yes: false, code: "not-yours", says: { en: "This note is closed to agents.", zh: "智能体不能改这篇笔记。" } };
      return { yes: true };
    } } })) }) };
    super((given, notes) => {
      context = given;
      return tidy({ context, rules, notes, host: {} as never, members: () => [], schemeOf: () => settings.scheme, isLeftAlone: path => path.startsWith("Templates/") });
    }, kind, world, [guard, ...more]);
    this.closed = closed;
  }
  override async open() {
    const orbit = await super.open();
    await this.world.finish(orbit.part(gate.id).start());
    return orbit;
  }
  override async start(texts: Readonly<Record<string, string>> = {}) {
    settings.scheme = "four";
    return super.start(texts);
  }
  async done<O, P>(call: Call<O, P>): Promise<O> { return (await this.world.finish(call)).out; }
  async look(input: Of<typeof listChanges["input"]> = {}): Promise<Look> { return this.done(this.orbit.me.call(listChanges, input)); }
  async tidy(input: Of<typeof listChanges["input"]> = {}): Promise<Tidied> { const { choice } = await this.look(input); return this.done(this.orbit.me.call(tidyAll, choice)); }
  run(key: RunKey) { return context.own.get(runs, key); }
  all() { return [...context.own.all(runs)]; }
  /** The app is gone at this moment: what it still had under way comes to nothing, and the notes are what they are. */
  async die(how: Cut) {
    const { pages, world } = this;
    this.cut(how);
    pages.meanwhile = () => { throw new Error("the app is gone"); };
    await world.run(world.now + 60_000);
    pages.meanwhile = () => {};
  }
}
export async function codeOf(desk: PropertyDesk, call: { readonly then: Promise<unknown>["then"] }): Promise<string | null> {
  const why = await desk.world.finish(call.then(() => null, (error: unknown) => error));
  if (why !== null && !(why instanceof Refusal)) throw why;
  return why && why.code;
}
